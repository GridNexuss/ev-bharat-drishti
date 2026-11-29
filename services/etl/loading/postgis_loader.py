from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from sqlalchemy import text
from sqlalchemy.engine import Engine


@dataclass(frozen=True)
class PostGISSchemaConfig:
    """Configurable table and column mapping aligned with Issue #15 (SRID 4326)."""

    stations_table: str = "stations"
    zones_table: str = "zones"
    srid: int = 4326


def build_station_upsert_sql(config: PostGISSchemaConfig = PostGISSchemaConfig()) -> str:
    return f"""
    INSERT INTO {config.stations_table} (
        source_name,
        source_record_id,
        source_url,
        access_classification,
        fetched_at,
        effective_date,
        station_name,
        operator,
        connectors,
        total_power_kw,
        reported_status,
        qa_status,
        is_synthetic,
        geom
    )
    VALUES (
        :source_name,
        :source_record_id,
        :source_url,
        :access_classification,
        :fetched_at,
        :effective_date,
        :station_name,
        :operator,
        CAST(:connectors AS jsonb),
        :total_power_kw,
        :reported_status,
        :qa_status,
        :is_synthetic,
        ST_SetSRID(ST_MakePoint(:longitude, :latitude), :srid)
    )
    ON CONFLICT (source_name, source_record_id)
    DO UPDATE SET
        source_url = EXCLUDED.source_url,
        access_classification = EXCLUDED.access_classification,
        fetched_at = EXCLUDED.fetched_at,
        effective_date = EXCLUDED.effective_date,
        station_name = EXCLUDED.station_name,
        operator = EXCLUDED.operator,
        connectors = EXCLUDED.connectors,
        total_power_kw = EXCLUDED.total_power_kw,
        reported_status = EXCLUDED.reported_status,
        qa_status = EXCLUDED.qa_status,
        is_synthetic = EXCLUDED.is_synthetic,
        geom = EXCLUDED.geom
    """


def build_zone_upsert_sql(config: PostGISSchemaConfig = PostGISSchemaConfig()) -> str:
    return f"""
    INSERT INTO {config.zones_table} (
        zone_code,
        zone_name,
        zone_type,
        source_name,
        is_synthetic,
        properties,
        geom
    )
    VALUES (
        :zone_code,
        :zone_name,
        :zone_type,
        :source_name,
        :is_synthetic,
        CAST(:properties AS jsonb),
        ST_SetSRID(ST_GeomFromGeoJSON(:geojson_geom), :srid)
    )
    ON CONFLICT (zone_code)
    DO UPDATE SET
        zone_name = EXCLUDED.zone_name,
        zone_type = EXCLUDED.zone_type,
        source_name = EXCLUDED.source_name,
        is_synthetic = EXCLUDED.is_synthetic,
        properties = EXCLUDED.properties,
        geom = EXCLUDED.geom
    """


def prepare_station_load_rows(
    records: list[dict[str, Any]],
    *,
    include_needs_review: bool = False,
    srid: int = 4326,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Split QA-evaluated station records into DB-ready rows and skipped rows."""
    allowed_statuses = {"passed", "needs_review"} if include_needs_review else {"passed"}
    ready_rows: list[dict[str, Any]] = []
    skipped_rows: list[dict[str, Any]] = []

    for rec in records:
        qa_status = rec.get("qa_status", "passed")
        lat = rec.get("latitude")
        lon = rec.get("longitude")
        if qa_status not in allowed_statuses or lat is None or lon is None:
            skipped_rows.append(rec)
            continue

        ready_rows.append(
            {
                "source_name": rec["source_name"],
                "source_record_id": rec["source_record_id"],
                "source_url": rec.get("source_url"),
                "access_classification": rec.get("access_classification"),
                "fetched_at": rec.get("fetched_at"),
                "effective_date": rec.get("effective_date"),
                "station_name": rec["station_name"],
                "operator": rec.get("operator"),
                "connectors": json.dumps(rec.get("connectors") or []),
                "total_power_kw": rec.get("total_power_kw"),
                "reported_status": rec.get("reported_status") or "unknown",
                "qa_status": qa_status,
                "is_synthetic": bool(rec.get("is_synthetic", False)),
                "latitude": float(lat),
                "longitude": float(lon),
                "srid": srid,
            }
        )

    return ready_rows, skipped_rows


def prepare_zone_load_rows(
    geojson_path: str | Path,
    *,
    default_source_name: str = "Pune Pilot Analysis Zones",
    is_synthetic: bool = True,
    srid: int = 4326,
) -> list[dict[str, Any]]:
    """Parse GeoJSON FeatureCollection into SRID 4326 zone upsert parameter rows."""
    payload = json.loads(Path(geojson_path).read_text(encoding="utf-8"))
    if payload.get("type") != "FeatureCollection":
        raise ValueError("Expected GeoJSON FeatureCollection for zones")

    rows: list[dict[str, Any]] = []
    for idx, feature in enumerate(payload.get("features", []), start=1):
        props = dict(feature.get("properties") or {})
        geom = feature.get("geometry")
        if not geom:
            raise ValueError(f"Zone feature at index {idx} is missing geometry")

        zone_code = str(props.get("zone_code") or feature.get("id") or f"ZONE-{idx:02d}").strip()
        zone_name = str(props.get("zone_name") or props.get("name") or zone_code).strip()
        zone_type = str(props.get("zone_type") or props.get("category") or "pilot_zone").strip()

        rows.append(
            {
                "zone_code": zone_code,
                "zone_name": zone_name,
                "zone_type": zone_type,
                "source_name": str(props.get("source_name") or default_source_name),
                "is_synthetic": bool(props.get("is_synthetic", is_synthetic)),
                "properties": json.dumps(props),
                "geojson_geom": json.dumps(geom),
                "srid": srid,
            }
        )
    return rows


def load_stations_to_postgis(
    engine: Engine,
    records: list[dict[str, Any]],
    *,
    include_needs_review: bool = False,
    config: PostGISSchemaConfig = PostGISSchemaConfig(),
) -> dict[str, int]:
    """Upsert QA-approved station records into PostGIS."""
    ready_rows, skipped_rows = prepare_station_load_rows(
        records,
        include_needs_review=include_needs_review,
        srid=config.srid,
    )
    if ready_rows:
        stmt = text(build_station_upsert_sql(config))
        with engine.begin() as conn:
            conn.execute(stmt, ready_rows)

    return {
        "loaded_count": len(ready_rows),
        "skipped_count": len(skipped_rows),
    }


def load_zones_to_postgis(
    engine: Engine,
    geojson_path: str | Path,
    *,
    default_source_name: str = "Pune Pilot Analysis Zones",
    is_synthetic: bool = True,
    config: PostGISSchemaConfig = PostGISSchemaConfig(),
) -> dict[str, int]:
    """Upsert GeoJSON pilot analysis zones into PostGIS."""
    zone_rows = prepare_zone_load_rows(
        geojson_path,
        default_source_name=default_source_name,
        is_synthetic=is_synthetic,
        srid=config.srid,
    )
    if zone_rows:
        stmt = text(build_zone_upsert_sql(config))
        with engine.begin() as conn:
            conn.execute(stmt, zone_rows)

    return {"loaded_count": len(zone_rows)}
