"""PostGIS integration test for assign_station_zones_postgis using zones.zone_code."""

from __future__ import annotations

import os
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text

from services.etl.loading.postgis_loader import load_zones_to_postgis
from services.etl.mapping.zone_adapter import assign_station_zones_postgis

ROOT = Path(__file__).resolve().parents[2]
ZONES_GEOJSON = ROOT / "data" / "sample" / "pune_pilot_zones.geojson"


@pytest.mark.skipif(
    not os.getenv("PUNE_OSM_TEST_DATABASE_URL"),
    reason="Set PUNE_OSM_TEST_DATABASE_URL to run isolated PostGIS integration tests.",
)
def test_assign_station_zones_postgis_uses_zone_code_and_avoids_double_counting() -> None:
    engine = create_engine(os.environ["PUNE_OSM_TEST_DATABASE_URL"])
    load_zones_to_postgis(engine, ZONES_GEOJSON)

    with engine.begin() as conn:
        conn.execute(text("DELETE FROM stations WHERE source_record_id = 'TEST-POSTGIS-ZONE-1'"))
        conn.execute(
            text(
                """
                INSERT INTO stations (
                    source_record_id, source_name, station_name, geom, qa_status,
                    reported_status, access_classification, is_synthetic
                )
                VALUES (
                    'TEST-POSTGIS-ZONE-1',
                    'OpenStreetMap Overpass',
                    'Hinjewadi Test Charger',
                    ST_SetSRID(ST_MakePoint(73.7389, 18.5912), 4326),
                    'passed',
                    'operational',
                    'OPEN',
                    FALSE
                )
                """
            )
        )

    rows = assign_station_zones_postgis(engine)
    matched = [r for r in rows if r["source_record_id"] == "TEST-POSTGIS-ZONE-1"]
    assert len(matched) == 1
    assert matched[0]["zone_id"] == "PNQ-PAZ-01"
    assert matched[0]["zone_assignment_status"] == "assigned"

    with engine.begin() as conn:
        conn.execute(text("DELETE FROM stations WHERE source_record_id = 'TEST-POSTGIS-ZONE-1'"))
