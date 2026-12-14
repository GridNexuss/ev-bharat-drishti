from __future__ import annotations

import json
from pathlib import Path

from services.etl.loading.postgis_loader import (
    build_station_upsert_sql,
    build_zone_upsert_sql,
    prepare_station_load_rows,
    prepare_zone_load_rows,
)
from services.etl.validation.qa_checks import run_station_qa_pipeline

ROOT = Path(__file__).resolve().parents[3]
SAMPLE_STATIONS_PATH = ROOT / "data" / "sample" / "pune_stations_sample.json"
SAMPLE_ZONES_PATH = ROOT / "data" / "sample" / "pune_pilot_zones.geojson"


def test_qa_pipeline_flags_swapped_and_out_of_bounds_records() -> None:
    raw_records = json.loads(SAMPLE_STATIONS_PATH.read_text(encoding="utf-8"))
    result = run_station_qa_pipeline(raw_records)

    assert result["summary"]["total_records"] == 5
    assert result["summary"]["passed_count"] == 3
    assert result["summary"]["needs_review_count"] == 2
    assert result["summary"]["rejected_count"] == 0
    assert result["summary"]["duplicate_candidate_count"] == 1

    by_id = {row["source_record_id"]: row for row in result["records"]}
    assert all(
        row["data_status"] == "unverified_sample_seed" for row in result["records"]
    )
    assert by_id["EVY-PUNE-2002"]["qa_status"] == "needs_review"
    assert "swapped_lat_lon_suspected" in by_id["EVY-PUNE-2002"]["qa_flags"]
    assert "outside_pune_district_bbox" in by_id["EVY-PUNE-2002"]["qa_flags"]
    assert by_id["OSM-NODE-1003"]["qa_status"] == "needs_review"
    assert "outside_pune_district_bbox" in by_id["OSM-NODE-1003"]["qa_flags"]


def test_prepare_station_load_rows_skips_needs_review_by_default() -> None:
    raw_records = json.loads(SAMPLE_STATIONS_PATH.read_text(encoding="utf-8"))
    qa_result = run_station_qa_pipeline(raw_records)

    ready, skipped = prepare_station_load_rows(qa_result["records"], srid=4326)
    assert len(ready) == 3
    assert len(skipped) == 2
    assert all(row["srid"] == 4326 for row in ready)
    assert all(row["is_synthetic"] is False for row in ready)
    assert all(
        json.loads(row["raw_payload"])["data_status"] == "unverified_sample_seed"
        for row in ready
    )


def test_prepare_station_load_rows_populates_source_qa_flags_and_raw_payload() -> None:
    records = [
        {
            "source_name": "ocm",
            "source_record_id": "OCM-101",
            "station_name": "Station One",
            "latitude": 18.5204,
            "longitude": 73.8567,
            "qa_status": "passed",
            "qa_flags": ["verified_coords"],
            "custom_extra": "abc",
        }
    ]
    ready, skipped = prepare_station_load_rows(records, source_id="SRC-OSM-01", srid=4326)

    assert skipped == []
    assert len(ready) == 1
    row = ready[0]
    assert row["source_id"] == "SRC-OSM-01"
    assert row["qa_status"] == "passed"
    assert json.loads(row["qa_flags"]) == ["verified_coords"]
    raw_payload = json.loads(row["raw_payload"])
    assert raw_payload["source_record_id"] == "OCM-101"
    assert raw_payload["custom_extra"] == "abc"


def test_station_accessibility_and_sample_status_are_persisted_in_nested_geojson() -> None:
    record = {
        "source_name": "OpenStreetMap Overpass",
        "source_record_id": "OSM-NODE-123",
        "station_name": "Example Charger",
        "latitude": 18.5204,
        "longitude": 73.8567,
        "qa_status": "passed",
        "access_classification": "OPEN",
        "station_accessibility": "customers",
        "data_status": "unverified_sample_seed",
        "raw_payload": {
            "type": "Feature",
            "properties": {
                "station_code": "OSM-NODE-123",
                "raw_tags": {"access": "customers"},
            },
            "geometry": {"type": "Point", "coordinates": [73.8567, 18.5204]},
        },
    }

    ready, skipped = prepare_station_load_rows([record])

    assert skipped == []
    payload = json.loads(ready[0]["raw_payload"])
    properties = payload["properties"]
    assert properties["raw_tags"]["access"] == "customers"
    assert properties["station_accessibility"] == "customers"
    assert properties["data_status"] == "unverified_sample_seed"


def test_prepare_station_load_rows_does_not_default_missing_qa_status_to_passed() -> None:
    records = [
        {
            "source_name": "ocm",
            "source_record_id": "OCM-NO-STATUS",
            "station_name": "Unreviewed Station",
            "latitude": 18.5204,
            "longitude": 73.8567,
        }
    ]
    ready, skipped = prepare_station_load_rows(records, srid=4326)

    assert ready == []
    assert len(skipped) == 1
    assert skipped[0]["source_record_id"] == "OCM-NO-STATUS"
    assert skipped[0].get("qa_status") is None


def test_prepare_zone_load_rows_maps_zone_id_to_zone_code_and_source_id() -> None:
    geojson_payload = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {
                    "zone_id": "PNQ-Z01",
                    "name": "Shivajinagar Core",
                    "zone_type": "urban_core",
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [
                        [
                            [73.84, 18.52],
                            [73.86, 18.52],
                            [73.86, 18.54],
                            [73.84, 18.54],
                            [73.84, 18.52],
                        ]
                    ],
                },
            }
        ],
    }
    tmp_path = ROOT / "tests" / "unit" / "test_etl" / "_tmp_zones_test.geojson"
    try:
        tmp_path.write_text(json.dumps(geojson_payload), encoding="utf-8")
        zone_rows = prepare_zone_load_rows(tmp_path, source_id="SRC-OGD-02", srid=4326)
    finally:
        if tmp_path.exists():
            tmp_path.unlink()

    assert len(zone_rows) == 1
    assert zone_rows[0]["zone_code"] == "PNQ-Z01"
    assert zone_rows[0]["source_id"] == "SRC-OGD-02"
    assert zone_rows[0]["srid"] == 4326


def test_prepare_zone_load_rows_and_sql_contracts() -> None:
    zone_rows = prepare_zone_load_rows(SAMPLE_ZONES_PATH, srid=4326)
    assert len(zone_rows) == 10
    assert all(row["srid"] == 4326 for row in zone_rows)
    assert all(row["is_synthetic"] is True for row in zone_rows)

    station_sql = build_station_upsert_sql()
    zone_sql = build_zone_upsert_sql()
    assert "source_id" in station_sql
    assert "qa_flags" in station_sql
    assert "raw_payload" in station_sql
    assert "ST_SetSRID(ST_MakePoint(:longitude, :latitude), :srid)" in station_sql
    assert "ON CONFLICT (source_name, source_record_id)" in station_sql

    assert "source_id" in zone_sql
    assert "ST_SetSRID(ST_GeomFromGeoJSON(:geojson_geom), :srid)" in zone_sql
    assert "ON CONFLICT (zone_code)" in zone_sql


def test_zone_upsert_safety_options_preserve_existing_geometry_and_source_identity() -> None:
    zone_sql = build_zone_upsert_sql(
        preserve_existing_geometry=True,
        merge_existing_properties=True,
        protect_existing_source_id=True,
        skip_unchanged=True,
    )

    assert "geom = EXCLUDED.geom" not in zone_sql
    assert "zones.properties || EXCLUDED.properties" in zone_sql
    assert "WHERE (zones.source_id IS NULL" in zone_sql
    assert "OR zones.source_id = EXCLUDED.source_id" in zone_sql
    assert "IS DISTINCT FROM" in zone_sql
