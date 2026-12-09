"""Unit tests for canonical zone mapping, spatial aggregation, and supply contract."""

from __future__ import annotations

from pathlib import Path

import pytest

from services.etl.ingestion.station_importer import ingest_stations_geojson
from services.etl.mapping.zone_adapter import (
    CANONICAL_ZONE_IDS,
    adapt_zone_record,
    assign_zones_to_stations,
    group_stations_by_zone,
    is_eligible_public_supply_station,
    prepare_zone_supply_inputs,
    resolve_canonical_zone_id,
)
from services.etl.validation.qa_checks import run_station_qa_pipeline

ROOT = Path(__file__).resolve().parents[3]
OSM_GEOJSON = ROOT / "data" / "processed" / "pune_osm_stations_raw.geojson"


def test_legacy_zone_id_mapping_and_record_adapter() -> None:
    assert resolve_canonical_zone_id("ZONE_01") == "PNQ-PAZ-01"
    assert resolve_canonical_zone_id("ZONE_10") == "PNQ-PAZ-10"
    assert resolve_canonical_zone_id("PUNE-01") == "PNQ-PAZ-01"
    assert resolve_canonical_zone_id("PUNE-02") == "PNQ-PAZ-02"
    assert resolve_canonical_zone_id("PNQ-PAZ-05") == "PNQ-PAZ-05"
    assert resolve_canonical_zone_id("UNKNOWN-99") is None

    adapted = adapt_zone_record({"zone_id": "ZONE_01", "demand_kwh": 1200})
    assert adapted["zone_id"] == "PNQ-PAZ-01"
    assert adapted["legacy_zone_id"] == "ZONE_01"
    assert adapted["demand_kwh"] == 1200


def test_pune_osm_spatial_assignment_preserves_provenance_and_leaves_outside_none() -> None:
    raw_records = ingest_stations_geojson(
        OSM_GEOJSON,
        source_name="OpenStreetMap Overpass",
        source_url="https://overpass-api.de/api/interpreter",
    )
    qa_records = run_station_qa_pipeline(raw_records)["records"]

    mapped = assign_zones_to_stations(qa_records)
    assert len(mapped) == 38
    assigned = [r for r in mapped if r["zone_id"] is not None]
    assert {r["zone_id"] for r in assigned}.issubset(set(CANONICAL_ZONE_IDS))
    assert len(assigned) >= 1
    assert assigned[0]["zone_boundary_provenance"]["data_status"] == "synthetic_pilot_boundary"
    assert assigned[0]["zone_boundary_provenance"]["is_synthetic"] is True

    outside_station = [{"source_record_id": "OUTSIDE-1", "latitude": 19.076, "longitude": 72.877}]
    outside_mapped = assign_zones_to_stations(outside_station)
    assert outside_mapped[0]["zone_id"] is None
    assert outside_mapped[0]["zone_assignment_status"] == "outside"


def test_overlapping_boundaries_are_ambiguous_and_not_double_counted() -> None:
    overlapping_zones = [
        {
            "type": "Feature",
            "properties": {"zone_id": "PNQ-PAZ-01", "data_status": "synthetic_pilot_boundary"},
            "geometry": {
                "type": "Polygon",
                "coordinates": [
                    [
                        [73.70, 18.50],
                        [73.80, 18.50],
                        [73.80, 18.60],
                        [73.70, 18.60],
                        [73.70, 18.50],
                    ]
                ],
            },
        },
        {
            "type": "Feature",
            "properties": {"zone_id": "PNQ-PAZ-02", "data_status": "synthetic_pilot_boundary"},
            "geometry": {
                "type": "Polygon",
                "coordinates": [
                    [
                        [73.75, 18.50],
                        [73.85, 18.50],
                        [73.85, 18.60],
                        [73.75, 18.60],
                        [73.75, 18.50],
                    ]
                ],
            },
        },
    ]
    station = {"source_record_id": "OVERLAP-1", "latitude": 18.55, "longitude": 73.77}
    mapped = assign_zones_to_stations([station], zone_features=overlapping_zones)
    assert len(mapped) == 1
    assert mapped[0]["zone_id"] is None
    assert mapped[0]["zone_assignment_status"] == "ambiguous"
    assert mapped[0]["candidate_zone_ids"] == ["PNQ-PAZ-01", "PNQ-PAZ-02"]

    grouped = group_stations_by_zone(mapped)
    assert len(grouped["PNQ-PAZ-01"]) == 0
    assert len(grouped["PNQ-PAZ-02"]) == 0
    assert len(grouped["UNASSIGNED"]) == 1


def test_existing_zone_id_is_validated_spatially() -> None:
    station = {
        "source_record_id": "MISMATCH-1",
        "zone_id": "PNQ-PAZ-10",
        "latitude": 18.5912,
        "longitude": 73.7389,
    }
    mapped = assign_zones_to_stations([station])
    assert mapped[0]["zone_id"] == "PNQ-PAZ-01"
    assert mapped[0]["reported_zone_id"] == "PNQ-PAZ-10"
    assert mapped[0]["zone_assignment_mismatch"] is True


def test_supply_eligibility_nested_geojson_and_synthetic_exclusions() -> None:
    base = {
        "source_record_id": "OSM-NODE-1",
        "qa_status": "passed",
        "reported_status": "operational",
        "access_classification": "OPEN",
        "raw_payload": {"properties": {"access_raw": "yes"}},
        "total_power_kw": 60.0,
        "is_synthetic": False,
    }
    assert is_eligible_public_supply_station(base) is True
    assert is_eligible_public_supply_station({**base, "is_synthetic": True}) is False
    assert (
        is_eligible_public_supply_station(
            {**base, "is_synthetic": True}, include_synthetic=True
        )
        is True
    )
    assert (
        is_eligible_public_supply_station(
            {**base, "is_synthetic": True, "data_status": "unverified_sample_seed"},
            include_synthetic=True,
        )
        is False
    )
    assert (
        is_eligible_public_supply_station(
            {**base, "raw_payload": {"properties": {"access_raw": "private"}}}
        )
        is False
    )
    assert (
        is_eligible_public_supply_station(
            {**base, "raw_payload": {"properties": {"data_status": "unverified_sample_seed"}}}
        )
        is False
    )


def test_prepare_zone_supply_inputs_requires_explicit_scenario_parameters() -> None:
    sample = [
        {
            "source_record_id": "OSM-NODE-VALID",
            "latitude": 18.5912,
            "longitude": 73.7389,
            "qa_status": "passed",
            "reported_status": "operational",
            "access_classification": "OPEN",
            "raw_payload": {"properties": {"access_raw": "yes"}},
            "total_power_kw": 50.0,
            "is_synthetic": False,
        }
    ]
    with pytest.raises(TypeError):
        prepare_zone_supply_inputs(sample)  # type: ignore[call-arg]

    with pytest.raises(ValueError):
        prepare_zone_supply_inputs(
            sample, utilisation_factor=1.5, operating_hours_per_day=16.0
        )

    result = prepare_zone_supply_inputs(
        sample, utilisation_factor=0.30, operating_hours_per_day=18.0
    )
    assert len(result["eligible_stations"]) == 1
    station = result["eligible_stations"][0]
    assert station["utilisation_factor"] == 0.30
    assert station["operating_hours_per_day"] == 18.0
    assert station["station_accessibility"] == "yes"
    assert station["zone_boundary_provenance"]["is_synthetic"] is True


def test_supply_contract_zero_utilisation_and_null_connectors() -> None:
    import pytest

    from services.etl.mapping.zone_adapter import build_supply_station_contract

    station = {
        "source_record_id": "OSM-NODE-ZERO",
        "zone_code": "PNQ-PAZ-01",
        "qa_status": "passed",
        "reported_status": "operational",
        "access_classification": "open",
        "raw_payload": {"properties": {"access_raw": "yes"}},
        "total_power_kw": 60.0,
        "connectors": None,
        "is_synthetic": True,
    }
    contract = build_supply_station_contract(
        station, utilisation_factor=0.0, operating_hours_per_day=12.0
    )
    assert contract["utilisation_factor"] == 0.0
    assert contract["connectors"] is None
    assert contract["access_classification"] == "OPEN"
    assert contract["is_synthetic"] is True

    with pytest.raises(ValueError):
        build_supply_station_contract(
            station, utilisation_factor=None, operating_hours_per_day=12.0  # type: ignore[arg-type]
        )


def test_prepare_zone_supply_inputs_synthetic_modes_and_provenance() -> None:
    from services.etl.mapping.zone_adapter import prepare_zone_supply_inputs

    synth_station = {
        "source_record_id": "SYNTH-01",
        "zone_code": "PNQ-PAZ-01",
        "zone_assignment_status": "assigned",
        "qa_status": "passed",
        "reported_status": "operational",
        "access_classification": "OPEN",
        "raw_payload": {"properties": {"access_raw": "yes"}},
        "total_power_kw": 50.0,
        "is_synthetic": True,
    }
    seed_station = {
        **synth_station,
        "source_record_id": "SEED-01",
        "data_status": "unverified_sample_seed",
    }

    real_mode = prepare_zone_supply_inputs(
        [synth_station, seed_station],
        utilisation_factor=0.5,
        operating_hours_per_day=12.0,
        pre_assigned=True,
    )
    assert len(real_mode["eligible_stations"]) == 0
    assert real_mode["scenario_provenance"]["include_synthetic"] is False
    excluded_reasons = {
        s["source_record_id"]: s["exclusion_reasons"] for s in real_mode["excluded_stations"]
    }
    assert "synthetic_station" in excluded_reasons["SYNTH-01"]
    assert "unverified_sample_seed" in excluded_reasons["SEED-01"]

    demo_mode = prepare_zone_supply_inputs(
        [synth_station, seed_station],
        utilisation_factor=0.5,
        operating_hours_per_day=12.0,
        include_synthetic=True,
        pre_assigned=True,
    )
    assert len(demo_mode["eligible_stations"]) == 1
    assert demo_mode["eligible_stations"][0]["source_record_id"] == "SYNTH-01"
    assert demo_mode["eligible_stations"][0]["is_synthetic"] is True
    assert demo_mode["scenario_provenance"]["include_synthetic"] is True
    assert len(demo_mode["excluded_stations"]) == 1
    assert demo_mode["excluded_stations"][0]["source_record_id"] == "SEED-01"
