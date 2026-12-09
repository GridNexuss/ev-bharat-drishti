from collections.abc import Callable, Mapping
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from app.schemas.analytics import AnalyticsRunRequest, AnalyticsRunResponse
from app.services.analytics_orchestration import (
    AnalyticsEngineContext,
    AnalyticsEngineExecutionError,
    AnalyticsEngineUnavailableError,
    AnalyticsOrchestrator,
    AnalyticsPersistenceFailureError,
    AnalyticsPolicyUnresolvedError,
    InvalidAnalyticsEngineOutputError,
    InvalidAnalyticsZonesError,
)
from sqlalchemy import Engine, create_engine

MODEL_VERSION = "unit-test-engine-only"
ALL_MISSING = [
    "energy_deficit",
    "ev_to_charger_ratio",
    "traffic_throughput",
    "grid_risk",
]


class StubSession:
    def __init__(self, rows: list[tuple[str, bool]], engine: Engine) -> None:
        self.rows = rows
        self.engine = engine
        self.statements: list[object] = []

    def execute(self, statement: object) -> SimpleNamespace:
        self.statements.append(statement)
        return SimpleNamespace(all=lambda: list(self.rows))

    def get_bind(self) -> Engine:
        return self.engine


def _metric(zone_code: str, *, synthetic: bool = False, model_version: str = MODEL_VERSION):
    return {
        "zone_code": zone_code,
        "data_status": "synthetic" if synthetic else "unknown",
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
        "model_version": model_version,
        "source_ids": None,
        "source_names": None,
        "is_synthetic": synthetic,
        "qa_flags": ["synthetic_test_fixture"] if synthetic else None,
    }


def _engine_response(
    context: AnalyticsEngineContext,
    *,
    zone_codes: list[str] | None = None,
    model_version: str = MODEL_VERSION,
    calculation_status: str = "unavailable",
    synthetic_codes: set[str] | None = None,
    per_zone_model_version: Mapping[str, str] | None = None,
) -> dict[str, object]:
    codes = zone_codes or [zone.zone_code for zone in context.zones]
    synthetic = synthetic_codes or set()
    versions = per_zone_model_version or {}
    return {
        "run_id": str(context.run_id),
        "calculation_status": calculation_status,
        "model_version": model_version,
        "zones": [
            _metric(
                code,
                synthetic=code in synthetic,
                model_version=versions.get(code, model_version),
            )
            for code in codes
        ],
    }


@pytest.fixture
def database_engine() -> Engine:
    engine = create_engine("sqlite://")
    yield engine
    engine.dispose()


@pytest.fixture
def rows() -> list[tuple[str, bool]]:
    # Synthetic zone metadata here is a unit-test fixture, not pilot data.
    return [
        ("PNQ-PAZ-03", True),
        ("PNQ-PAZ-02", False),
        ("PNQ-PAZ-01", False),
    ]


def _make_orchestrator(
    rows: list[tuple[str, bool]],
    database_engine: Engine,
    engine: Callable[[AnalyticsEngineContext], object] | None,
    *,
    persisted: list[dict[str, object]] | None = None,
    persister: Callable[..., UUID] | None = None,
    run_id_factory: Callable[[], UUID] = uuid4,
) -> AnalyticsOrchestrator:
    captured = persisted if persisted is not None else []

    def save(
        db_engine: Engine,
        response: AnalyticsRunResponse,
        **snapshots: object,
    ) -> UUID:
        captured.append(
            {"engine": db_engine, "response": response, "snapshots": snapshots}
        )
        return UUID(response.run_id)

    return AnalyticsOrchestrator(
        StubSession(rows, database_engine),  # type: ignore[arg-type]
        engine,  # type: ignore[arg-type]
        persister=persister or save,
        run_id_factory=run_id_factory,
    )


def _snapshots() -> tuple[dict[str, object], dict[str, object]]:
    return (
        {"explicitly_resolved": True, "scenario_value": None},
        {"fixture_label": "synthetic_test_fixture", "sources": []},
    )


def test_all_zone_selection_excludes_synthetic_and_orders_results(
    rows: list[tuple[str, bool]], database_engine: Engine
) -> None:
    persisted: list[dict[str, object]] = []
    engine_calls: list[AnalyticsEngineContext] = []

    def engine(context: AnalyticsEngineContext) -> Mapping[str, object]:
        engine_calls.append(context)
        return _engine_response(context, zone_codes=["PNQ-PAZ-02", "PNQ-PAZ-01"])

    orchestrator = _make_orchestrator(rows, database_engine, engine, persisted=persisted)
    scenario, provenance = _snapshots()
    response = orchestrator.run(
        AnalyticsRunRequest(include_synthetic=False),
        scenario_snapshot=scenario,
        provenance_snapshot=provenance,
    )

    assert [zone.zone_code for zone in engine_calls[0].zones] == [
        "PNQ-PAZ-01",
        "PNQ-PAZ-02",
    ]
    assert [zone.zone_code for zone in response.zones] == [
        "PNQ-PAZ-01",
        "PNQ-PAZ-02",
    ]
    assert len(persisted) == 1


def test_explicit_zone_selection_is_validated_and_canonicalized(
    rows: list[tuple[str, bool]], database_engine: Engine
) -> None:
    captured_contexts: list[AnalyticsEngineContext] = []

    def engine(context: AnalyticsEngineContext) -> Mapping[str, object]:
        captured_contexts.append(context)
        return _engine_response(context, zone_codes=["PNQ-PAZ-02", "PNQ-PAZ-01"])

    orchestrator = _make_orchestrator(rows, database_engine, engine)
    scenario, provenance = _snapshots()
    response = orchestrator.run(
        AnalyticsRunRequest(
            zone_codes=["PNQ-PAZ-02", "PNQ-PAZ-01"], include_synthetic=True
        ),
        scenario_snapshot=scenario,
        provenance_snapshot=provenance,
    )
    assert [zone.zone_code for zone in captured_contexts[0].zones] == [
        "PNQ-PAZ-01",
        "PNQ-PAZ-02",
    ]
    assert [zone.zone_code for zone in response.zones] == [
        "PNQ-PAZ-01",
        "PNQ-PAZ-02",
    ]


def test_explicit_include_policy_allows_synthetic_zone_and_result_provenance(
    rows: list[tuple[str, bool]], database_engine: Engine
) -> None:
    def engine(context: AnalyticsEngineContext) -> Mapping[str, object]:
        return _engine_response(
            context,
            synthetic_codes={"PNQ-PAZ-03"},
        )

    scenario, provenance = _snapshots()
    response = _make_orchestrator(rows, database_engine, engine).run(
        AnalyticsRunRequest(zone_codes=["PNQ-PAZ-03"], include_synthetic=True),
        scenario_snapshot=scenario,
        provenance_snapshot=provenance,
    )
    assert response.zones[0].zone_code == "PNQ-PAZ-03"
    assert response.zones[0].is_synthetic is True


@pytest.mark.parametrize(
    "request_data",
    [
        {"zone_codes": ["PNQ-PAZ-99"], "include_synthetic": False},
        {"zone_codes": ["PNQ-PAZ-01", "PNQ-PAZ-01"], "include_synthetic": False},
    ],
)
def test_unknown_and_duplicate_zone_codes_are_rejected(
    rows: list[tuple[str, bool]],
    database_engine: Engine,
    request_data: dict[str, object],
) -> None:
    called = False

    def engine(context: AnalyticsEngineContext) -> Mapping[str, object]:
        nonlocal called
        called = True
        return _engine_response(context)

    orchestrator = _make_orchestrator(rows, database_engine, engine)
    scenario, provenance = _snapshots()
    with pytest.raises(InvalidAnalyticsZonesError):
        orchestrator.run(
            request_data,
            scenario_snapshot=scenario,
            provenance_snapshot=provenance,
        )
    assert called is False


def test_missing_engine_fails_before_zone_query(
    rows: list[tuple[str, bool]], database_engine: Engine
) -> None:
    orchestrator = _make_orchestrator(rows, database_engine, None)
    scenario, provenance = _snapshots()
    with pytest.raises(AnalyticsEngineUnavailableError):
        orchestrator.run(
            AnalyticsRunRequest(include_synthetic=False),
            scenario_snapshot=scenario,
            provenance_snapshot=provenance,
        )


def test_run_ids_are_unique_and_snapshots_and_null_metrics_are_preserved(
    rows: list[tuple[str, bool]], database_engine: Engine
) -> None:
    persisted: list[dict[str, object]] = []

    def engine(context: AnalyticsEngineContext) -> Mapping[str, object]:
        return _engine_response(context)

    orchestrator = _make_orchestrator(rows, database_engine, engine, persisted=persisted)
    scenario, provenance = _snapshots()
    request = AnalyticsRunRequest(zone_codes=["PNQ-PAZ-01"], include_synthetic=False)
    first = orchestrator.run(
        request,
        scenario_snapshot=scenario,
        provenance_snapshot=provenance,
    )
    second = orchestrator.run(
        request,
        scenario_snapshot=scenario,
        provenance_snapshot=provenance,
    )

    assert UUID(first.run_id) != UUID(second.run_id)
    assert first.zones[0].demand_kwh_day is None
    assert first.zones[0].gai_score is None
    assert first.zones[0].source_ids is None
    assert persisted[0]["snapshots"] == {
        "request_snapshot": request,
        "scenario_snapshot": scenario,
        "provenance_snapshot": provenance,
    }


@pytest.mark.parametrize(
    "zone_codes",
    [
        ["PNQ-PAZ-01"],
        ["PNQ-PAZ-01", "PNQ-PAZ-01"],
        ["PNQ-PAZ-01", "PNQ-PAZ-99"],
    ],
    ids=["missing", "duplicate", "unexpected"],
)
def test_missing_duplicate_and_unexpected_engine_zones_are_rejected(
    rows: list[tuple[str, bool]],
    database_engine: Engine,
    zone_codes: list[str],
) -> None:
    persisted: list[dict[str, object]] = []

    def engine(context: AnalyticsEngineContext) -> Mapping[str, object]:
        return _engine_response(context, zone_codes=zone_codes)

    orchestrator = _make_orchestrator(
        rows, database_engine, engine, persisted=persisted
    )
    scenario, provenance = _snapshots()
    with pytest.raises(InvalidAnalyticsEngineOutputError):
        orchestrator.run(
            AnalyticsRunRequest(zone_codes=["PNQ-PAZ-01", "PNQ-PAZ-02"], include_synthetic=False),
            scenario_snapshot=scenario,
            provenance_snapshot=provenance,
        )
    assert persisted == []


def test_model_version_and_aggregate_status_must_be_consistent(
    rows: list[tuple[str, bool]], database_engine: Engine
) -> None:
    scenario, provenance = _snapshots()

    def model_mismatch(context: AnalyticsEngineContext) -> Mapping[str, object]:
        return _engine_response(
            context,
            per_zone_model_version={"PNQ-PAZ-01": "other-test-version"},
        )

    with pytest.raises(InvalidAnalyticsEngineOutputError):
        _make_orchestrator(rows, database_engine, model_mismatch).run(
            AnalyticsRunRequest(zone_codes=["PNQ-PAZ-01"], include_synthetic=False),
            scenario_snapshot=scenario,
            provenance_snapshot=provenance,
        )

    def aggregate_mismatch(context: AnalyticsEngineContext) -> Mapping[str, object]:
        return _engine_response(context, calculation_status="complete")

    with pytest.raises(InvalidAnalyticsEngineOutputError):
        _make_orchestrator(rows, database_engine, aggregate_mismatch).run(
            AnalyticsRunRequest(zone_codes=["PNQ-PAZ-01"], include_synthetic=False),
            scenario_snapshot=scenario,
            provenance_snapshot=provenance,
        )


def test_unresolved_scenario_and_synthetic_policy_fail_closed(
    rows: list[tuple[str, bool]], database_engine: Engine
) -> None:
    orchestrator = _make_orchestrator(
        rows, database_engine, lambda context: _engine_response(context)
    )
    _, provenance = _snapshots()
    with pytest.raises(AnalyticsPolicyUnresolvedError, match="Scenario"):
        orchestrator.run(
            AnalyticsRunRequest(),
            scenario_snapshot=None,
            provenance_snapshot=provenance,
            include_synthetic=False,
        )
    scenario, _ = _snapshots()
    with pytest.raises(AnalyticsPolicyUnresolvedError, match="policy"):
        orchestrator.run(
            AnalyticsRunRequest(),
            scenario_snapshot=scenario,
            provenance_snapshot=provenance,
        )
    with pytest.raises(AnalyticsPolicyUnresolvedError, match="true or false"):
        orchestrator.run(
            {"include_synthetic": 1},
            scenario_snapshot=scenario,
            provenance_snapshot=provenance,
        )


@pytest.mark.parametrize("synthetic_value", [True, None])
def test_exclusion_policy_rejects_synthetic_or_unknown_result_provenance(
    rows: list[tuple[str, bool]],
    database_engine: Engine,
    synthetic_value: bool | None,
) -> None:
    persisted: list[dict[str, object]] = []

    def engine(context: AnalyticsEngineContext) -> Mapping[str, object]:
        output = _engine_response(context)
        zones = output["zones"]
        assert isinstance(zones, list)
        zones[0]["is_synthetic"] = synthetic_value
        return output

    scenario, provenance = _snapshots()
    with pytest.raises(InvalidAnalyticsEngineOutputError):
        _make_orchestrator(
            rows, database_engine, engine, persisted=persisted
        ).run(
            AnalyticsRunRequest(zone_codes=["PNQ-PAZ-01"], include_synthetic=False),
            scenario_snapshot=scenario,
            provenance_snapshot=provenance,
        )
    assert persisted == []


def test_engine_failure_prevents_persistence(
    rows: list[tuple[str, bool]], database_engine: Engine
) -> None:
    persisted: list[dict[str, object]] = []

    def engine(_context: AnalyticsEngineContext) -> Mapping[str, object]:
        raise RuntimeError("test-only engine exception")

    scenario, provenance = _snapshots()
    with pytest.raises(AnalyticsEngineExecutionError):
        _make_orchestrator(
            rows, database_engine, engine, persisted=persisted
        ).run(
            AnalyticsRunRequest(zone_codes=["PNQ-PAZ-01"], include_synthetic=False),
            scenario_snapshot=scenario,
            provenance_snapshot=provenance,
        )
    assert persisted == []


def test_persistence_failure_is_typed_and_not_reported_as_success(
    rows: list[tuple[str, bool]], database_engine: Engine
) -> None:
    def engine(context: AnalyticsEngineContext) -> Mapping[str, object]:
        return _engine_response(context)

    def fail_persistence(*_args: object, **_kwargs: object) -> UUID:
        raise RuntimeError("test-only persistence error")

    scenario, provenance = _snapshots()
    with pytest.raises(AnalyticsPersistenceFailureError):
        _make_orchestrator(
            rows,
            database_engine,
            engine,
            persister=fail_persistence,
        ).run(
            AnalyticsRunRequest(zone_codes=["PNQ-PAZ-01"], include_synthetic=False),
            scenario_snapshot=scenario,
            provenance_snapshot=provenance,
        )
