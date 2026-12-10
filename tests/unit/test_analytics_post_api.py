from collections.abc import Iterator, Mapping
from types import SimpleNamespace
from uuid import UUID

import pytest
from app.api.v1.endpoints.analytics import (
    get_analytics_engine,
    get_analytics_persister,
    get_analytics_run_configuration,
)
from app.database.session import get_db
from app.main import app
from app.schemas.analytics import AnalyticsRunResponse
from app.services.analytics_orchestration import (
    AnalyticsEngineContext,
    AnalyticsRunConfiguration,
)
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine

ALL_MISSING = [
    "energy_deficit",
    "ev_to_charger_ratio",
    "traffic_throughput",
    "grid_risk",
]


class StubSession:
    def __init__(self, rows: list[tuple[str, str, str, bool, dict[str, object]]]) -> None:
        self.rows = rows
        self.statements: list[object] = []
        self.engine = create_engine("sqlite://")

    def execute(self, statement: object) -> SimpleNamespace:
        self.statements.append(statement)
        return SimpleNamespace(all=lambda: list(self.rows))

    def get_bind(self) -> Engine:
        return self.engine

    def close(self) -> None:
        self.engine.dispose()


@pytest.fixture
def client() -> Iterator[TestClient]:
    original_overrides = app.dependency_overrides.copy()
    try:
        with TestClient(app, raise_server_exceptions=False) as test_client:
            yield test_client
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(original_overrides)


def _session() -> StubSession:
    # Synthetic boundary metadata is explicitly test-only.
    return StubSession(
        [
            (
                "PNQ-PAZ-01",
                "TEST-BOUNDARY-01",
                "Test planning boundary",
                True,
                {"test_fixture": True},
            )
        ]
    )


def _configuration() -> AnalyticsRunConfiguration:
    return AnalyticsRunConfiguration(
        scenario_snapshot={"fixture": "test-only", "unresolved_value": None},
        provenance_snapshot={"fixture": "test-only"},
        include_synthetic_inputs=False,
    )


def _metrics(zone_code: str = "PNQ-PAZ-01") -> dict[str, object]:
    return {
        "zone_code": zone_code,
        "data_status": "unknown",
        "demand_kwh_day": None,
        "supply_kwh_day": None,
        "deficit_kwh_day": None,
        "ev_count": None,
        "charger_count": None,
        "ev_to_charger_ratio": None,
        "gai_components": {
            "energy_deficit_score": None,
            "ev_to_charger_ratio_score": None,
            "traffic_throughput_score": None,
            "grid_risk_score": None,
        },
        "gai_score": None,
        "missing_components": ALL_MISSING,
        "calculation_status": "unavailable",
        "model_version": "test-only-engine-v1",
        "source_ids": None,
        "source_names": None,
        "is_synthetic": False,
        "qa_flags": None,
    }


def _engine(context: AnalyticsEngineContext) -> Mapping[str, object]:
    # This successful response is a mocked unit-test fixture, never a production fallback.
    return {
        "response": {
            "run_id": str(context.run_id),
            "calculation_status": "unavailable",
            "model_version": "test-only-engine-v1",
            "zones": [_metrics(zone.zone_code) for zone in context.zones],
        },
        "excluded_stations": (
            {"station_id": "TEST-EXCLUDED-01", "reason": "test_fixture_only"},
        ),
        "scenario_provenance": {
            "effective_fixture_scenario": "test-only",
            "include_synthetic_inputs": context.include_synthetic_inputs,
        },
        "input_provenance": {"fixture_label": "synthetic_test_fixture"},
    }


def _override_session(session: StubSession) -> None:
    def get_test_session() -> Iterator[StubSession]:
        yield session

    app.dependency_overrides[get_db] = get_test_session


def test_production_engine_unavailable_returns_503_without_persistence(
    client: TestClient,
) -> None:
    session = _session()
    _override_session(session)
    persistence_calls: list[object] = []

    def persister(*args: object, **kwargs: object) -> UUID:
        persistence_calls.append((args, kwargs))
        return UUID(int=0)

    app.dependency_overrides[get_analytics_run_configuration] = _configuration
    app.dependency_overrides[get_analytics_persister] = lambda: persister
    try:
        response = client.post(
            "/api/v1/analytics/runs",
            json={"include_synthetic": False},
        )
        assert response.status_code == 503
        assert response.json() == {
            "detail": "Analytics engine or required configuration is unavailable."
        }
        assert "Location" not in response.headers
        assert len(session.statements) == 1
        assert persistence_calls == []
    finally:
        session.close()


def test_unresolved_scenario_configuration_returns_503_without_persistence(
    client: TestClient,
) -> None:
    session = _session()
    _override_session(session)
    app.dependency_overrides[get_analytics_engine] = lambda: _engine
    persistence_calls: list[object] = []

    def persister(*args: object, **kwargs: object) -> UUID:
        persistence_calls.append((args, kwargs))
        return UUID(int=0)

    app.dependency_overrides[get_analytics_persister] = lambda: persister
    try:
        response = client.post(
            "/api/v1/analytics/runs",
            json={"include_synthetic": False},
        )
        assert response.status_code == 503
        assert len(session.statements) == 1
        assert "Location" not in response.headers
        assert persistence_calls == []
    finally:
        session.close()


@pytest.mark.parametrize(
    "body",
    [
        {"zone_codes": ["PNQ-PAZ-01", "PNQ-PAZ-01"], "include_synthetic": False},
        {"zone_codes": [], "include_synthetic": False},
    ],
)
def test_invalid_request_schema_returns_422_without_engine_or_persistence(
    client: TestClient, body: dict[str, object]
) -> None:
    response = client.post("/api/v1/analytics/runs", json=body)
    assert response.status_code == 422
    assert "Location" not in response.headers


def test_unknown_zone_returns_422_before_engine_or_persistence(
    client: TestClient,
) -> None:
    session = _session()
    _override_session(session)
    engine_called = False
    persistence_calls: list[object] = []

    def engine(_context: AnalyticsEngineContext) -> Mapping[str, object]:
        nonlocal engine_called
        engine_called = True
        return {}

    def persister(*args: object, **kwargs: object) -> UUID:
        persistence_calls.append((args, kwargs))
        return UUID(int=0)

    app.dependency_overrides[get_analytics_engine] = lambda: engine
    app.dependency_overrides[get_analytics_persister] = lambda: persister
    app.dependency_overrides[get_analytics_run_configuration] = _configuration
    try:
        response = client.post(
            "/api/v1/analytics/runs",
            json={"zone_codes": ["PNQ-PAZ-99"], "include_synthetic": False},
        )
        assert response.status_code == 422
        assert response.json() == {"detail": "Invalid requested zones."}
        assert engine_called is False
        assert persistence_calls == []
    finally:
        session.close()


@pytest.mark.parametrize(
    "body",
    [
        {"zone_codes": ["PNQ-PAZ-01"], "include_synthetic": False},
        {"zone_codes": ["PNQ-PAZ-01"], "include_synthetic": None},
        {"zone_codes": ["PNQ-PAZ-01"]},
    ],
)
def test_request_policy_conflict_returns_422(
    client: TestClient, body: dict[str, object]
) -> None:
    session = _session()
    _override_session(session)
    app.dependency_overrides[get_analytics_engine] = lambda: _engine
    app.dependency_overrides[get_analytics_run_configuration] = lambda: AnalyticsRunConfiguration(
        scenario_snapshot={},
        provenance_snapshot={},
        include_synthetic_inputs=True,
    )
    try:
        response = client.post(
            "/api/v1/analytics/runs",
            json=body,
        )
        assert response.status_code == 422
        assert response.json() == {
            "detail": "Request conflicts with the resolved analytics policy."
        }
        assert session.statements == []
    finally:
        session.close()


@pytest.mark.parametrize("configured_policy", [1, "true"])
def test_non_boolean_configuration_policy_is_unavailable(
    client: TestClient, configured_policy: object
) -> None:
    session = _session()
    _override_session(session)
    persistence_calls: list[object] = []

    def persister(*args: object, **kwargs: object) -> UUID:
        persistence_calls.append((args, kwargs))
        return UUID(int=0)

    app.dependency_overrides[get_analytics_engine] = lambda: _engine
    app.dependency_overrides[get_analytics_persister] = lambda: persister
    app.dependency_overrides[get_analytics_run_configuration] = lambda: AnalyticsRunConfiguration(
        scenario_snapshot={"fixture": "test-only"},
        provenance_snapshot={"fixture": "test-only"},
        include_synthetic_inputs=configured_policy,  # type: ignore[arg-type]
    )
    try:
        response = client.post(
            "/api/v1/analytics/runs",
            json={"zone_codes": ["PNQ-PAZ-01"], "include_synthetic": True},
        )
        assert response.status_code == 503
        assert persistence_calls == []
        assert session.statements == []
    finally:
        session.close()


def test_successful_mocked_orchestration_returns_201_and_location(
    client: TestClient,
) -> None:
    session = _session()
    _override_session(session)
    persisted: list[dict[str, object]] = []

    def persister(
        engine: Engine,
        result: AnalyticsRunResponse,
        **snapshots: object,
    ) -> UUID:
        persisted.append({"engine": engine, "result": result, "snapshots": snapshots})
        return UUID(result.run_id)

    app.dependency_overrides[get_analytics_engine] = lambda: _engine
    app.dependency_overrides[get_analytics_persister] = lambda: persister
    app.dependency_overrides[get_analytics_run_configuration] = _configuration
    try:
        response = client.post(
            "/api/v1/analytics/runs",
            json={"zone_codes": ["PNQ-PAZ-01"], "include_synthetic": False},
        )
        assert response.status_code == 201
        run_id = response.json()["run_id"]
        assert response.headers["Location"] == f"/api/v1/analytics/runs/{run_id}"
        assert response.json()["zones"][0]["demand_kwh_day"] is None
        assert len(persisted) == 1
        stored_provenance = persisted[0]["snapshots"]["provenance_snapshot"]
        assert stored_provenance["source_provenance"] == {
            "fixture": "test-only"
        }
        assert stored_provenance["engine_provenance"]["input_provenance"] == {
            "fixture_label": "synthetic_test_fixture"
        }
        assert stored_provenance["engine_provenance"]["excluded_stations"] == [
            {"station_id": "TEST-EXCLUDED-01", "reason": "test_fixture_only"}
        ]
        assert stored_provenance["orchestration"]["selected_zone_codes"] == [
            "PNQ-PAZ-01"
        ]
        assert stored_provenance["orchestration"][
            "effective_include_synthetic_inputs"
        ] is False
        assert persisted[0]["snapshots"]["scenario_snapshot"] == {
            "requested": {
                "fixture": "test-only",
                "unresolved_value": None,
            },
            "effective_provenance": {
                "effective_fixture_scenario": "test-only",
                "include_synthetic_inputs": False,
            },
        }
        assert stored_provenance["orchestration"][
            "planning_boundary_provenance"
        ][0]["is_synthetic"] is True
    finally:
        session.close()


@pytest.mark.parametrize(
    ("body", "expected_policy", "synthetic_result"),
    [
        ({}, False, False),
        ({"include_synthetic": None}, False, False),
        ({"include_synthetic": True}, True, True),
    ],
    ids=["omitted-defaults-false", "null-defaults-false", "explicit-opt-in"],
)
def test_api_resolves_synthetic_policy_and_keeps_boundary_independent(
    client: TestClient,
    body: dict[str, object],
    expected_policy: bool,
    synthetic_result: bool,
) -> None:
    session = _session()
    _override_session(session)
    observed: list[bool] = []
    persisted: list[dict[str, object]] = []

    def engine(context: AnalyticsEngineContext) -> Mapping[str, object]:
        observed.append(context.include_synthetic_inputs)
        metric = _metrics(context.zones[0].zone_code)
        if synthetic_result:
            metric["is_synthetic"] = True
            metric["data_status"] = "synthetic"
            metric["qa_flags"] = ["synthetic_test_fixture"]
        return {
            "response": {
                "run_id": str(context.run_id),
                "calculation_status": "unavailable",
                "model_version": "test-only-engine-v1",
                "zones": [metric],
            },
            "excluded_stations": (),
            "scenario_provenance": {
                "include_synthetic_inputs": context.include_synthetic_inputs
            },
            "input_provenance": {"fixture": "test-only"},
        }

    def persister(
        _engine: Engine, result: AnalyticsRunResponse, **snapshots: object
    ) -> UUID:
        persisted.append(snapshots)
        return UUID(result.run_id)

    app.dependency_overrides[get_analytics_engine] = lambda: engine
    app.dependency_overrides[get_analytics_persister] = lambda: persister
    app.dependency_overrides[get_analytics_run_configuration] = lambda: AnalyticsRunConfiguration(
        scenario_snapshot={"fixture": "test-only"},
        provenance_snapshot={"fixture": "test-only"},
        include_synthetic_inputs=None,
    )
    try:
        response = client.post("/api/v1/analytics/runs", json=body)
        assert response.status_code == 201
        assert observed == [expected_policy]
        assert response.json()["zones"][0]["is_synthetic"] is synthetic_result
        assert persisted[0]["provenance_snapshot"]["orchestration"][
            "effective_include_synthetic_inputs"
        ] is expected_policy
        # The planning boundary remains canonical even though its fixture provenance is synthetic.
        assert persisted[0]["provenance_snapshot"]["orchestration"][
            "planning_boundary_provenance"
        ][0]["is_synthetic"] is True
    finally:
        session.close()


@pytest.mark.parametrize("value", [1, "true", [], {}])
def test_api_rejects_non_boolean_synthetic_policy(
    client: TestClient, value: object
) -> None:
    response = client.post(
        "/api/v1/analytics/runs", json={"include_synthetic": value}
    )
    assert response.status_code == 422


@pytest.mark.parametrize("failure", ["engine", "validation", "persistence"])
def test_engine_and_persistence_failures_are_sanitized(
    client: TestClient, failure: str
) -> None:
    session = _session()
    _override_session(session)

    if failure == "engine":
        def failing_engine(_context: AnalyticsEngineContext) -> Mapping[str, object]:
            raise RuntimeError("private engine details")

        app.dependency_overrides[get_analytics_engine] = lambda: failing_engine
        app.dependency_overrides[get_analytics_persister] = lambda: None
    elif failure == "validation":
        app.dependency_overrides[get_analytics_engine] = lambda: lambda _context: {
            "not": "an analytics result"
        }
        app.dependency_overrides[get_analytics_persister] = lambda: None
    else:
        app.dependency_overrides[get_analytics_engine] = lambda: _engine

        def failing_persister(*_args: object, **_kwargs: object) -> UUID:
            raise RuntimeError("private database details")

        app.dependency_overrides[get_analytics_persister] = lambda: failing_persister
    app.dependency_overrides[get_analytics_run_configuration] = _configuration
    try:
        response = client.post(
            "/api/v1/analytics/runs",
            json={"zone_codes": ["PNQ-PAZ-01"], "include_synthetic": False},
        )
        assert response.status_code == 500
        assert response.json() == {"detail": "Analytics run could not be completed."}
        assert "private" not in response.text
        assert "Location" not in response.headers
    finally:
        session.close()


def test_post_openapi_and_cors_registration_preserve_get_routes(
    client: TestClient,
) -> None:
    schema = client.get("/openapi.json").json()
    paths = schema["paths"]
    assert "post" in paths["/api/v1/analytics/runs"]
    assert "get" in paths["/api/v1/analytics/runs/{run_id}"]
    assert "get" in paths["/api/v1/zones/metrics"]

    response = client.options(
        "/api/v1/analytics/runs",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "POST",
        },
    )
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"
