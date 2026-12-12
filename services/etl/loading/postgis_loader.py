from __future__ import annotations

import json
from copy import deepcopy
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


def _serialize_json_list(value: Any) -> str:
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
            if isinstance(parsed, list):
                return json.dumps(parsed)
        except (TypeError, ValueError):
            pass
        return json.dumps([value])
    if isinstance(value, (list, tuple, set)):
        return json.dumps(list(value))
    if value is None:
        return json.dumps([])
    return json.dumps([value])


def _serialize_raw_payload(record: dict[str, Any]) -> str:
    payload = record.get("raw_payload")
    if payload is None:
        payload = {k: v for k, v in record.items() if k != "raw_payload"}
    if isinstance(payload, str):
        try:
            payload = json.loads(payload)
        except (TypeError, ValueError):
            return payload
    if isinstance(payload, dict):
        payload = deepcopy(payload)
        target = payload
        if payload.get("type") == "Feature":
            properties = payload.get("properties")
            if not isinstance(properties, dict):
                properties = {}
                payload["properties"] = properties
            target = properties
        if record.get("station_accessibility") is not None:
            target["station_accessibility"] = record["station_accessibility"]
        if record.get("data_status") is not None:
            target["data_status"] = record["data_status"]
        if isinstance(record.get("is_synthetic"), bool):
            target["is_synthetic"] = record["is_synthetic"]
    return json.dumps(payload, default=str)


def build_station_upsert_sql(config: PostGISSchemaConfig = PostGISSchemaConfig()) -> str:
    return f"""
    INSERT INTO {config.stations_table} (
        source_id,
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
        qa_flags,
        raw_payload,
        is_synthetic,
        geom
    )
    VALUES (
        :source_id,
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
        CAST(:qa_flags AS jsonb),
        CAST(:raw_payload AS jsonb),
        :is_synthetic,
        ST_SetSRID(ST_MakePoint(:longitude, :latitude), :srid)
    )
    ON CONFLICT (source_name, source_record_id)
    DO UPDATE SET
        source_id = COALESCE(EXCLUDED.source_id, {config.stations_table}.source_id),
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
        qa_flags = EXCLUDED.qa_flags,
        raw_payload = EXCLUDED.raw_payload,
        is_synthetic = EXCLUDED.is_synthetic,
        geom = EXCLUDED.geom,
        updated_at = now()
    """


def build_zone_upsert_sql(
    config: PostGISSchemaConfig = PostGISSchemaConfig(),
    *,
    preserve_existing_geometry: bool = False,
    merge_existing_properties: bool = False,
    protect_existing_source_id: bool = False,
    skip_unchanged: bool = False,
) -> str:
    geometry_update = (
        "" if preserve_existing_geometry else ",\n        geom = EXCLUDED.geom"
    )
    properties_update = (
        f"{config.zones_table}.properties || EXCLUDED.properties"
        if merge_existing_properties
        else "EXCLUDED.properties"
    )
    source_id_guard = (
        f"\n    WHERE ({config.zones_table}.source_id IS NULL "
        f"OR {config.zones_table}.source_id = EXCLUDED.source_id)"
        if protect_existing_source_id
        else ""
    )
    if skip_unchanged:
        changed_values = [
            f"{config.zones_table}.source_id IS DISTINCT FROM "
            f"COALESCE(EXCLUDED.source_id, {config.zones_table}.source_id)",
            f"{config.zones_table}.zone_name IS DISTINCT FROM EXCLUDED.zone_name",
            f"{config.zones_table}.zone_type IS DISTINCT FROM EXCLUDED.zone_type",
            f"{config.zones_table}.source_name IS DISTINCT FROM EXCLUDED.source_name",
            f"{config.zones_table}.is_synthetic IS DISTINCT FROM EXCLUDED.is_synthetic",
            f"({properties_update}) IS DISTINCT FROM {config.zones_table}.properties",
        ]
        if not preserve_existing_geometry:
            changed_values.append(
                f"{config.zones_table}.geom IS DISTINCT FROM EXCLUDED.geom"
            )
        changes_guard = "(" + " OR ".join(changed_values) + ")"
        if source_id_guard:
            source_id_guard += f"\n    AND {changes_guard}"
        else:
            source_id_guard = f"\n    WHERE {changes_guard}"
    return f"""
    INSERT INTO {config.zones_table} (
        source_id,
        zone_code,
        zone_name,
        zone_type,
        source_name,
        is_synthetic,
        properties,
        geom
    )
    VALUES (
        :source_id,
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
        source_id = COALESCE(EXCLUDED.source_id, {config.zones_table}.source_id),
        zone_name = EXCLUDED.zone_name,
        zone_type = EXCLUDED.zone_type,
        source_name = EXCLUDED.source_name,
        is_synthetic = EXCLUDED.is_synthetic,
        properties = {properties_update}{geometry_update},
        updated_at = now()
    {source_id_guard}
    """


def prepare_station_load_rows(
    records: list[dict[str, Any]],
    *,
    include_needs_review: bool = False,
    source_id: Any = None,
    srid: int = 4326,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Split QA-evaluated station records into DB-ready rows and skipped rows."""
    allowed_statuses = {"passed", "needs_review"} if include_needs_review else {"passed"}
    ready_rows: list[dict[str, Any]] = []
    skipped_rows: list[dict[str, Any]] = []

    for rec in records:
        raw_qa_status = rec.get("qa_status")
        qa_status = (
            raw_qa_status.strip()
            if isinstance(raw_qa_status, str) and raw_qa_status.strip()
            else None
        )
        lat = rec.get("latitude")
        lon = rec.get("longitude")
        if qa_status not in allowed_statuses or lat is None or lon is None:
            skipped_rows.append(rec)
            continue

        resolved_source_id = (
            rec.get("source_id") if rec.get("source_id") is not None else source_id
        )

        ready_rows.append(
            {
                "source_id": resolved_source_id,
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
                "qa_flags": _serialize_json_list(rec.get("qa_flags")),
                "raw_payload": _serialize_raw_payload(rec),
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
    source_id: Any = None,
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

        zone_code = str(
            props.get("zone_id")
            or props.get("zone_code")
            or feature.get("id")
            or f"ZONE-{idx:02d}"
        ).strip()
        zone_name = str(props.get("zone_name") or props.get("name") or zone_code).strip()
        zone_type = str(props.get("zone_type") or props.get("category") or "pilot_zone").strip()
        resolved_source_id = (
            props.get("source_id")
            if props.get("source_id") is not None
            else (
                feature.get("source_id")
                if feature.get("source_id") is not None
                else source_id
            )
        )

        rows.append(
            {
                "source_id": resolved_source_id,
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
    source_id: Any = None,
    config: PostGISSchemaConfig = PostGISSchemaConfig(),
) -> dict[str, int]:
    """Upsert QA-approved station records into PostGIS."""
    ready_rows, skipped_rows = prepare_station_load_rows(
        records,
        include_needs_review=include_needs_review,
        source_id=source_id,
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
    source_id: Any = None,
    is_synthetic: bool = True,
    preserve_existing_geometry: bool = False,
    merge_existing_properties: bool = False,
    protect_existing_source_id: bool = False,
    skip_unchanged: bool = False,
    config: PostGISSchemaConfig = PostGISSchemaConfig(),
) -> dict[str, int]:
    """Upsert GeoJSON pilot analysis zones into PostGIS."""
    zone_rows = prepare_zone_load_rows(
        geojson_path,
        default_source_name=default_source_name,
        source_id=source_id,
        is_synthetic=is_synthetic,
        srid=config.srid,
    )
    if zone_rows:
        stmt = text(
            build_zone_upsert_sql(
                config,
                preserve_existing_geometry=preserve_existing_geometry,
                merge_existing_properties=merge_existing_properties,
                protect_existing_source_id=protect_existing_source_id,
                skip_unchanged=skip_unchanged,
            )
        )
        with engine.begin() as conn:
            conn.execute(stmt, zone_rows)

    return {"loaded_count": len(zone_rows)}
