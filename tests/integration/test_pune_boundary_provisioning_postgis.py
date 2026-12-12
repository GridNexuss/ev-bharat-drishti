"""Disposable PostGIS acceptance coverage for explicit pilot-boundary provisioning."""

from __future__ import annotations

import os
import re
import subprocess
import sys
from pathlib import Path

import pytest
from app.database.models import DataSource
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from scripts.provision_pune_pilot_zones import (
    DATA_STATUS,
    DEFAULT_GEOJSON_PATH,
    SOURCE_ID,
    SOURCE_METADATA,
    SOURCE_NAME,
    PilotBoundaryProvisioningError,
    provision_pune_pilot_zones,
)
from services.etl.mapping.zone_adapter import CANONICAL_ZONE_IDS
from services.etl.sources.registration import DataSourceRegistrationConflictError

TEST_URL_ENV = "ANALYTICS_PERSISTENCE_TEST_URL"
DATABASE_NAME_PATTERN = re.compile(r"^evbharat_analytics_test_[a-f0-9]{12}$")
ROOT = Path(__file__).resolve().parents[2]


@pytest.mark.skipif(
    not os.getenv(TEST_URL_ENV),
    reason="Set ANALYTICS_PERSISTENCE_TEST_URL to enable isolated PostGIS provisioning tests.",
)
def test_fresh_null_source_repeat_and_conflicting_source_provisioning() -> None:
    target_url = os.environ[TEST_URL_ENV]
    parsed_url = make_url(target_url)
    database_name = parsed_url.database or ""
    if not DATABASE_NAME_PATTERN.fullmatch(database_name):
        pytest.fail("Refusing database write: test database name fails the strict guard.")
    if parsed_url.host not in {"localhost", "127.0.0.1"} or parsed_url.port not in {
        None,
        5432,
    }:
        pytest.fail("Refusing database write: only local PostgreSQL on port 5432 is allowed.")
    if parsed_url.query:
        pytest.fail("Refusing database write: connection URL query parameters are not allowed.")

    admin_engine = create_engine(
        parsed_url.set(database="postgres"),
        isolation_level="AUTOCOMMIT",
    )
    target_engine = None
    created = False
    try:
        with admin_engine.connect() as connection:
            if connection.scalar(text("SELECT current_database()")) != "postgres":
                pytest.fail("Refusing database write: maintenance connection is not postgres.")
            if connection.scalar(
                text("SELECT 1 FROM pg_database WHERE datname = :name"),
                {"name": database_name},
            ):
                pytest.fail("Refusing database write: unique test database already exists.")
            connection.execute(text(f'CREATE DATABASE "{database_name}"'))
            created = True

        target_engine = create_engine(target_url, pool_pre_ping=True)
        with target_engine.connect() as connection:
            if connection.scalar(text("SELECT current_database()")) != database_name:
                pytest.fail("Refusing migration: connected database does not match test name.")

        migration_env = os.environ.copy()
        migration_env["DATABASE_URL"] = target_url
        migration = subprocess.run(
            [sys.executable, "-m", "alembic", "upgrade", "head"],
            cwd=ROOT,
            env=migration_env,
            text=True,
            capture_output=True,
            check=False,
        )
        if migration.returncode:
            pytest.fail("Disposable database migration failed; output suppressed.")

        with target_engine.connect() as connection:
            assert connection.scalar(text("SELECT postgis_full_version() IS NOT NULL")) is True
            assert connection.scalar(text("SELECT count(*) FROM zones")) == 0
            assert connection.scalar(text("SELECT count(*) FROM data_sources")) == 0

        first = provision_pune_pilot_zones(target_engine, DEFAULT_GEOJSON_PATH)
        assert first == {
            "source_id": SOURCE_ID,
            "zone_count": 10,
            "existing_zone_count": 0,
            "loaded_count": 10,
        }
        with target_engine.connect() as connection:
            geometry_before = {
                row["zone_code"]: bytes(row["geom"])
                for row in connection.execute(
                    text(
                        "SELECT zone_code, ST_AsEWKB(geom) AS geom FROM zones "
                        "WHERE zone_code = ANY(:zone_codes)"
                    ),
                    {"zone_codes": list(CANONICAL_ZONE_IDS)},
                ).mappings()
            }
            assert len(geometry_before) == 10

        unrelated_source_id = "SRC-UNRELATED-TEST-01"
        with target_engine.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO data_sources (source_id, source_name, access_classification) "
                    "VALUES (:source_id, :source_name, 'UNVERIFIED')"
                ),
                {
                    "source_id": unrelated_source_id,
                    "source_name": "Unrelated disposable test source",
                },
            )
            connection.execute(
                text(
                    "UPDATE zones SET properties = properties || "
                    "'{\"unrelated_test_property\": \"preserve-me\"}'::jsonb"
                )
            )
            connection.execute(
                text(
                    "UPDATE zones SET source_id = :source_id "
                    "WHERE zone_code = 'PNQ-PAZ-01'"
                ),
                {"source_id": unrelated_source_id},
            )
        with pytest.raises(PilotBoundaryProvisioningError, match="different registered source"):
            provision_pune_pilot_zones(target_engine, DEFAULT_GEOJSON_PATH)
        with target_engine.connect() as connection:
            assert connection.scalar(
                text("SELECT source_id FROM zones WHERE zone_code = 'PNQ-PAZ-01'")
            ) == unrelated_source_id
            assert connection.scalar(text("SELECT count(*) FROM zones")) == 10

        # Exercise the legacy state where canonical fixture rows exist without
        # source IDs, then prove repeated runs update provenance only.
        with target_engine.begin() as connection:
            connection.execute(
                text(
                    "UPDATE zones SET source_id = NULL "
                    "WHERE zone_code = ANY(:zone_codes)"
                ),
                {"zone_codes": list(CANONICAL_ZONE_IDS)},
            )
            connection.execute(
                text(
                    "UPDATE zones SET properties = properties || "
                    "'{\"unrelated_test_property\": \"preserve-me\"}'::jsonb"
                )
            )
        second = provision_pune_pilot_zones(target_engine, DEFAULT_GEOJSON_PATH)
        third = provision_pune_pilot_zones(target_engine, DEFAULT_GEOJSON_PATH)
        assert second["existing_zone_count"] == 10
        assert third["existing_zone_count"] == 10
        assert second["loaded_count"] == third["loaded_count"] == 10

        with target_engine.connect() as connection:
            assert connection.scalar(text("SELECT count(*) FROM zones")) == 10
            geometry_after = {
                row["zone_code"]: bytes(row["geom"])
                for row in connection.execute(
                    text(
                        "SELECT zone_code, ST_AsEWKB(geom) AS geom FROM zones "
                        "WHERE zone_code = ANY(:zone_codes)"
                    ),
                    {"zone_codes": list(CANONICAL_ZONE_IDS)},
                ).mappings()
            }
            persisted = connection.execute(
                text(
                    "SELECT source_id, source_name, is_synthetic, "
                    "properties->>'data_status' AS data_status, "
                    "properties->>'is_synthetic' AS property_is_synthetic, "
                    "properties->>'unrelated_test_property' AS unrelated_test_property "
                    "FROM zones WHERE zone_code = ANY(:zone_codes)"
                ),
                {"zone_codes": list(CANONICAL_ZONE_IDS)},
            ).mappings().all()
        assert geometry_after == geometry_before
        assert len(persisted) == 10
        assert all(
            row["source_id"] == SOURCE_ID
            and row["source_name"] == SOURCE_NAME
            and row["is_synthetic"] is True
            and row["data_status"] == DATA_STATUS
            and row["property_is_synthetic"] == "true"
            and row["unrelated_test_property"] == "preserve-me"
            for row in persisted
        )

        with Session(target_engine) as session:
            source = session.get(DataSource, SOURCE_ID)
            assert source is not None
            assert source.source_name == SOURCE_METADATA["source_name"]
            assert source.access_classification == "UNVERIFIED"
            assert source.official_url is None
            assert source.retrieval_date is None
            assert source.limitations == SOURCE_METADATA["limitations"]

        # A conflicting registry row is not overwritten and prevents zone loading.
        with target_engine.begin() as connection:
            connection.execute(
                text(
                    "UPDATE data_sources SET source_name = 'Unrelated source' "
                    "WHERE source_id = :source_id"
                ),
                {"source_id": SOURCE_ID},
            )
        with pytest.raises(DataSourceRegistrationConflictError, match="source_name"):
            provision_pune_pilot_zones(target_engine, DEFAULT_GEOJSON_PATH)
        with target_engine.connect() as connection:
            assert connection.scalar(
                text("SELECT source_name FROM data_sources WHERE source_id = :source_id"),
                {"source_id": SOURCE_ID},
            ) == "Unrelated source"
            assert connection.scalar(text("SELECT count(*) FROM zones")) == 10
    finally:
        if target_engine is not None:
            target_engine.dispose()
        if created:
            with admin_engine.connect() as connection:
                connection.execute(text(f'DROP DATABASE IF EXISTS "{database_name}" WITH (FORCE)'))
        admin_engine.dispose()
