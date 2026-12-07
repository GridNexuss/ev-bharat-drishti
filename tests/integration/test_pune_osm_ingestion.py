from __future__ import annotations

import json
import os
from pathlib import Path

import pytest
from app.database.models import DataSource, Station
from app.database.session import get_db
from app.main import app
from fastapi.testclient import TestClient
from geoalchemy2.elements import WKTElement
from sqlalchemy import create_engine, delete, func, select, text
from sqlalchemy.orm import Session, sessionmaker

from scripts.ingest_pune_osm_stations import (
    SOURCE_ID,
    ingest_pune_osm_stations,
    register_osm_source,
)
from services.etl.validation.qa_checks import run_station_qa_pipeline

ROOT = Path(__file__).resolve().parents[2]
OSM_GEOJSON = ROOT / "data" / "processed" / "pune_osm_stations_raw.geojson"
CURATED_SEED_IDS = {"OSM-NODE-1001", "EVY-PUNE-2001", "OSM-NODE-1002"}


@pytest.mark.skipif(
    not os.getenv("PUNE_OSM_TEST_DATABASE_URL"),
    reason="Set PUNE_OSM_TEST_DATABASE_URL to an isolated, migrated PostGIS database",
)
def test_pune_osm_ingestion_registers_source_and_reports_api_counts() -> None:
    database_url = os.environ["PUNE_OSM_TEST_DATABASE_URL"]
    database_engine = create_engine(database_url, pool_pre_ping=True)
    test_session = sessionmaker(bind=database_engine, expire_on_commit=False)

    with test_session() as db:
        assert db.scalar(select(func.count()).select_from(Station)) == 0, (
            "The isolated PostGIS test database must not contain station rows."
        )

    original_overrides = app.dependency_overrides.copy()

    def override_get_db():
        with test_session() as db:
            yield db

    app.dependency_overrides[get_db] = override_get_db
    try:
        register_osm_source(database_engine)
        _insert_curated_seeds(test_session)

        result = ingest_pune_osm_stations(database_engine, OSM_GEOJSON)
        second_result = ingest_pune_osm_stations(database_engine, OSM_GEOJSON)

        assert result["load_summary"]["loaded_count"] == 38
        assert result["load_summary"]["skipped_count"] == 0
        assert second_result["load_summary"]["loaded_count"] == 38
        assert second_result["load_summary"]["skipped_count"] == 0
        with test_session() as db:
            assert db.get(DataSource, SOURCE_ID) is not None
            assert db.scalar(
                text(
                    "SELECT count(*) FROM stations "
                    "WHERE raw_payload->>'data_status' = 'unverified_sample_seed'"
                )
            ) == 3
            assert db.scalar(
                select(func.count())
                .select_from(Station)
                .where(Station.source_name == "OpenStreetMap Overpass")
            ) == 38

        with TestClient(app) as client:
            response = client.get("/api/v1/stations")

        assert response.status_code == 200
        payload = response.json()
        assert payload["pagination"]["total"] == 41
        assert len(payload["features"]) == 41
        assert {
            feature["properties"]["source_record_id"]
            for feature in payload["features"]
            if feature["properties"]["source_name"] != "OpenStreetMap Overpass"
        } == CURATED_SEED_IDS
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(original_overrides)
        _remove_test_records(test_session)
        database_engine.dispose()


def _insert_curated_seeds(
    test_session: sessionmaker[Session],
) -> None:
    sample_path = ROOT / "data" / "sample" / "pune_stations_sample.json"
    sample_records = json.loads(sample_path.read_text(encoding="utf-8"))
    seeds = [record for record in sample_records if record["source_record_id"] in CURATED_SEED_IDS]
    assert len(seeds) == 3

    qa_records = run_station_qa_pipeline(seeds)["records"]
    with test_session.begin() as db:
        for record in qa_records:
            record_id = record["source_record_id"]
            raw_payload = {
                **record,
                "data_status": "unverified_sample_seed",
            }
            db.add(
                Station(
                    source_id=SOURCE_ID if record_id.startswith("OSM-") else None,
                    source_name=record["source_name"],
                    source_record_id=record_id,
                    source_url=record["source_url"],
                    access_classification=record["access_classification"],
                    station_name=record["station_name"],
                    operator=record["operator"],
                    connectors=record["connectors"],
                    reported_status=record["reported_status"],
                    qa_status=record["qa_status"],
                    qa_flags=record["qa_flags"],
                    raw_payload=raw_payload,
                    is_synthetic=False,
                    geom=WKTElement(
                        f"POINT({record['longitude']} {record['latitude']})",
                        srid=4326,
                    ),
                )
            )


def _remove_test_records(test_session: sessionmaker[Session]) -> None:
    geojson = json.loads(OSM_GEOJSON.read_text(encoding="utf-8"))
    osm_ids = {
        feature["properties"]["station_code"]
        for feature in geojson["features"]
    }
    with test_session.begin() as db:
        db.execute(
            delete(Station).where(
                Station.source_record_id.in_(osm_ids | CURATED_SEED_IDS)
            )
        )
        db.execute(delete(DataSource).where(DataSource.source_id == SOURCE_ID))
