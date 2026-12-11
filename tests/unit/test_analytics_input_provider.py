"""Validation of the canonical real and explicitly synthetic model-input files."""

from __future__ import annotations

import json
from datetime import date, datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest
from app.core.config import REPOSITORY_ROOT, Settings
from app.services import analytics_input_provider as input_provider
from app.services.analytics_input_provider import (
    AnalyticsInputProvider,
    AnalyticsInputProviderError,
    AnalyticsInputSelectionError,
    AnalyticsInputUnavailableError,
)
from sqlalchemy import create_engine

from services.analytics.engine import run_analytics
from services.etl.mapping.zone_adapter import CANONICAL_ZONE_IDS


def _settings(
    *, real_file: Path | None = None, demo_file: Path | None = None
) -> Settings:
    return Settings(
        _env_file=None,
        database_url="postgresql://test-only:test-only@127.0.0.1/test-only",
        analytics_real_input_file=real_file,
        analytics_demo_input_file=demo_file,
    )


def _real_document() -> dict[str, Any]:
    return {
        "dataset_kind": "real_analytical_inputs",
        "data_status": "partial_with_missing_real_series",
        "is_synthetic": False,
        "pilot_geography": "Pune (test fixture)",
        "crs": "EPSG:4326",
        "sources": {
            "stations": {
                "source_id": "SRC-TEST-REAL",
                "source_name": "Test source catalog entry",
                "is_synthetic": False,
                "record_count": 0,
                "source_record_ids": [],
                "total_power_kw_populated_count": 0,
                "operational_status_known_count": 0,
            },
            "planning_zones": {
                "source_name": "GridNexus Pilot Zone Fixture (WGS84)",
                "data_status": "synthetic_pilot_boundary",
                "is_synthetic": True,
                "zone_codes": list(CANONICAL_ZONE_IDS),
            },
        },
        "unavailable_real_datasets": {
            "test_unavailable_series": {
                "value": None,
                "data_status": "missing",
                "missing_reason": "Test-only unavailable real series.",
            }
        },
        "zone_inputs": {
            zone: {
                "zone_code": zone,
                "ev_count": None,
                "charger_count": None,
                "data_status": "missing",
                "is_synthetic": False,
                "missing_reason": "No real value in test fixture.",
            }
            for zone in CANONICAL_ZONE_IDS
        },
        "demand_rows": [],
    }


def _demo_document(
    *,
    demand_rows: list[dict[str, Any]] | None = None,
    stations: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    return {
        "dataset_kind": "synthetic_demo_only",
        "data_status": "synthetic_demo",
        "is_synthetic": True,
        "disclaimer": "Test-only synthetic fixture; not an analytical result.",
        "pilot_geography": "Pune (test fixture)",
        "crs": "EPSG:4326",
        "planning_zones_provenance": {
            "source_name": "GridNexus Pilot Zone Fixture (WGS84)",
            "data_status": "synthetic_pilot_boundary",
            "is_synthetic": True,
            "zone_codes": list(CANONICAL_ZONE_IDS),
        },
        "scenario_assumptions": {
            "operating_hours_per_day": 12.0,
            "utilisation_factor": 0.0,
            "parameter_status": "synthetic_demo_provisional",
        },
        "zone_inputs": {
            zone: {
                "zone_code": zone,
                "ev_count": 0,
                "charger_count": 0,
                "installed_power_kw": 0.0,
                "data_status": "synthetic_demo",
                "is_synthetic": True,
            }
            for zone in CANONICAL_ZONE_IDS
        },
        "traffic_inputs": {
            zone: {
                "zone_code": zone,
                "value": 0.0,
                "metric": "test_only_traffic_measure",
                "source_name": "Test-only synthetic traffic fixture",
                "data_status": "synthetic_demo",
                "is_synthetic": True,
            }
            for zone in CANONICAL_ZONE_IDS
        },
        "grid_risk_inputs": {
            zone: {
                "zone_code": zone,
                "value": 0.0,
                "metric": "test_only_normalized_grid_risk",
                "source_name": "Test-only synthetic grid fixture",
                "data_status": "synthetic_demo",
                "is_synthetic": True,
            }
            for zone in CANONICAL_ZONE_IDS
        },
        "demand_rows": demand_rows or [],
        "stations": stations or [],
    }


def _demand_row(
    zone: str = "PNQ-PAZ-01", *, vehicle_type: str = "E-2W", **updates: Any
) -> dict[str, Any]:
    return {
        "zone_code": zone,
        "zone_name": "Test zone",
        "vehicle_type": vehicle_type,
        "vehicle_count": 0,
        "vmt_km_day": 28.0,
        "energy_kwh_km": 0.035,
        "public_share": 0.0,
        "data_status": "synthetic_demo",
        "is_synthetic": True,
        **updates,
    }


def _real_demand_row(**updates: Any) -> dict[str, Any]:
    return {
        "zone_code": "PNQ-PAZ-01",
        "zone_name": "Test zone",
        "vehicle_type": "E-2W",
        "vehicle_count": 1,
        "vmt_km_day": 28.0,
        "energy_kwh_km": 0.035,
        "public_share": 0.12,
        "data_status": "verified",
        "is_synthetic": False,
        "source_name": "Test-only declared real source",
        **updates,
    }


def _real_zone_series(value_record: dict[str, Any]) -> dict[str, Any]:
    return {
        zone: (
            value_record
            if zone == "PNQ-PAZ-01"
            else {
                "zone_code": zone,
                "value": None,
                "data_status": "missing",
                "is_synthetic": False,
                "missing_reason": "No real value in test fixture.",
            }
        )
        for zone in CANONICAL_ZONE_IDS
    }


def _write_json(path: Path, payload: object) -> Path:
    path.write_text(json.dumps(payload, allow_nan=False), encoding="utf-8")
    return path


def test_settings_resolve_relative_input_paths_from_repository_root(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.chdir(tmp_path)
    settings = _settings(real_file=Path("data/inputs/real.json"))
    assert settings.analytics_real_input_file == (
        REPOSITORY_ROOT / "data" / "inputs" / "real.json"
    ).resolve()
    assert settings.analytics_demo_input_file is None


def test_settings_read_separate_optional_paths_from_environment(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    real_file, demo_file = tmp_path / "real.json", tmp_path / "demo.json"
    monkeypatch.setenv("ANALYTICS_REAL_INPUT_FILE", str(real_file))
    monkeypatch.setenv("ANALYTICS_DEMO_INPUT_FILE", str(demo_file))
    settings = Settings(
        _env_file=None,
        database_url="postgresql://test-only:test-only@127.0.0.1/test-only",
    )
    assert settings.analytics_real_input_file == real_file.resolve()
    assert settings.analytics_demo_input_file == demo_file.resolve()


def test_settings_default_to_committed_mode_specific_datasets(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("ANALYTICS_REAL_INPUT_FILE", raising=False)
    monkeypatch.delenv("ANALYTICS_DEMO_INPUT_FILE", raising=False)
    settings = Settings(
        _env_file=None,
        database_url="postgresql://test-only:test-only@127.0.0.1/test-only",
    )
    assert settings.analytics_real_input_file == (
        REPOSITORY_ROOT / "data/model_inputs/pune_real_model_inputs.json"
    )
    assert settings.analytics_demo_input_file == (
        REPOSITORY_ROOT / "data/model_inputs/pune_synthetic_demo_inputs.json"
    )


def test_provider_loads_both_committed_canonical_datasets(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("ANALYTICS_REAL_INPUT_FILE", raising=False)
    monkeypatch.delenv("ANALYTICS_DEMO_INPUT_FILE", raising=False)
    settings = Settings(
        _env_file=None,
        database_url="postgresql://test-only:test-only@127.0.0.1/test-only",
    )
    provider = AnalyticsInputProvider(settings)

    real = provider.load("real_data")
    demo = provider.load("illustrative_demo")

    assert real.dataset_kind == "real_analytical_inputs"
    assert len(real.source_provenance["sources"]["stations"]["source_record_ids"]) == 38
    assert all(value is None for value in real.traffic_inputs.values())
    assert all(value is None for value in real.grid_risk_inputs.values())
    assert real.stations is None
    assert real.demand_scenario is None
    assert demo.dataset_kind == "synthetic_demo_only"
    assert len(demo.zone_inputs) == 10
    assert len(demo.demand_rows) == 40
    assert set(demo.demand_scenario["public_factor_by_vehicle_type"]) == {
        "E-2W",
        "E-3W",
        "E-4W",
        "E-BUS",
    }
    assert len(demo.stations or ()) == 111
    assert demo.planning_boundary_provenance["is_synthetic"] is True
    for zone_code, zone_record in demo.zone_inputs.items():
        zone_demand = sum(
            row["vehicle_count"]
            for row in demo.demand_rows
            if row["zone_code"] == zone_code
        )
        zone_stations = [
            station for station in demo.stations or ()
            if station["zone_code"] == zone_code
        ]
        assert zone_demand == zone_record["ev_count"]
        assert len(zone_stations) == zone_record["charger_count"]
        assert sum(station["rated_power_kw"] for station in zone_stations) == (
            zone_record["installed_power_kw"]
        )


def test_request_scoped_demo_snapshot_uses_only_demo_station_fixture(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        input_provider,
        "assign_station_zones_postgis",
        lambda _engine: pytest.fail("demo mode must not read PostGIS stations"),
    )
    engine = create_engine("sqlite://")
    try:
        snapshot = AnalyticsInputProvider(
            Settings(
                _env_file=None,
                database_url="postgresql://test-only:test-only@127.0.0.1/test-only",
            )
        ).resolve_request_snapshot(
            include_synthetic_inputs=True,
            zone_codes=["PNQ-PAZ-01"],
            engine=engine,
        )
    finally:
        engine.dispose()
    assert snapshot.dataset.dataset_kind == "synthetic_demo_only"
    assert snapshot.selected_zone_codes == ("PNQ-PAZ-01",)
    assert len(snapshot.dataset.zone_inputs) == 10
    assert len(snapshot.dataset.demand_rows) == 40
    assert len(snapshot.station_inputs) == 111
    assert len(snapshot.dataset.traffic_inputs) == 10
    assert len(snapshot.dataset.grid_risk_inputs) == 10


def test_request_scoped_real_snapshot_uses_postgis_zone_adapter(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    provider = AnalyticsInputProvider(
        Settings(
            _env_file=None,
            database_url="postgresql://test-only:test-only@127.0.0.1/test-only",
        )
    )
    real = provider.load("real_data")
    station_source = real.source_provenance["sources"]["stations"]
    ids = station_source["source_record_ids"]
    assigned_rows = [
        {
            "source_id": station_source["source_id"],
            "source_name": station_source["source_name"],
            "source_record_id": source_record_id,
            "zone_code": "PNQ-PAZ-01",
            "zone_assignment_status": "assigned",
            "candidate_zone_ids": ["PNQ-PAZ-01"],
            "is_synthetic": None if index == 0 else False,
            "data_status": "unknown",
            "qa_status": "passed",
            "reported_status": "operational",
            "access_classification": "OPEN",
            "station_accessibility": "yes",
            "rated_power_kw": 50,
        }
        for index, source_record_id in enumerate(ids)
    ]
    adapter_calls: list[object] = []

    def read_stations(engine: object) -> list[dict[str, object]]:
        adapter_calls.append(engine)
        return assigned_rows

    monkeypatch.setattr(input_provider, "assign_station_zones_postgis", read_stations)
    engine = create_engine("sqlite://")
    try:
        snapshot = provider.resolve_request_snapshot(
            include_synthetic_inputs=False,
            zone_codes=["PNQ-PAZ-01"],
            engine=engine,
        )
    finally:
        engine.dispose()

    assert adapter_calls == [engine]
    assert snapshot.dataset.dataset_kind == "real_analytical_inputs"
    assert snapshot.selected_zone_codes == ("PNQ-PAZ-01",)
    assert len(snapshot.dataset.zone_inputs) == 10
    assert len(snapshot.dataset.demand_rows) == 0
    assert len(snapshot.station_inputs) == 37
    assert snapshot.station_inputs[0]["is_synthetic"] is False
    assert len(snapshot.excluded_station_inputs) == 1
    assert snapshot.excluded_station_inputs[0]["reason"] == "multiple_exclusion_reasons"
    assert snapshot.excluded_station_inputs[0]["source_record_id"] == ids[0]
    assert snapshot.excluded_station_inputs[0]["zone_assignment_status"] == "assigned"
    assert snapshot.excluded_station_inputs[0]["candidate_zone_ids"] == ["PNQ-PAZ-01"]
    assert "unknown_provenance" in snapshot.excluded_station_inputs[0]["exclusion_reasons"]


def test_real_station_audit_distinguishes_assignment_and_source_exclusions(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    provider = AnalyticsInputProvider(
        Settings(
            _env_file=None,
            database_url="postgresql://test-only:test-only@127.0.0.1/test-only",
            analytics_real_input_file=(
                REPOSITORY_ROOT / "data/model_inputs/pune_real_model_inputs.json"
            ),
        )
    )
    dataset = provider.load("real_data")
    station_source = dataset.source_provenance["sources"]["stations"]
    source_id = station_source["source_id"]
    source_name = station_source["source_name"]
    ids = station_source["source_record_ids"]
    assigned = {
        "source_id": source_id,
        "source_name": source_name,
        "source_record_id": ids[0],
        "station_id": "station-outside",
        "zone_code": None,
        "zone_assignment_status": "outside",
        "candidate_zone_ids": [],
        "is_synthetic": False,
        "data_status": "verified",
        "qa_status": "passed",
        "reported_status": "operational",
        "access_classification": "OPEN",
        "station_accessibility": "yes",
        "rated_power_kw": 50,
    }
    ambiguous = {
        **assigned,
        "source_record_id": ids[1],
        "station_id": "station-ambiguous",
        "zone_assignment_status": "ambiguous",
        "candidate_zone_ids": ["PNQ-PAZ-01", "PNQ-PAZ-02"],
    }
    synthetic = {
        **assigned,
        "source_record_id": ids[2],
        "station_id": "station-synthetic",
        "zone_code": "PNQ-PAZ-01",
        "zone_assignment_status": "assigned",
        "candidate_zone_ids": ["PNQ-PAZ-01"],
        "is_synthetic": True,
        "data_status": "synthetic",
    }
    other_source = {
        **assigned,
        "source_id": "SRC-OTHER",
        "source_record_id": "OTHER-1",
        "station_id": "station-other-source",
    }
    valid = [
        {
            **assigned,
            "source_record_id": source_record_id,
            "station_id": f"station-{index}",
            "zone_code": "PNQ-PAZ-02",
            "zone_assignment_status": "assigned",
            "candidate_zone_ids": ["PNQ-PAZ-02"],
        }
        for index, source_record_id in enumerate(ids[3:], start=3)
    ]
    monkeypatch.setattr(
        input_provider,
        "assign_station_zones_postgis",
        lambda _engine: [assigned, ambiguous, synthetic, other_source, *valid],
    )
    engine = create_engine("sqlite://")
    try:
        snapshot = provider.resolve_request_snapshot(
            include_synthetic_inputs=False,
            zone_codes=["PNQ-PAZ-01"],
            engine=engine,
        )
    finally:
        engine.dispose()

    reasons = {
        station["station_id"]: station["exclusion_reasons"]
        for station in snapshot.excluded_station_inputs
    }
    assert "outside_zone" in reasons["station-outside"]
    assert "ambiguous_zone" in reasons["station-ambiguous"]
    assert "synthetic_station" in reasons["station-synthetic"]
    assert "nonconfigured_source" in reasons["station-other-source"]
    assert all(station["zone_code"] == "PNQ-PAZ-02" for station in snapshot.station_inputs)
    assert len(snapshot.station_inputs) == len(ids) - 3


def test_postgis_candidate_provenance_serializes_and_tracks_excluded_assigned_stations(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    provider = AnalyticsInputProvider(
        Settings(
            _env_file=None,
            database_url="postgresql://test-only:test-only@127.0.0.1/test-only",
            analytics_real_input_file=(
                REPOSITORY_ROOT / "data/model_inputs/pune_real_model_inputs.json"
            ),
        )
    )
    dataset = provider.load("real_data")
    source = dataset.source_provenance["sources"]["stations"]
    source_ids = source["source_record_ids"]

    def station(index: int) -> dict[str, Any]:
        assigned_to_test_zone = index in {0, 1, 2}
        record: dict[str, Any] = {
            "id": uuid4(),
            "source_id": source["source_id"],
            "source_name": source["source_name"],
            "source_record_id": source_ids[index],
            "station_name": f"fixture-{index}",
            "zone_code": "PNQ-PAZ-01" if assigned_to_test_zone else None,
            "zone_assignment_status": "assigned" if assigned_to_test_zone else "outside",
            "candidate_zone_ids": ["PNQ-PAZ-01"] if assigned_to_test_zone else [],
            "is_synthetic": False,
            "data_status": "verified",
            "qa_status": "needs_review" if index == 1 else "passed",
            "reported_status": "operational",
            "access_classification": "OPEN",
            "station_accessibility": "yes",
            "rated_power_kw": 50,
            "fetched_at": datetime(2026, 11, 27, 10, 30, tzinfo=timezone.utc),
            "effective_date": date(2026, 3, 15),
            "raw_payload": {
                "metadata": {
                    "source_uuid": uuid4(),
                    "observed_at": datetime(2026, 11, 27, 10, 30),
                    "record_date": date(2026, 3, 15),
                    "power_kw": 50.25,
                    "decimal_power_kw": Decimal("50.25"),
                    "is_open": True,
                    "optional": None,
                }
            },
        }
        if index == 2:
            record["is_synthetic"] = False
            record["data_status"] = "synthetic_demo"
        return record

    raw_records = [station(index) for index in range(len(source_ids))]
    monkeypatch.setattr(
        input_provider,
        "assign_station_zones_postgis",
        lambda _engine: raw_records,
    )
    engine = create_engine("sqlite://")
    try:
        snapshot = provider.resolve_request_snapshot(
            include_synthetic_inputs=False,
            zone_codes=["ZONE_01"],
            engine=engine,
        )
    finally:
        engine.dispose()

    assert snapshot.selected_zone_codes == ("PNQ-PAZ-01",)
    assert len(snapshot.candidate_station_inputs) == 38
    assert len(snapshot.station_inputs) == 1
    assert snapshot.station_inputs[0]["zone_code"] == "PNQ-PAZ-01"
    assert len(snapshot.excluded_station_inputs) == 37
    by_record = {
        station["source_record_id"]: station
        for station in snapshot.excluded_station_inputs
    }
    excluded_same_zone = by_record[source_ids[1]]
    assert excluded_same_zone["zone_assignment_status"] == "assigned"
    assert excluded_same_zone["candidate_zone_ids"] == ["PNQ-PAZ-01"]
    assert "qa_status_ineligible" in excluded_same_zone["exclusion_reasons"]
    contradictory = by_record[source_ids[2]]
    assert "contradictory_synthetic_provenance" in contradictory["exclusion_reasons"]
    assert "synthetic_station" in contradictory["exclusion_reasons"]

    serialized = snapshot.candidate_station_inputs[0]
    assert isinstance(serialized["id"], str)
    assert serialized["fetched_at"] == "2026-11-27T10:30:00+00:00"
    assert serialized["effective_date"] == "2026-03-15"
    nested = serialized["raw_payload"]["metadata"]
    assert isinstance(nested["source_uuid"], str)
    assert nested["observed_at"] == "2026-11-27T10:30:00"
    assert nested["record_date"] == "2026-03-15"
    assert nested["power_kw"] == 50.25
    assert nested["decimal_power_kw"] == 50.25
    assert isinstance(nested["decimal_power_kw"], float)
    assert nested["is_open"] is True
    assert nested["optional"] is None
    json.dumps(snapshot.candidate_station_inputs, allow_nan=False)
    json.dumps(snapshot.excluded_station_inputs, allow_nan=False)


def test_request_snapshot_rejects_duplicate_canonical_zone_selection() -> None:
    with pytest.raises(AnalyticsInputSelectionError, match="duplicate canonical"):
        AnalyticsInputProvider._selected_zone_codes(
            ["ZONE_01", "PNQ-PAZ-01"]
        )


def test_canonical_real_dataset_preserves_nulls_and_boundary_provenance(
    tmp_path: Path,
) -> None:
    path = _write_json(tmp_path / "real.json", _real_document())
    dataset = AnalyticsInputProvider(_settings(real_file=path)).load("real_data")

    assert dataset.dataset_kind == "real_analytical_inputs"
    assert dataset.is_synthetic is False
    assert dataset.source_provenance["sources"]["stations"]["source_id"] == (
        "SRC-TEST-REAL"
    )
    assert dataset.planning_boundary_provenance["is_synthetic"] is True
    assert dataset.stations is None  # real station rows are sourced from PostGIS
    assert dataset.demand_rows == ()
    assert set(dataset.zone_inputs) == set(CANONICAL_ZONE_IDS)
    assert all(
        dataset.zone_inputs[zone]["ev_count"] is None
        and dataset.zone_inputs[zone]["charger_count"] is None
        and dataset.zone_inputs[zone]["installed_power_kw"] is None
        for zone in CANONICAL_ZONE_IDS
    )
    assert set(dataset.traffic_inputs) == set(CANONICAL_ZONE_IDS)
    assert all(value is None for value in dataset.traffic_inputs.values())
    assert all(value is None for value in dataset.grid_risk_inputs.values())


def test_canonical_demo_demand_parameters_remain_inline(
    tmp_path: Path,
) -> None:
    rows = [
        _demand_row(
            "PNQ-PAZ-01",
            source_id="SRC-DEMO-DEMAND",
            source_name="Test demo demand source",
            source_url="https://example.test/demand",
        ),
        _demand_row("PNQ-PAZ-02"),
    ]
    path = _write_json(tmp_path / "demo.json", _demo_document(demand_rows=rows))
    dataset = AnalyticsInputProvider(_settings(demo_file=path)).load(
        "illustrative_demo"
    )

    assert dataset.dataset_kind == "synthetic_demo_only"
    assert dataset.planning_boundary_provenance["data_status"] == (
        "synthetic_pilot_boundary"
    )
    assert dataset.demand_rows[0]["public_share"] == 0.0
    assert dataset.demand_rows[0]["vmt_km_day"] == 28.0
    assert dataset.demand_rows[0]["energy_kwh_km"] == 0.035
    factor = dataset.demand_scenario["public_factor_by_vehicle_type"]["E-2W"]
    assert factor == {
        "value": 0.0,
        "kind": "public_share",
        "source_id": "SRC-DEMO-DEMAND",
        "source_name": "Test demo demand source",
        "source_url": "https://example.test/demand",
        "data_status": "synthetic_demo",
        "is_synthetic": True,
    }
    assert dataset.demand_scenario["vehicle_parameters"]["E-2W"] == {
        "vmt_km_day": 28.0,
        "energy_kwh_km": 0.035,
    }
    assert dataset.stations == ()


@pytest.mark.parametrize(
    ("field", "conflicting_value"),
    [
        ("public_share", 0.25),
        ("vmt_km_day", 35.0),
        ("energy_kwh_km", 0.05),
    ],
)
def test_provider_rejects_conflicting_category_demand_parameters(
    tmp_path: Path, field: str, conflicting_value: float
) -> None:
    rows = [
        _demand_row("PNQ-PAZ-01"),
        _demand_row("PNQ-PAZ-02", **{field: conflicting_value}),
    ]
    path = _write_json(tmp_path / "demo.json", _demo_document(demand_rows=rows))

    with pytest.raises(
        AnalyticsInputProviderError,
        match=f"conflicting parameters: {field}",
    ):
        AnalyticsInputProvider(_settings(demo_file=path)).load("illustrative_demo")


def test_real_provider_inputs_run_without_synthetic_imputation() -> None:
    settings = _settings(
        real_file=REPOSITORY_ROOT / "data/model_inputs/pune_real_model_inputs.json",
        demo_file=REPOSITORY_ROOT
        / "data/model_inputs/pune_synthetic_demo_inputs.json",
    )
    real = AnalyticsInputProvider(settings).load("real_data")

    result = run_analytics(
        run_id="run-provider-real-data",
        stations=(),
        demand_rows=real.demand_rows,
        zone_inputs=real.zone_inputs,
        traffic_inputs=real.traffic_inputs,
        grid_risk_inputs=real.grid_risk_inputs,
        include_synthetic_inputs=False,
        demand_scenario=real.demand_scenario,
    )

    assert len(result.response["zones"]) == len(CANONICAL_ZONE_IDS)
    assert all(zone["is_synthetic"] is False for zone in result.response["zones"])
    assert all(zone["gai_score"] is None for zone in result.response["zones"])
    assert all(
        zone["calculation_status"] == "unavailable"
        for zone in result.response["zones"]
    )
    assert result.response["calculation_status"] == "unavailable"


def test_demo_provider_inputs_match_analytics_baseline() -> None:
    settings = _settings(
        real_file=REPOSITORY_ROOT / "data/model_inputs/pune_real_model_inputs.json",
        demo_file=REPOSITORY_ROOT
        / "data/model_inputs/pune_synthetic_demo_inputs.json",
    )
    demo = AnalyticsInputProvider(settings).load("illustrative_demo")

    result = run_analytics(
        run_id="run-provider-illustrative-demo",
        stations=demo.stations or (),
        demand_rows=demo.demand_rows,
        zone_inputs=demo.zone_inputs,
        traffic_inputs=demo.traffic_inputs,
        grid_risk_inputs=demo.grid_risk_inputs,
        include_synthetic_inputs=True,
        stations_pre_assigned=True,
        supply_scenario=demo.scenario_assumptions,
        demand_scenario=demo.demand_scenario,
    )

    zones = {zone["zone_code"]: zone for zone in result.response["zones"]}
    assert len(zones) == len(CANONICAL_ZONE_IDS)
    assert all(zone["calculation_status"] == "complete" for zone in zones.values())
    assert max(zones.values(), key=lambda zone: zone["gai_score"])["zone_code"] == (
        "PNQ-PAZ-08"
    )
    for zone_code, expected_score in {
        "PNQ-PAZ-08": 76.01,
        "PNQ-PAZ-01": 74.91,
        "PNQ-PAZ-04": 73.78,
        "PNQ-PAZ-05": 52.28,
        "PNQ-PAZ-07": 63.23,
        "PNQ-PAZ-10": 16.87,
    }.items():
        assert zones[zone_code]["gai_score"] == expected_score


def test_real_mode_never_falls_back_to_configured_demo_file(tmp_path: Path) -> None:
    demo = _write_json(tmp_path / "demo.json", _demo_document())
    with pytest.raises(AnalyticsInputUnavailableError, match="No real_data"):
        AnalyticsInputProvider(_settings(demo_file=demo)).load("real_data")


def test_demo_mode_never_falls_back_to_configured_real_file(tmp_path: Path) -> None:
    real = _write_json(tmp_path / "real.json", _real_document())
    with pytest.raises(AnalyticsInputUnavailableError, match="No illustrative_demo"):
        AnalyticsInputProvider(_settings(real_file=real)).load("illustrative_demo")


def test_configured_missing_file_is_unavailable(tmp_path: Path) -> None:
    with pytest.raises(AnalyticsInputUnavailableError, match="unavailable"):
        AnalyticsInputProvider(
            _settings(real_file=tmp_path / "not-created.json")
        ).load("real_data")


@pytest.mark.parametrize(
    "contents",
    [
        "{ malformed",
        '{"dataset_kind":"real_analytical_inputs","value":NaN}',
        '{"dataset_kind":"real_analytical_inputs","dataset_kind":"synthetic_demo_only"}',
    ],
    ids=["invalid-json", "non-standard-number", "duplicate-json-key"],
)
def test_malformed_nonfinite_and_duplicate_key_json_rejected(
    tmp_path: Path, contents: str
) -> None:
    path = tmp_path / "bad.json"
    path.write_text(contents, encoding="utf-8")
    with pytest.raises(AnalyticsInputProviderError):
        AnalyticsInputProvider(_settings(real_file=path)).load("real_data")


@pytest.mark.parametrize(
    ("section", "record"),
    [
        (
            "zone_inputs",
            {
                "zone_code": "PNQ-PAZ-01",
                "zone_id": "PNQ-PAZ-02",
                "ev_count": None,
                "charger_count": None,
                "installed_power_kw": None,
                "data_status": "missing",
                "is_synthetic": False,
                "missing_reason": "test",
            },
        ),
        ("demand_rows", _demand_row("PNQ-PAZ-01", id="PNQ-PAZ-02")),
        (
            "traffic_inputs",
            {
                "zone_code": "PNQ-PAZ-01",
                "id": "PNQ-PAZ-02",
                "value": 0,
                "metric": "test",
                "source_name": "test",
                "data_status": "synthetic_demo",
                "is_synthetic": True,
            },
        ),
    ],
    ids=["zone-record", "nested-demand-row", "nested-traffic-record"],
)
def test_conflicting_zone_identifiers_are_rejected(
    tmp_path: Path, section: str, record: dict[str, Any]
) -> None:
    payload = _real_document() if section == "zone_inputs" else _demo_document()
    if section == "zone_inputs":
        payload[section]["PNQ-PAZ-01"] = record
    elif section == "demand_rows":
        payload[section] = [record]
    else:
        payload[section]["PNQ-PAZ-01"] = record
    key = "real_file" if section == "zone_inputs" else "demo_file"
    path = _write_json(tmp_path / "conflict.json", payload)
    settings = _settings(**{key: path})
    kind = "real_data" if section == "zone_inputs" else "illustrative_demo"
    with pytest.raises(AnalyticsInputProviderError, match="identifiers conflict"):
        AnalyticsInputProvider(settings).load(kind)


def test_duplicate_canonical_demand_rows_are_rejected(tmp_path: Path) -> None:
    duplicate = _demand_row("ZONE_01")
    path = _write_json(
        tmp_path / "duplicate-demand.json",
        _demo_document(demand_rows=[_demand_row(), duplicate]),
    )
    with pytest.raises(AnalyticsInputProviderError, match="duplicate canonical"):
        AnalyticsInputProvider(_settings(demo_file=path)).load("illustrative_demo")


def test_demo_vehicle_category_total_must_match_zone_ev_count(tmp_path: Path) -> None:
    payload = _demo_document(demand_rows=[_demand_row(vehicle_count=1)])
    path = _write_json(tmp_path / "mismatched-demand-total.json", payload)
    with pytest.raises(AnalyticsInputProviderError, match="category total"):
        AnalyticsInputProvider(_settings(demo_file=path)).load("illustrative_demo")


@pytest.mark.parametrize("section", ["traffic_inputs", "grid_risk_inputs"])
def test_non_null_zero_metric_cannot_have_missing_status(
    tmp_path: Path, section: str
) -> None:
    payload = _real_document()
    payload[section] = _real_zone_series(
        {
            "zone_code": "PNQ-PAZ-01",
            "value": 0,
            "metric": "test-only declared metric",
            "source_name": "Test-only declared source",
            "data_status": "missing",
            "is_synthetic": False,
        }
    )
    path = _write_json(tmp_path / f"{section}-missing-value.json", payload)
    with pytest.raises(AnalyticsInputProviderError, match="cannot have missing status"):
        AnalyticsInputProvider(_settings(real_file=path)).load("real_data")


def test_missing_status_demand_row_cannot_contain_populated_inputs(
    tmp_path: Path,
) -> None:
    payload = _real_document()
    payload["demand_rows"] = [
        _real_demand_row(data_status="missing", source_name=None)
    ]
    path = _write_json(tmp_path / "contradictory-demand.json", payload)
    with pytest.raises(AnalyticsInputProviderError, match="Missing-status demand"):
        AnalyticsInputProvider(_settings(real_file=path)).load("real_data")


@pytest.mark.parametrize("section", ["traffic_inputs", "grid_risk_inputs"])
def test_populated_real_zone_metrics_require_etl_provenance(
    tmp_path: Path, section: str
) -> None:
    payload = _real_document()
    payload[section] = _real_zone_series(
        {
            "zone_code": "PNQ-PAZ-01",
            "value": 0,
            "metric": "test-only metric definition",
            "data_status": "verified",
            "is_synthetic": False,
        }
    )
    path = _write_json(tmp_path / f"{section}-no-source.json", payload)
    with pytest.raises(AnalyticsInputProviderError, match="ETL contract"):
        AnalyticsInputProvider(_settings(real_file=path)).load("real_data")


def test_populated_real_demand_requires_source_provenance(tmp_path: Path) -> None:
    payload = _real_document()
    payload["demand_rows"] = [_real_demand_row(source_name=None)]
    path = _write_json(tmp_path / "demand-no-source.json", payload)
    with pytest.raises(AnalyticsInputProviderError, match="ETL contract"):
        AnalyticsInputProvider(_settings(real_file=path)).load("real_data")


def test_populated_real_zone_count_requires_source_provenance(tmp_path: Path) -> None:
    payload = _real_document()
    zone = payload["zone_inputs"]["PNQ-PAZ-01"]
    zone.update({"ev_count": 0, "data_status": "verified"})
    path = _write_json(tmp_path / "zone-count-no-source.json", payload)
    with pytest.raises(AnalyticsInputProviderError, match="ETL contract"):
        AnalyticsInputProvider(_settings(real_file=path)).load("real_data")


def test_normalized_statuses_match_returned_traffic_and_boundary_records(
    tmp_path: Path,
) -> None:
    payload = _real_document()
    payload["data_status"] = " partial_with_missing_real_series "
    payload["sources"]["planning_zones"]["data_status"] = (
        " synthetic_pilot_boundary "
    )
    payload["traffic_inputs"] = _real_zone_series(
        {
            "zone_code": "PNQ-PAZ-01",
            "value": 0,
            "metric": "test-only metric definition",
            "source_name": "Test-only declared source",
            "data_status": " verified ",
            "is_synthetic": False,
        }
    )
    path = _write_json(tmp_path / "normalized-status.json", payload)
    dataset = AnalyticsInputProvider(_settings(real_file=path)).load("real_data")
    assert dataset.data_status == "partial_with_missing_real_series"
    assert dataset.traffic_inputs["PNQ-PAZ-01"]["data_status"] == "verified"
    assert dataset.planning_boundary_provenance["data_status"] == (
        "synthetic_pilot_boundary"
    )
    assert dataset.source_provenance["sources"]["planning_zones"]["data_status"] == (
        "synthetic_pilot_boundary"
    )


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("installed_power_kw", -0.1),
        ("ev_count", -1),
        ("grid_value", 1.1),
        ("public_share", 1.01),
        ("public_share", -0.01),
    ],
)
def test_project_numeric_ranges_are_enforced(
    tmp_path: Path, field: str, value: float
) -> None:
    payload = _demo_document()
    if field == "grid_value":
        payload["grid_risk_inputs"]["PNQ-PAZ-01"]["value"] = value
    elif field in {"public_share"}:
        payload["demand_rows"] = [_demand_row(public_share=value)]
    else:
        payload["zone_inputs"]["PNQ-PAZ-01"][field] = value
    path = _write_json(tmp_path / "bad-range.json", payload)
    with pytest.raises(AnalyticsInputProviderError):
        AnalyticsInputProvider(_settings(demo_file=path)).load("illustrative_demo")


@pytest.mark.parametrize(
    ("status", "is_synthetic"),
    [
        ("SYNTHETIC_DEMO", True),
        ("synthetic_demo", False),
        ("unknown_status", True),
    ],
)
def test_demo_provenance_is_strict_and_mode_isolated(
    tmp_path: Path, status: str, is_synthetic: bool
) -> None:
    payload = _demo_document()
    payload["zone_inputs"]["PNQ-PAZ-01"]["data_status"] = status
    payload["zone_inputs"]["PNQ-PAZ-01"]["is_synthetic"] = is_synthetic
    path = _write_json(tmp_path / "bad-provenance.json", payload)
    with pytest.raises(AnalyticsInputProviderError):
        AnalyticsInputProvider(_settings(demo_file=path)).load("illustrative_demo")


def test_duplicate_synthetic_station_identity_is_rejected(tmp_path: Path) -> None:
    station = {
        "station_id": "TEST-SYN-STATION-1",
        "source_record_id": "TEST-SYN-STATION-1",
        "source_name": "Test-only synthetic station fixture",
        "zone_code": "PNQ-PAZ-01",
        "latitude": 18.5937,
        "longitude": 73.7362,
        "rated_power_kw": 1.0,
        "total_power_kw": 1.0,
        "qa_status": "passed",
        "reported_status": "operational",
        "access_classification": "OPEN",
        "station_accessibility": "yes",
        "data_status": "synthetic_demo",
        "is_synthetic": True,
    }
    payload = _demo_document(stations=[station, dict(station)])
    payload["zone_inputs"]["PNQ-PAZ-01"]["charger_count"] = 1
    payload["zone_inputs"]["PNQ-PAZ-01"]["installed_power_kw"] = 1.0
    path = _write_json(tmp_path / "duplicate-stations.json", payload)
    with pytest.raises(AnalyticsInputProviderError, match="must be present and unique"):
        AnalyticsInputProvider(_settings(demo_file=path)).load("illustrative_demo")


def test_real_dataset_rejects_synthetic_analytical_zone(tmp_path: Path) -> None:
    payload = _real_document()
    payload["zone_inputs"]["PNQ-PAZ-01"]["is_synthetic"] = True
    path = _write_json(tmp_path / "synthetic-real.json", payload)
    with pytest.raises(AnalyticsInputProviderError, match="cannot enter real-data mode"):
        AnalyticsInputProvider(_settings(real_file=path)).load("real_data")


def test_dataset_crs_must_match_canonical_station_coordinates(tmp_path: Path) -> None:
    payload = _demo_document()
    payload["crs"] = "EPSG:3857"
    path = _write_json(tmp_path / "wrong-crs.json", payload)
    with pytest.raises(AnalyticsInputProviderError, match="EPSG:4326"):
        AnalyticsInputProvider(_settings(demo_file=path)).load("illustrative_demo")


def test_demo_stations_are_checked_by_etl_adapter_and_match_zone_inputs(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    station = {
        "station_id": "TEST-SYN-STATION-1",
        "source_record_id": "TEST-SYN-STATION-1",
        "source_name": "Test-only synthetic station fixture",
        "zone_code": "PNQ-PAZ-01",
        "latitude": 18.5937,
        "longitude": 73.7362,
        "rated_power_kw": 1.0,
        "total_power_kw": 1.0,
        "qa_status": "passed",
        "reported_status": "operational",
        "access_classification": "OPEN",
        "station_accessibility": "yes",
        "data_status": "synthetic_demo",
        "is_synthetic": True,
    }
    payload = _demo_document(stations=[station])
    payload["zone_inputs"]["PNQ-PAZ-01"]["charger_count"] = 1
    payload["zone_inputs"]["PNQ-PAZ-01"]["installed_power_kw"] = 1.0

    def fake_prepare(stations: list[dict[str, Any]], **_: Any) -> dict[str, Any]:
        return {
            "excluded_stations": [],
            "eligible_stations": stations,
            "by_zone": {zone: [] for zone in CANONICAL_ZONE_IDS}
            | {"PNQ-PAZ-01": stations},
        }

    monkeypatch.setattr(input_provider, "prepare_zone_supply_inputs", fake_prepare)
    path = _write_json(tmp_path / "demo-stations.json", payload)
    loaded = AnalyticsInputProvider(_settings(demo_file=path)).load("illustrative_demo")
    assert loaded.stations is not None and len(loaded.stations) == 1
