"""Safe, idempotent registration for database source catalogue entries."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from app.database.models import DataSource
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.engine import Engine

DATA_SOURCE_FIELDS = (
    "source_id",
    "source_name",
    "official_url",
    "access_classification",
    "licence_or_access_basis",
    "geographic_coverage",
    "update_frequency",
    "retrieval_date",
    "data_used_for",
    "limitations",
)


class DataSourceRegistrationConflictError(ValueError):
    """A source ID is already registered with different metadata."""


def register_or_validate_data_source(
    database_engine: Engine,
    metadata: Mapping[str, Any],
) -> None:
    """Insert a source or verify all catalog fields without overwriting conflicts."""
    unknown_fields = set(metadata) - set(DATA_SOURCE_FIELDS)
    missing_fields = set(DATA_SOURCE_FIELDS) - set(metadata)
    if unknown_fields or missing_fields:
        raise ValueError("Source metadata must provide exactly the DataSource catalog fields.")
    if (
        not isinstance(metadata["source_id"], str)
        or not metadata["source_id"].strip()
        or not isinstance(metadata["source_name"], str)
        or not metadata["source_name"].strip()
    ):
        raise ValueError("Source metadata requires nonblank source_id and source_name.")

    expected = dict(metadata)
    statement = (
        insert(DataSource)
        .values(**expected)
        .on_conflict_do_nothing(index_elements=[DataSource.source_id])
    )
    columns = [getattr(DataSource, field) for field in DATA_SOURCE_FIELDS]
    with database_engine.begin() as connection:
        connection.execute(statement)
        registered = connection.execute(
            select(*columns).where(DataSource.source_id == expected["source_id"])
        ).mappings().one_or_none()
        if registered is None:
            raise DataSourceRegistrationConflictError(
                "Source registration did not produce the requested source ID."
            )
        conflicts = [field for field in DATA_SOURCE_FIELDS if registered[field] != expected[field]]
        if conflicts:
            raise DataSourceRegistrationConflictError(
                "Existing source ID has conflicting metadata fields: "
                + ", ".join(conflicts)
            )
