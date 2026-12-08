from __future__ import annotations

import json
import os
import re
from collections import Counter
from datetime import date
from pathlib import Path

import pytest
from app.database.models import DataSource, Station
from app.database.session import get_db
from app.main import app
from fastapi.testclient import TestClient
from geoalchemy2.elements import WKTElement
from sqlalchemy import create_engine, delete, func, inspect, select, text, tuple_
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session, sessionmaker

from scripts.correct_synthetic_station_provenance import (
    DATA_STATUS as CORRECTION_DATA_STATUS,
)
from scripts.correct_synthetic_station_provenance import (
    TARGET_SOURCE_NAME,
    TARGET_SOURCE_RECORD_ID,
    TARGET_STATION_ID,
    TARGET_STATION_NAME,
    CorrectionSafetyError,
    correct_station_provenance,
)
from scripts.ingest_pune_osm_stations import (
    SOURCE_ID,
    SOURCE_METADATA,
    ingest_pune_osm_stations,
    register_osm_source,
)
from services.etl.ingestion.station_importer import ingest_stations_geojson
from services.etl.loading.postgis_loader import load_stations_to_postgis
from services.etl.validation.qa_checks import run_station_qa_pipeline

ROOT = Path(__file__).resolve().parents[2]
OSM_GEOJSON = ROOT / "data" / "processed" / "pune_osm_stations_raw.geojson"
SAMPLE_PATH = ROOT / "data" / "sample" / "pune_stations_sample.json"
CURATED_SEED_IDS = {"OSM-NODE-1001", "EVY-PUNE-2001", "OSM-NODE-1002"}
DISPOSABLE_DATABASE_RE = re.compile(r"^evbharat_pune_osm_test_[a-f0-9]{12}$")
SYSTEM_DATABASES = {"postgres", "template0", "template1"}


def _validate_test_database_name(name: str | None) -> str:
    if not name or name.lower() in SYSTEM_DATABASES or name.lower() == "evbharat":
        raise ValueError("PUNE_OSM_TEST_DATABASE_URL must target a disposable test database")
    if not DISPOSABLE_DATABASE_RE.fullmatch(name):
        raise ValueError(
            "Disposable database name must match evbharat_pune_osm_test_<12 hex characters>"
        )
    return name


def _verify_empty_test_database(
    database_engine, expected_database: str
) -> dict[str, int | str]:
    with database_engine.connect() as connection:
        actual_database = connection.scalar(text("SELECT current_database()"))
        if actual_database != expected_database:
            raise ValueError("Connected database does not match the disposable test target")

        table_names = set(inspect(connection).get_table_names())
        required_tables = {"stations", "zones", "data_sources", "alembic_version"}
        missing_tables = required_tables - table_names
        if missing_tables:
            raise ValueError("Disposable test database is not migrated to the application schema")

        migration_revision = connection.scalar(
            text("SELECT version_num FROM alembic_version")
        )
        if not migration_revision:
            raise ValueError("Disposable test database has no Alembic revision")

        counts = {
            "stations": connection.scalar(text("SELECT count(*) FROM stations")),
            "zones": connection.scalar(text("SELECT count(*) FROM zones")),
            "data_sources": connection.scalar(text("SELECT count(*) FROM data_sources")),
        }
        if any(counts.values()):
            raise ValueError("Disposable test database application tables must be empty")

    return {"database": actual_database, "migration_revision": migration_revision, **counts}


def _insert_curated_seeds(test_session: sessionmaker[Session]) -> list[tuple[str, str]]:
    sample_records = json.loads(SAMPLE_PATH.read_text(encoding="utf-8"))
    seeds = [
        record
        for record in sample_records
        if record["source_record_id"] in CURATED_SEED_IDS
    ]
    assert len(seeds) == 3
    assert all(
        record.get("data_status") == "unverified_sample_seed" for record in seeds
    )

    qa_records = run_station_qa_pipeline(seeds)["records"]
    owned_keys: list[tuple[str, str]] = []
    with test_session.begin() as db:
        for record in qa_records:
            record_id = record["source_record_id"]
            data_status = record["data_status"]
            raw_payload = {
                **record,
                "data_status": data_status,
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
                    is_synthetic=bool(record.get("is_synthetic", False)),
                    geom=WKTElement(
                        f"POINT({record['longitude']} {record['latitude']})",
                        srid=4326,
                    ),
                )
            )
            owned_keys.append((record["source_name"], record_id))
    return owned_keys


def _remove_test_records(
    test_session: sessionmaker[Session],
    osm_ids: set[str],
    seed_keys: list[tuple[str, str]],
) -> None:
    owned_keys = [("OpenStreetMap Overpass", record_id) for record_id in osm_ids]
    owned_keys.extend(seed_keys)
    with test_session.begin() as db:
        db.execute(
            delete(Station).where(
                tuple_(Station.source_name, Station.source_record_id).in_(owned_keys)
            )
        )
        remaining_source_records = db.scalar(
            select(func.count()).select_from(Station).where(Station.source_id == SOURCE_ID)
        )
        if not remaining_source_records:
            db.execute(
                delete(DataSource).where(
                    DataSource.source_id == SOURCE_ID,
                    DataSource.source_name == SOURCE_METADATA["source_name"],
                )
            )


def test_disposable_database_name_guard_rejects_unsafe_targets() -> None:
    for name in (
        "evbharat",
        "postgres",
        "template0",
        "evbharat_test",
        "evbharat_pune_osm_test_not-a-token",
    ):
        with pytest.raises(ValueError):
            _validate_test_database_name(name)


@pytest.mark.skipif(
    not os.getenv("PUNE_OSM_TEST_DATABASE_URL"),
    reason="Set PUNE_OSM_TEST_DATABASE_URL to a uniquely named disposable PostGIS database",
)
def test_pune_osm_ingestion_registers_source_and_reports_api_counts() -> None:
    database_url = os.environ["PUNE_OSM_TEST_DATABASE_URL"]
    expected_database = _validate_test_database_name(make_url(database_url).database)
    database_engine = create_engine(database_url, pool_pre_ping=True)
    test_session = sessionmaker(bind=database_engine, expire_on_commit=False)
    original_overrides = app.dependency_overrides.copy()
    writes_started = False
    seed_keys: list[tuple[str, str]] = []
    geojson = json.loads(OSM_GEOJSON.read_text(encoding="utf-8"))
    osm_ids = {
        feature["properties"]["station_code"] for feature in geojson["features"]
    }

    def override_get_db():
        with test_session() as db:
            yield db

    try:
        database_snapshot = _verify_empty_test_database(database_engine, expected_database)
        assert database_snapshot["stations"] == 0
        assert database_snapshot["zones"] == 0
        assert database_snapshot["data_sources"] == 0

        writes_started = True
        register_osm_source(database_engine)
        seed_keys = _insert_curated_seeds(test_session)

        first_result = ingest_pune_osm_stations(database_engine, OSM_GEOJSON)
        second_result = ingest_pune_osm_stations(database_engine, OSM_GEOJSON)
        assert first_result["load_summary"] == {"loaded_count": 38, "skipped_count": 0}
        assert second_result["load_summary"] == {"loaded_count": 38, "skipped_count": 0}

        with test_session() as db:
            source = db.get(DataSource, SOURCE_ID)
            assert source is not None
            assert source.access_classification == "OPEN"
            assert source.licence_or_access_basis == "ODbL (attribution and share-alike required)"
            assert source.geographic_coverage == SOURCE_METADATA["geographic_coverage"]

            osm_stations = db.scalars(
                select(Station).where(Station.source_name == "OpenStreetMap Overpass")
            ).all()
            assert len(osm_stations) == 38
            assert {station.source_record_id for station in osm_stations} == osm_ids
            assert all(station.access_classification == "OPEN" for station in osm_stations)
            assert all(station.reported_status == "unknown" for station in osm_stations)
            assert all(station.effective_date == date(2026, 3, 15) for station in osm_stations)
            assert all(station.fetched_at is None for station in osm_stations)
            assert all(
                station.source_url
                and station.source_url.startswith("https://www.openstreetmap.org/")
                for station in osm_stations
            )
            assert all(
                station.raw_payload["properties"]["raw_tags"].get("access")
                == station.raw_payload["properties"]["station_accessibility"]
                for station in osm_stations
                if station.raw_payload["properties"]["station_accessibility"] != "unknown"
            )
            accessibility_counts = Counter(
                station.raw_payload["properties"]["station_accessibility"]
                for station in osm_stations
            )
            assert accessibility_counts == {
                "yes": 16,
                "customers": 4,
                "private": 1,
                "unknown": 17,
            }
            assert db.scalar(
                select(func.count())
                .select_from(Station)
                .where(func.ST_SRID(Station.geom) == 4326)
            ) == 41
            assert db.scalar(
                text(
                    "SELECT count(*) FROM stations "
                    "WHERE raw_payload->>'data_status' = 'unverified_sample_seed'"
                )
            ) == 3

        app.dependency_overrides[get_db] = override_get_db
        with TestClient(app) as client:
            response = client.get("/api/v1/stations")
            assert response.status_code == 200
            payload = response.json()
            assert payload["pagination"]["total"] == 41
            assert len(payload["features"]) == 41
            api_osm = [
                feature["properties"]
                for feature in payload["features"]
                if feature["properties"]["source_name"] == "OpenStreetMap Overpass"
            ]
            assert len(api_osm) == 38
            assert all(item["access_classification"] == "OPEN" for item in api_osm)
            assert all(item["reported_status"] == "unknown" for item in api_osm)
            assert all(item["effective_date"] == "2026-03-15" for item in api_osm)
            assert (
                Counter(item["station_accessibility"] for item in api_osm)
                == accessibility_counts
            )
            api_seeds = [
                feature["properties"]
                for feature in payload["features"]
                if feature["properties"].get("data_status") == "unverified_sample_seed"
            ]
            assert len(api_seeds) == 3

            detail_id = next(
                feature["id"]
                for feature in payload["features"]
                if feature["properties"]["source_record_id"] in osm_ids
            )
            detail = client.get(f"/api/v1/stations/{detail_id}")
            assert detail.status_code == 200
            detail_payload = detail.json()
            assert detail_payload["access_classification"] == "OPEN"
            assert detail_payload["station_accessibility"] in {
                "yes",
                "customers",
                "private",
                "unknown",
            }
            assert detail_payload["reported_status"] == "unknown"
    finally:
        try:
            if writes_started:
                _remove_test_records(test_session, osm_ids, seed_keys)
        finally:
            app.dependency_overrides.clear()
            app.dependency_overrides.update(original_overrides)
            database_engine.dispose()


@pytest.mark.skipif(
    not os.getenv("PUNE_OSM_TEST_DATABASE_URL"),
    reason="Set PUNE_OSM_TEST_DATABASE_URL to a uniquely named disposable PostGIS database",
)
def test_synthetic_sample_ingestion_api_and_correction_safeguards(tmp_path: Path) -> None:
    database_url = os.environ["PUNE_OSM_TEST_DATABASE_URL"]
    expected_database = _validate_test_database_name(make_url(database_url).database)
    database_engine = create_engine(database_url, pool_pre_ping=True)
    test_session = sessionmaker(bind=database_engine, expire_on_commit=False)
    original_overrides = app.dependency_overrides.copy()
    seed_key = (TARGET_SOURCE_NAME, TARGET_SOURCE_RECORD_ID)
    writes_started = False

    def override_get_db():
        with test_session() as db:
            yield db

    try:
        snapshot = _verify_empty_test_database(database_engine, expected_database)
        assert snapshot["stations"] == snapshot["zones"] == snapshot["data_sources"] == 0

        sample_records = json.loads(SAMPLE_PATH.read_text(encoding="utf-8"))
        sample = next(
            row for row in sample_records if row["source_record_id"] == TARGET_SOURCE_RECORD_ID
        )
        feature = {
            "type": "Feature",
            "id": TARGET_SOURCE_RECORD_ID,
            "is_synthetic": True,
            "data_status": "unverified_sample_seed",
            "properties": {key: value for key, value in sample.items() if key != "data_status"},
            "geometry": {
                "type": "Point",
                "coordinates": [sample["longitude"], sample["latitude"]],
            },
        }
        source_path = tmp_path / "synthetic_sample.geojson"
        source_path.write_text(
            json.dumps({"type": "FeatureCollection", "features": [feature]}),
            encoding="utf-8",
        )
        imported = ingest_stations_geojson(
            source_path,
            source_name=sample["source_name"],
            source_url=sample["source_url"],
            fetched_at=None,
        )
        qa_records = run_station_qa_pipeline(imported)["records"]
        assert qa_records[0]["is_synthetic"] is True
        assert qa_records[0]["data_status"] == "unverified_sample_seed"
        assert qa_records[0]["station_accessibility"] == "unknown"

        writes_started = True
        loaded = load_stations_to_postgis(
            database_engine,
            qa_records,
            include_needs_review=True,
            source_id=None,
        )
        assert loaded == {"loaded_count": 1, "skipped_count": 0}

        with test_session() as db:
            station = db.scalar(
                select(Station).where(
                    Station.source_name == TARGET_SOURCE_NAME,
                    Station.source_record_id == TARGET_SOURCE_RECORD_ID,
                )
            )
            assert station is not None
            assert station.source_id is None
            assert station.is_synthetic is True
            assert station.raw_payload["properties"]["is_synthetic"] is True
            assert station.raw_payload["properties"]["data_status"] == "unverified_sample_seed"
            station_id = station.id

        app.dependency_overrides[get_db] = override_get_db
        with TestClient(app) as client:
            listing = client.get("/api/v1/stations", params={"include_synthetic": "true"})
            assert listing.status_code == 200
            api_station = next(
                feature["properties"]
                for feature in listing.json()["features"]
                if feature["properties"]["source_record_id"] == TARGET_SOURCE_RECORD_ID
            )
            assert api_station["is_synthetic"] is True
            assert api_station["data_status"] == "unverified_sample_seed"
            assert api_station["station_accessibility"] == "unknown"

            detail = client.get(f"/api/v1/stations/{station_id}")
            assert detail.status_code == 200
            detail_payload = detail.json()
            assert detail_payload["is_synthetic"] is True
            assert detail_payload["data_status"] == "unverified_sample_seed"
            assert detail_payload["station_accessibility"] == "unknown"

        # Replace the disposable row with the exact legacy shape to exercise the
        # correction script's dry-run, authorization, one-row update and idempotency.
        with test_session.begin() as db:
            db.execute(
                delete(Station).where(
                    Station.source_name == TARGET_SOURCE_NAME,
                    Station.source_record_id == TARGET_SOURCE_RECORD_ID,
                )
            )
            legacy_payload = {**sample, "is_synthetic": True}
            legacy_payload.pop("data_status", None)
            db.add(
                Station(
                    id=TARGET_STATION_ID,
                    source_id=None,
                    source_name=TARGET_SOURCE_NAME,
                    source_record_id=TARGET_SOURCE_RECORD_ID,
                    source_url=sample["source_url"],
                    access_classification=sample["access_classification"],
                    fetched_at=None,
                    station_name=TARGET_STATION_NAME,
                    operator=sample["operator"],
                    connectors=sample["connectors"],
                    reported_status=sample["reported_status"],
                    qa_status="passed",
                    qa_flags=[],
                    raw_payload=legacy_payload,
                    is_synthetic=True,
                    geom=WKTElement(
                        f"POINT({sample['longitude']} {sample['latitude']})",
                        srid=4326,
                    ),
                )
            )

        with test_session() as db:
            legacy_station = db.get(Station, TARGET_STATION_ID)
            assert legacy_station is not None
            before_payload = dict(legacy_station.raw_payload)
            before_fields = {
                "source_id": legacy_station.source_id,
                "source_name": legacy_station.source_name,
                "source_record_id": legacy_station.source_record_id,
                "station_name": legacy_station.station_name,
                "reported_status": legacy_station.reported_status,
                "qa_status": legacy_station.qa_status,
                "qa_flags": list(legacy_station.qa_flags),
                "is_synthetic": legacy_station.is_synthetic,
                "updated_at": legacy_station.updated_at,
            }

        with pytest.raises(CorrectionSafetyError, match="expected correction target"):
            correct_station_provenance(
                database_engine,
                expected_database="evbharat_wrong_target",
            )
        with test_session() as db:
            assert db.get(Station, TARGET_STATION_ID).raw_payload == before_payload

        dry_run = correct_station_provenance(
            database_engine,
            expected_database=expected_database,
        )
        assert dry_run["status"] == "dry_run"
        with test_session() as db:
            assert db.get(Station, TARGET_STATION_ID).raw_payload == before_payload

        with pytest.raises(CorrectionSafetyError, match="both --apply"):
            correct_station_provenance(
                database_engine,
                expected_database=expected_database,
                apply=True,
            )

        corrected = correct_station_provenance(
            database_engine,
            expected_database=expected_database,
            apply=True,
            authorize_write=True,
        )
        assert corrected["status"] == "corrected"
        assert corrected["affected_rows"] == 1
        with test_session() as db:
            corrected_station = db.get(Station, TARGET_STATION_ID)
            assert corrected_station is not None
            assert corrected_station.raw_payload == {
                **before_payload,
                "data_status": CORRECTION_DATA_STATUS,
            }
            assert {
                "source_id": corrected_station.source_id,
                "source_name": corrected_station.source_name,
                "source_record_id": corrected_station.source_record_id,
                "station_name": corrected_station.station_name,
                "reported_status": corrected_station.reported_status,
                "qa_status": corrected_station.qa_status,
                "qa_flags": list(corrected_station.qa_flags),
                "is_synthetic": corrected_station.is_synthetic,
                "updated_at": corrected_station.updated_at,
            } == before_fields

        repeated = correct_station_provenance(
            database_engine,
            expected_database=expected_database,
            apply=True,
            authorize_write=True,
        )
        assert repeated["status"] == "already_corrected"
        assert repeated["affected_rows"] == 0
    finally:
        try:
            if writes_started:
                with test_session.begin() as db:
                    db.execute(
                        delete(Station).where(
                            Station.source_name == seed_key[0],
                            Station.source_record_id == seed_key[1],
                        )
                    )
        finally:
            app.dependency_overrides.clear()
            app.dependency_overrides.update(original_overrides)
            database_engine.dispose()
