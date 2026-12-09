
"""Assign charging stations to canonical analysis zones using PostGIS."""

from __future__ import annotations

from typing import Any

from sqlalchemy import text
from sqlalchemy.engine import Engine

from services.etl.loading.postgis_loader import PostGISSchemaConfig


def build_station_zone_assignment_sql(
    config: PostGISSchemaConfig | None = None,
) -> str:
    """Build SQL that classifies stations by their polygon matches."""
    if config is None:
        config = PostGISSchemaConfig()

    return f"""
        SELECT
            s.id AS station_id,
            s.source_record_id,
            s.source_name,
            s.source_url,
            s.access_classification,
            s.total_power_kw,
            s.reported_status,
            s.qa_status,
            s.qa_flags,
            s.is_synthetic AS station_is_synthetic,

            COUNT(z.zone_code)::integer AS match_count,

            COALESCE(
                ARRAY_AGG(z.zone_code ORDER BY z.zone_code)
                    FILTER (WHERE z.zone_code IS NOT NULL),
                ARRAY[]::varchar[]
            ) AS matched_zone_codes,

            CASE
                WHEN COUNT(z.zone_code) = 0 THEN 'unmatched'
                WHEN COUNT(z.zone_code) = 1 THEN 'assigned'
                ELSE 'ambiguous'
            END AS assignment_status,

            CASE WHEN COUNT(z.zone_code) = 1
                THEN MAX(z.zone_code) END AS zone_code,
            CASE WHEN COUNT(z.zone_code) = 1
                THEN MAX(z.zone_name) END AS zone_name,
            CASE WHEN COUNT(z.zone_code) = 1
                THEN MAX(z.zone_type) END AS zone_type,
            CASE WHEN COUNT(z.zone_code) = 1
                THEN MAX(z.source_name) END AS zone_source_name,
            CASE WHEN COUNT(z.zone_code) = 1
                THEN BOOL_OR(z.is_synthetic) END AS zone_is_synthetic

        FROM {config.stations_table} AS s
        LEFT JOIN {config.zones_table} AS z
            ON ST_Covers(z.geom, s.geom)

        GROUP BY
            s.id,
            s.source_record_id,
            s.source_name,
            s.source_url,
            s.access_classification,
            s.total_power_kw,
            s.reported_status,
            s.qa_status,
            s.qa_flags,
            s.is_synthetic

        ORDER BY s.id
    """


def assign_stations_to_zones(
    engine: Engine,
    *,
    config: PostGISSchemaConfig | None = None,
) -> dict[str, list[dict[str, Any]]]:
    """
    Assign stations using PostGIS polygon coverage.

    Spatial assignment is independent of access and QA eligibility.
    A station is assigned only when exactly one zone matches.
    """
    if config is None:
        config = PostGISSchemaConfig()

    statement = text(build_station_zone_assignment_sql(config))

    with engine.connect() as connection:
        rows = connection.execute(statement).mappings().all()

    result: dict[str, list[dict[str, Any]]] = {
        "assigned": [],
        "unmatched": [],
        "ambiguous": [],
    }

    for row in rows:
        record = dict(row)
        status = record.pop("assignment_status")
        record["matched_zone_codes"] = list(
            record["matched_zone_codes"] or []
        )

        result[status].append(record)

    return result
