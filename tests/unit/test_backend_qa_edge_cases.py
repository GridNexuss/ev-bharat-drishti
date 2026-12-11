"""Independent backend QA edge-case coverage."""

from __future__ import annotations

from collections.abc import Iterator, Mapping
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from app.api.v1.endpoints import analytics as analytics_endpoint
from app.api.v1.endpoints.analytics import (
    get_analytics_input_provider,
    get_analytics_persister,
)
from app.core.config import REPOSITORY_ROOT, Settings
from app.database.session import get_database_engine, get_db
from app.main import app
from app.schemas.analytics import AnalyticsRunRequest
from app.services.analytics_input_provider import (
    AnalyticsInputProvider,
    AnalyticsInputUnavailableError,
)
from app.services.analytics_orchestration import (
    AnalyticsEngineContext,
    AnalyticsOrchestrator,
    AnalyticsPolicyConflictError,
)
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine

from services.analytics.engine import run_analytics
from services.etl.mapping.zone_adapter import CANONICAL_ZONE_IDS


def _settings() -> Settings:
    return Settings(
        _env_file=None,
        database_url="postgresql://test-only:test-only@127.0.0.1/test-only",
    )


def _station(station_id: str, **updates: object) -> dict[str, object]:
    station: dict[str, object] = {
        "station_id": station_id,
        "source_record_id": station_id,
        "source_id": "SRC-REAL",
        "source_name": "QA test source",
        "zone_code": "PNQ-PAZ-01",
        "zone_assignment_status": "assigned",
        "qa_status": "passed",
        "reported_status": "operational",
        "access_classification": "OPEN",
        "station_accessibility": "yes",
        "total_power_kw": 10.0,
        "is_synthetic": False,
        "data_status": "verified",
    }
    station.update(updates)
    return station


def _demand_row(category: str, zone: str = "PNQ-PAZ-01") -> dict[str, object]:
    return {
        "zone_code": zone,
        "zone_name": "QA zone",
        "vehicle_type": category,
        "vehicle_count": 100,
        "data_status": "provisional",
        "is_synthetic": False,
    }


def _demand_scenario() -> dict[str, object]:
    categories = ("E-2W", "E-3W", "E-4W", "E-BUS")
    return {
        "public_factor_by_vehicle_type": {
            category: {
                "kind": "public_share",
                "value": 0.5,
                "source_name": "QA factor",
                "data_status": "provisional",
                "is_synthetic": False,
            }
            for category in categories
        },
        "vehicle_parameters": {
            category: {"vmt_km_day": 20.0, "energy_kwh_km": 0.1}
            for category in categories
        },
    }


# Real vs. Demo Isolation

def test_default_policy_excludes_all_synthetic_sections_and_demand_factors() -> None:
    demo = AnalyticsInputProvider(_settings()).load("illustrative_demo")
    real = AnalyticsInputProvider(_settings()).load("real_data")

    result = run_analytics(
        run_id="qa-synthetic-isolation",
        stations=demo.stations or (),
        demand_rows=demo.demand_rows,
        demand_scenario=demo.demand_scenario,
        zone_inputs=demo.zone_inputs,
        traffic_inputs=demo.traffic_inputs,
        grid_risk_inputs=demo.grid_risk_inputs,
        stations_pre_assigned=True,
        supply_scenario=demo.scenario_assumptions,
    )

    excluded = result.scenario_provenance["excluded_synthetic_inputs"]
    assert all(excluded[name] for name in ("zone_inputs", "traffic_inputs", "grid_risk_inputs"))
    assert excluded["demand_rows"]
    assert excluded["demand_factors"]
    assert result.excluded_stations
    assert all(not station.get("is_synthetic") for station in (real.stations or ()))
    assert all(zone["is_synthetic"] is not True for zone in result.response["zones"])
    assert all(zone["demand_kwh_day"] is None for zone in result.response["zones"])
    assert all(zone["supply_kwh_day"] is None for zone in result.response["zones"])
    assert all(zone["gai_score"] is None for zone in result.response["zones"])


def test_real_mode_never_falls_back_to_demo(tmp_path: Path) -> None:
    demo = tmp_path / "synthetic.json"
    demo.write_text(
        Path(
            REPOSITORY_ROOT / "data/model_inputs/pune_synthetic_demo_inputs.json"
        ).read_text(encoding="utf-8"),
        encoding="utf-8",
    )
    settings = Settings(
        _env_file=None,
        database_url="postgresql://test-only:test-only@127.0.0.1/test-only",
        analytics_real_input_file=tmp_path / "missing-real.json",
        analytics_demo_input_file=demo,
    )

    with pytest.raises(AnalyticsInputUnavailableError, match="real_data"):
        AnalyticsInputProvider(settings).load("real_data")


def test_mixed_real_and_synthetic_inputs_keep_synthetic_records_out() -> None:
    zone = "PNQ-PAZ-01"
    result = run_analytics(
        run_id="qa-mixed-real-synthetic",
        zone_inputs={
            zone: {
                "ev_count": 10,
                "charger_count": 2,
                "is_synthetic": False,
                "data_status": "verified",
            },
            "PNQ-PAZ-02": {
                "ev_count": 20,
                "charger_count": 2,
                "is_synthetic": True,
                "data_status": "synthetic_demo",
            },
        },
        traffic_inputs={
            zone: {
                "value": 100,
                "metric": "vehicles/day",
                "source_name": "real",
                "is_synthetic": False,
            },
        },
        include_synthetic_inputs=False,
    )

    excluded = result.scenario_provenance["excluded_synthetic_inputs"]
    assert excluded["zone_inputs"][0]["zone_code"] == "PNQ-PAZ-02"
    assert result.input_provenance["zones"]["PNQ-PAZ-01"]["ev_count"]["value"] == 10
    zone_two = next(
        zone for zone in result.response["zones"] if zone["zone_code"] == "PNQ-PAZ-02"
    )
    assert zone_two["ev_count"] is None
    assert zone_two["ev_to_charger_ratio"] is None


# API Response & Schema Contracts

class _ZoneRowsSession:
    def __init__(
        self,
        zone_codes: tuple[str, ...] = CANONICAL_ZONE_IDS,
        *,
        is_synthetic: bool = True,
    ) -> None:
        self.engine = create_engine("sqlite://")
        self.rows = [
            (code, None, f"QA boundary {code}", is_synthetic, {"qa": "fixture"})
            for code in zone_codes
        ]
        self.statements: list[object] = []

    def execute(self, statement: object) -> SimpleNamespace:
        self.statements.append(statement)
        return SimpleNamespace(all=lambda: list(self.rows))

    def get_bind(self) -> Engine:
        return self.engine

    def close(self) -> None:
        self.engine.dispose()


@pytest.fixture
def qa_client() -> Iterator[TestClient]:
    original = app.dependency_overrides.copy()
    try:
        with TestClient(app, raise_server_exceptions=False) as client:
            yield client
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(original)


def _api_zone(run_id: UUID, code: str) -> dict[str, object]:
    return {
        "zone_code": code,
        "data_status": "synthetic",
        "demand_kwh_day": 100.0,
        "supply_kwh_day": 80.0,
        "deficit_kwh_day": 20.0,
        "ev_count": 100,
        "charger_count": 10,
        "ev_to_charger_ratio": 10.0,
        "traffic_throughput": 100.0,
        "traffic_metric": "QA traffic",
        "traffic_source": "QA source",
        "grid_risk": 0.5,
        "grid_risk_metric": "QA grid risk",
        "grid_risk_source": "QA source",
        "gai_components": {
            "energy_deficit_score": 0.5,
            "ev_to_charger_ratio_score": 0.5,
            "traffic_throughput_score": 0.5,
            "grid_risk_score": 0.5,
        },
        "gai_score": 50.0,
        "missing_components": [],
        "calculation_status": "complete",
        "model_version": "qa-engine-v1",
        "source_names": ["QA source"],
        "source_ids": ["QA-SRC"],
        "is_synthetic": True,
        "qa_flags": ["synthetic_demo fixture"],
    }


class _NoDbRealStationProvider(AnalyticsInputProvider):
    def _load_real_station_inputs(
        self,
        engine: Engine,
        dataset: object,
    ) -> tuple[
        tuple[Mapping[str, object], ...],
        tuple[Mapping[str, object], ...],
        tuple[Mapping[str, object], ...],
    ]:
        del engine, dataset
        return (), (), ()


def test_api_post_contract_status_scales_and_synthetic_mapping(
    qa_client: TestClient,
) -> None:
    session = _ZoneRowsSession(("PNQ-PAZ-01",), is_synthetic=True)
    try:
        def get_test_db() -> Iterator[_ZoneRowsSession]:
            yield session

        def persister(
            _engine: Engine, response: object, **_snapshots: object
        ) -> UUID:
            assert hasattr(response, "run_id")
            return UUID(response.run_id)  # type: ignore[attr-defined]

        app.dependency_overrides[get_db] = get_test_db
        app.dependency_overrides[get_analytics_persister] = lambda: persister
        app.dependency_overrides[get_analytics_input_provider] = (
            lambda: AnalyticsInputProvider(_settings())
        )

        response = qa_client.post(
            "/api/v1/analytics/runs",
            json={"include_synthetic": True, "zone_codes": ["PNQ-PAZ-01"]},
        )
        assert response.status_code == 201, response.text
        body = response.json()
        assert len(body["zones"]) == 1
        zone = body["zones"][0]
        assert zone["zone_code"] == "PNQ-PAZ-01"
        assert zone["data_status"] == "synthetic"
        assert zone["is_synthetic"] is True
        qa_flags = zone["qa_flags"] or []
        assert any("synthetic" in str(flag) for flag in qa_flags)
        assert zone["model_version"] == body["model_version"]
        assert zone["gai_score"] == 74.91
        assert 0 <= zone["gai_score"] <= 100
        for value in zone["gai_components"].values():
            if isinstance(value, (int, float)):
                assert 0 <= value <= 1
    finally:
        session.close()


def test_api_post_production_adapter_real_data_mode_zero_fabrication(
    qa_client: TestClient,
) -> None:
    session = _ZoneRowsSession(("PNQ-PAZ-01",), is_synthetic=False)
    try:
        def get_test_db() -> Iterator[_ZoneRowsSession]:
            yield session

        def persister(
            _engine: Engine, response: object, **_snapshots: object
        ) -> UUID:
            assert hasattr(response, "run_id")
            return UUID(response.run_id)  # type: ignore[attr-defined]

        app.dependency_overrides[get_db] = get_test_db
        app.dependency_overrides[get_analytics_persister] = lambda: persister
        app.dependency_overrides[get_analytics_input_provider] = (
            lambda: _NoDbRealStationProvider(_settings())
        )

        response = qa_client.post(
            "/api/v1/analytics/runs",
            json={"include_synthetic": False, "zone_codes": ["PNQ-PAZ-01"]},
        )
        assert response.status_code == 201, response.text
        body = response.json()
        assert len(body["zones"]) == 1
        zone = body["zones"][0]
        assert zone["zone_code"] == "PNQ-PAZ-01"
        assert zone["is_synthetic"] is False
        assert zone["gai_score"] is None
        assert zone["calculation_status"] in {"incomplete", "unavailable"}
        assert zone["missing_components"]
        assert zone["model_version"] == body["model_version"]
    finally:
        session.close()


@pytest.mark.parametrize(
    "params",
    [
        {},
        {"run_id": "not-a-uuid"},
        {"run_id": str(uuid4()), "limit": 0},
        {"run_id": str(uuid4()), "limit": 501},
        {"run_id": str(uuid4()), "offset": -1},
        {"run_id": str(uuid4()), "zone_code": ""},
    ],
)
def test_api_rejects_invalid_or_missing_query_parameters(
    qa_client: TestClient, params: dict[str, object]
) -> None:
    app.dependency_overrides[get_database_engine] = lambda: object()
    response = qa_client.get("/api/v1/zones/metrics", params=params)
    assert 400 <= response.status_code < 500


def test_api_missing_run_returns_404(qa_client: TestClient) -> None:
    app.dependency_overrides[get_database_engine] = lambda: object()
    monkeypatch_target = analytics_endpoint
    original = monkeypatch_target.get_analytics_run
    try:
        monkeypatch_target.get_analytics_run = lambda *_args: None
        response = qa_client.get(f"/api/v1/analytics/runs/{uuid4()}")
        assert response.status_code == 404
    finally:
        monkeypatch_target.get_analytics_run = original


# Missing Inputs & Null Safety

@pytest.mark.parametrize("missing_category", ("E-2W", "E-3W", "E-4W", "E-BUS"))
def test_dropping_one_demand_category_never_sums_partial_rows(
    missing_category: str,
) -> None:
    rows = [
        _demand_row(category)
        for category in ("E-2W", "E-3W", "E-4W", "E-BUS")
        if category != missing_category
    ]
    result = run_analytics(
        run_id=f"qa-missing-{missing_category}",
        demand_rows=rows,
        demand_scenario=_demand_scenario(),
        zone_inputs={
            "PNQ-PAZ-01": {
                "ev_count": 100,
                "charger_count": 10,
                "is_synthetic": False,
                "data_status": "verified",
            }
        },
        traffic_inputs={
            "PNQ-PAZ-01": {
                "value": 100,
                "metric": "vehicles/day",
                "source_name": "QA traffic",
                "is_synthetic": False,
                "data_status": "verified",
            }
        },
        grid_risk_inputs={
            "PNQ-PAZ-01": {
                "value": 0.5,
                "metric": "risk",
                "source_name": "QA grid",
                "is_synthetic": False,
                "data_status": "verified",
            }
        },
    )
    zone = result.response["zones"][0]
    assert zone["demand_kwh_day"] is None
    assert zone["deficit_kwh_day"] is None
    assert zone["gai_score"] is None
    assert zone["calculation_status"] == "incomplete"


def test_missing_power_and_unverified_station_are_excluded_explicitly() -> None:
    stations = [
        _station("QA-MISSING-POWER", total_power_kw=None),
        _station("QA-UNVERIFIED", source_id=None, data_status="unverified_sample_seed"),
    ]
    result = run_analytics(
        run_id="qa-invalid-stations",
        stations=stations,
        stations_pre_assigned=True,
        supply_scenario={"operating_hours_per_day": 10, "utilisation_factor": 0.5},
    )

    reasons = {
        reason
        for station in result.excluded_stations
        for reason in station.get("exclusion_reasons", ())
    }
    assert "missing_or_invalid_power_kw" in reasons
    assert "unverified_sample_seed" in reasons
    assert result.response["zones"][0]["supply_kwh_day"] is None


def test_none_zone_series_records_produce_missing_provenance_no_attribute_error() -> None:
    code = CANONICAL_ZONE_IDS[0]
    result = run_analytics(
        run_id="qa-none-inputs",
        zone_inputs={code: None},
        traffic_inputs={code: None},
        grid_risk_inputs={code: None},
    )
    zone = result.response["zones"][0]
    audit = result.input_provenance["zones"][code]

    assert zone["gai_score"] is None
    assert zone["calculation_status"] == "unavailable"
    assert audit["traffic"]["missing_reason"]
    assert audit["grid_risk"]["missing_reason"]


def test_zone_subset_uses_all_ten_zone_normalization_without_weight_redistribution() -> None:
    zone_inputs = {
        code: {"ev_count": 100 + index, "charger_count": 10}
        for index, code in enumerate(CANONICAL_ZONE_IDS)
    }
    traffic = {
        code: {"value": index * 10, "metric": "vehicles/day", "source_name": "QA"}
        for index, code in enumerate(CANONICAL_ZONE_IDS)
    }
    grid = {
        code: {"value": index / 10, "metric": "risk", "source_name": "QA"}
        for index, code in enumerate(CANONICAL_ZONE_IDS)
    }
    all_zones = run_analytics(
        run_id="qa-all-normalized",
        zone_inputs=zone_inputs,
        traffic_inputs=traffic,
        grid_risk_inputs=grid,
    )
    subset = run_analytics(
        run_id="qa-subset-normalized",
        zone_inputs=zone_inputs,
        traffic_inputs=traffic,
        grid_risk_inputs=grid,
        zone_codes=["PNQ-PAZ-01"],
    )

    assert subset.scenario_provenance["gai"]["normalization_scope"] == list(CANONICAL_ZONE_IDS)
    assert subset.scenario_provenance["gai"]["normalization_applied_before_zone_filter"] is True
    assert (
        subset.response["zones"][0]["gai_components"]
        == all_zones.response["zones"][0]["gai_components"]
    )


# Provenance & Metadata Integrity

def test_provider_keeps_real_and_demo_datasets_isolated_and_marked() -> None:
    provider = AnalyticsInputProvider(_settings())
    real = provider.load("real_data")
    demo = provider.load("illustrative_demo")

    assert real.is_synthetic is False
    assert real.dataset_kind == "real_analytical_inputs"
    assert str(real.path).endswith("pune_real_model_inputs.json")
    assert demo.is_synthetic is True
    assert demo.dataset_kind == "synthetic_demo_only"
    assert str(demo.path).endswith("pune_synthetic_demo_inputs.json")
    assert demo.planning_boundary_provenance["is_synthetic"] is True


def test_real_and_demo_results_preserve_metadata_and_scenario_provenance() -> None:
    provider = AnalyticsInputProvider(_settings())
    real = provider.load("real_data")
    demo = provider.load("illustrative_demo")
    real_result = run_analytics(
        run_id="qa-real-provenance",
        zone_inputs=real.zone_inputs,
        traffic_inputs=real.traffic_inputs,
        grid_risk_inputs=real.grid_risk_inputs,
        include_synthetic_inputs=False,
    )
    demo_result = run_analytics(
        run_id="qa-demo-provenance",
        stations=demo.stations or (),
        demand_rows=demo.demand_rows,
        demand_scenario=demo.demand_scenario,
        zone_inputs=demo.zone_inputs,
        traffic_inputs=demo.traffic_inputs,
        grid_risk_inputs=demo.grid_risk_inputs,
        stations_pre_assigned=True,
        supply_scenario=demo.scenario_assumptions,
        include_synthetic_inputs=True,
    )

    assert all(zone["is_synthetic"] is False for zone in real_result.response["zones"])
    assert all(zone["missing_components"] for zone in real_result.response["zones"])
    assert demo_result.response["model_version"]
    assert demo_result.scenario_provenance["include_synthetic_inputs"] is True
    assert all(zone["source_names"] for zone in demo_result.response["zones"])
    assert all(zone["is_synthetic"] is True for zone in demo_result.response["zones"])


# Persistence & Run-Coupling Edge Cases

class _FakeRunRepository:
    def __init__(self) -> None:
        self.runs: dict[str, dict[str, object]] = {}

    def save(self, run_id: UUID, response: object, include_synthetic: bool) -> UUID:
        self.runs[str(run_id)] = {
            "response": response,
            "include_synthetic": include_synthetic,
        }
        return run_id

    def get(self, run_id: UUID) -> dict[str, object] | None:
        return self.runs.get(str(run_id))


class _PersistenceSession:
    def __init__(self, rows: list[tuple[str, str | None, str, bool, dict[str, object]]]) -> None:
        self.rows = rows
        self.engine = create_engine("sqlite://")

    def execute(self, statement: object) -> SimpleNamespace:
        del statement
        return SimpleNamespace(all=lambda: list(self.rows))

    def get_bind(self) -> Engine:
        return self.engine


def _persistence_engine(context: AnalyticsEngineContext) -> Mapping[str, object]:
    run_id = context.run_id
    zone = context.zones[0]
    metric = _api_zone(run_id, zone.zone_code)
    if context.include_synthetic_inputs:
        metric["gai_score"] = 74.91
        metric["data_status"] = "synthetic"
        metric["is_synthetic"] = True
        metric["calculation_status"] = "complete"
    else:
        metric["demand_kwh_day"] = None
        metric["supply_kwh_day"] = None
        metric["deficit_kwh_day"] = None
        metric["ev_count"] = None
        metric["charger_count"] = None
        metric["ev_to_charger_ratio"] = None
        metric["traffic_throughput"] = None
        metric["traffic_metric"] = None
        metric["traffic_source"] = None
        metric["grid_risk"] = None
        metric["grid_risk_metric"] = None
        metric["grid_risk_source"] = None
        metric["gai_components"] = {
            "energy_deficit_score": None,
            "ev_to_charger_ratio_score": None,
            "traffic_throughput_score": None,
            "grid_risk_score": None,
        }
        metric["gai_score"] = None
        metric["missing_components"] = [
            "energy_deficit",
            "ev_to_charger_ratio",
            "traffic_throughput",
            "grid_risk",
        ]
        metric["calculation_status"] = "unavailable"
        metric["data_status"] = "unknown"
        metric["is_synthetic"] = False
        metric["source_names"] = None
        metric["source_ids"] = None
        metric["qa_flags"] = None
    return {
        "response": {
            "run_id": str(run_id),
            "calculation_status": (
                "complete" if context.include_synthetic_inputs else "unavailable"
            ),
            "model_version": "qa-engine-v1",
            "zones": [metric],
        },
        "excluded_stations": (),
        "scenario_provenance": {"include_synthetic_inputs": context.include_synthetic_inputs},
        "input_provenance": {"fixture": "in-memory"},
    }


def test_persistence_isolated_by_run_and_missing_run_is_none() -> None:
    rows = [("PNQ-PAZ-01", None, "QA zone", False, {})]
    session = _PersistenceSession(rows)
    try:
        repository = _FakeRunRepository()
        fixed_ids = iter((uuid4(), uuid4()))
        first = AnalyticsOrchestrator(
            session,  # type: ignore[arg-type]
            _persistence_engine,
            persister=lambda _engine, response, **snapshots: repository.save(
                UUID(response.run_id),
                response,
                snapshots["scenario_snapshot"]["effective_provenance"]["include_synthetic_inputs"],
            ),
            run_id_factory=lambda: next(fixed_ids),
            require_engine_envelope=True,
        )

        first_response = first.run(
            AnalyticsRunRequest(zone_codes=["PNQ-PAZ-01"], include_synthetic=True),
            scenario_snapshot={"fixture": "synthetic"},
            provenance_snapshot={"fixture": "synthetic"},
            include_synthetic=True,
        )

        second = AnalyticsOrchestrator(
            session,  # type: ignore[arg-type]
            _persistence_engine,
            persister=lambda _engine, response, **snapshots: repository.save(
                UUID(response.run_id),
                response,
                snapshots["scenario_snapshot"]["effective_provenance"]["include_synthetic_inputs"],
            ),
            run_id_factory=lambda: next(fixed_ids),
            require_engine_envelope=True,
        )
        second_response = second.run(
            AnalyticsRunRequest(zone_codes=["PNQ-PAZ-01"], include_synthetic=False),
            scenario_snapshot={"fixture": "real"},
            provenance_snapshot={"fixture": "real"},
            include_synthetic=False,
        )

        first_run = repository.get(UUID(first_response.run_id))
        second_run = repository.get(UUID(second_response.run_id))
        assert first_run is not None and second_run is not None
        assert first_run["include_synthetic"] is True
        assert second_run["include_synthetic"] is False
        assert first_run["response"].zones[0].gai_score == 74.91
        assert first_run["response"].zones[0].data_status == "synthetic"
        assert first_run["response"].zones[0].is_synthetic is True
        assert second_run["response"].zones[0].gai_score is None
        assert second_run["response"].zones[0].data_status == "unknown"
        assert second_run["response"].zones[0].is_synthetic is False
        assert second_run["response"].zones[0].calculation_status == "unavailable"
        assert repository.get(uuid4()) is None
        assert first_response.run_id != second_response.run_id
        assert first_run["response"].run_id == first_response.run_id
        assert second_run["response"].run_id == second_response.run_id
    finally:
        session.engine.dispose()


def test_persistence_request_synthetic_policy_conflicts_with_real_configuration() -> None:
    session = _PersistenceSession(
        [("PNQ-PAZ-01", None, "QA real zone", False, {})]
    )
    try:
        engine_called = False

        def engine(_context: AnalyticsEngineContext) -> Mapping[str, object]:
            nonlocal engine_called
            engine_called = True
            return {}

        orchestrator = AnalyticsOrchestrator(
            session,  # type: ignore[arg-type]
            engine,
            require_engine_envelope=True,
        )

        with pytest.raises(AnalyticsPolicyConflictError):
            orchestrator.run(
                AnalyticsRunRequest(
                    zone_codes=["PNQ-PAZ-01"],
                    include_synthetic=True,
                ),
                scenario_snapshot={"fixture": "real-only"},
                provenance_snapshot={"fixture": "real-only"},
                include_synthetic=False,
            )
        assert engine_called is False
    finally:
        session.engine.dispose()
