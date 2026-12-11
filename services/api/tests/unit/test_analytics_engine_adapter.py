"""Production engine adapter contract and fixture-baseline tests."""

from __future__ import annotations

import json
from collections.abc import Mapping
from dataclasses import replace
from types import SimpleNamespace
from uuid import UUID, uuid4

import app.services.analytics_engine_adapter as adapter_module
import pytest
from app.core.config import REPOSITORY_ROOT, Settings
from app.schemas.analytics import AnalyticsRunRequest
from app.services.analytics_engine_adapter import (
    AnalyticsEngineAdapterError,
    production_analytics_engine,
)
from app.services.analytics_input_provider import (
    AnalyticsInputProvider,
    AnalyticsInputSnapshot,
)
from app.services.analytics_orchestration import (
    AnalyticsEngineContext,
    AnalyticsOrchestrator,
    AnalyticsZoneSelection,
    PlanningBoundaryProvenance,
)
from sqlalchemy import Engine, create_engine

from services.etl.mapping.zone_adapter import CANONICAL_ZONE_IDS

_DEMO_GAI_BASELINE = {
    "PNQ-PAZ-01": 74.91,
    "PNQ-PAZ-02": 42.50,
    "PNQ-PAZ-03": 71.65,
    "PNQ-PAZ-04": 73.78,
    "PNQ-PAZ-05": 52.28,
    "PNQ-PAZ-06": 57.28,
    "PNQ-PAZ-07": 63.23,
    "PNQ-PAZ-08": 76.01,
    "PNQ-PAZ-09": 53.53,
    "PNQ-PAZ-10": 16.87,
}


@pytest.fixture
def provider() -> AnalyticsInputProvider:
    settings = Settings(
        _env_file=None,
        database_url="postgresql://test-only:test-only@127.0.0.1/test-only",
        analytics_real_input_file=(
            REPOSITORY_ROOT / "data/model_inputs/pune_real_model_inputs.json"
        ),
        analytics_demo_input_file=(
            REPOSITORY_ROOT / "data/model_inputs/pune_synthetic_demo_inputs.json"
        ),
    )
    return AnalyticsInputProvider(settings)


def _snapshot(
    provider: AnalyticsInputProvider,
    *,
    include_synthetic: bool,
    selected_zone_codes: tuple[str, ...] = CANONICAL_ZONE_IDS,
    candidates: tuple[Mapping[str, object], ...] = (),
    eligible: tuple[Mapping[str, object], ...] = (),
    excluded: tuple[Mapping[str, object], ...] = (),
) -> AnalyticsInputSnapshot:
    kind = "illustrative_demo" if include_synthetic else "real_data"
    dataset = provider.load(kind)
    if include_synthetic:
        candidates = tuple(dataset.stations or ())
        eligible = candidates
    return AnalyticsInputSnapshot(
        dataset=dataset,
        selected_zone_codes=selected_zone_codes,
        candidate_station_inputs=candidates,
        station_inputs=eligible,
        excluded_station_inputs=excluded,
        include_synthetic_inputs=include_synthetic,
    )


def _context(
    snapshot: AnalyticsInputSnapshot,
    *,
    selected_zone_codes: tuple[str, ...] | None = None,
) -> AnalyticsEngineContext:
    selected = selected_zone_codes or snapshot.selected_zone_codes
    boundary = snapshot.dataset.planning_boundary_provenance
    zones = tuple(
        AnalyticsZoneSelection(
            zone_code=zone_code,
            boundary_provenance=PlanningBoundaryProvenance(
                source_id=None,
                source_name=str(boundary["source_name"]),
                is_synthetic=True,
                properties={"provenance_scope": "planning_boundary"},
            ),
        )
        for zone_code in selected
    )
    scenario = (
        snapshot.dataset.scenario_assumptions
        if snapshot.dataset.scenario_assumptions is not None
        else {
            "availability": "unavailable",
            "data_status": "missing",
            "unavailable_inputs": [
                "operating_hours_per_day",
                "utilisation_factor",
            ],
            "reason": "Real scenario assumptions are not present in this fixture.",
        }
    )
    return AnalyticsEngineContext(
        run_id=uuid4(),
        request=AnalyticsRunRequest(
            zone_codes=list(selected),
            include_synthetic=snapshot.include_synthetic_inputs,
        ),
        zones=zones,
        scenario_snapshot=scenario,
        provenance_snapshot={"caller": "adapter_unit_test"},
        include_synthetic_inputs=snapshot.include_synthetic_inputs,
        input_snapshot=snapshot,
    )


def test_demo_adapter_matches_all_ten_merged_validation_scores(
    provider: AnalyticsInputProvider,
) -> None:
    snapshot = _snapshot(provider, include_synthetic=True)
    result = production_analytics_engine(_context(snapshot))

    scores = {
        str(zone.get("zone_code") or zone.get("zone_id")): zone["gai_score"]
        for zone in result.response["zones"]
    }
    assert scores == pytest.approx(_DEMO_GAI_BASELINE)
    assert len(snapshot.station_inputs) == 111
    assert len(snapshot.dataset.demand_rows) == 40
    assert len(scores) == 10
    assert result.response["calculation_status"] == "complete"
    assert all(zone["is_synthetic"] is True for zone in result.response["zones"])
    assert all(
        "synthetic_demo_inputs_included" in zone["qa_flags"]
        for zone in result.response["zones"]
    )
    assert result.scenario_provenance["include_synthetic_inputs"] is True
    provider_provenance = result.input_provenance["provider"]
    assert provider_provenance["dataset"]["planning_boundary_provenance"][
        "data_status"
    ] == "synthetic_pilot_boundary"
    assert provider_provenance["dataset"]["source_provenance"] == {}


def test_single_zone_output_keeps_full_pilot_normalization(
    provider: AnalyticsInputProvider,
) -> None:
    full_snapshot = _snapshot(provider, include_synthetic=True)
    all_result = production_analytics_engine(_context(full_snapshot))

    one_zone_snapshot = _snapshot(
        provider,
        include_synthetic=True,
        selected_zone_codes=("PNQ-PAZ-01",),
    )
    one_result = production_analytics_engine(
        _context(one_zone_snapshot, selected_zone_codes=("PNQ-PAZ-01",))
    )
    assert len(one_result.response["zones"]) == 1
    all_score = next(
        zone["gai_score"]
        for zone in all_result.response["zones"]
        if zone.get("zone_code") == "PNQ-PAZ-01"
    )
    assert one_result.response["zones"][0]["gai_score"] == all_score == 74.91
    assert one_result.scenario_provenance["analytical_scope_zone_codes"] == list(
        CANONICAL_ZONE_IDS
    )


def test_real_mode_keeps_unavailable_measurements_null_without_rankings(
    provider: AnalyticsInputProvider,
) -> None:
    snapshot = _snapshot(provider, include_synthetic=False)
    result = production_analytics_engine(_context(snapshot))

    assert len(result.response["zones"]) == 10
    assert result.response["calculation_status"] == "unavailable"
    for zone in result.response["zones"]:
        assert zone["demand_kwh_day"] is None
        assert zone["supply_kwh_day"] is None
        assert zone["deficit_kwh_day"] is None
        assert zone["traffic_throughput"] is None
        assert zone["grid_risk"] is None
        assert zone["gai_score"] is None
        assert zone["calculation_status"] == "unavailable"
        assert zone["is_synthetic"] is False


def test_real_station_population_and_exclusions_are_auditable(
    provider: AnalyticsInputProvider,
) -> None:
    candidates = (
        {
            "source_record_id": "OSM-TEST-ELIGIBLE",
            "source_id": "SRC-TEST-REAL",
            "zone_code": "PNQ-PAZ-01",
            "qa_status": "passed",
            "reported_status": "operational",
            "access_classification": "OPEN",
            "station_accessibility": "yes",
            "total_power_kw": 10,
            "is_synthetic": False,
            "zone_assignment_status": "assigned",
            "candidate_zone_ids": ["PNQ-PAZ-01"],
        },
        {
            "source_record_id": "OSM-TEST-NO-POWER",
            "source_id": "SRC-TEST-REAL",
            "zone_code": "PNQ-PAZ-01",
            "qa_status": "passed",
            "reported_status": "operational",
            "access_classification": "OPEN",
            "station_accessibility": "yes",
            "total_power_kw": None,
            "is_synthetic": False,
            "zone_assignment_status": "assigned",
            "candidate_zone_ids": ["PNQ-PAZ-01"],
        },
    )
    excluded = (
        {
            **candidates[1],
            "reason": "multiple_exclusion_reasons",
            "exclusion_reasons": ["missing_power", "station_not_operational"],
        },
    )
    snapshot = _snapshot(
        provider,
        include_synthetic=False,
        candidates=candidates,
        eligible=(candidates[0],),
        excluded=excluded,
    )
    context = _context(snapshot)
    context = replace(
        context,
        scenario_snapshot={
            "operating_hours_per_day": 10,
            "utilisation_factor": 0.5,
        },
    )
    result = production_analytics_engine(context)

    population = result.input_provenance["provider"]["station_population"]
    assert population["configured_source_candidate_count"] == 2
    assert population["eligible_station_count"] == 1
    assert population["excluded_station_count"] == 1
    assert population["configured_source_excluded_count"] == 1
    assert population["nonconfigured_source_excluded_count"] == 0
    assert population["candidate_supply_accounting_complete"] is True
    assert population["candidate_supply_accounting_scope"] == (
        "identity_reconciliation_only"
    )
    assert result.excluded_stations[0]["source_record_id"] == "OSM-TEST-NO-POWER"
    assert {
        "missing_power",
        "station_not_operational",
    }.issubset(set(result.excluded_stations[0]["exclusion_reasons"]))
    assert result.excluded_stations[0]["zone_assignment_status"] == "assigned"
    assert result.excluded_stations[0]["candidate_zone_ids"] == ["PNQ-PAZ-01"]
    supply_summary = result.scenario_provenance["supply"]["zone_input_summary"][
        "PNQ-PAZ-01"
    ]
    assert supply_summary["eligible_station_count"] == 1
    assert supply_summary["excluded_station_count"] == 1
    assert supply_summary["supply_completeness"] == "partial"
    first_zone = next(
        zone
        for zone in result.response["zones"]
        if zone["zone_code"] == "PNQ-PAZ-01"
    )
    assert first_zone["supply_kwh_day"] == 50
    assert first_zone["deficit_kwh_day"] is None
    assert first_zone["gai_score"] is None
    assert "partial_supply_evidence" in first_zone["qa_flags"]


@pytest.mark.parametrize(
    ("include_synthetic", "override"),
    [
        (False, "demo"),
        (True, "real"),
    ],
)
def test_adapter_rejects_snapshot_from_other_mode(
    provider: AnalyticsInputProvider,
    include_synthetic: bool,
    override: str,
) -> None:
    snapshot = _snapshot(provider, include_synthetic=(override == "demo"))
    invalid_context = _context(snapshot)
    object.__setattr__(invalid_context, "include_synthetic_inputs", include_synthetic)

    with pytest.raises(AnalyticsEngineAdapterError):
        production_analytics_engine(invalid_context)


def test_result_envelope_is_orchestrator_compatible_and_json_serializable(
    provider: AnalyticsInputProvider,
) -> None:
    snapshot = _snapshot(provider, include_synthetic=True)
    context = _context(snapshot)
    result = production_analytics_engine(context)

    normalized = AnalyticsOrchestrator._normalize_engine_result(
        result, require_envelope=True
    )
    response = AnalyticsOrchestrator._validate_engine_response(
        normalized.response,
        run_id=context.run_id,
        zones=context.zones,
        include_synthetic_inputs=True,
    )
    assert len(response.zones) == 10
    json.dumps(
        {
            "response": response.model_dump(mode="json"),
            "scenario": result.scenario_provenance,
            "input": result.input_provenance,
            "excluded": result.excluded_stations,
        },
        allow_nan=False,
    )


def test_adapter_executes_through_orchestration_envelope_and_persistence(
    provider: AnalyticsInputProvider,
) -> None:
    snapshot = _snapshot(provider, include_synthetic=True)
    engine = create_engine("sqlite://")
    rows = [
        (
            zone_code,
            "TEST-BOUNDARY",
            "Synthetic test boundary",
            True,
            {"synthetic_fixture": True},
        )
        for zone_code in CANONICAL_ZONE_IDS
    ]

    class SessionStub:
        def execute(self, statement: object) -> SimpleNamespace:
            return SimpleNamespace(all=lambda: rows)

        def get_bind(self) -> Engine:
            return engine

    persisted: list[dict[str, object]] = []

    run_id = uuid4()

    def persister(
        database_engine: Engine,
        response: object,
        **snapshots: object,
    ):
        persisted.append({"database_engine": database_engine, **snapshots})
        return UUID(response.run_id)  # type: ignore[attr-defined]

    orchestrator = AnalyticsOrchestrator(
        SessionStub(),  # type: ignore[arg-type]
        production_analytics_engine,
        persister=persister,
        run_id_factory=lambda: run_id,
        require_engine_envelope=True,
    )
    try:
        response = orchestrator.run(
            AnalyticsRunRequest(include_synthetic=True),
            scenario_snapshot=snapshot.dataset.scenario_assumptions,
            provenance_snapshot={"caller": "adapter_unit_test"},
            include_synthetic=True,
            input_snapshot=snapshot,
        )
    finally:
        engine.dispose()

    assert response.run_id == str(run_id)
    assert len(response.zones) == 10
    assert len(persisted) == 1
    assert persisted[0]["database_engine"] is engine
    provenance = persisted[0]["provenance_snapshot"]
    assert provenance["engine_provenance"]["excluded_stations"] == []


def test_adapter_rejects_inconsistent_output_zone_selection(
    provider: AnalyticsInputProvider,
) -> None:
    snapshot = _snapshot(provider, include_synthetic=True)
    context = _context(snapshot, selected_zone_codes=("PNQ-PAZ-01",))
    with pytest.raises(AnalyticsEngineAdapterError):
        production_analytics_engine(context)


def test_adapter_rejects_request_and_context_zone_selection_mismatch(
    provider: AnalyticsInputProvider,
) -> None:
    snapshot = _snapshot(provider, include_synthetic=True)
    context = _context(snapshot)
    context.request.zone_codes = ["PNQ-PAZ-01"]

    with pytest.raises(AnalyticsEngineAdapterError):
        production_analytics_engine(context)


def test_adapter_rejects_request_and_context_synthetic_policy_mismatch(
    provider: AnalyticsInputProvider,
) -> None:
    snapshot = _snapshot(provider, include_synthetic=False)
    context = _context(snapshot)
    context.request.include_synthetic = True

    with pytest.raises(AnalyticsEngineAdapterError):
        production_analytics_engine(context)


def test_adapter_rejects_contradictory_demo_input_provenance(
    provider: AnalyticsInputProvider,
) -> None:
    snapshot = _snapshot(provider, include_synthetic=True)
    first_zone = snapshot.dataset.zone_inputs["PNQ-PAZ-01"]
    assert isinstance(first_zone, dict)
    first_zone["data_status"] = "provisional"

    with pytest.raises(AnalyticsEngineAdapterError):
        production_analytics_engine(_context(snapshot))


def test_duplicate_engine_exclusions_merge_reasons_and_keep_provider_record(
    provider: AnalyticsInputProvider,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    station = {
        "source_record_id": "OSM-TEST-DUPLICATE",
        "source_id": "SRC-TEST-REAL",
        "source_name": "Test OSM source",
        "source_url": "https://example.invalid/station",
        "zone_code": "PNQ-PAZ-01",
        "zone_assignment_status": "assigned",
        "candidate_zone_ids": ["PNQ-PAZ-01"],
        "data_status": "verified",
        "is_synthetic": False,
        "reason": "multiple_exclusion_reasons",
        "exclusion_reasons": ["missing_or_invalid_power_kw"],
    }
    snapshot = _snapshot(
        provider,
        include_synthetic=False,
        candidates=(station,),
        excluded=(station,),
    )

    def duplicate_engine_result(**kwargs):
        return adapter_module.AnalyticsEngineResult.build(
            response={
                "run_id": kwargs["run_id"],
                "calculation_status": "unavailable",
                "model_version": "adapter-test-v1",
                "zones": [],
            },
            excluded_stations=(
                {
                    "source_record_id": "OSM-TEST-DUPLICATE",
                    "station_id": "OSM-TEST-DUPLICATE",
                    "reason": "station_not_operational",
                },
            ),
            scenario_provenance={"include_synthetic_inputs": False},
            input_provenance={},
        )

    monkeypatch.setattr(adapter_module, "run_analytics", duplicate_engine_result)
    result = production_analytics_engine(_context(snapshot))

    assert len(result.excluded_stations) == 1
    merged = result.excluded_stations[0]
    assert merged["source_record_id"] == "OSM-TEST-DUPLICATE"
    assert merged["station_id"] == "OSM-TEST-DUPLICATE"
    assert merged["source_url"] == "https://example.invalid/station"
    assert merged["zone_assignment_status"] == "assigned"
    assert merged["candidate_zone_ids"] == ["PNQ-PAZ-01"]
    assert merged["reason"] == "multiple_exclusion_reasons"
    assert merged["exclusion_reasons"] == [
        "missing_or_invalid_power_kw",
        "station_not_operational",
    ]
