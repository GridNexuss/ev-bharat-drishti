"""Opt-in isolated PostGIS test; creates and drops only its guarded test database."""

from __future__ import annotations

import os
import re
import subprocess
import sys
from ipaddress import ip_interface
from pathlib import Path
from uuid import uuid4

import pytest
from app.api.v1.endpoints.analytics import (
    get_analytics_engine,
    get_analytics_input_provider,
)
from app.database.analytics_runs import (
    AnalyticsRunPersistenceError,
    get_analytics_run,
    get_analytics_zone_metrics,
    save_analytics_run,
)
from app.database.models import DataSource
from app.database.session import get_database_engine, get_db
from app.main import app
from app.services.analytics_input_provider import AnalyticsInputUnavailableError
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker

from scripts.ingest_pune_osm_stations import ingest_pune_osm_stations
from services.etl.loading.postgis_loader import load_zones_to_postgis

TEST_URL_ENV = "ANALYTICS_PERSISTENCE_TEST_URL"
DATABASE_NAME_PATTERN = re.compile(r"^evbharat_analytics_test_[a-f0-9]{12}$")
BASE_REVISION = "1a1f8a5fd382"
ROOT = Path(__file__).resolve().parents[2]
OSM_GEOJSON = ROOT / "data" / "processed" / "pune_osm_stations_raw.geojson"
ZONES_GEOJSON = ROOT / "data" / "sample" / "pune_pilot_zones.geojson"
PILOT_BOUNDARY_SOURCE_ID = "SRC-PILOT-BOUNDARY-01"
PILOT_BOUNDARY_SOURCE_NAME = "GridNexus Pilot Zone Fixture (WGS84)"
DEMO_GAI_BASELINE = {
    "PNQ-PAZ-01": 74.91,
    "PNQ-PAZ-02": 42.50,
    "PNQ-PAZ-03": 71.65,
    "PNQ-PAZ-04": 73.78,
    "PNQ-PAZ-05": 52.28,
    "PNQ-PAZ-06": 57.28,
    "PNQ-PAZ-07": 63.23,
    "PNQ-PAZ-08": 76.01,
    "PNQ-PAZ-09": 53.53,
    "PNQ-PAZ-10": 16.87,
}


def test_disposable_database_url_rejects_query_overrides(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv(
        TEST_URL_ENV,
        "postgresql+psycopg://tester:secret@localhost:5432/"
        "evbharat_analytics_test_0123456789ab?host=127.0.0.2",
    )
    with pytest.raises(pytest.fail.Exception, match="query parameters"):
        _connection_url()


def _connection_url() -> tuple[str, str]:
    value = os.environ.get(TEST_URL_ENV)
    if not value:
        pytest.skip(f"Set {TEST_URL_ENV} to enable isolated PostGIS persistence tests.")
    url = make_url(value)
    database_name = url.database or ""
    if not DATABASE_NAME_PATTERN.fullmatch(database_name):
        pytest.fail("Refusing database write: test database name fails the strict guard.")
    if url.host not in {"localhost", "127.0.0.1"} or url.port not in {None, 5432}:
        pytest.fail("Refusing database write: only local PostgreSQL on port 5432 is allowed.")
    if url.query:
        pytest.fail("Refusing database write: connection URL query parameters are not allowed.")
    admin_url = url.set(database="postgres")
    return url.render_as_string(hide_password=False), admin_url.render_as_string(
        hide_password=False
    )


def _zone(zone_code: str) -> dict[str, object]:
    return {
        "zone_code": zone_code,
        "data_status": "synthetic",
        "demand_kwh_day": None,
        "supply_kwh_day": None,
        "deficit_kwh_day": None,
        "ev_count": None,
        "charger_count": None,
        "ev_to_charger_ratio": None,
        "gai_components": {
            "energy_deficit_score": 0.5,
            "ev_to_charger_ratio_score": 0.4,
            "traffic_throughput_score": 0.6,
            "grid_risk_score": 0.3,
        },
        "gai_score": 45,
        "missing_components": [],
        "calculation_status": "complete",
        "model_version": "integration-test-v1",
        "source_ids": ["SYNTHETIC-01"],
        "source_names": ["Disposable synthetic test fixture"],
        "is_synthetic": True,
        "qa_flags": ["unverified_sample_seed"],
    }


def test_run_snapshot_is_atomic_retrievable_and_paginated() -> None:
    target_url, admin_url = _connection_url()
    admin_engine = create_engine(admin_url, isolation_level="AUTOCOMMIT")
    target_engine = None
    created = False
    database_name = make_url(target_url).database
    try:
        with admin_engine.connect() as connection:
            if connection.scalar(text("SELECT current_database()")) != "postgres":
                pytest.fail("Refusing database write: maintenance connection is not postgres.")
            found = connection.scalar(
                text("SELECT 1 FROM pg_database WHERE datname = :name"),
                {"name": database_name},
            )
            if found:
                pytest.fail("Refusing database write: unique test database already exists.")
            connection.execute(text(f'CREATE DATABASE "{database_name}"'))
            created = True

        # Confirm actual connection identity before Alembic can run any DDL.
        target_engine = create_engine(target_url)
        with target_engine.connect() as connection:
            current_database, server_address, server_port = connection.execute(
                text(
                    "SELECT current_database(), inet_server_addr()::text, inet_server_port()"
                )
            ).one()
            if current_database != database_name:
                pytest.fail("Refusing migration: connected database does not match test name.")
            if server_address is None:
                pytest.fail("Refusing migration: PostgreSQL did not report a server address.")
            try:
                ip_interface(server_address)
            except ValueError:
                pytest.fail("Refusing migration: PostgreSQL reported an invalid server address.")
            if server_port != (make_url(target_url).port or 5432):
                pytest.fail("Refusing migration: PostgreSQL server port does not match URL.")

        env = os.environ.copy()
        env["DATABASE_URL"] = target_url
        migration = subprocess.run(
            [sys.executable, "-m", "alembic", "upgrade", "head"],
            cwd=os.getcwd(),
            env=env,
            text=True,
            capture_output=True,
            check=False,
        )
        if migration.returncode:
            pytest.fail("Disposable database migration failed; command output suppressed.")

        with target_engine.connect() as connection:
            assert connection.scalar(text("SELECT current_database()")) == database_name
            assert (
                connection.scalar(text("SELECT version_num FROM alembic_version"))
                == "7c1a9d42e6b3"
            )
            connection.execute(
                text(
                    "INSERT INTO zones (zone_code, zone_name, zone_type, source_name, "
                    "is_synthetic, properties, geom) VALUES "
                    "('PNQ-PAZ-01', 'Synthetic test zone 1', 'test_fixture', "
                    "'synthetic_test_fixture', true, '{\"unverified_sample_seed\": true}'::jsonb, "
                    "ST_GeomFromText('POLYGON((73 18,74 18,74 19,73 19,73 18))',4326)), "
                    "('PNQ-PAZ-02', 'Synthetic test zone 2', 'test_fixture', "
                    "'synthetic_test_fixture', true, '{\"unverified_sample_seed\": true}'::jsonb, "
                    "ST_GeomFromText('POLYGON((74 18,75 18,75 19,74 19,74 18))',4326))"
                )
            )
            connection.commit()

        run_id = uuid4()
        response = {
            "run_id": str(run_id),
            "calculation_status": "complete",
            "model_version": "integration-test-v1",
            "zones": [_zone("PNQ-PAZ-02"), _zone("PNQ-PAZ-01")],
        }
        request_snapshot = {
            "zone_codes": ["PNQ-PAZ-01", "PNQ-PAZ-02"],
            "include_synthetic": True,
        }
        saved = save_analytics_run(
            target_engine,
            response,
            request_snapshot=request_snapshot,
            scenario_snapshot={"scenario": None},
            provenance_snapshot={"unverified_sample_seed": True},
        )
        assert saved == run_id

        stored = get_analytics_run(target_engine, run_id)
        assert stored is not None
        assert [item.zone_code for item in stored["zones"]] == ["PNQ-PAZ-01", "PNQ-PAZ-02"]
        assert stored["zones"][1].demand_kwh_day is None
        assert stored["zones"][1].is_synthetic is True
        assert stored["zones"][1].qa_flags == ["unverified_sample_seed"]
        assert stored["request_snapshot"] == request_snapshot
        assert stored["scenario_snapshot"] == {"scenario": None}

        first = get_analytics_zone_metrics(target_engine, run_id, limit=1, offset=0)
        second = get_analytics_zone_metrics(target_engine, run_id, limit=1, offset=1)
        assert first and [item.zone_code for item in first.zones] == ["PNQ-PAZ-01"]
        assert second and [item.zone_code for item in second.zones] == ["PNQ-PAZ-02"]
        assert first.pagination.total == 2
        assert get_analytics_zone_metrics(target_engine, uuid4()) is None

        # Register the internally maintained synthetic boundary fixture only in
        # this disposable database; it is not an externally verified source.
        with sessionmaker(bind=target_engine)() as source_session:
            source_session.add(
                DataSource(
                    source_id=PILOT_BOUNDARY_SOURCE_ID,
                    source_name=PILOT_BOUNDARY_SOURCE_NAME,
                    access_classification="UNVERIFIED",
                    data_used_for=(
                        "Synthetic Pune pilot analysis-zone boundaries in the "
                        "isolated PostGIS integration test."
                    ),
                    limitations=(
                        "Internally maintained synthetic fixture; not an "
                        "authoritative administrative boundary dataset."
                    ),
                )
            )
            source_session.commit()

        zone_load = load_zones_to_postgis(
            target_engine,
            ZONES_GEOJSON,
            source_id=PILOT_BOUNDARY_SOURCE_ID,
        )
        assert zone_load["loaded_count"] == 10
        with target_engine.connect() as connection:
            persisted_boundaries = connection.execute(
                text(
                    "SELECT source_id, source_name, is_synthetic, "
                    "properties->>'data_status' AS data_status "
                    "FROM zones WHERE zone_code = ANY(:zone_codes)"
                ),
                {"zone_codes": list(DEMO_GAI_BASELINE)},
            ).mappings().all()
        assert len(persisted_boundaries) == 10
        assert {row["source_id"] for row in persisted_boundaries} == {
            PILOT_BOUNDARY_SOURCE_ID
        }
        assert {row["source_name"] for row in persisted_boundaries} == {
            PILOT_BOUNDARY_SOURCE_NAME
        }
        assert all(
            row["is_synthetic"] is True
            and row["data_status"] == "synthetic_pilot_boundary"
            for row in persisted_boundaries
        )
        ingestion = ingest_pune_osm_stations(target_engine, OSM_GEOJSON)
        assert ingestion["load_summary"]["loaded_count"] == 38

        isolated_session = sessionmaker(
            bind=target_engine,
            autoflush=False,
            autocommit=False,
            expire_on_commit=False,
        )

        def override_get_db():
            with isolated_session() as db:
                yield db

        original_overrides = app.dependency_overrides.copy()
        app.dependency_overrides[get_db] = override_get_db
        app.dependency_overrides[get_database_engine] = lambda: target_engine
        try:
            with TestClient(app, raise_server_exceptions=False) as client:
                api_run = client.get(f"/api/v1/analytics/runs/{run_id}")
                assert api_run.status_code == 200
                api_body = api_run.json()
                assert api_body["request_snapshot"] == request_snapshot
                assert api_body["scenario_snapshot"] == {"scenario": None}
                assert api_body["provenance_snapshot"] == {
                    "unverified_sample_seed": True
                }
                assert api_body["zones"][1]["demand_kwh_day"] is None
                assert api_body["zones"][1]["is_synthetic"] is True

                api_metrics = client.get(
                    "/api/v1/zones/metrics",
                    params={"run_id": str(run_id), "limit": 1, "offset": 1},
                )
                assert api_metrics.status_code == 200
                assert [zone["zone_code"] for zone in api_metrics.json()["zones"]] == [
                    "PNQ-PAZ-02"
                ]
                assert api_metrics.json()["pagination"]["total"] == 2
                filtered_metrics = client.get(
                    "/api/v1/zones/metrics",
                    params={"run_id": str(run_id), "zone_code": "PNQ-PAZ-02"},
                )
                assert filtered_metrics.status_code == 200
                assert filtered_metrics.json()["pagination"]["total"] == 1
                assert [
                    zone["zone_code"] for zone in filtered_metrics.json()["zones"]
                ] == ["PNQ-PAZ-02"]
                assert client.get(
                    "/api/v1/analytics/runs/not-a-uuid"
                ).status_code == 422
                assert client.get(
                    "/api/v1/analytics/runs/" + str(uuid4())
                ).status_code == 404

                # Real-mode execution uses only the imported OSM records and
                # canonical real-input fixture; missing measurements stay null.
                real_post = client.post(
                    "/api/v1/analytics/runs",
                    json={"include_synthetic": False},
                )
                assert real_post.status_code == 201, real_post.text
                real_body = real_post.json()
                assert real_body["calculation_status"] == "unavailable"
                assert len(real_body["zones"]) == 10
                assert all(
                    zone["gai_score"] is None
                    and zone["demand_kwh_day"] is None
                    and zone["supply_kwh_day"] is None
                    and zone["deficit_kwh_day"] is None
                    and zone["traffic_throughput"] is None
                    and zone["grid_risk"] is None
                    for zone in real_body["zones"]
                )
                assert real_post.headers["Location"].endswith(
                    real_body["run_id"]
                )
                real_get = client.get(
                    f"/api/v1/analytics/runs/{real_body['run_id']}"
                )
                assert real_get.status_code == 200
                real_stored = real_get.json()
                real_input_provenance = real_stored["provenance_snapshot"][
                    "engine_provenance"
                ]["input_provenance"]
                real_sources = real_input_provenance["provider"]["dataset"][
                    "source_provenance"
                ]["sources"]
                assert real_sources["stations"]["source_id"] == "SRC-OSM-01"
                assert real_sources["stations"]["record_count"] == 38
                assert real_input_provenance["provider"]["dataset"][
                    "planning_boundary_provenance"
                ]["is_synthetic"] is True
                assert set(real_input_provenance["engine"]["zones"]) == set(
                    DEMO_GAI_BASELINE
                )
                real_population = real_input_provenance["provider"][
                    "station_population"
                ]
                assert real_population["configured_source_candidate_count"] == 38
                assert real_population["eligible_station_count"] == 0
                assert real_population["excluded_station_count"] == 38
                assert real_population["configured_source_excluded_count"] == 38
                assert real_population["nonconfigured_source_excluded_count"] == 0
                assert real_population["candidate_supply_accounting_complete"] is True
                stored_exclusions = real_stored["provenance_snapshot"][
                    "engine_provenance"
                ]["excluded_stations"]
                assert len(stored_exclusions) == 38
                assert all(
                    exclusion.get("reason")
                    and exclusion.get("exclusion_reasons")
                    and exclusion.get("source_record_id")
                    for exclusion in stored_exclusions
                )
                assert real_stored["scenario_snapshot"]["effective_provenance"][
                    "resolved_scenario_snapshot"
                ]["availability"] == "unavailable"
                real_effective_provenance = real_stored["scenario_snapshot"][
                    "effective_provenance"
                ]
                assert real_effective_provenance["include_synthetic_inputs"] is False
                assert real_effective_provenance["gai"]["normalization_scope"] == list(
                    sorted(DEMO_GAI_BASELINE)
                )
                assert real_effective_provenance["gai"]["model_version"]
                assert "demand" in real_effective_provenance
                assert "supply" in real_effective_provenance
                assert "gai" in real_effective_provenance
                assert all(
                    zone["model_version"] == real_body["model_version"]
                    for zone in real_stored["zones"]
                )
                assert all(
                    zone["gai_score"] is None and zone["is_synthetic"] is False
                    for zone in real_stored["zones"]
                )
                assert client.get(
                    "/api/v1/zones/metrics",
                    params={"run_id": real_body["run_id"], "limit": 500},
                ).json()["pagination"]["total"] == 10
                for policy_body in ({}, {"include_synthetic": None}):
                    default_real_post = client.post(
                        "/api/v1/analytics/runs", json=policy_body
                    )
                    assert default_real_post.status_code == 201, default_real_post.text
                    default_real_body = default_real_post.json()
                    default_real_run = client.get(
                        f"/api/v1/analytics/runs/{default_real_body['run_id']}"
                    )
                    assert default_real_run.status_code == 200
                    assert default_real_run.json()["provenance_snapshot"][
                        "orchestration"
                    ]["effective_include_synthetic_inputs"] is False
                    assert default_real_run.json()["provenance_snapshot"][
                        "engine_provenance"
                    ]["input_provenance"]["provider"]["dataset"]["dataset_kind"] == (
                        "real_analytical_inputs"
                    )

                # Synthetic mode reads only the committed illustrative fixture.
                demo_post = client.post(
                    "/api/v1/analytics/runs",
                    json={"include_synthetic": True},
                )
                assert demo_post.status_code == 201, demo_post.text
                demo_body = demo_post.json()
                assert len(demo_body["zones"]) == 10
                demo_scores = {
                    zone["zone_code"]: zone["gai_score"]
                    for zone in demo_body["zones"]
                }
                assert demo_scores == pytest.approx(DEMO_GAI_BASELINE)
                assert all(
                    zone["is_synthetic"] is True
                    and zone["data_status"] == "synthetic"
                    and any(zone["qa_flags"])
                    for zone in demo_body["zones"]
                )
                demo_get = client.get(
                    f"/api/v1/analytics/runs/{demo_body['run_id']}"
                )
                assert demo_get.status_code == 200
                demo_stored = demo_get.json()
                demo_provider_provenance = demo_stored["provenance_snapshot"][
                    "engine_provenance"
                ]["input_provenance"]["provider"]
                assert demo_provider_provenance["dataset"]["dataset_kind"] == (
                    "synthetic_demo_only"
                )
                assert demo_provider_provenance["dataset"][
                    "planning_boundary_provenance"
                ]["data_status"] == "synthetic_pilot_boundary"
                demo_effective_provenance = demo_stored["scenario_snapshot"][
                    "effective_provenance"
                ]
                assert demo_effective_provenance["include_synthetic_inputs"] is True
                assert demo_effective_provenance["gai"]["model_version"]
                assert demo_effective_provenance["demand"]["received_row_count"] == 40
                assert demo_effective_provenance["supply"]["eligible_station_count"] == 111
                assert all(
                    zone["model_version"] == demo_body["model_version"]
                    for zone in demo_stored["zones"]
                )
                assert demo_provider_provenance["station_population"][
                    "configured_source_candidate_count"
                ] == 111
                assert demo_provider_provenance["station_population"][
                    "excluded_station_count"
                ] == 0
                assert all(
                    station["source_id"] != "SRC-OSM-01"
                    for station in demo_stored["provenance_snapshot"][
                        "engine_provenance"
                    ]["excluded_stations"]
                )

                # The persisted orchestration provenance must identify the same
                # synthetic boundary source that is stored in PostGIS.
                demo_boundaries = demo_stored["provenance_snapshot"]["orchestration"][
                    "planning_boundary_provenance"
                ]
                assert len(demo_boundaries) == 10
                assert all(
                    boundary["source_id"] == PILOT_BOUNDARY_SOURCE_ID
                    and boundary["source_name"] == PILOT_BOUNDARY_SOURCE_NAME
                    and boundary["is_synthetic"] is True
                    and boundary["properties"]["data_status"] == "synthetic_pilot_boundary"
                    for boundary in demo_boundaries
                )

                # Exercise the real persisted analytics -> MCLP endpoint path.
                optimisation_post = client.post(
                    "/api/v1/optimisation/run",
                    json={
                        "budget_inr": 25_000_000,
                        "analytics_run_id": demo_body["run_id"],
                        "include_synthetic": True,
                    },
                )
                assert optimisation_post.status_code == 200, optimisation_post.text
                optimisation_body = optimisation_post.json()
                assert optimisation_body["analytics_run_id"] == demo_body["run_id"]
                assert optimisation_body["input_mode"] == "illustrative_demo"
                assert optimisation_body["analytics_engine_model_version"] == (
                    demo_body["model_version"]
                )
                assert optimisation_body["gai_model_version"] == (
                    demo_effective_provenance["gai"]["model_version"]
                )
                assert optimisation_body["candidate_dataset_data_status"] == "synthetic_demo"
                assert optimisation_body["candidate_dataset_is_synthetic"] is True
                assert optimisation_body["geography_source_ids"] == [
                    PILOT_BOUNDARY_SOURCE_ID
                ]
                assert optimisation_body["geography_source_names"] == [
                    PILOT_BOUNDARY_SOURCE_NAME
                ]
                assert optimisation_body["geography_data_status"] == (
                    "synthetic_pilot_boundary"
                )
                assert optimisation_body["geography_is_synthetic"] is True

                # Filtering output to one zone preserves the full-pilot GAI score.
                one_zone_post = client.post(
                    "/api/v1/analytics/runs",
                    json={
                        "include_synthetic": True,
                        "zone_codes": ["PNQ-PAZ-01"],
                    },
                )
                assert one_zone_post.status_code == 201, one_zone_post.text
                one_zone_body = one_zone_post.json()
                assert len(one_zone_body["zones"]) == 1
                assert one_zone_body["zones"][0]["gai_score"] == pytest.approx(
                    demo_scores["PNQ-PAZ-01"]
                )
                one_zone_run = client.get(
                    f"/api/v1/analytics/runs/{one_zone_body['run_id']}"
                ).json()
                assert one_zone_run["provenance_snapshot"]["orchestration"][
                    "selected_zone_codes"
                ] == ["PNQ-PAZ-01"]
                assert one_zone_run["provenance_snapshot"]["engine_provenance"][
                    "input_provenance"
                ]["provider"]["selection"]["analytical_scope_zone_codes"] == list(
                    sorted(DEMO_GAI_BASELINE)
                )

                # Invalid selections and unavailable provider configuration fail
                # before persistence while using the registered production engine.
                with target_engine.connect() as connection:
                    before_configuration_failure = connection.scalar(
                        text("SELECT count(*) FROM analytics_runs")
                    )
                invalid_request = client.post(
                    "/api/v1/analytics/runs",
                    json={
                        "include_synthetic": False,
                        "zone_codes": ["PNQ-PAZ-MISSING"],
                    },
                )
                assert invalid_request.status_code == 422

                class MissingInputProvider:
                    def resolve_request_snapshot(self, **_kwargs):
                        raise AnalyticsInputUnavailableError(
                            "private fixture path must not be exposed"
                        )

                app.dependency_overrides[get_analytics_input_provider] = (
                    lambda: MissingInputProvider()
                )
                missing_configuration = client.post(
                    "/api/v1/analytics/runs",
                    json={"include_synthetic": False},
                )
                assert missing_configuration.status_code == 503
                assert "private" not in missing_configuration.text
                app.dependency_overrides.pop(get_analytics_input_provider, None)
                with target_engine.connect() as connection:
                    after_configuration_failure = connection.scalar(
                        text("SELECT count(*) FROM analytics_runs")
                    )
                assert after_configuration_failure == before_configuration_failure

                # Engine failures are sanitized and cannot persist a partial run.
                with target_engine.connect() as connection:
                    before_failure = connection.scalar(
                        text("SELECT count(*) FROM analytics_runs")
                    )

                def failing_engine(context):
                    raise RuntimeError("test-only engine failure")

                app.dependency_overrides[get_analytics_engine] = lambda: failing_engine
                failed_post = client.post(
                    "/api/v1/analytics/runs",
                    json={"include_synthetic": True},
                )
                assert failed_post.status_code == 500
                with target_engine.connect() as connection:
                    after_failure = connection.scalar(
                        text("SELECT count(*) FROM analytics_runs")
                    )
                assert after_failure == before_failure
        finally:
            app.dependency_overrides.clear()
            app.dependency_overrides.update(original_overrides)

        with pytest.raises(AnalyticsRunPersistenceError):
            save_analytics_run(
                target_engine,
                response,
                request_snapshot=request_snapshot,
            )

        failed_id = uuid4()
        invalid_zone_response = {
            **response,
            "run_id": str(failed_id),
            "zones": [_zone("PNQ-PAZ-01"), _zone("PNQ-PAZ-MISSING")],
        }
        with pytest.raises(AnalyticsRunPersistenceError):
            save_analytics_run(
                target_engine,
                invalid_zone_response,
                request_snapshot={
                    "zone_codes": ["PNQ-PAZ-01", "PNQ-PAZ-MISSING"],
                    "include_synthetic": True,
                },
            )
        assert get_analytics_run(target_engine, failed_id) is None

        downgrade = subprocess.run(
            [sys.executable, "-m", "alembic", "downgrade", BASE_REVISION],
            cwd=os.getcwd(),
            env=env,
            text=True,
            capture_output=True,
            check=False,
        )
        if downgrade.returncode:
            pytest.fail("Disposable database downgrade failed; command output suppressed.")
        with target_engine.connect() as connection:
            assert (
                connection.scalar(text("SELECT version_num FROM alembic_version"))
                == BASE_REVISION
            )
            assert connection.scalar(
                text("SELECT to_regclass('public.analytics_runs')")
            ) is None
            assert connection.scalar(text("SELECT to_regclass('public.zones')")) == "zones"
    finally:
        if target_engine is not None:
            target_engine.dispose()
        if created:
            with admin_engine.connect() as connection:
                connection.execute(text(f'DROP DATABASE IF EXISTS "{database_name}" WITH (FORCE)'))
        admin_engine.dispose()
