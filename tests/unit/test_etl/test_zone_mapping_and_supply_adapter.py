"""Unit tests for canonical zone mapping, spatial aggregation, and supply contract."""

from __future__ import annotations

from pathlib import Path

from services.etl.ingestion.station_importer import ingest_stations_geojson
from services.etl.mapping.zone_adapter import (
    CANONICAL_ZONE_IDS,
    adapt_zone_record,
    assign_zones_to_stations,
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


def test_pune_osm_spatial_assignment_uses_canonical_zones_and_leaves_outside_none() -> None:
    raw_records = ingest_stations_geojson(
        OSM_GEOJSON,
        source_name="OpenStreetMap Overpass",
        source_url="https://overpass-api.de/api/interpreter",
    )
    qa_records = run_station_qa_pipeline(raw_records)["records"]

    mapped = assign_zones_to_stations(qa_records)
    assert len(mapped) == 38
    assigned_zones = {r["zone_id"] for r in mapped if r["zone_id"] is not None}
    assert assigned_zones.issubset(set(CANONICAL_ZONE_IDS))
    assert len(assigned_zones) >= 1

    outside_station = [{"source_record_id": "OUTSIDE-1", "latitude": 19.076, "longitude": 72.877}]
    outside_mapped = assign_zones_to_stations(outside_station)
    assert outside_mapped[0]["zone_id"] is None


def test_supply_eligibility_separates_licensing_from_physical_access_and_excludes_seeds() -> None:
    base = {
        "source_record_id": "OSM-NODE-1",
        "qa_status": "passed",
        "reported_status": "operational",
        "access_classification": "OPEN",
        "station_accessibility": "yes",
        "total_power_kw": 60.0,
        "is_synthetic": False,
    }
    assert is_eligible_public_supply_station(base) is True
    assert is_eligible_public_supply_station({**base, "station_accessibility": "private"}) is False
    assert (
        is_eligible_public_supply_station({**base, "station_accessibility": "customers"})
        is False
    )
    assert is_eligible_public_supply_station({**base, "station_accessibility": "unknown"}) is False
    assert (
        is_eligible_public_supply_station({**base, "reported_status": "under_construction"})
        is False
    )
    assert is_eligible_public_supply_station({**base, "qa_status": "rejected"}) is False
    assert (
        is_eligible_public_supply_station({**base, "access_classification": "RESTRICTED"})
        is False
    )
    assert (
        is_eligible_public_supply_station(
            {**base, "raw_payload": {"data_status": "unverified_sample_seed"}}
        )
        is False
    )


def test_prepare_zone_supply_inputs_returns_contract_and_zone_grouping() -> None:
    sample_stations = [
        {
            "source_record_id": "OSM-NODE-VALID",
            "latitude": 18.5912,
            "longitude": 73.7389,
            "qa_status": "passed",
            "reported_status": "operational",
            "access_classification": "OPEN",
            "station_accessibility": "yes",
            "total_power_kw": 50.0,
            "source_id": "SRC-OSM-01",
            "source_name": "OpenStreetMap Overpass",
            "is_synthetic": False,
        },
        {
            "source_record_id": "OSM-NODE-PRIVATE",
            "latitude": 18.5912,
            "longitude": 73.7389,
            "qa_status": "passed",
            "reported_status": "operational",
            "access_classification": "OPEN",
            "station_accessibility": "private",
            "total_power_kw": 22.0,
            "is_synthetic": False,
        },
    ]

    result = prepare_zone_supply_inputs(
        sample_stations, utilisation=0.30, operating_hours=18.0
    )
    assert len(result["eligible_stations"]) == 1
    assert len(result["excluded_stations"]) == 1

    station = result["eligible_stations"][0]
    assert station["source_record_id"] == "OSM-NODE-VALID"
    assert station["utilisation"] == 0.30
    assert station["operating_hours"] == 18.0
    assert station["access_classification"] == "OPEN"
    assert station["station_accessibility"] == "yes"
    assert "UNASSIGNED" in result["by_zone"]
