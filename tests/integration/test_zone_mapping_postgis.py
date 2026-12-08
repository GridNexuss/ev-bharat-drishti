"""PostGIS integration test for assign_station_zones_postgis with disposable DB guards."""

from __future__ import annotations

import os
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

from services.etl.loading.postgis_loader import load_zones_to_postgis
from services.etl.mapping.zone_adapter import (
    assign_station_zones_postgis,
    assign_zones_to_stations,
    load_canonical_zone_polygons,
    resolve_canonical_zone_id,
)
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
def test_assign_station_zones_postgis_uses_zone_code_and_matches_geojson_parity() -> None:
    database_url = os.environ["PUNE_OSM_TEST_DATABASE_URL"]
    expected_database = _validate_test_database_name(make_url(database_url).database)
    engine = create_engine(database_url, pool_pre_ping=True)

    zone_features = load_canonical_zone_polygons(ZONES_GEOJSON)
    owned_zone_codes = [
        code
        for f in zone_features
        if (
            code := resolve_canonical_zone_id(
                f.get("properties", {}).get("zone_code")
                or f.get("properties", {}).get("zone_id")
            )
        )
    ]
    assert len(owned_zone_codes) == 10

    # Pick a vertex from PNQ-PAZ-01 to verify exact boundary ST_Covers parity
    paz01_feature = next(
        f
        for f in zone_features
        if resolve_canonical_zone_id(
            f.get("properties", {}).get("zone_code")
            or f.get("properties", {}).get("zone_id")
        )
        == "PNQ-PAZ-01"
    )
    boundary_lon, boundary_lat = paz01_feature["geometry"]["coordinates"][0][0]

    test_stations = [
        {
            "source_record_id": "TEST-POSTGIS-ZONE-1",
            "longitude": 73.7389,
            "latitude": 18.5912,
        },
        {
            "source_record_id": "TEST-POSTGIS-OUTSIDE-1",
            "longitude": 72.8777,
            "latitude": 19.0760,
        },
        {
            "source_record_id": "TEST-POSTGIS-BOUNDARY-1",
            "longitude": boundary_lon,
            "latitude": boundary_lat,
        },
    ]
    test_ids = [s["source_record_id"] for s in test_stations]
    writes_started = False

    try:
        _verify_empty_test_database(engine, expected_database)
        writes_started = True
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
                    ),
                    (
                        'TEST-POSTGIS-BOUNDARY-1',
                        'OpenStreetMap Overpass',
                        'https://www.openstreetmap.org/node/999003',
                        'Boundary Vertex Charger',
                        '[]'::jsonb,
                        NULL,
                        ST_SetSRID(ST_MakePoint(:b_lon, :b_lat), 4326),
                        'passed',
                        '[]'::jsonb,
                        'operational',
                        'OPEN',
                        '{"properties": {"station_accessibility": "yes"}}'::jsonb,
                        FALSE
                    )
                    """
                ),
                {"b_lon": boundary_lon, "b_lat": boundary_lat},
            )

        pg_rows = {r["source_record_id"]: r for r in assign_station_zones_postgis(engine)}
        gj_rows = {
            r["source_record_id"]: r
            for r in assign_zones_to_stations(test_stations, zone_features=zone_features)
        }

        # Verify PostGIS metadata + provenance
        inside = pg_rows["TEST-POSTGIS-ZONE-1"]
        assert inside["zone_code"] == "PNQ-PAZ-01"
        assert inside["zone_assignment_status"] == "assigned"
        assert inside["total_power_kw"] == 60.0
        assert len(inside["connectors"]) == 1
        assert inside["source_url"] == "https://www.openstreetmap.org/node/999001"
        assert inside["station_accessibility"] == "yes"
        assert inside["data_status"] == "verified_test"
        assert inside["zone_boundary_provenance"]["zone_code"] == "PNQ-PAZ-01"
        assert inside["zone_boundary_provenance"]["is_synthetic"] is True

        # Verify exact GeoJSON vs PostGIS parity across inside, outside, and boundary
        for sid in test_ids:
            assert pg_rows[sid]["zone_code"] == gj_rows[sid]["zone_code"]
            assert (
                pg_rows[sid]["zone_assignment_status"]
                == gj_rows[sid]["zone_assignment_status"]
            )
            assert pg_rows[sid]["candidate_zone_ids"] == gj_rows[sid]["candidate_zone_ids"]
    finally:
        if writes_started:
            with engine.begin() as conn:
                conn.execute(
                    text("DELETE FROM stations WHERE source_record_id = ANY(:ids)"),
                    {"ids": test_ids},
                )
                conn.execute(
                    text("DELETE FROM zones WHERE zone_code = ANY(:codes)"),
                    {"codes": owned_zone_codes},
                )
        engine.dispose()
