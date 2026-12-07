"""Canonical Pune zone mapping, spatial assignment, and supply contract adapter."""

from __future__ import annotations

import json
from collections.abc import Iterable
from pathlib import Path
from typing import Any

from sqlalchemy import text
from sqlalchemy.engine import Engine

ROOT = Path(__file__).resolve().parents[3]
DEFAULT_PILOT_ZONES_GEOJSON = ROOT / "data" / "sample" / "pune_pilot_zones.geojson"

CANONICAL_ZONE_IDS: tuple[str, ...] = tuple(f"PNQ-PAZ-{i:02d}" for i in range(1, 11))

LEGACY_ZONE_ID_MAP: dict[str, str] = {
    **{f"ZONE_{i:02d}": f"PNQ-PAZ-{i:02d}" for i in range(1, 11)},
    **{f"ZONE-{i:02d}": f"PNQ-PAZ-{i:02d}" for i in range(1, 11)},
    **{f"PUNE-{i:02d}": f"PNQ-PAZ-{i:02d}" for i in range(1, 11)},
    **{f"PUNE_{i:02d}": f"PNQ-PAZ-{i:02d}" for i in range(1, 11)},
    **{zone_id: zone_id for zone_id in CANONICAL_ZONE_IDS},
}

DEFAULT_UTILISATION = 0.25
DEFAULT_OPERATING_HOURS = 16.0


def resolve_canonical_zone_id(raw_zone_id: str | None) -> str | None:
    """Map legacy or canonical zone IDs to PNQ-PAZ-01..PNQ-PAZ-10."""
    if not raw_zone_id:
        return None
    normalized = str(raw_zone_id).strip().upper()
    return LEGACY_ZONE_ID_MAP.get(normalized)


def adapt_zone_record(record: dict[str, Any]) -> dict[str, Any]:
    """Return a copy of a zone/demand record with canonical zone_id."""
    raw_id = record.get("zone_id") or record.get("id")
    canonical_id = resolve_canonical_zone_id(raw_id)
    adapted = dict(record)
    if canonical_id is not None:
        if raw_id and str(raw_id).strip().upper() != canonical_id:
            adapted["legacy_zone_id"] = str(raw_id).strip()
        adapted["zone_id"] = canonical_id
    return adapted


def load_canonical_zone_polygons(
    geojson_path: Path | str | None = None,
) -> list[dict[str, Any]]:
    """Load canonical PNQ-PAZ-01..PNQ-PAZ-10 features from GeoJSON."""
    path = Path(geojson_path) if geojson_path else DEFAULT_PILOT_ZONES_GEOJSON
    payload = json.loads(path.read_text(encoding="utf-8"))
    return list(payload.get("features", []))


def _point_on_segment(
    px: float, py: float, x1: float, y1: float, x2: float, y2: float, eps: float = 1e-12
) -> bool:
    cross = (py - y1) * (x2 - x1) - (px - x1) * (y2 - y1)
    if abs(cross) > eps:
        return False
    return (
        min(x1, x2) - eps <= px <= max(x1, x2) + eps
        and min(y1, y2) - eps <= py <= max(y1, y2) + eps
    )


def _point_in_ring(lon: float, lat: float, ring: list[list[float]]) -> bool:
    if len(ring) < 3:
        return False
    inside = False
    n = len(ring)
    for i in range(n):
        x1, y1 = float(ring[i][0]), float(ring[i][1])
        x2, y2 = float(ring[(i + 1) % n][0]), float(ring[(i + 1) % n][1])
        if _point_on_segment(lon, lat, x1, y1, x2, y2):
            return True
        if (y1 > lat) != (y2 > lat):
            x_intersect = x1 + (lat - y1) * (x2 - x1) / (y2 - y1)
            if lon < x_intersect:
                inside = not inside
    return inside


def _point_in_polygon(lon: float, lat: float, coords: list[list[list[float]]]) -> bool:
    if not coords or not _point_in_ring(lon, lat, coords[0]):
        return False
    return not any(_point_in_ring(lon, lat, hole) for hole in coords[1:])


def _point_in_geometry(lon: float, lat: float, geometry: dict[str, Any]) -> bool:
    geom_type = geometry.get("type")
    coords = geometry.get("coordinates") or []
    if geom_type == "Polygon":
        return _point_in_polygon(lon, lat, coords)
    if geom_type == "MultiPolygon":
        return any(_point_in_polygon(lon, lat, poly) for poly in coords)
    return False


def assign_station_zone_from_geojson(
    station: dict[str, Any],
    zone_features: list[dict[str, Any]],
) -> str | None:
    """Assign canonical PNQ-PAZ-XX via point-in-polygon; return None if outside."""
    lat = station.get("latitude")
    lon = station.get("longitude")
    if lat is None or lon is None:
        return None
    lon_f, lat_f = float(lon), float(lat)
    for feature in zone_features:
        geometry = feature.get("geometry") or {}
        if _point_in_geometry(lon_f, lat_f, geometry):
            props = feature.get("properties") or {}
            return resolve_canonical_zone_id(props.get("zone_id"))
    return None


def assign_zones_to_stations(
    stations: Iterable[dict[str, Any]],
    zone_features: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Attach canonical zone_id (or None) to each station record."""
    features = zone_features if zone_features is not None else load_canonical_zone_polygons()
    enriched: list[dict[str, Any]] = []
    for station in stations:
        record = dict(station)
        existing = resolve_canonical_zone_id(record.get("zone_id"))
        record["zone_id"] = (
            existing if existing is not None else assign_station_zone_from_geojson(record, features)
        )
        enriched.append(record)
    return enriched


def group_stations_by_zone(
    stations: Iterable[dict[str, Any]],
) -> dict[str, list[dict[str, Any]]]:
    """Group stations by canonical zone_id (outside stations under 'UNASSIGNED')."""
    grouped: dict[str, list[dict[str, Any]]] = {zone_id: [] for zone_id in CANONICAL_ZONE_IDS}
    grouped["UNASSIGNED"] = []
    for station in stations:
        zone_id = resolve_canonical_zone_id(station.get("zone_id"))
        grouped[zone_id if zone_id in grouped else "UNASSIGNED"].append(station)
    return grouped


def assign_station_zones_postgis(engine: Engine) -> list[dict[str, Any]]:
    """Run PostGIS ST_Intersects join between stations and canonical zones."""
    query = text(
        """
        SELECT
            s.source_record_id,
            z.zone_id,
            s.qa_status,
            s.reported_status,
            s.access_classification,
            s.raw_payload,
            s.is_synthetic
        FROM stations s
        LEFT JOIN zones z
            ON ST_Intersects(z.geom, s.geom)
        ORDER BY s.source_record_id
        """
    )
    with engine.connect() as conn:
        rows = conn.execute(query).mappings().all()
    return [dict(row) for row in rows]


def _extract_station_accessibility(station: dict[str, Any]) -> str:
    raw_payload = station.get("raw_payload") if isinstance(station.get("raw_payload"), dict) else {}
    value = (
        station.get("station_accessibility")
        or raw_payload.get("station_accessibility")
        or raw_payload.get("access_raw")
        or "unknown"
    )
    return str(value).strip().lower()


def _is_unverified_sample_seed(station: dict[str, Any]) -> bool:
    raw_payload = station.get("raw_payload") if isinstance(station.get("raw_payload"), dict) else {}
    status = station.get("data_status") or raw_payload.get("data_status")
    return str(status or "").strip().lower() == "unverified_sample_seed"


def is_eligible_public_supply_station(
    station: dict[str, Any],
    *,
    include_needs_review: bool = False,
) -> bool:
    """Enforce project-wide public supply eligibility rules."""
    if _is_unverified_sample_seed(station):
        return False

    qa_status = str(station.get("qa_status") or "").strip().lower()
    allowed_qa = {"passed", "needs_review"} if include_needs_review else {"passed"}
    if qa_status not in allowed_qa:
        return False

    reported_status = str(
        station.get("reported_status") or station.get("status") or ""
    ).strip().lower()
    if reported_status != "operational":
        return False

    source_license = str(
        station.get("access_classification") or station.get("access_type") or ""
    ).strip().upper()
    if source_license != "OPEN":
        return False

    return _extract_station_accessibility(station) == "yes"


def build_supply_station_contract(
    station: dict[str, Any],
    *,
    utilisation: float = DEFAULT_UTILISATION,
    operating_hours: float = DEFAULT_OPERATING_HOURS,
) -> dict[str, Any]:
    """Produce the standardized station input contract for supply/GAI modules."""
    return {
        "source_record_id": station.get("source_record_id"),
        "zone_id": resolve_canonical_zone_id(station.get("zone_id")),
        "qa_status": station.get("qa_status"),
        "reported_status": station.get("reported_status") or station.get("status"),
        "access_classification": str(
            station.get("access_classification") or station.get("access_type") or "UNVERIFIED"
        ).strip().upper(),
        "station_accessibility": _extract_station_accessibility(station),
        "total_power_kw": station.get("total_power_kw"),
        "connectors": station.get("connectors") or [],
        "source_id": station.get("source_id"),
        "source_name": station.get("source_name"),
        "source_url": station.get("source_url"),
        "fetched_at": station.get("fetched_at"),
        "effective_date": station.get("effective_date"),
        "is_synthetic": bool(station.get("is_synthetic", False)),
        "utilisation": float(utilisation),
        "operating_hours": float(operating_hours),
    }


def prepare_zone_supply_inputs(
    stations: Iterable[dict[str, Any]],
    *,
    zone_features: list[dict[str, Any]] | None = None,
    utilisation: float = DEFAULT_UTILISATION,
    operating_hours: float = DEFAULT_OPERATING_HOURS,
    include_needs_review: bool = False,
) -> dict[str, Any]:
    """Assign canonical zones, filter eligible public stations, and group by zone."""
    mapped = assign_zones_to_stations(stations, zone_features=zone_features)
    eligible: list[dict[str, Any]] = []
    excluded: list[dict[str, Any]] = []

    for station in mapped:
        if is_eligible_public_supply_station(
            station, include_needs_review=include_needs_review
        ):
            eligible.append(
                build_supply_station_contract(
                    station,
                    utilisation=utilisation,
                    operating_hours=operating_hours,
                )
            )
        else:
            excluded.append(station)

    return {
        "eligible_stations": eligible,
        "excluded_stations": excluded,
        "by_zone": group_stations_by_zone(eligible),
    }
