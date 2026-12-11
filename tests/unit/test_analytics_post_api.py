from collections.abc import Iterator, Mapping
from types import SimpleNamespace
from uuid import UUID

import pytest
from app.api.v1.endpoints.analytics import (
    get_analytics_engine,
    get_analytics_input_provider,
    get_analytics_persister,
    get_analytics_run_configuration,
)
from app.core.config import Settings
from app.database.session import get_db
from app.main import app
from app.schemas.analytics import AnalyticsRunResponse
from app.services.analytics_engine_adapter import production_analytics_engine
from app.services.analytics_input_provider import (
    AnalyticsInputProvider,
    AnalyticsInputSnapshot,
    AnalyticsInputUnavailableError,
)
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
        app.dependency_overrides[get_analytics_input_provider] = _test_input_provider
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


def _test_input_provider() -> object:
    class Provider:
        def resolve_request_snapshot(
            self,
            *,
            include_synthetic_inputs: bool,
            zone_codes: list[str] | None,
            engine: Engine,
        ) -> AnalyticsInputSnapshot:
            provider = AnalyticsInputProvider(
                Settings(
                    _env_file=None,
                    database_url="postgresql://test-only:test-only@127.0.0.1/test-only",
                )
            )
            kind = "illustrative_demo" if include_synthetic_inputs else "real_data"
            dataset = provider.load(kind)
            selected = provider._selected_zone_codes(zone_codes)
            stations = tuple(dataset.stations or ()) if include_synthetic_inputs else ()
            return AnalyticsInputSnapshot(
                dataset=dataset,
                selected_zone_codes=selected,
                candidate_station_inputs=stations,
                station_inputs=stations,
                excluded_station_inputs=(),
                include_synthetic_inputs=include_synthetic_inputs,
            )

    return Provider()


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
        result = args[1]
        return UUID(result.run_id)  # type: ignore[attr-defined]

    app.dependency_overrides[get_analytics_run_configuration] = _configuration
    app.dependency_overrides[get_analytics_persister] = lambda: persister
    app.dependency_overrides[get_analytics_engine] = lambda: None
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


def test_fastapi_default_engine_is_the_production_adapter() -> None:
    assert get_analytics_engine() is production_analytics_engine


def test_explicitly_unavailable_real_scenario_reaches_engine(
    client: TestClient,
) -> None:
    session = _session()
    _override_session(session)
    observed: list[Mapping[str, object]] = []

    def engine(context: AnalyticsEngineContext) -> Mapping[str, object]:
        observed.append(context.scenario_snapshot)
        return _engine(context)

    app.dependency_overrides[get_analytics_engine] = lambda: engine
    app.dependency_overrides[get_analytics_run_configuration] = lambda: AnalyticsRunConfiguration(
        include_synthetic_inputs=False
    )
    persistence_calls: list[object] = []

    def persister(*args: object, **kwargs: object) -> UUID:
        persistence_calls.append((args, kwargs))
        result = args[1]
        return UUID(result.run_id)  # type: ignore[attr-defined]

    app.dependency_overrides[get_analytics_persister] = lambda: persister
    try:
        response = client.post(
            "/api/v1/analytics/runs",
            json={"include_synthetic": False},
        )
        assert response.status_code == 201
        assert len(session.statements) == 1
        assert "Location" in response.headers
        assert len(persistence_calls) == 1
        assert observed == [
            {
                "availability": "unavailable",
                "data_status": "missing",
                "unavailable_inputs": ["scenario_assumptions"],
                "reason": "Real-mode scenario assumptions are not configured.",
            }
        ]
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
    engine_calls: list[object] = []

    def engine_fn(context: AnalyticsEngineContext) -> Mapping[str, object]:
        engine_calls.append(context)
        return {}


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
        assert stored_provenance["source_provenance"]["configuration_provenance"] == {
            "fixture": "test-only"
        }
        assert stored_provenance["source_provenance"]["validated_input_provenance"][
            "analytical_scope_zone_codes"
        ] == [
            "PNQ-PAZ-01", "PNQ-PAZ-02", "PNQ-PAZ-03", "PNQ-PAZ-04",
            "PNQ-PAZ-05", "PNQ-PAZ-06", "PNQ-PAZ-07", "PNQ-PAZ-08",
            "PNQ-PAZ-09", "PNQ-PAZ-10",
        ]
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


def test_request_scoped_demo_snapshot_is_the_engine_input(
    client: TestClient,
) -> None:
    session = _session()
    _override_session(session)
    provider = AnalyticsInputProvider(
        Settings(
            _env_file=None,
            database_url="postgresql://test-only:test-only@127.0.0.1/test-only",
        )
    )
    observed: list[object] = []

    def engine(context: AnalyticsEngineContext) -> Mapping[str, object]:
        observed.append(context.input_snapshot)
        return _engine(context)

    app.dependency_overrides[get_analytics_input_provider] = lambda: provider
    app.dependency_overrides[get_analytics_engine] = lambda: engine
    app.dependency_overrides[get_analytics_persister] = lambda: (
        lambda _engine, result, **_snapshots: UUID(result.run_id)
    )
    try:
        response = client.post(
            "/api/v1/analytics/runs",
            json={"zone_codes": ["PNQ-PAZ-01"], "include_synthetic": True},
        )
        assert response.status_code == 201
        assert len(observed) == 1
        snapshot = observed[0]
        assert isinstance(snapshot, AnalyticsInputSnapshot)
        assert snapshot.include_synthetic_inputs is True
        assert snapshot.dataset.dataset_kind == "synthetic_demo_only"
        assert snapshot.selected_zone_codes == ("PNQ-PAZ-01",)
        assert len(snapshot.dataset.zone_inputs) == 10
        assert len(snapshot.dataset.demand_rows) == 40
        assert len(snapshot.station_inputs) == 111
        assert snapshot.dataset.stations == snapshot.station_inputs
    finally:
        session.close()


@pytest.mark.parametrize(
    ("snapshot_policy", "snapshot_zone", "request_policy"),
    [(True, "PNQ-PAZ-01", False), (False, "PNQ-PAZ-02", False)],
)
def test_injected_snapshot_cannot_bypass_request_policy_or_zone_selection(
    client: TestClient,
    snapshot_policy: bool,
    snapshot_zone: str,
    request_policy: bool,
) -> None:
    session = _session()
    _override_session(session)
    provider = _test_input_provider()
    engine = create_engine("sqlite://")
    try:
        injected_snapshot = provider.resolve_request_snapshot(
            include_synthetic_inputs=snapshot_policy,
            zone_codes=[snapshot_zone],
            engine=engine,
        )
    finally:
        engine.dispose()
    persistence_calls: list[object] = []
    engine_calls: list[object] = []

    def engine_fn(context: AnalyticsEngineContext) -> Mapping[str, object]:
        engine_calls.append(context)
        return {}

    app.dependency_overrides[get_analytics_run_configuration] = lambda: AnalyticsRunConfiguration(
        scenario_snapshot={"fixture": "test-only"},
        input_snapshot=injected_snapshot,
    )
    app.dependency_overrides[get_analytics_engine] = lambda: engine_fn
    app.dependency_overrides[get_analytics_persister] = lambda: (
        lambda *args, **kwargs: persistence_calls.append((args, kwargs))
    )
    try:
        response = client.post(
            "/api/v1/analytics/runs",
            json={"zone_codes": ["PNQ-PAZ-01"], "include_synthetic": request_policy},
        )
        assert response.status_code == 422
        assert response.json() == {
            "detail": "Request conflicts with the resolved analytics policy."
        }
        assert persistence_calls == []
        assert engine_calls == []
    finally:
        session.close()


def test_legacy_zone_alias_is_canonicalized_for_orchestration(
    client: TestClient,
) -> None:
    session = _session()
    _override_session(session)
    observed: list[AnalyticsEngineContext] = []

    def engine(context: AnalyticsEngineContext) -> Mapping[str, object]:
        observed.append(context)
        return _engine(context)

    def persister(
        _engine: Engine, result: AnalyticsRunResponse, **_snapshots: object
    ) -> UUID:
        return UUID(result.run_id)

    app.dependency_overrides[get_analytics_engine] = lambda: engine
    app.dependency_overrides[get_analytics_persister] = lambda: persister
    app.dependency_overrides[get_analytics_run_configuration] = (
        lambda: AnalyticsRunConfiguration()
    )
    try:
        response = client.post(
            "/api/v1/analytics/runs",
            json={"zone_codes": ["ZONE_01"], "include_synthetic": False},
        )
        assert response.status_code == 201
        assert observed[0].request.zone_codes == ["PNQ-PAZ-01"]
        assert [zone.zone_code for zone in observed[0].zones] == ["PNQ-PAZ-01"]
    finally:
        session.close()


def test_invalid_input_configuration_returns_sanitized_503(
    client: TestClient,
) -> None:
    session = _session()
    _override_session(session)
    persistence_calls: list[object] = []

    class BrokenProvider:
        def resolve_request_snapshot(self, **_kwargs: object) -> object:
            raise AnalyticsInputUnavailableError(
                "Configured file unavailable at C:\\private\\dataset.json"
            )

    def persister(*args: object, **kwargs: object) -> UUID:
        persistence_calls.append((args, kwargs))
        return UUID(int=0)

    app.dependency_overrides[get_analytics_input_provider] = lambda: BrokenProvider()
    app.dependency_overrides[get_analytics_engine] = lambda: _engine
    app.dependency_overrides[get_analytics_persister] = lambda: persister
    try:
        response = client.post(
            "/api/v1/analytics/runs",
            json={"zone_codes": ["PNQ-PAZ-01"], "include_synthetic": True},
        )
        assert response.status_code == 503
        assert response.json() == {
            "detail": "Configured analytics inputs are unavailable or invalid."
        }
        assert "private" not in response.text
        assert persistence_calls == []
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
