from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

_MISSING_TIMESTAMP = object()


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def _parse_connectors(raw_value: Any) -> list[dict[str, Any]]:
    if not raw_value:
        return []
    if isinstance(raw_value, list):
        return [
            item if isinstance(item, dict) else {"connector_type": str(item)}
            for item in raw_value
        ]
    if isinstance(raw_value, str):
        text = raw_value.strip()
        if not text:
            return []
        if text.startswith("["):
            parsed = json.loads(text)
            if isinstance(parsed, list):
                return [
                    item if isinstance(item, dict) else {"connector_type": str(item)}
                    for item in parsed
                ]
        return [
            {"connector_type": part.strip()}
            for part in text.split(",")
            if part.strip()
        ]
    return []


def _to_float_or_none(value: Any) -> float | None:
    if value is None or str(value).strip() == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _normalize_access_classification(value: Any) -> str:
    if value is None:
        return "UNVERIFIED"
    classification = str(value).strip().lower()
    return {
        "open": "OPEN",
        "public": "OPEN",
        "yes": "OPEN",
        "conditional": "CONDITIONAL",
        "customers": "CONDITIONAL",
        "customers-only": "CONDITIONAL",
        "customers_only": "CONDITIONAL",
        "restricted": "RESTRICTED",
        "private": "RESTRICTED",
        "unverified": "UNVERIFIED",
        "unknown": "UNVERIFIED",
    }.get(classification, "UNVERIFIED")


def _normalize_station_accessibility(value: Any) -> str:
    if value is None or not str(value).strip():
        return "unknown"
    accessibility = str(value).strip().lower().replace("_", "-")
    if accessibility in {"customers-only", "customer-only"}:
        return "customers"
    return accessibility


def _osm_source_license(source_id: Any, source_name: Any) -> bool:
    return str(source_id or "").strip().upper() == "SRC-OSM-01" or (
        "openstreetmap" in str(source_name or "").strip().lower()
    )


def ingest_stations_csv(
    csv_path: str | Path,
    *,
    source_name: str,
    source_url: str,
    source_id: str | None = None,
    fetched_at: str | None = None,
    effective_date: str | None = None,
) -> list[dict[str, Any]]:
    """Read station records from CSV while preserving raw payloads and provenance."""
    path = Path(csv_path)
    retrieved_ts = fetched_at or _utc_now_iso()
    records: list[dict[str, Any]] = []

    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        for idx, row in enumerate(reader, start=1):
            raw_row = dict(row)
            record_id = (
                raw_row.get("source_record_id")
                or raw_row.get("record_id")
                or raw_row.get("id")
                or f"CSV-ROW-{idx:04d}"
            )
            records.append(
                {
                    "source_record_id": str(record_id).strip(),
                    "station_name": (
                        raw_row.get("station_name") or raw_row.get("name") or ""
                    ).strip(),
                    "operator_name": (
                        raw_row.get("operator_name") or raw_row.get("operator") or ""
                    ).strip()
                    or None,
                    "latitude": _to_float_or_none(
                        raw_row.get("latitude") or raw_row.get("lat")
                    ),
                    "longitude": _to_float_or_none(
                        raw_row.get("longitude")
                        or raw_row.get("lon")
                        or raw_row.get("lng")
                    ),
                    "status": (
                        raw_row.get("status")
                        or raw_row.get("normalized_status")
                        or ""
                    ).strip()
                    or None,
                    "access_type": (
                        raw_row.get("access_type") or "unknown"
                    ).strip()
                    or "unknown",
                    "access_classification": _normalize_access_classification(
                        raw_row.get("access_classification")
                        or raw_row.get("access_type")
                    ),
                    "station_accessibility": _normalize_station_accessibility(
                        raw_row.get("station_accessibility")
                        or raw_row.get("access_raw")
                        or raw_row.get("access")
                    ),
                    "connectors": _parse_connectors(raw_row.get("connectors")),
                    "total_power_kw": _to_float_or_none(
                        raw_row.get("total_power_kw")
                    ),
                    "source_id": raw_row.get("source_id") or source_id,
                    "source_name": source_name,
                    "source_url": source_url,
                    "fetched_at": retrieved_ts,
                    "effective_date": raw_row.get("effective_date") or effective_date,
                    "data_status": raw_row.get("data_status"),
                    "raw_payload": raw_row,
                }
            )
    return records


def ingest_stations_geojson(
    geojson_path: str | Path,
    *,
    source_name: str,
    source_url: str,
    source_id: str | None = None,
    fetched_at: str | None | object = _MISSING_TIMESTAMP,
    effective_date: str | None = None,
) -> list[dict[str, Any]]:
    """Read Point features from a GeoJSON FeatureCollection (WGS84 lon, lat)."""
    path = Path(geojson_path)
    retrieved_ts = (
        _utc_now_iso() if fetched_at is _MISSING_TIMESTAMP else fetched_at
    )
    payload = json.loads(path.read_text(encoding="utf-8"))

    if payload.get("type") != "FeatureCollection":
        raise ValueError("Expected GeoJSON FeatureCollection")

    metadata = payload.get("metadata") or {}
    dataset_effective_date = (
        effective_date
        or metadata.get("effective_date")
        or metadata.get("extraction_date")
    )

    records: list[dict[str, Any]] = []
    for idx, feature in enumerate(payload.get("features", []), start=1):
        props = dict(feature.get("properties") or {})
        geom = feature.get("geometry") or {}
        coords = (
            geom.get("coordinates") if geom.get("type") == "Point" else None
        )

        lon = (
            _to_float_or_none(coords[0])
            if isinstance(coords, list) and len(coords) >= 2
            else None
        )
        lat = (
            _to_float_or_none(coords[1])
            if isinstance(coords, list) and len(coords) >= 2
            else None
        )

        record_id = (
            props.get("source_record_id")
            or props.get("station_code")
            or feature.get("id")
            or props.get("id")
            or f"GEOJSON-FEAT-{idx:04d}"
        )
        feature_source_id = props.get("source_id") or source_id
        feature_source_name = props.get("source_name") or source_name
        raw_tags = props.get("raw_tags") if isinstance(props.get("raw_tags"), dict) else {}
        raw_accessibility = (
            raw_tags.get("access")
            or props.get("access_raw")
            or props.get("station_accessibility")
        )
        source_classification = (
            "OPEN"
            if _osm_source_license(feature_source_id, feature_source_name)
            else _normalize_access_classification(
                props.get("access_classification") or props.get("access_type")
            )
        )
        records.append(
            {
                "source_record_id": str(record_id).strip(),
                "station_name": str(
                    props.get("station_name") or props.get("name") or ""
                ).strip(),
                "operator_name": (
                    str(
                        props.get("operator_name") or props.get("operator") or ""
                    ).strip()
                    or None
                ),
                "latitude": lat,
                "longitude": lon,
                "status": (
                    str(
                        props.get("status") or props.get("normalized_status") or ""
                    ).strip()
                    or None
                ),
                "access_type": source_classification,
                "access_classification": source_classification,
                "station_accessibility": _normalize_station_accessibility(
                    raw_accessibility
                ),
                "connectors": _parse_connectors(props.get("connectors")),
                "total_power_kw": _to_float_or_none(
                    props.get("total_power_kw")
                ),
                "source_id": feature_source_id,
                "source_name": feature_source_name,
                "source_url": props.get("source_url") or source_url,
                "fetched_at": props.get("fetched_at") or retrieved_ts,
                "effective_date": props.get("effective_date") or dataset_effective_date,
                "is_synthetic": props.get("is_synthetic", feature.get("is_synthetic")),
                "data_status": props.get("data_status", feature.get("data_status")),
                "raw_payload": feature,
            }
        )
    return records
