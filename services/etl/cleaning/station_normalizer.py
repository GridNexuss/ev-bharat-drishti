from __future__ import annotations

import re
from typing import Any

_CONNECTOR_MAP = {
    "ccs2": "CCS2",
    "ccs-2": "CCS2",
    "ccs 2": "CCS2",
    "type2": "TYPE2",
    "type-2": "TYPE2",
    "type 2": "TYPE2",
    "levdc": "LEVDC",
    "lev-dc": "LEVDC",
    "lev dc": "LEVDC",
    "chademo": "CHADEMO",
}

_STATUS_MAP = {
    "operational": "operational",
    "active": "operational",
    "online": "operational",
    "offline": "offline",
    "inactive": "offline",
    "maintenance": "maintenance",
    "under_maintenance": "maintenance",
}


def clean_text(value: Any) -> str | None:
    if value is None:
        return None
    text = re.sub(r"\s+", " ", str(value)).strip()
    return text if text else None


def normalize_connector(connector: Any) -> str | None:
    cleaned = clean_text(connector)
    if cleaned is None:
        return None
    key = cleaned.lower()
    return _CONNECTOR_MAP.get(key, cleaned.upper())


def normalize_status(status: Any) -> str:
    cleaned = clean_text(status)
    if cleaned is None:
        return "unknown"
    return _STATUS_MAP.get(cleaned.lower(), cleaned.lower())


def _extract_raw_accessibility(record: dict[str, Any]) -> str | None:
    direct = clean_text(
        record.get("station_accessibility")
        or record.get("access_raw")
        or record.get("access")
    )
    if direct is not None:
        return direct.lower().replace("_", "-")
    raw_payload = record.get("raw_payload")
    if isinstance(raw_payload, dict):
        props = raw_payload.get("properties")
        if isinstance(props, dict):
            raw_tags = (
                props.get("raw_tags")
                if isinstance(props.get("raw_tags"), dict)
                else {}
            )
            nested = clean_text(
                props.get("station_accessibility")
                or props.get("access_raw")
                or raw_tags.get("access")
            )
            if nested is not None:
                return nested.lower().replace("_", "-")
        top_raw = clean_text(
            raw_payload.get("station_accessibility")
            or raw_payload.get("access_raw")
            or raw_payload.get("access")
        )
        if top_raw is not None:
            return top_raw.lower().replace("_", "-")
    return None


def _normalize_access_class(value: Any) -> str | None:
    cleaned = clean_text(value)
    return cleaned.upper() if cleaned is not None else None


def normalize_station_record(record: dict[str, Any]) -> dict[str, Any]:
    station_name = clean_text(record.get("station_name"))
    operator = clean_text(record.get("operator"))

    raw_connectors = record.get("connectors") or []
    normalized_connectors = sorted(
        {
            norm
            for item in raw_connectors
            if (norm := normalize_connector(item)) is not None
        }
    )

    normalized_key = re.sub(r"[^a-z0-9]+", " ", (station_name or "").lower()).strip()

    raw_is_synthetic = record.get("is_synthetic")
    is_synthetic = raw_is_synthetic if isinstance(raw_is_synthetic, bool) else None

    raw_access_class = (
        record.get("access_classification")
        if "access_classification" in record
        else record.get("access_type")
    )
    access_classification = _normalize_access_class(raw_access_class)
    station_accessibility = _extract_raw_accessibility(record) or "unknown"

    return {
        "source_id": clean_text(record.get("source_id")),
        "source_record_id": clean_text(record.get("source_record_id")),
        "source_name": clean_text(record.get("source_name")),
        "source_url": clean_text(record.get("source_url")),
        "access_classification": access_classification,
        "station_accessibility": station_accessibility,
        "fetched_at": clean_text(record.get("fetched_at")),
        "effective_date": clean_text(record.get("effective_date")),
        "data_status": clean_text(record.get("data_status")),
        "is_synthetic": is_synthetic,
        "station_name": station_name,
        "station_name_key": normalized_key or None,
        "operator": operator.title() if operator and operator.islower() else operator,
        "latitude": record.get("latitude"),
        "longitude": record.get("longitude"),
        "connectors": normalized_connectors,
        "charger_count": record.get("charger_count"),
        "total_power_kw": record.get("total_power_kw"),
        "reported_status": normalize_status(record.get("reported_status")),
        "raw_payload": record.get("raw_payload"),
    }


def normalize_station_records(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [normalize_station_record(rec) for rec in records]
