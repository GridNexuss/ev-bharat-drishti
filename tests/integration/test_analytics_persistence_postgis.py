"""Opt-in isolated PostGIS test; creates and drops only its guarded test database."""

from __future__ import annotations

import os
import re
import subprocess
import sys
from ipaddress import ip_interface
from uuid import uuid4

import pytest
from app.database.analytics_runs import (
    AnalyticsRunPersistenceError,
    get_analytics_run,
    get_analytics_zone_metrics,
    save_analytics_run,
)
from app.database.session import get_database_engine
from app.main import app
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

TEST_URL_ENV = "ANALYTICS_PERSISTENCE_TEST_URL"
DATABASE_NAME_PATTERN = re.compile(r"^evbharat_analytics_test_[a-f0-9]{12}$")
BASE_REVISION = "1a1f8a5fd382"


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

        original_overrides = app.dependency_overrides.copy()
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
