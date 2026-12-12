from __future__ import annotations

import json
from pathlib import Path

import pytest
from sqlalchemy.dialects.postgresql import dialect

from scripts.provision_pune_pilot_zones import (
    DATA_STATUS,
    SOURCE_ID,
    SOURCE_METADATA,
    SOURCE_NAME,
    PilotBoundaryProvisioningError,
    _load_and_validate_fixture,
)
from services.etl.loading.postgis_loader import build_zone_upsert_sql
from services.etl.sources.registration import (
    DataSourceRegistrationConflictError,
    register_or_validate_data_source,
)

ROOT = Path(__file__).resolve().parents[2]
FIXTURE = ROOT / "data" / "sample" / "pune_pilot_zones.geojson"


class _Result:
    def __init__(self, row):
        self.row = row

    def mappings(self):
        return self

    def one_or_none(self):
        return self.row


class _Connection:
    def __init__(self, existing):
        self.existing = existing
        self.statements = []

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def execute(self, statement):
        self.statements.append(statement)
        return _Result(None if len(self.statements) == 1 else self.existing)


class _Engine:
    def __init__(self, existing):
        self.connection = _Connection(existing)

    def begin(self):
        return self.connection


def test_pilot_boundary_fixture_has_exactly_ten_synthetic_unverified_zones():
    features = _load_and_validate_fixture(FIXTURE)

    assert len(features) == 10
    assert all(
        feature["properties"]["data_status"] == DATA_STATUS
        and feature["properties"]["is_synthetic"] is True
        and feature["properties"]["source_name"] == SOURCE_NAME
        for feature in features.values()
    )
    register = (ROOT / "services" / "etl" / "sources" / "source_register.yaml").read_text(
        encoding="utf-8"
    )
    source_entry = f'  - source_id: "{SOURCE_ID}"'
    assert source_entry in register
    metadata_block = register.split(source_entry, maxsplit=1)[1].split(
        "\n  - source_id:", maxsplit=1
    )[0]
    for field, value in SOURCE_METADATA.items():
        if field == "source_id":
            continue
        encoded_value = "null" if value is None else json.dumps(value)
        assert f"\n    {field}: {encoded_value}" in metadata_block


def test_pilot_boundary_fixture_rejects_verified_or_incomplete_metadata(tmp_path):
    payload = json.loads(FIXTURE.read_text(encoding="utf-8"))
    payload["features"][0]["properties"]["data_status"] = "verified"
    invalid = tmp_path / "invalid-zones.geojson"
    invalid.write_text(json.dumps(payload), encoding="utf-8")

    with pytest.raises(PilotBoundaryProvisioningError, match="provenance"):
        _load_and_validate_fixture(invalid)


def test_source_registration_is_insert_only_and_rejects_metadata_conflicts():
    matching = dict(SOURCE_METADATA)
    engine = _Engine(matching)
    register_or_validate_data_source(engine, SOURCE_METADATA)
    insert_sql = str(engine.connection.statements[0].compile(dialect=dialect()))
    assert "ON CONFLICT (source_id) DO NOTHING" in insert_sql

    conflicting = {**SOURCE_METADATA, "source_name": "Unrelated registered source"}
    conflicting_engine = _Engine(conflicting)
    with pytest.raises(DataSourceRegistrationConflictError, match="source_name"):
        register_or_validate_data_source(conflicting_engine, SOURCE_METADATA)
    conflict_insert = str(conflicting_engine.connection.statements[0].compile(dialect=dialect()))
    assert "DO UPDATE" not in conflict_insert


def test_zone_upsert_can_preserve_geometry_and_existing_properties_safely():
    sql = build_zone_upsert_sql(
        preserve_existing_geometry=True,
        merge_existing_properties=True,
        protect_existing_source_id=True,
        skip_unchanged=True,
    )

    assert "geom = EXCLUDED.geom" not in sql
    assert "zones.properties || EXCLUDED.properties" in sql
    assert "WHERE (zones.source_id IS NULL" in sql
    assert "OR zones.source_id = EXCLUDED.source_id" in sql
    assert "IS DISTINCT FROM" in sql
