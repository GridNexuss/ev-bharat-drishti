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


def resolve_canonical_zone_id(raw_zone_id: str | None) -> str | None:
    """Map legacy or canonical zone IDs to PNQ-PAZ-01..PNQ-PAZ-10."""
    if not raw_zone_id:
        return None
    normalized = str(raw_zone_id).strip().upper()
    return LEGACY_ZONE_ID_MAP.get(normalized)


def adapt_zone_record(record: dict[str, Any]) -> dict[str, Any]:
    """Return a copy of a zone/demand record with canonical zone_id."""
    raw_id = record.get("zone_id") or record.get("zone_code") or record.get("id")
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


def _extract_boundary_provenance(props: dict[str, Any]) -> dict[str, Any]:
    data_status = props.get("data_status")
    is_synthetic = props.get("is_synthetic")
    if is_synthetic is None:
        is_synthetic = str(data_status or "").strip().lower() == "synthetic_pilot_boundary"
    return {
        "zone_name": props.get("zone_name"),
        "zone_type": props.get("zone_type"),
        "data_status": data_status,
        "source_name": props.get("source_name"),
        "reference_date": props.get("reference_date"),
        "is_synthetic": bool(is_synthetic),
    }


def _match_station_zones_from_geojson(
    station: dict[str, Any],
    zone_features: list[dict[str, Any]],
) -> list[tuple[str, dict[str, Any]]]:
    lat = station.get("latitude")
    lon = station.get("longitude")
    if lat is None or lon is None:
        return []
    lon_f, lat_f = float(lon), float(lat)
    matches: list[tuple[str, dict[str, Any]]] = []
    seen_ids: set[str] = set()
    for feature in zone_features:
        geometry = feature.get("geometry") or {}
        if _point_in_geometry(lon_f, lat_f, geometry):
            props = feature.get("properties") or {}
            zone_id = resolve_canonical_zone_id(
                props.get("zone_code") or props.get("zone_id")
            )
            if zone_id and zone_id not in seen_ids:
                seen_ids.add(zone_id)
                matches.append((zone_id, _extract_boundary_provenance(props)))
    return sorted(matches, key=lambda item: item[0])


def assign_station_zone_from_geojson(
    station: dict[str, Any],
    zone_features: list[dict[str, Any]],
) -> str | None:
    """Assign canonical PNQ-PAZ-XX only on a unique spatial match; None if outside/ambiguous."""
    matches = _match_station_zones_from_geojson(station, zone_features)
    return matches[0][0] if len(matches) == 1 else None


def assign_zones_to_stations(
    stations: Iterable[dict[str, Any]],
    zone_features: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Spatially assign and validate canonical zone_id without double-counting."""
    features = zone_features if zone_features is not None else load_canonical_zone_polygons()
    enriched: list[dict[str, Any]] = []
    for station in stations:
        record = dict(station)
        reported_zone_id = resolve_canonical_zone_id(
            record.get("zone_id") or record.get("zone_code")
        )
        matches = _match_station_zones_from_geojson(record, features)

        if len(matches) == 1:
            spatial_zone_id, provenance = matches[0]
            record["zone_id"] = spatial_zone_id
            record["zone_assignment_status"] = "assigned"
            record["candidate_zone_ids"] = [spatial_zone_id]
            record["zone_boundary_provenance"] = provenance
        elif len(matches) > 1:
            record["zone_id"] = None
            record["zone_assignment_status"] = "ambiguous"
            record["candidate_zone_ids"] = [m[0] for m in matches]
            record["zone_boundary_provenance"] = [m[1] for m in matches]
        else:
            record["zone_id"] = None
            record["zone_assignment_status"] = "outside"
            record["candidate_zone_ids"] = []
            record["zone_boundary_provenance"] = None

        if reported_zone_id is not None and reported_zone_id != record["zone_id"]:
            record["reported_zone_id"] = reported_zone_id
            record["zone_assignment_mismatch"] = True
        else:
            record["zone_assignment_mismatch"] = False

        enriched.append(record)
    return enriched


def group_stations_by_zone(
    stations: Iterable[dict[str, Any]],
) -> dict[str, list[dict[str, Any]]]:
    """Group stations by canonical zone_id (outside/ambiguous under 'UNASSIGNED')."""
    grouped: dict[str, list[dict[str, Any]]] = {zone_id: [] for zone_id in CANONICAL_ZONE_IDS}
    grouped["UNASSIGNED"] = []
    for station in stations:
        status = station.get("zone_assignment_status")
        zone_id = None if status == "ambiguous" else resolve_canonical_zone_id(
            station.get("zone_id")
        )
        grouped[zone_id if zone_id in grouped else "UNASSIGNED"].append(station)
    return grouped


def assign_station_zones_postgis(engine: Engine) -> list[dict[str, Any]]:
    """Run PostGIS ST_Intersects join using zones.zone_code without double-counting."""
    query = text(
        """
        SELECT
            s.source_record_id,
            s.qa_status,
            s.reported_status,
            s.access_classification,
            s.raw_payload,
            s.is_synthetic,
            COALESCE(
                ARRAY_AGG(DISTINCT z.zone_code ORDER BY z.zone_code)
                FILTER (WHERE z.zone_code IS NOT NULL),
                ARRAY[]::text[]
            ) AS candidate_zone_codes,
            BOOL_OR(COALESCE(z.is_synthetic, FALSE)) AS zone_boundary_is_synthetic
        FROM stations s
        LEFT JOIN zones z
            ON ST_Intersects(z.geom, s.geom)
        GROUP BY
            s.id,
            s.source_record_id,
            s.qa_status,
            s.reported_status,
            s.access_classification,
            s.raw_payload,
            s.is_synthetic
        ORDER BY s.source_record_id
        """
    )
    with engine.connect() as conn:
        rows = conn.execute(query).mappings().all()

    results: list[dict[str, Any]] = []
    for row in rows:
        item = dict(row)
        raw_codes = list(item.pop("candidate_zone_codes") or [])
        canonical_codes = [
            c for c in (resolve_canonical_zone_id(code) for code in raw_codes) if c
        ]
        if len(canonical_codes) == 1:
            item["zone_id"] = canonical_codes[0]
            item["zone_assignment_status"] = "assigned"
        elif len(canonical_codes) > 1:
            item["zone_id"] = None
            item["zone_assignment_status"] = "ambiguous"
        else:
            item["zone_id"] = None
            item["zone_assignment_status"] = "outside"
        item["candidate_zone_ids"] = canonical_codes
        results.append(item)
    return results


def _nested_props(station: dict[str, Any]) -> list[dict[str, Any]]:
    containers: list[dict[str, Any]] = [station]
    for key in ("properties", "raw_payload"):
        val = station.get(key)
        if isinstance(val, dict):
            containers.append(val)
            nested = val.get("properties")
            if isinstance(nested, dict):
                containers.append(nested)
    return containers


def _extract_station_accessibility(station: dict[str, Any]) -> str:
    for container in _nested_props(station):
        for key in ("station_accessibility", "access_raw", "access"):
            val = container.get(key)
            if val is not None and str(val).strip():
                return str(val).strip().lower()
    return "unknown"


def _is_synthetic_or_unverified_seed(station: dict[str, Any]) -> bool:
    if bool(station.get("is_synthetic", False)):
        return True
    for container in _nested_props(station):
        if bool(container.get("is_synthetic", False)):
            return True
        status = str(container.get("data_status") or "").strip().lower()
        if status == "unverified_sample_seed":
            return True
    return False


def is_eligible_public_supply_station(
    station: dict[str, Any],
    *,
    include_needs_review: bool = False,
) -> bool:
    """Enforce project-wide real-data public supply eligibility rules."""
    if _is_synthetic_or_unverified_seed(station):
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


def _validate_scenario_inputs(
    utilisation_factor: float, operating_hours_per_day: float
) -> tuple[float, float]:
    util = float(utilisation_factor)
    hours = float(operating_hours_per_day)
    if not (0.0 < util <= 1.0):
        raise ValueError("utilisation_factor must be in (0, 1].")
    if not (0.0 < hours <= 24.0):
        raise ValueError("operating_hours_per_day must be in (0, 24].")
    return util, hours


def build_supply_station_contract(
    station: dict[str, Any],
    *,
    utilisation_factor: float,
    operating_hours_per_day: float,
) -> dict[str, Any]:
    """Produce the standardized station input contract for supply/GAI modules."""
    util, hours = _validate_scenario_inputs(utilisation_factor, operating_hours_per_day)
    return {
        "source_record_id": station.get("source_record_id"),
        "zone_id": resolve_canonical_zone_id(station.get("zone_id")),
        "zone_assignment_status": station.get("zone_assignment_status"),
        "candidate_zone_ids": station.get("candidate_zone_ids") or [],
        "zone_boundary_provenance": station.get("zone_boundary_provenance"),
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
        "utilisation_factor": util,
        "operating_hours_per_day": hours,
    }


def prepare_zone_supply_inputs(
    stations: Iterable[dict[str, Any]],
    *,
    utilisation_factor: float,
    operating_hours_per_day: float,
    zone_features: list[dict[str, Any]] | None = None,
    include_needs_review: bool = False,
) -> dict[str, Any]:
    """Assign canonical zones, filter eligible public stations, and group by zone."""
    util, hours = _validate_scenario_inputs(utilisation_factor, operating_hours_per_day)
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
                    utilisation_factor=util,
                    operating_hours_per_day=hours,
                )
            )
        else:
            excluded.append(station)

    return {
        "eligible_stations": eligible,
        "excluded_stations": excluded,
        "by_zone": group_stations_by_zone(eligible),
    }
