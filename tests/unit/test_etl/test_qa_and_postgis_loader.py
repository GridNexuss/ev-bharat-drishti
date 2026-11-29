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


def test_prepare_zone_load_rows_and_sql_contracts() -> None:
    zone_rows = prepare_zone_load_rows(SAMPLE_ZONES_PATH, srid=4326)
    assert len(zone_rows) == 10
    assert all(row["srid"] == 4326 for row in zone_rows)
    assert all(row["is_synthetic"] is True for row in zone_rows)

    station_sql = build_station_upsert_sql()
    zone_sql = build_zone_upsert_sql()
    assert "ST_SetSRID(ST_MakePoint(:longitude, :latitude), :srid)" in station_sql
    assert "ON CONFLICT (source_name, source_record_id)" in station_sql
    assert "ST_SetSRID(ST_GeomFromGeoJSON(:geojson_geom), :srid)" in zone_sql
    assert "ON CONFLICT (zone_code)" in zone_sql
