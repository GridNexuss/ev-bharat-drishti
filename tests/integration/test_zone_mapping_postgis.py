"""PostGIS integration test for assign_station_zones_postgis with disposable DB guards."""

from __future__ import annotations

import os
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

from services.etl.loading.postgis_loader import load_zones_to_postgis
from services.etl.mapping.zone_adapter import assign_station_zones_postgis
from tests.integration.test_pune_osm_ingestion import (
    _validate_test_database_name,
    _verify_empty_test_database,
)

ROOT = Path(__file__).resolve().parents[2]
ZONES_GEOJSON = ROOT / "data" / "sample" / "pune_pilot_zones.geojson"


@pytest.mark.skipif(
    not os.getenv("PUNE_OSM_TEST_DATABASE_URL"),
    reason="Set PUNE_OSM_TEST_DATABASE_URL to a uniquely named disposable PostGIS database.",
)
def test_assign_station_zones_postgis_uses_zone_code_and_preserves_provenance() -> None:
    database_url = os.environ["PUNE_OSM_TEST_DATABASE_URL"]
    expected_database = _validate_test_database_name(make_url(database_url).database)
    engine = create_engine(database_url, pool_pre_ping=True)

    test_ids = ("TEST-POSTGIS-ZONE-1", "TEST-POSTGIS-OUTSIDE-1")
    try:
        _verify_empty_test_database(engine, expected_database)
        load_zones_to_postgis(engine, ZONES_GEOJSON)

        with engine.begin() as conn:
            conn.execute(
                text(
                    """
                    INSERT INTO stations (
                        source_record_id, source_name, source_url, station_name,
                        connectors, total_power_kw, geom, qa_status, qa_flags,
                        reported_status, access_classification, raw_payload, is_synthetic
                    )
                    VALUES
                    (
                        'TEST-POSTGIS-ZONE-1',
                        'OpenStreetMap Overpass',
                        'https://www.openstreetmap.org/node/999001',
                        'Hinjewadi Test Charger',
                        '[{"type": "CCS2", "power_kw": 60}]'::jsonb,
                        60.0,
                        ST_SetSRID(ST_MakePoint(73.7389, 18.5912), 4326),
                        'passed',
                        '[]'::jsonb,
                        'operational',
                        'OPEN',
                        '{"properties": {"station_accessibility": "yes", '
                        '"data_status": "verified_test"}}'::jsonb,
                       
                        FALSE
                    ),
                    (
                        'TEST-POSTGIS-OUTSIDE-1',
                        'OpenStreetMap Overpass',
                        'https://www.openstreetmap.org/node/999002',
                        'Outside Pune Pilot Charger',
                        '[]'::jsonb,
                        NULL,
                        ST_SetSRID(ST_MakePoint(72.8777, 19.0760), 4326),
                        'passed',
                        '["missing_power"]'::jsonb,
                        'operational',
                        'OPEN',
                        '{"properties": {"station_accessibility": "yes"}}'::jsonb,
                        FALSE
                    )
                    """
                )
            )

        rows = {r["source_record_id"]: r for r in assign_station_zones_postgis(engine)}

        inside = rows["TEST-POSTGIS-ZONE-1"]
        assert inside["zone_code"] == "PNQ-PAZ-01"
        assert inside["zone_id"] == "PNQ-PAZ-01"
        assert inside["zone_assignment_status"] == "assigned"
        assert inside["total_power_kw"] == 60.0
        assert len(inside["connectors"]) == 1
        assert inside["source_url"] == "https://www.openstreetmap.org/node/999001"
        assert inside["station_accessibility"] == "yes"
        assert inside["data_status"] == "verified_test"
        assert inside["zone_boundary_provenance"]["zone_code"] == "PNQ-PAZ-01"
        assert inside["zone_boundary_provenance"]["is_synthetic"] is True

        outside = rows["TEST-POSTGIS-OUTSIDE-1"]
        assert outside["zone_code"] is None
        assert outside["zone_assignment_status"] == "outside"
        assert outside["total_power_kw"] is None
        assert outside["qa_flags"] == ["missing_power"]
    finally:
        with engine.begin() as conn:
            conn.execute(
                text("DELETE FROM stations WHERE source_record_id = ANY(:ids)"),
                {"ids": list(test_ids)},
            )
            conn.execute(text("DELETE FROM zones"))
        engine.dispose()