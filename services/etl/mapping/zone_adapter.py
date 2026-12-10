"""Canonical Pune zone mapping, spatial assignment, and supply contract adapter."""

from __future__ import annotations

import json
import math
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
    """Return a copy of a zone/demand record with canonical zone_code and zone_id."""
    raw_id = record.get("zone_code") or record.get("zone_id") or record.get("id")
    canonical_id = resolve_canonical_zone_id(raw_id)
    adapted = dict(record)
    if canonical_id is not None:
        if raw_id and str(raw_id).strip().upper() != canonical_id:
            adapted["legacy_zone_id"] = str(raw_id).strip()
        adapted["zone_code"] = canonical_id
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


def _point_in_ring(
    lon: float, lat: float, ring: list[list[float]], *, include_boundary: bool = True
) -> bool:
    if len(ring) < 3:
        return False
    inside = False
    n = len(ring)
    for i in range(n):
        x1, y1 = float(ring[i][0]), float(ring[i][1])
        x2, y2 = float(ring[(i + 1) % n][0]), float(ring[(i + 1) % n][1])
        if _point_on_segment(lon, lat, x1, y1, x2, y2):
            return include_boundary
        if (y1 > lat) != (y2 > lat):
            x_intersect = x1 + (lat - y1) * (x2 - x1) / (y2 - y1)
            if lon < x_intersect:
                inside = not inside
    return inside


def _point_in_polygon(lon: float, lat: float, coords: list[list[list[float]]]) -> bool:
    """Match PostGIS ST_Covers semantics: outer & hole boundaries are included."""
    if not coords or not _point_in_ring(lon, lat, coords[0], include_boundary=True):
        return False
    return not any(
        _point_in_ring(lon, lat, hole, include_boundary=False) for hole in coords[1:]
    )


def _point_in_geometry(lon: float, lat: float, geometry: dict[str, Any]) -> bool:
    geom_type = geometry.get("type")
    coords = geometry.get("coordinates") or []
    if geom_type == "Polygon":
        return _point_in_polygon(lon, lat, coords)
    if geom_type == "MultiPolygon":
        return any(_point_in_polygon(lon, lat, poly) for poly in coords)
    return False


def _extract_boundary_provenance(props: dict[str, Any]) -> dict[str, Any]:
    nested_props = (
        props.get("properties") if isinstance(props.get("properties"), dict) else {}
    )
    data_status = props.get("data_status") or nested_props.get("data_status")
    is_synthetic = props.get("is_synthetic")
    if is_synthetic is None:
        is_synthetic = nested_props.get("is_synthetic")
    if is_synthetic is None:
        is_synthetic = str(data_status or "").strip().lower() == "synthetic_pilot_boundary"
    return {
        "zone_code": resolve_canonical_zone_id(
            props.get("zone_code") or props.get("zone_id") or nested_props.get("zone_code")
        ),
        "zone_name": props.get("zone_name") or nested_props.get("zone_name"),
        "zone_type": props.get("zone_type") or nested_props.get("zone_type"),
        "data_status": data_status,
        "source_name": props.get("source_name") or nested_props.get("source_name"),
        "reference_date": props.get("reference_date") or nested_props.get("reference_date"),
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
            zone_code = resolve_canonical_zone_id(
                props.get("zone_code") or props.get("zone_id")
            )
            if zone_code and zone_code not in seen_ids:
                seen_ids.add(zone_code)
                matches.append((zone_code, _extract_boundary_provenance(props)))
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
    """Spatially assign and validate canonical zone_code/zone_id without double-counting."""
    features = zone_features if zone_features is not None else load_canonical_zone_polygons()
    enriched: list[dict[str, Any]] = []
    for station in stations:
        record = dict(station)
        reported_zone_id = resolve_canonical_zone_id(
            record.get("zone_code") or record.get("zone_id")
        )
        matches = _match_station_zones_from_geojson(record, features)

        if len(matches) == 1:
            spatial_zone_id, provenance = matches[0]
            record["zone_code"] = spatial_zone_id
            record["zone_id"] = spatial_zone_id
            record["zone_assignment_status"] = "assigned"
            record["candidate_zone_ids"] = [spatial_zone_id]
            record["zone_boundary_provenance"] = provenance
        elif len(matches) > 1:
            record["zone_code"] = None
            record["zone_id"] = None
            record["zone_assignment_status"] = "ambiguous"
            record["candidate_zone_ids"] = [m[0] for m in matches]
            record["zone_boundary_provenance"] = [m[1] for m in matches]
        else:
            record["zone_code"] = None
            record["zone_id"] = None
            record["zone_assignment_status"] = "outside"
            record["candidate_zone_ids"] = []
            record["zone_boundary_provenance"] = None

        if reported_zone_id is not None and reported_zone_id != record["zone_code"]:
            record["reported_zone_id"] = reported_zone_id
            record["zone_assignment_mismatch"] = True
        else:
            record["zone_assignment_mismatch"] = False

        enriched.append(record)
    return enriched


def group_stations_by_zone(
    stations: Iterable[dict[str, Any]],
) -> dict[str, list[dict[str, Any]]]:
    """Group stations by canonical zone_code (outside/ambiguous under 'UNASSIGNED')."""
    grouped: dict[str, list[dict[str, Any]]] = {zone_id: [] for zone_id in CANONICAL_ZONE_IDS}
    grouped["UNASSIGNED"] = []
    for station in stations:
        status = station.get("zone_assignment_status")
        zone_code = (
            None
            if status in {"ambiguous", "outside"}
            else resolve_canonical_zone_id(
                station.get("zone_code") or station.get("zone_id")
            )
        )
        grouped[zone_code if zone_code in grouped else "UNASSIGNED"].append(station)
    return grouped


def assign_station_zones_postgis(engine: Engine) -> list[dict[str, Any]]:
    """Run PostGIS ST_Covers join using zones.zone_code with full station & zone provenance."""
    query = text(
        """
        SELECT
            s.id AS db_station_id,
            s.source_id,
            s.source_name,
            s.source_record_id,
            s.source_url,
            s.access_classification,
            s.fetched_at,
            s.effective_date,
            s.station_name,
            s.operator,
            s.connectors,
            s.total_power_kw,
            s.reported_status,
            s.qa_status,
            s.qa_flags,
            s.raw_payload,
            s.is_synthetic,
            COALESCE(
                JSONB_AGG(
                    DISTINCT JSONB_BUILD_OBJECT(
                        'zone_code', z.zone_code,
                        'zone_name', z.zone_name,
                        'zone_type', z.zone_type,
                        'source_name', z.source_name,
                        'is_synthetic', COALESCE(z.is_synthetic, FALSE),
                        'properties', COALESCE(z.properties, '{}'::jsonb)
                    )
                ) FILTER (WHERE z.zone_code IS NOT NULL),
                '[]'::jsonb
            ) AS matched_zones
        FROM stations s
        LEFT JOIN zones z
            ON ST_Covers(z.geom, s.geom)
        GROUP BY
            s.id,
            s.source_id,
            s.source_name,
            s.source_record_id,
            s.source_url,
            s.access_classification,
            s.fetched_at,
            s.effective_date,
            s.station_name,
            s.operator,
            s.connectors,
            s.total_power_kw,
            s.reported_status,
            s.qa_status,
            s.qa_flags,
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
        matched_zones = list(item.pop("matched_zones") or [])
        deduped: dict[str, dict[str, Any]] = {}
        for z_info in matched_zones:
            code = resolve_canonical_zone_id(z_info.get("zone_code"))
            if code and code not in deduped:
                deduped[code] = _extract_boundary_provenance(z_info)

        canonical_codes = sorted(deduped.keys())
        if len(canonical_codes) == 1:
            code = canonical_codes[0]
            item["zone_code"] = code
            item["zone_id"] = code
            item["zone_assignment_status"] = "assigned"
            item["zone_boundary_provenance"] = deduped[code]
        elif len(canonical_codes) > 1:
            item["zone_code"] = None
            item["zone_id"] = None
            item["zone_assignment_status"] = "ambiguous"
            item["zone_boundary_provenance"] = [deduped[c] for c in canonical_codes]
        else:
            item["zone_code"] = None
            item["zone_id"] = None
            item["zone_assignment_status"] = "outside"
            item["zone_boundary_provenance"] = None

        item["candidate_zone_ids"] = canonical_codes
        item["station_accessibility"] = _extract_station_accessibility(item)
        item["data_status"] = _extract_data_status(item)
        raw_access = item.get("access_classification")
        item["access_classification"] = (
            str(raw_access).strip().upper()
            if raw_access is not None and str(raw_access).strip()
            else None
        )
        raw_connectors = item.get("connectors")
        item["connectors"] = list(raw_connectors) if raw_connectors is not None else None
        item["qa_flags"] = list(item.get("qa_flags") or [])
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


def _extract_data_status(station: dict[str, Any]) -> str | None:
    for container in _nested_props(station):
        val = container.get("data_status")
        if val is not None and str(val).strip():
            return str(val).strip()
    return None


def _is_unverified_sample_seed(station: dict[str, Any]) -> bool:
    for container in _nested_props(station):
        status = str(container.get("data_status") or "").strip().lower()
        if status == "unverified_sample_seed":
            return True
    return False


def _extract_is_synthetic(station: dict[str, Any]) -> bool | None:
    if "is_synthetic" in station and isinstance(station.get("is_synthetic"), bool):
        return station["is_synthetic"]
    for container in _nested_props(station):
        if "is_synthetic" in container and isinstance(container.get("is_synthetic"), bool):
            return container["is_synthetic"]
    return None


def _extract_valid_power_kw(station: dict[str, Any]) -> float | None:
    raw = station.get("rated_power_kw")
    if raw is None:
        raw = station.get("total_power_kw")
    if raw is None or isinstance(raw, bool):
        return None
    try:
        val = float(raw)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(val) or val <= 0.0:
        return None
    return val


def evaluate_supply_eligibility(
    station: dict[str, Any],
    *,
    include_needs_review: bool = False,
    include_synthetic: bool = False,
    require_assigned_zone: bool = True,
    require_power_kw: bool = True,
) -> list[str]:
    """Return ordered exclusion reasons; empty list means eligible for public zone supply."""
    reasons: list[str] = []

    if _is_unverified_sample_seed(station):
        reasons.append("unverified_sample_seed")

    is_synthetic = _extract_is_synthetic(station)
    if is_synthetic is None:
        reasons.append("unknown_synthetic_classification")
    elif not include_synthetic and is_synthetic:
        reasons.append("synthetic_station")

    if require_assigned_zone:
        status = station.get("zone_assignment_status")
        zone_code = resolve_canonical_zone_id(
            station.get("zone_code") or station.get("zone_id")
        )
        if status == "ambiguous":
            reasons.append("ambiguous_zone")
        elif status == "outside" or zone_code is None:
            reasons.append("outside_zone")

    qa_status = str(station.get("qa_status") or "").strip().lower()
    allowed_qa = {"passed", "needs_review"} if include_needs_review else {"passed"}
    if qa_status not in allowed_qa:
        reasons.append("qa_status_ineligible")

    reported_status = str(
        station.get("reported_status") or station.get("status") or ""
    ).strip().lower()
    if reported_status != "operational":
        reasons.append("non_operational_status")

    # Data-use license permission (separate from physical public access)
    source_license = str(
        station.get("access_classification") or station.get("access_type") or ""
    ).strip().upper()
    if source_license != "OPEN":
        reasons.append("restricted_data_license")

    # Physical public-access eligibility
    if _extract_station_accessibility(station) != "yes":
        reasons.append("non_public_physical_access")

    if require_power_kw and _extract_valid_power_kw(station) is None:
        reasons.append("missing_or_invalid_power_kw")

    return reasons


def is_eligible_public_supply_station(
    station: dict[str, Any],
    *,
    include_needs_review: bool = False,
    include_synthetic: bool = False,
    require_assigned_zone: bool = False,
    require_power_kw: bool = False,
) -> bool:
    """Enforce project-wide real-data public supply eligibility rules."""
    return (
        len(
            evaluate_supply_eligibility(
                station,
                include_needs_review=include_needs_review,
                include_synthetic=include_synthetic,
                require_assigned_zone=require_assigned_zone,
                require_power_kw=require_power_kw,
            )
        )
        == 0
    )


def _validate_scenario_inputs(
    utilisation_factor: float, operating_hours_per_day: float
) -> tuple[float, float]:
    if utilisation_factor is None or operating_hours_per_day is None:
        raise ValueError("Scenario parameters must be explicitly provided (None is not allowed).")
    if isinstance(utilisation_factor, bool) or isinstance(operating_hours_per_day, bool):
        raise ValueError("Scenario parameters must be numeric, not boolean.")
    util = float(utilisation_factor)
    hours = float(operating_hours_per_day)
    if not math.isfinite(util) or not (0.0 <= util <= 1.0):
        raise ValueError("utilisation_factor must be finite and in [0, 1].")
    if not math.isfinite(hours) or not (0.0 < hours <= 24.0):
        raise ValueError("operating_hours_per_day must be finite and in (0, 24].")
    return util, hours


def build_supply_station_contract(
    station: dict[str, Any],
    *,
    utilisation_factor: float,
    operating_hours_per_day: float,
    include_needs_review: bool = False,
    include_synthetic: bool = False,
) -> dict[str, Any]:
    """Produce standardized station input contract for the analytics supply engine."""
    util, hours = _validate_scenario_inputs(utilisation_factor, operating_hours_per_day)
    zone_code = resolve_canonical_zone_id(
        station.get("zone_code") or station.get("zone_id")
    )
    power_kw = _extract_valid_power_kw(station)
    reported_status = station.get("reported_status") or station.get("status")
    source_record_id = station.get("source_record_id")
    station_id = station.get("station_id") or source_record_id

    return {
        # Supply engine input fields (PR #26 contract)
        "station_id": station_id,
        "source_record_id": source_record_id,
        "zone_code": zone_code,
        "zone_id": zone_code,
        "rated_power_kw": power_kw,
        "total_power_kw": power_kw,
        "utilisation": util,
        "utilisation_factor": util,
        "operating_hours": hours,
        "operating_hours_per_day": hours,
        "status": reported_status,
        "reported_status": reported_status,
        # Spatial & provenance fields
        "zone_assignment_status": station.get("zone_assignment_status"),
        "candidate_zone_ids": list(station.get("candidate_zone_ids") or []),
        "zone_boundary_provenance": station.get("zone_boundary_provenance"),
        "qa_status": station.get("qa_status"),
        "qa_flags": list(station.get("qa_flags") or []),
        "data_status": _extract_data_status(station),
        "access_classification": str(
            station.get("access_classification") or station.get("access_type") or "UNVERIFIED"
        ).strip().upper(),
        "station_accessibility": _extract_station_accessibility(station),
        "connectors": (
            list(station["connectors"]) if station.get("connectors") is not None else None
        ),
        "source_id": station.get("source_id"),
        "source_name": station.get("source_name"),
        "source_url": station.get("source_url"),
        "fetched_at": station.get("fetched_at"),
        "effective_date": station.get("effective_date"),
        "is_synthetic": _extract_is_synthetic(station),
        "scenario_provenance": {
            "utilisation_factor": util,
            "operating_hours_per_day": hours,
            "include_needs_review": include_needs_review,
            "include_synthetic": include_synthetic,
        },
    }


def prepare_zone_supply_inputs(
    stations: Iterable[dict[str, Any]],
    *,
    utilisation_factor: float,
    operating_hours_per_day: float,
    zone_features: list[dict[str, Any]] | None = None,
    include_needs_review: bool = False,
    include_synthetic: bool = False,
    pre_assigned: bool = False,
) -> dict[str, Any]:
    """Assign canonical zones, filter eligible public stations, and prepare engine inputs.

    Note: Supply kWh/day calculations are owned by services/analytics/supply, not this adapter.
    """
    util, hours = _validate_scenario_inputs(utilisation_factor, operating_hours_per_day)
    mapped = (
        list(stations)
        if pre_assigned
        else assign_zones_to_stations(stations, zone_features=zone_features)
    )
    eligible: list[dict[str, Any]] = []
    excluded: list[dict[str, Any]] = []

    for station in mapped:
        reasons = evaluate_supply_eligibility(
            station,
            include_needs_review=include_needs_review,
            include_synthetic=include_synthetic,
            require_assigned_zone=True,
            require_power_kw=True,
        )
        contract = build_supply_station_contract(
            station,
            utilisation_factor=util,
            operating_hours_per_day=hours,
            include_needs_review=include_needs_review,
            include_synthetic=include_synthetic,
        )
        if not reasons:
            eligible.append(contract)
        else:
            contract["exclusion_reasons"] = reasons
            excluded.append(contract)

    by_zone = group_stations_by_zone(eligible)
    assigned_excluded_by_zone: dict[str, list[dict[str, Any]]] = {
        zone_code: [] for zone_code in CANONICAL_ZONE_IDS
    }
    for station in excluded:
        if station.get("zone_assignment_status") == "assigned":
            z_code = resolve_canonical_zone_id(
                station.get("zone_code") or station.get("zone_id")
            )
            if z_code in assigned_excluded_by_zone:
                assigned_excluded_by_zone[z_code].append(station)

    zone_input_summary: dict[str, dict[str, Any]] = {}
    for zone_code in CANONICAL_ZONE_IDS:
        zone_stations = by_zone[zone_code]
        excluded_in_zone = assigned_excluded_by_zone[zone_code]
        eligible_count = len(zone_stations)
        excluded_count = len(excluded_in_zone)
        total_assigned = eligible_count + excluded_count
        if eligible_count == 0:
            completeness = "unknown"
        elif excluded_count > 0:
            completeness = "partial"
        else:
            completeness = "complete"
        reason_counts: dict[str, int] = {}
        for ex in excluded_in_zone:
            for reason in ex.get("exclusion_reasons") or []:
                reason_counts[reason] = reason_counts.get(reason, 0) + 1
        zone_input_summary[zone_code] = {
            "zone_id": zone_code,
            "zone_code": zone_code,
            "eligible_station_count": eligible_count,
            "excluded_station_count": excluded_count,
            "total_assigned_station_count": total_assigned,
            "supply_completeness": completeness,
            "supply_input_status": (
                "scenario_inputs_ready" if zone_stations else "unknown"
            ),
            "exclusion_reason_counts": reason_counts,
        }

    return {
        "eligible_stations": eligible,
        "excluded_stations": excluded,
        "by_zone": by_zone,
        "zone_input_summary": zone_input_summary,
        "scenario_provenance": {
            "utilisation_factor": util,
            "operating_hours_per_day": hours,
            "include_needs_review": include_needs_review,
            "include_synthetic": include_synthetic,
        },
    }


def _has_non_empty_text(value: Any) -> bool:
    return isinstance(value, str) and bool(value.strip())


def quarantine_zone_metric_inputs(
    zone_metrics: dict[str, dict[str, Any]],
    *,
    metric_name: str,
    require_metric_definition: bool = True,
) -> dict[str, Any]:
    """Quarantine zone-level metrics with duplicate canonical keys or missing provenance."""
    accepted: dict[str, dict[str, Any]] = {}
    quarantined: list[dict[str, Any]] = []
    warnings: list[dict[str, Any]] = []
    grouped_by_canonical: dict[str, list[tuple[str, dict[str, Any]]]] = {}

    for raw_zone_key, payload in zone_metrics.items():
        zone_code = resolve_canonical_zone_id(raw_zone_key)
        if zone_code is None:
            quarantined.append(
                {
                    "raw_zone_key": raw_zone_key,
                    "metric_name": metric_name,
                    "reason": "unknown_zone_code",
                    "record": dict(payload),
                }
            )
            warnings.append(
                {
                    "code": "quarantined_unknown_zone_code",
                    "metric_name": metric_name,
                    "raw_zone_key": raw_zone_key,
                }
            )
            continue

        record = dict(payload)
        record["zone_code"] = zone_code
        record["zone_id"] = zone_code
        grouped_by_canonical.setdefault(zone_code, []).append((raw_zone_key, record))

    for zone_code, entries in grouped_by_canonical.items():
        if len(entries) > 1:
            conflicting_keys = sorted(raw_key for raw_key, _ in entries)
            for raw_zone_key, record in entries:
                quarantined.append(
                    {
                        "zone_code": zone_code,
                        "raw_zone_key": raw_zone_key,
                        "metric_name": metric_name,
                        "reason": "duplicate_canonical_zone_key",
                        "conflicting_raw_zone_keys": conflicting_keys,
                        "record": record,
                    }
                )
            warnings.append(
                {
                    "code": "quarantined_duplicate_canonical_zone_key",
                    "zone_code": zone_code,
                    "metric_name": metric_name,
                    "conflicting_raw_zone_keys": conflicting_keys,
                }
            )
            continue

        _, record = entries[0]
        value = record.get("value")

        if value is None:
            accepted[zone_code] = record
            continue

        missing_fields: list[str] = []
        if not (
            _has_non_empty_text(record.get("source_name"))
            or _has_non_empty_text(record.get("source_id"))
        ):
            missing_fields.append("source_name_or_source_id")
        if not _has_non_empty_text(record.get("data_status")):
            missing_fields.append("data_status")
        if require_metric_definition and not (
            _has_non_empty_text(record.get("metric"))
            or _has_non_empty_text(record.get("units"))
        ):
            missing_fields.append("metric_or_units")

        if missing_fields:
            quarantined.append(
                {
                    "zone_code": zone_code,
                    "metric_name": metric_name,
                    "reason": "missing_required_provenance",
                    "missing_provenance_fields": missing_fields,
                    "record": record,
                }
            )
            warnings.append(
                {
                    "code": "quarantined_missing_provenance",
                    "zone_code": zone_code,
                    "metric_name": metric_name,
                    "missing_provenance_fields": missing_fields,
                }
            )
            continue

        accepted[zone_code] = record

    return {
        "accepted": accepted,
        "quarantined": quarantined,
        "warnings": warnings,
    }


def validate_unique_demand_rows(
    demand_rows: Iterable[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Normalize zone codes and reject duplicate (zone_code, vehicle_type) demand records."""
    validated: list[dict[str, Any]] = []
    seen_keys: set[tuple[str, str]] = set()

    for row in demand_rows:
        adapted = adapt_zone_record(row)
        zone_code = adapted.get("zone_code")
        if not zone_code:
            raise ValueError("Demand row has missing or non-canonical zone_code.")
        raw_vtype = adapted.get("vehicle_type")
        if not _has_non_empty_text(raw_vtype):
            raise ValueError(f"Demand row for {zone_code} is missing vehicle_type.")
        vtype = str(raw_vtype).strip().upper()
        adapted["vehicle_type"] = vtype
        key = (zone_code, vtype)
        if key in seen_keys:
            raise ValueError(
                f"Duplicate demand record for zone_code={zone_code}, vehicle_type={vtype}."
            )
        seen_keys.add(key)
        validated.append(adapted)

    return validated
