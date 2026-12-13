"""Deterministic enrichment for existing Pune OSM charging stations.

Hard guarantees enforced by this module:
- Enriches ONLY the existing base OSM station records (never inserts external stations).
- Preserves unmatched OCM records in a separate candidate output with provider licenses.
- Zero fabrication: never infers charging power (kW) or operational status.
- Strict count separation:
    * station_capacity          <- OSM raw_tags["capacity"] (pure positive integer only)
    * installed_charger_count   <- BEE point-in-time installed charger count (2025-10-26)
    * connector_count           <- explicit connector/gun count (BEE primary, else OCM)
    * operational_charger_count <- explicit OCM NumberOfPoints only when IsOperational=True
- Deterministic 1-to-1 spatial + canonical operator matching with collision guard.
"""

from __future__ import annotations

import csv
import json
import math
import re
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from services.etl.validation.qa_checks import evaluate_station_qa

DEFAULT_MAX_MATCH_DISTANCE_M = 100.0
OSM_LICENSE = "Open Database License (ODbL 1.0)"
OSM_ATTRIBUTION = "© OpenStreetMap contributors"
BEE_LICENSE = (
    "Reuse licence and bulk redistribution terms unverified; "
    "BEE point-in-time catalogue source, not a live operational-status feed."
)
BEE_ATTRIBUTION = "Bureau of Energy Efficiency (BEE), Ministry of Power, Government of India"

# Explicit, auditable canonical CPO mapping (no fuzzy/probabilistic guessing).
# Note: Jio-bp pulse is officially operated by Reliance BP Mobility Ltd.
# Note: Go Ego (goEgoNetwork) and GO EC (goecworld) are strictly distinct CPOs.
_OPERATOR_ALIASES: dict[str, str] = {
    "tata": "tata_power",
    "tata power": "tata_power",
    "tata power ez charge": "tata_power",
    "ather": "ather",
    "ather energy": "ather",
    "ather grid": "ather",
    "reliance bp": "reliance_bp",
    "reliance bp mobility": "reliance_bp",
    "jio pulse": "reliance_bp",
    "jio bp": "reliance_bp",
    "jio bp pulse": "reliance_bp",
    "jiobp": "reliance_bp",
    "go ego": "go_ego",
    "goego": "go_ego",
    "goego charging station": "go_ego",
    "goegonetwork": "go_ego",
    "go ec": "go_ec",
    "go ec in": "go_ec",
    "goec": "go_ec",
    "kazam": "kazam",
    "kazam ev": "kazam",
    "statiq": "statiq",
    "statiq in": "statiq",
    "chargezone": "chargezone",
    "chargezone india": "chargezone",
    "charge zone": "chargezone",
    "shell": "shell",
    "shell recharge": "shell",
    "bolt": "bolt",
    "bolt earth": "bolt",
    "ujoy": "ujoy",
    "iocl": "iocl",
    "indian oil": "iocl",
    "bpcl": "bpcl",
    "bharat petroleum": "bpcl",
    "hpcl": "hpcl",
    "hindustan petroleum": "hpcl",
    "msedcl": "msedcl",
    "sharify": "sharify",
    "nikol": "nikol",
    "fortum": "fortum",
    "reil": "reil",
    "ola": "ola",
    "bijlify": "bijlify",
    "zeal energy": "zeal_energy",
    "zeal energy services": "zeal_energy",
    "ev dock": "ev_dock",
    "ev dock charging station": "ev_dock",
    "powerup": "powerup",
    "o s overseas": "o_s_overseas",
    "trimurti motors": "trimurti_motors",
    "westend mall": "westend_mall",
}

_CONNECTOR_NORMALIZATION: dict[str, str] = {
    "ccs type 2": "CCS2",
    "ccs2": "CCS2",
    "ccs 2": "CCS2",
    "ccs ii": "CCS2",
    "ccs": "CCS2",
    "type 2": "TYPE2",
    "type2": "TYPE2",
    "type 2 tethered connector": "TYPE2",
    "type 2 socket only": "TYPE2",
    "ac type 2": "TYPE2",
    "type 2 ac": "TYPE2",
    "bharat dc 001": "BHARAT_DC001",
    "bharat dc001": "BHARAT_DC001",
    "dc 001": "BHARAT_DC001",
    "gb t": "GBT_DC",
    "gbt": "GBT_DC",
    "bharat ac 001": "BHARAT_AC001",
    "bharat ac001": "BHARAT_AC001",
    "ac 001": "BHARAT_AC001",
    "chademo": "CHADEMO",
    "lev dc": "LEVDC",
    "levdc": "LEVDC",
    "lev ac": "LEVAC",
    "levac": "LEVAC",
    "industrial 3 pin": "INDUSTRIAL_3PIN",
    "3 pin": "3PIN_AC",
}


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Return great-circle distance in meters between two WGS84 coordinates."""
    earth_radius_m = 6371000.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = (
        math.sin(dp / 2.0) ** 2
        + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    )
    return 2.0 * earth_radius_m * math.asin(math.sqrt(a))


def _clean_key(value: Any) -> str:
    if value is None:
        return ""
    return re.sub(r"[^a-z0-9]+", " ", str(value).lower()).strip()


def canonicalize_operator(value: Any) -> str | None:
    """Resolve an explicit operator/brand string to a canonical CPO key."""
    key = _clean_key(value)
    if not key:
        return None
    if key in _OPERATOR_ALIASES:
        return _OPERATOR_ALIASES[key]
    for prefix in (
        "tata power",
        "ather",
        "reliance bp",
        "jio bp",
        "go ego",
        "goego",
        "go ec",
        "chargezone",
        "statiq",
        "kazam",
        "shell",
        "bolt",
        "ujoy",
        "msedcl",
        "iocl",
        "bpcl",
        "hpcl",
    ):
        if key.startswith(prefix):
            return _OPERATOR_ALIASES[prefix]
    return None


def normalize_connector_label(raw_value: Any) -> str | None:
    """Normalize explicit connector descriptions without guessing unknown values."""
    key = _clean_key(raw_value)
    if not key or key in {"unknown", "none", "na", "n a"}:
        return None
    if key in _CONNECTOR_NORMALIZATION:
        return _CONNECTOR_NORMALIZATION[key]
    return re.sub(r"\s+", "_", key).upper()


def _to_positive_float(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    return num if math.isfinite(num) and num > 0 else None


def _to_positive_int(value: Any) -> int | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        num = float(str(value).strip())
    except (TypeError, ValueError):
        return None
    if not math.isfinite(num) or num <= 0 or not num.is_integer():
        return None
    return int(num)


def _parse_osm_capacity(raw_capacity: Any) -> tuple[int | None, bool]:
    """Parse pure positive integer OSM capacity tag; flag non-numeric strings like '30 kw'."""
    if raw_capacity is None:
        return None, False
    text = str(raw_capacity).strip()
    if not text:
        return None, False
    if re.fullmatch(r"[0-9]+", text):
        val = int(text)
        return (val if val > 0 else None), (val <= 0)
    return None, True


def _normalize_physical_accessibility(access_raw: Any, access_cls_raw: Any) -> str:
    raw = str(access_raw or "").strip().lower().replace("_", "-")
    cls = str(access_cls_raw or "").strip().lower().replace("_", "-")
    for candidate in (raw, cls):
        if candidate in {"yes", "public"}:
            return "yes"
        if candidate in {"customers", "customers-only", "customer-only"}:
            return "customers"
        if candidate in {"private", "no"}:
            return "private"
    return "unknown"


def _extract_osm_canonical_operators(props: dict[str, Any]) -> tuple[set[str], str | None]:
    """Extract canonical CPO keys from OSM operator/brand tags (never generic names)."""
    raw_tags = props.get("raw_tags") if isinstance(props.get("raw_tags"), dict) else {}
    candidates = [
        props.get("operator"),
        raw_tags.get("operator"),
        raw_tags.get("brand"),
    ]
    name = str(props.get("name") or "").strip()
    if name and not name.lower().startswith("osm charging"):
        candidates.append(name)

    keys: set[str] = set()
    display_op: str | None = None
    for item in candidates:
        text = str(item or "").strip()
        if not text:
            continue
        if display_op is None:
            display_op = text
        canon = canonicalize_operator(text)
        if canon is not None:
            keys.add(canon)
    return keys, display_op


def _group_bee_sites(bee_doc: dict[str, Any]) -> list[dict[str, Any]]:
    """Aggregate raw BEE charger rows into deterministic site-level records."""
    rows = bee_doc.get("records") or []
    grouped: dict[tuple[str, float, float], list[dict[str, Any]]] = defaultdict(list)
    for row in rows:
        lat = _to_positive_float(row.get("latitude"))
        lon = _to_positive_float(row.get("longitude"))
        cpo = str(row.get("cpo_name") or "").strip()
        if lat is None or lon is None or not cpo:
            continue
        canon = canonicalize_operator(cpo) or _clean_key(cpo)
        grouped[(canon, round(lat, 5), round(lon, 5))].append(row)

    sites: list[dict[str, Any]] = []
    for (canon, rlat, rlon), site_rows in sorted(grouped.items()):
        sorted_rows = sorted(site_rows, key=lambda r: str(r.get("bee_row_id") or ""))
        row_ids = [str(r.get("bee_row_id")) for r in sorted_rows]
        cpo_name = str(sorted_rows[0].get("cpo_name") or "").strip()
        lat = sum(float(r["latitude"]) for r in sorted_rows) / len(sorted_rows)
        lon = sum(float(r["longitude"]) for r in sorted_rows) / len(sorted_rows)

        charger_ratings = [
            val
            for r in sorted_rows
            if (val := _to_positive_float(r.get("charger_rating_kw"))) is not None
        ]
        connector_counts = [
            val
            for r in sorted_rows
            if (val := _to_positive_int(r.get("connector_count"))) is not None
        ]
        connectors = sorted(
            {
                norm
                for r in sorted_rows
                if (norm := normalize_connector_label(r.get("connector_type_raw")))
                is not None
            }
        )
        ownership_types = sorted(
            {
                str(r.get("ownership_type")).strip()
                for r in sorted_rows
                if r.get("ownership_type")
            }
        )
        locations = sorted(
            {
                str(r.get("location")).strip()
                for r in sorted_rows
                if r.get("location")
            }
        )

        sites.append(
            {
                "site_id": f"BEE-SITE-{canon.upper()}-{rlat:.5f}-{rlon:.5f}",
                "canonical_operator": canonicalize_operator(cpo_name),
                "cpo_name": cpo_name,
                "latitude": round(lat, 7),
                "longitude": round(lon, 7),
                "bee_row_ids": row_ids,
                "installed_charger_count": len(sorted_rows),
                "connector_count": sum(connector_counts) if connector_counts else None,
                "total_power_kw": (
                    round(sum(charger_ratings), 3)
                    if len(charger_ratings) == len(sorted_rows) and charger_ratings
                    else None
                ),
                "charger_ratings_kw": charger_ratings,
                "connectors": connectors,
                "ownership_types": ownership_types,
                "location": locations[0] if locations else None,
                "city_village": sorted_rows[0].get("city_village"),
            }
        )
    return sites


def _summarize_ocm_record(record: dict[str, Any]) -> dict[str, Any]:
    """Extract verified OCM fields with provider-specific license and attribution."""
    ai = record.get("AddressInfo") or {}
    op_info = record.get("OperatorInfo") or {}
    st = record.get("StatusType") or {}
    usage = record.get("UsageType") or {}
    dp = record.get("DataProvider") or {}
    conns = record.get("Connections") or []

    ocm_id = record.get("ID")
    op_title = str(op_info.get("Title") or "").strip() or None
    status_title = str(st.get("Title") or "").strip() or None
    is_operational = st.get("IsOperational") is True

    # Operational charger count: ONLY when OCM explicitly confirms IsOperational=True
    num_points = _to_positive_int(record.get("NumberOfPoints"))
    operational_charger_count = num_points if is_operational else None

    # Connector count & power sum from explicit OCM Connections (zero inference)
    conn_qty_total = 0
    has_all_qty = bool(conns)
    power_total = 0.0
    has_all_power = bool(conns)
    connectors: set[str] = set()
    conn_details: list[dict[str, Any]] = []

    for c in conns:
        ct = (c.get("ConnectionType") or {}).get("Title")
        norm_ct = normalize_connector_label(ct)
        if norm_ct:
            connectors.add(norm_ct)
        qty = _to_positive_int(c.get("Quantity"))
        pkw = _to_positive_float(c.get("PowerKW"))
        if qty is None:
            has_all_qty = False
        else:
            conn_qty_total += qty
        if pkw is None or qty is None:
            has_all_power = False
        else:
            power_total += pkw * qty
        conn_details.append(
            {
                "connection_id": c.get("ID"),
                "connection_type_raw": ct,
                "connector_normalized": norm_ct,
                "power_kw": pkw,
                "quantity": qty,
                "status_title": (c.get("StatusType") or {}).get("Title"),
                "is_operational": (c.get("StatusType") or {}).get("IsOperational"),
            }
        )

    reported_status = "unknown"
    if status_title:
        st_low = status_title.lower()
        if st_low == "operational" and is_operational:
            reported_status = "operational"
        elif "partly operational" in st_low and is_operational:
            reported_status = "operational"
        elif "not operational" in st_low or "temporarily unavailable" in st_low:
            reported_status = "offline"

    return {
        "ocm_id": ocm_id,
        "source_record_id": f"OCM-{ocm_id}",
        "uuid": record.get("UUID"),
        "title": ai.get("Title"),
        "address_line1": ai.get("AddressLine1"),
        "town": ai.get("Town"),
        "postcode": ai.get("Postcode"),
        "latitude": _to_positive_float(ai.get("Latitude")),
        "longitude": _to_positive_float(ai.get("Longitude")),
        "operator_title": op_title,
        "canonical_operator": canonicalize_operator(op_title),
        "status_title": status_title,
        "is_operational": is_operational,
        "reported_status": reported_status,
        "usage_type": usage.get("Title"),
        "number_of_points": num_points,
        "operational_charger_count": operational_charger_count,
        "connector_count": conn_qty_total if has_all_qty and conn_qty_total > 0 else None,
        "total_power_kw": round(power_total, 3) if has_all_power and power_total > 0 else None,
        "connectors": sorted(connectors),
        "connections": conn_details,
        "date_last_verified": record.get("DateLastVerified"),
        "date_last_status_update": record.get("DateLastStatusUpdate"),
        "data_provider_title": dp.get("Title"),
        "data_provider_url": dp.get("WebsiteURL"),
        "is_open_data_licensed": dp.get("IsOpenDataLicensed"),
        "license": dp.get("License"),
    }


def _match_one_to_one(
    osm_items: list[dict[str, Any]],
    ext_items: list[dict[str, Any]],
    *,
    ext_id_field: str,
    max_distance_m: float,
) -> tuple[
    dict[str, tuple[float, dict[str, Any]]],
    dict[str, list[dict[str, Any]]],
    dict[str, list[dict[str, Any]]],
]:
    """Deterministic greedy closest-pair 1-to-1 matcher with collision & mismatch tracking."""
    candidate_pairs: list[tuple[float, str, str, dict[str, Any]]] = []
    rejected_mismatches: dict[str, list[dict[str, Any]]] = defaultdict(list)

    for osm in osm_items:
        osm_code = osm["station_code"]
        osm_ops = osm["canonical_operators"]
        for ext in ext_items:
            elat, elon = ext.get("latitude"), ext.get("longitude")
            if elat is None or elon is None:
                continue
            dist = haversine_m(osm["latitude"], osm["longitude"], float(elat), float(elon))
            if dist > max_distance_m:
                continue
            ext_op = ext.get("canonical_operator")
            ext_id = str(ext[ext_id_field])
            if osm_ops and ext_op and ext_op in osm_ops:
                candidate_pairs.append((dist, osm_code, ext_id, ext))
            else:
                rejected_mismatches[osm_code].append(
                    {
                        "external_id": ext_id,
                        "external_operator": ext.get("cpo_name") or ext.get("operator_title"),
                        "distance_m": round(dist, 2),
                        "reason": (
                            "osm_unbranded_no_operator_corroboration"
                            if not osm_ops
                            else "operator_mismatch"
                        ),
                    }
                )

    candidate_pairs.sort(key=lambda item: (item[0], item[1], item[2]))

    matched_by_osm: dict[str, tuple[float, dict[str, Any]]] = {}
    used_ext_to_osm: dict[str, tuple[str, float]] = {}
    collisions_by_osm: dict[str, list[dict[str, Any]]] = defaultdict(list)

    for dist, osm_code, ext_id, ext in candidate_pairs:
        if osm_code in matched_by_osm:
            # This OSM station already matched a closer external site; leave ext unmatched.
            continue
        if ext_id in used_ext_to_osm:
            winner_osm, winner_dist = used_ext_to_osm[ext_id]
            collisions_by_osm[osm_code].append(
                {
                    "external_id": ext_id,
                    "distance_m": round(dist, 2),
                    "already_assigned_to": winner_osm,
                    "winner_distance_m": round(winner_dist, 2),
                    "rule": "1_to_1_collision_guard_blocked_double_count",
                }
            )
            continue
        matched_by_osm[osm_code] = (dist, ext)
        used_ext_to_osm[ext_id] = (osm_code, dist)

    return matched_by_osm, collisions_by_osm, rejected_mismatches


def enrich_osm_stations(
    osm_geojson: dict[str, Any],
    bee_doc: dict[str, Any],
    ocm_doc: dict[str, Any],
    *,
    osm_extracted_at_utc: str = "2026-12-05T11:00:51Z",
    max_distance_m: float = DEFAULT_MAX_MATCH_DISTANCE_M,
) -> dict[str, Any]:
    """Enrich ONLY existing OSM stations using BEE PCS and OCM opendata records."""
    features = osm_geojson.get("features") or []
    osm_items: list[dict[str, Any]] = []
    for feat in features:
        props = dict(feat.get("properties") or {})
        lon, lat = feat["geometry"]["coordinates"][:2]
        canon_ops, display_op = _extract_osm_canonical_operators(props)
        osm_items.append(
            {
                "feature": feat,
                "properties": props,
                "station_code": str(props["station_code"]),
                "latitude": float(lat),
                "longitude": float(lon),
                "canonical_operators": canon_ops,
                "display_operator": display_op,
            }
        )

    bee_sites = _group_bee_sites(bee_doc)
    ocm_summaries = [_summarize_ocm_record(r) for r in (ocm_doc.get("records") or [])]

    bee_matches, bee_collisions, bee_mismatches = _match_one_to_one(
        osm_items,
        bee_sites,
        ext_id_field="site_id",
        max_distance_m=max_distance_m,
    )
    ocm_matches, ocm_collisions, ocm_mismatches = _match_one_to_one(
        osm_items,
        ocm_summaries,
        ext_id_field="source_record_id",
        max_distance_m=max_distance_m,
    )

    matched_ocm_ids = {ext["source_record_id"] for _, ext in ocm_matches.values()}
    run_timestamp_utc = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    enriched_records: list[dict[str, Any]] = []
    enriched_features: list[dict[str, Any]] = []

    for osm in osm_items:
        code = osm["station_code"]
        props = osm["properties"]
        raw_tags = props.get("raw_tags") if isinstance(props.get("raw_tags"), dict) else {}

        station_capacity, non_numeric_cap = _parse_osm_capacity(raw_tags.get("capacity"))
        station_accessibility = _normalize_physical_accessibility(
            props.get("access_raw") or raw_tags.get("access"),
            props.get("access_classification"),
        )

        bee_hit = bee_matches.get(code)
        ocm_hit = ocm_matches.get(code)

        enrichment_sources: list[dict[str, Any]] = []
        enrichment_qa_flags: list[str] = []
        field_provenance: dict[str, dict[str, Any]] = {}

        if non_numeric_cap:
            enrichment_qa_flags.append("non_numeric_osm_capacity_tag")

        # Strict count & metric fields (initialized to None / unknown — zero fabrication)
        installed_charger_count: int | None = None
        connector_count: int | None = None
        operational_charger_count: int | None = None
        total_power_kw: float | None = None
        reported_status = "unknown"
        connectors_set: set[str] = set()
        operator_name = props.get("operator") or raw_tags.get("brand")

        field_provenance["station_capacity"] = (
            {
                "source_id": "SRC-OSM-01",
                "source_field": "raw_tags.capacity",
                "units": "charging_bays_or_capacity_tag",
            }
            if station_capacity is not None
            else {
                "source_id": None,
                "reason": (
                    "osm_capacity_tag_non_numeric_not_inferred"
                    if non_numeric_cap
                    else "missing_in_osm"
                ),
            }
        )
        field_provenance["station_accessibility"] = {
            "source_id": "SRC-OSM-01",
            "source_field": "access_raw/access_classification",
            "value": station_accessibility,
        }

        bee_power: float | None = None
        bee_conn_count: int | None = None
        if bee_hit is not None:
            bee_dist, bee_site = bee_hit
            installed_charger_count = bee_site["installed_charger_count"]
            bee_conn_count = bee_site["connector_count"]
            bee_power = bee_site["total_power_kw"]
            connectors_set.update(bee_site["connectors"])
            if not operator_name:
                operator_name = bee_site["cpo_name"]

            if bee_power is not None:
                total_power_kw = bee_power
                field_provenance["total_power_kw"] = {
                    "source_id": bee_doc.get("source_id", "SRC-BEE-PCS-01"),
                    "source_record_id": bee_site["site_id"],
                    "effective_date": bee_doc.get("effective_date"),
                    "units": "kW",
                    "rule": "bee_official_installed_registry_primary",
                }
            if bee_conn_count is not None:
                connector_count = bee_conn_count
                field_provenance["connector_count"] = {
                    "source_id": bee_doc.get("source_id", "SRC-BEE-PCS-01"),
                    "source_record_id": bee_site["site_id"],
                    "effective_date": bee_doc.get("effective_date"),
                    "units": "connectors",
                }
            field_provenance["installed_charger_count"] = {
                "source_id": bee_doc.get("source_id", "SRC-BEE-PCS-01"),
                "source_record_id": bee_site["site_id"],
                "effective_date": bee_doc.get("effective_date"),
                "units": "installed_chargers",
            }

            enrichment_sources.append(
                {
                    "source_id": bee_doc.get("source_id", "SRC-BEE-PCS-01"),
                    "source_name": bee_doc.get("source_name"),
                    "source_url": bee_doc.get("source_url"),
                    "source_record_id": bee_site["site_id"],
                    "source_row_ids": bee_site["bee_row_ids"],
                    "extracted_at_utc": bee_doc.get("extracted_at_utc"),
                    "effective_date": bee_doc.get("effective_date"),
                    "license": BEE_LICENSE,
                    "license_verification_status": "unverified",
                    "attribution": BEE_ATTRIBUTION,
                    "match_distance_m": round(bee_dist, 2),
                    "match_rule": f"exact_canonical_operator_within_{int(max_distance_m)}m_1to1",
                    "units": {
                        "total_power_kw": "kW",
                        "installed_charger_count": "chargers",
                        "connector_count": "connectors",
                    },
                    "observed_values": {
                        "cpo_name": bee_site["cpo_name"],
                        "location": bee_site["location"],
                        "ownership_types": bee_site["ownership_types"],
                        "installed_charger_count": bee_site["installed_charger_count"],
                        "connector_count": bee_site["connector_count"],
                        "total_power_kw": bee_site["total_power_kw"],
                        "charger_ratings_kw": bee_site["charger_ratings_kw"],
                        "connectors": bee_site["connectors"],
                        "status_note": (
                            "Point-in-time installed catalogue (2025-10-26); "
                            "NOT live operational status."
                        ),
                    },
                }
            )

        if ocm_hit is not None:
            ocm_dist, ocm_rec = ocm_hit
            connectors_set.update(ocm_rec["connectors"])
            if not operator_name and ocm_rec.get("operator_title"):
                operator_name = ocm_rec["operator_title"]

            if ocm_rec["reported_status"] != "unknown":
                reported_status = ocm_rec["reported_status"]
                field_provenance["reported_status"] = {
                    "source_id": ocm_doc.get("source_id", "SRC-OCM-01"),
                    "source_record_id": ocm_rec["source_record_id"],
                    "effective_date": (
                        (ocm_rec.get("date_last_verified") or "")[:10]
                        or ocm_doc.get("effective_date")
                    ),
                    "status_title_raw": ocm_rec["status_title"],
                    "date_last_verified": ocm_rec.get("date_last_verified"),
                }

            if ocm_rec["operational_charger_count"] is not None:
                operational_charger_count = ocm_rec["operational_charger_count"]
                field_provenance["operational_charger_count"] = {
                    "source_id": ocm_doc.get("source_id", "SRC-OCM-01"),
                    "source_record_id": ocm_rec["source_record_id"],
                    "source_field": "NumberOfPoints (with StatusType.IsOperational=true)",
                    "units": "operational_charging_points",
                }

            if total_power_kw is None and ocm_rec["total_power_kw"] is not None:
                total_power_kw = ocm_rec["total_power_kw"]
                field_provenance["total_power_kw"] = {
                    "source_id": ocm_doc.get("source_id", "SRC-OCM-01"),
                    "source_record_id": ocm_rec["source_record_id"],
                    "effective_date": (
                        (ocm_rec.get("date_last_verified") or "")[:10]
                        or ocm_doc.get("effective_date")
                    ),
                    "units": "kW",
                    "rule": "ocm_connections_power_x_quantity",
                }
            elif (
                bee_power is not None
                and ocm_rec["total_power_kw"] is not None
                and abs(bee_power - ocm_rec["total_power_kw"]) > 0.01
            ):
                enrichment_qa_flags.append("source_power_discrepancy_bee_vs_ocm")

            if connector_count is None and ocm_rec["connector_count"] is not None:
                connector_count = ocm_rec["connector_count"]
                field_provenance["connector_count"] = {
                    "source_id": ocm_doc.get("source_id", "SRC-OCM-01"),
                    "source_record_id": ocm_rec["source_record_id"],
                    "units": "connectors",
                }
            elif (
                bee_conn_count is not None
                and ocm_rec["connector_count"] is not None
                and bee_conn_count != ocm_rec["connector_count"]
            ):
                enrichment_qa_flags.append("source_connector_count_discrepancy_bee_vs_ocm")

            enrichment_sources.append(
                {
                    "source_id": ocm_doc.get("source_id", "SRC-OCM-01"),
                    "source_name": ocm_doc.get("source_name"),
                    "source_url": f"https://openchargemap.org/site/poi/details/{ocm_rec['ocm_id']}",
                    "api_query_url": ocm_doc.get("source_url"),
                    "source_record_id": ocm_rec["source_record_id"],
                    "source_uuid": ocm_rec["uuid"],
                    "extracted_at_utc": ocm_doc.get("extracted_at_utc"),
                    "effective_date": (
                        (ocm_rec.get("date_last_verified") or "")[:10]
                        or ocm_doc.get("effective_date")
                    ),
                    "license": ocm_rec["license"],
                    "attribution": ocm_rec["data_provider_title"],
                    "is_open_data_licensed": ocm_rec["is_open_data_licensed"],
                    "match_distance_m": round(ocm_dist, 2),
                    "match_rule": f"exact_canonical_operator_within_{int(max_distance_m)}m_1to1",
                    "units": {
                        "total_power_kw": "kW",
                        "operational_charger_count": "charging_points",
                        "connector_count": "connectors",
                    },
                    "observed_values": {
                        "title": ocm_rec["title"],
                        "operator_title": ocm_rec["operator_title"],
                        "status_title": ocm_rec["status_title"],
                        "is_operational": ocm_rec["is_operational"],
                        "usage_type": ocm_rec["usage_type"],
                        "number_of_points": ocm_rec["number_of_points"],
                        "connector_count": ocm_rec["connector_count"],
                        "total_power_kw": ocm_rec["total_power_kw"],
                        "connectors": ocm_rec["connectors"],
                        "date_last_verified": ocm_rec["date_last_verified"],
                    },
                }
            )

        # Explicit null reasons for unpopulated fields
        if total_power_kw is None:
            field_provenance["total_power_kw"] = {
                "source_id": None,
                "reason": "no_verified_power_source",
            }
        if reported_status == "unknown":
            field_provenance["reported_status"] = {
                "source_id": None,
                "reason": (
                    "bee_catalogue_is_not_live_operational_status"
                    if bee_hit is not None
                    else "no_verified_operational_status_source"
                ),
            }
        if operational_charger_count is None:
            field_provenance["operational_charger_count"] = {
                "source_id": None,
                "reason": "no_verified_live_operational_charger_count",
            }
        if installed_charger_count is None:
            field_provenance["installed_charger_count"] = {
                "source_id": None,
                "reason": "no_verified_bee_match",
            }
        if connector_count is None:
            field_provenance["connector_count"] = {
                "source_id": None,
                "reason": "no_verified_connector_count_source",
            }

        collisions = (bee_collisions.get(code) or []) + (ocm_collisions.get(code) or [])
        if collisions:
            enrichment_qa_flags.append("shared_external_site_collision")

        rejected_nearby = (bee_mismatches.get(code) or []) + (ocm_mismatches.get(code) or [])
        if rejected_nearby:
            enrichment_qa_flags.append("nearby_external_mismatch_rejected")

        connectors_list = sorted(connectors_set)
        is_operational_public = (
            reported_status == "operational"
            and station_accessibility == "yes"
            and total_power_kw is not None
        )

        # Evaluate through existing project QA pipeline (zero weakening of rules)
        qa_input = {
            "source_id": props.get("source_id", "SRC-OSM-01"),
            "source_record_id": code,
            "source_name": props.get("source_name", "OpenStreetMap Overpass"),
            "source_url": props.get("source_url"),
            "access_classification": "OPEN",
            "station_accessibility": station_accessibility,
            "fetched_at": osm_extracted_at_utc,
            "effective_date": osm_extracted_at_utc[:10],
            "data_status": "verified" if enrichment_sources else "provisional",
            "is_synthetic": False,
            "station_name": props.get("name"),
            "operator": operator_name,
            "latitude": osm["latitude"],
            "longitude": osm["longitude"],
            "connectors": connectors_list,
            # Legacy compatibility field strictly bound to verified operational count only
            "charger_count": operational_charger_count,
            "total_power_kw": total_power_kw,
            "reported_status": reported_status,
            "raw_payload": osm["feature"],
        }
        qa_evaluated = evaluate_station_qa(qa_input)
        combined_qa_flags = sorted(set(qa_evaluated["qa_flags"]) | set(enrichment_qa_flags))

        enrichment_status = (
            "enriched_bee_and_ocm"
            if (bee_hit and ocm_hit)
            else "enriched_bee_only"
            if bee_hit
            else "enriched_ocm_only"
            if ocm_hit
            else "unmatched_osm_only"
        )

        enriched_record = {
            "station_code": code,
            "dataset_sequence": props.get("dataset_sequence"),
            "source_id": props.get("source_id", "SRC-OSM-01"),
            "source_record_id": code,
            "source_name": props.get("source_name", "OpenStreetMap Overpass"),
            "source_url": props.get("source_url"),
            "extracted_at_utc": osm_extracted_at_utc,
            "effective_date": osm_extracted_at_utc[:10],
            "license": OSM_LICENSE,
            "attribution": OSM_ATTRIBUTION,
            "is_synthetic": False,
            "data_status": qa_evaluated["data_status"],
            "enrichment_status": enrichment_status,
            "station_name": qa_evaluated["station_name"],
            "operator": qa_evaluated["operator"],
            "brand_raw": raw_tags.get("brand"),
            "latitude": osm["latitude"],
            "longitude": osm["longitude"],
            # Data-use license vs physical public access (strictly separated)
            "access_classification": "OPEN",
            "station_accessibility": station_accessibility,
            "osm_access_raw": props.get("access_raw"),
            "osm_access_classification_raw": props.get("access_classification"),
            # Power & operational status (zero fabrication)
            "total_power_kw": total_power_kw,
            "power_unit": "kW" if total_power_kw is not None else None,
            "reported_status": reported_status,
            "is_operational_public_charger": is_operational_public,
            # Strictly separated count fields (Apurva Constraint #7)
            "station_capacity": station_capacity,
            "osm_capacity_raw": raw_tags.get("capacity"),
            "installed_charger_count": installed_charger_count,
            "connector_count": connector_count,
            "operational_charger_count": operational_charger_count,
            "charger_count": operational_charger_count,
            "connectors": connectors_list,
            # QA & Provenance
            "coord_status": qa_evaluated["coord_status"],
            "qa_status": qa_evaluated["qa_status"],
            "qa_flags": combined_qa_flags,
            "enrichment_sources": enrichment_sources,
            "field_provenance": field_provenance,
            "collision_events": collisions,
            "rejected_nearby_candidates_count": len(rejected_nearby),
            "rejected_nearby_candidates": rejected_nearby,
            "raw_tags": raw_tags,
        }
        enriched_records.append(enriched_record)

        enriched_features.append(
            {
                "type": "Feature",
                "geometry": {
                    "type": "Point",
                    "coordinates": [osm["longitude"], osm["latitude"]],
                },
                "properties": {
                    k: v
                    for k, v in enriched_record.items()
                    if k not in {"latitude", "longitude"}
                },
            }
        )

    # Unmatched OCM records preserved separately with per-record license & attribution
    unmatched_ocm_records: list[dict[str, Any]] = []
    for ocm_rec in ocm_summaries:
        if ocm_rec["source_record_id"] in matched_ocm_ids:
            continue
        unmatched_ocm_records.append(
            {
                "source_id": ocm_doc.get("source_id", "SRC-OCM-01"),
                "source_name": ocm_doc.get("source_name"),
                "source_url": f"https://openchargemap.org/site/poi/details/{ocm_rec['ocm_id']}",
                "api_query_url": ocm_doc.get("source_url"),
                "source_record_id": ocm_rec["source_record_id"],
                "source_uuid": ocm_rec["uuid"],
                "extracted_at_utc": ocm_doc.get("extracted_at_utc"),
                "effective_date": (
                    (ocm_rec.get("date_last_verified") or "")[:10]
                    or ocm_doc.get("effective_date")
                ),
                "is_synthetic": False,
                "access_classification": (
                    "OPEN" if ocm_rec["is_open_data_licensed"] else "UNVERIFIED"
                ),
                "license": ocm_rec["license"],
                "attribution": ocm_rec["data_provider_title"],
                "data_provider_url": ocm_rec["data_provider_url"],
                "is_open_data_licensed": ocm_rec["is_open_data_licensed"],
                "title": ocm_rec["title"],
                "operator_title": ocm_rec["operator_title"],
                "canonical_operator": ocm_rec["canonical_operator"],
                "address_line1": ocm_rec["address_line1"],
                "town": ocm_rec["town"],
                "postcode": ocm_rec["postcode"],
                "latitude": ocm_rec["latitude"],
                "longitude": ocm_rec["longitude"],
                "usage_type": ocm_rec["usage_type"],
                "reported_status": ocm_rec["reported_status"],
                "status_title_raw": ocm_rec["status_title"],
                "operational_charger_count": ocm_rec["operational_charger_count"],
                "connector_count": ocm_rec["connector_count"],
                "total_power_kw": ocm_rec["total_power_kw"],
                "power_unit": "kW" if ocm_rec["total_power_kw"] is not None else None,
                "connectors": ocm_rec["connectors"],
                "connections": ocm_rec["connections"],
                "date_last_verified": ocm_rec["date_last_verified"],
                "exclusion_note": (
                    "Unmatched against existing 38 OSM base stations; "
                    "preserved separately per Phase 2 constraint #2."
                ),
            }
        )

    total = len(enriched_records)
    status_breakdown = Counter(r["enrichment_status"] for r in enriched_records)
    qa_flag_counts = Counter(
        flag for r in enriched_records for flag in r["qa_flags"]
    )
    summary = {
        "generated_at_utc": run_timestamp_utc,
        "base_station_count": total,
        "max_match_distance_m": max_distance_m,
        "before_enrichment": {
            "total_power_kw_populated": 0,
            "reported_status_known": 0,
            "connectors_populated": 0,
            "installed_charger_count_populated": 0,
            "connector_count_populated": 0,
            "operational_charger_count_populated": 0,
            "station_capacity_numeric_populated": sum(
                1 for r in enriched_records if r["station_capacity"] is not None
            ),
            "is_operational_public_charger_true": 0,
        },
        "after_enrichment": {
            "total_enriched_stations": sum(
                1 for r in enriched_records if r["enrichment_sources"]
            ),
            "enriched_bee_and_ocm": status_breakdown["enriched_bee_and_ocm"],
            "enriched_bee_only": status_breakdown["enriched_bee_only"],
            "enriched_ocm_only": status_breakdown["enriched_ocm_only"],
            "unmatched_osm_only": status_breakdown["unmatched_osm_only"],
            "total_power_kw_populated": sum(
                1 for r in enriched_records if r["total_power_kw"] is not None
            ),
            "reported_status_known": sum(
                1 for r in enriched_records if r["reported_status"] != "unknown"
            ),
            "connectors_populated": sum(
                1 for r in enriched_records if bool(r["connectors"])
            ),
            "installed_charger_count_populated": sum(
                1 for r in enriched_records if r["installed_charger_count"] is not None
            ),
            "connector_count_populated": sum(
                1 for r in enriched_records if r["connector_count"] is not None
            ),
            "operational_charger_count_populated": sum(
                1 for r in enriched_records if r["operational_charger_count"] is not None
            ),
            "station_capacity_numeric_populated": sum(
                1 for r in enriched_records if r["station_capacity"] is not None
            ),
            "is_operational_public_charger_true": sum(
                1 for r in enriched_records if r["is_operational_public_charger"]
            ),
            "collision_guard_blocked_count": sum(
                1 for r in enriched_records if r["collision_events"]
            ),
            "ocm_total_fetched": len(ocm_summaries),
            "ocm_matched_to_osm": len(matched_ocm_ids),
            "ocm_unmatched_preserved": len(unmatched_ocm_records),
        },
        "missing_data_summary": {
            "missing_total_power_kw": sum(
                1 for r in enriched_records if r["total_power_kw"] is None
            ),
            "unknown_reported_status": sum(
                1 for r in enriched_records if r["reported_status"] == "unknown"
            ),
            "missing_operational_charger_count": sum(
                1 for r in enriched_records if r["operational_charger_count"] is None
            ),
            "missing_installed_charger_count": sum(
                1 for r in enriched_records if r["installed_charger_count"] is None
            ),
            "missing_connector_count": sum(
                1 for r in enriched_records if r["connector_count"] is None
            ),
            "missing_numeric_station_capacity": sum(
                1 for r in enriched_records if r["station_capacity"] is None
            ),
            "qa_flag_counts": dict(sorted(qa_flag_counts.items())),
        },
    }

    return {
        "enriched_json": {
            "dataset_name": "pune_osm_stations_enriched",
            "pilot_geography": "Pune District, Maharashtra, India",
            "crs": "EPSG:4326",
            "is_synthetic": False,
            "sources": {
                "base": {
                    "source_id": "SRC-OSM-01",
                    "source_name": "OpenStreetMap Overpass",
                    "extracted_at_utc": osm_extracted_at_utc,
                    "effective_date": osm_extracted_at_utc[:10],
                    "license": OSM_LICENSE,
                    "attribution": OSM_ATTRIBUTION,
                },
                "bee_pcs": {
                    "source_id": bee_doc.get("source_id", "SRC-BEE-PCS-01"),
                    "source_name": bee_doc.get("source_name"),
                    "source_url": bee_doc.get("source_url"),
                    "source_pdf_sha256": bee_doc.get("source_pdf_sha256"),
                    "extracted_at_utc": bee_doc.get("extracted_at_utc"),
                    "effective_date": bee_doc.get("effective_date"),
                    "license": BEE_LICENSE,
                    "license_verification_status": "unverified",
                    "attribution": BEE_ATTRIBUTION,
                },
                "ocm": {
                    "source_id": ocm_doc.get("source_id", "SRC-OCM-01"),
                    "source_name": ocm_doc.get("source_name"),
                    "source_url": ocm_doc.get("source_url"),
                    "extracted_at_utc": ocm_doc.get("extracted_at_utc"),
                    "effective_date": ocm_doc.get("effective_date"),
                    "license_policy": ocm_doc.get("license_policy"),
                },
            },
            "summary": summary,
            "stations": enriched_records,
        },
        "enriched_geojson": {
            "type": "FeatureCollection",
            "name": "pune_osm_stations_enriched",
            "crs": {
                "type": "name",
                "properties": {"name": "urn:ogc:def:crs:OGC:1.3:CRS84"},
            },
            "metadata": {
                "generated_at_utc": run_timestamp_utc,
                "is_synthetic": False,
                "base_station_count": total,
                "enriched_station_count": summary["after_enrichment"]["total_enriched_stations"],
            },
            "features": enriched_features,
        },
        "unmatched_ocm_json": {
            "dataset_name": "pune_ocm_unmatched_candidates",
            "pilot_geography": "Pune District, Maharashtra, India",
            "crs": "EPSG:4326",
            "is_synthetic": False,
            "source_id": ocm_doc.get("source_id", "SRC-OCM-01"),
            "source_name": ocm_doc.get("source_name"),
            "source_url": ocm_doc.get("source_url"),
            "extracted_at_utc": ocm_doc.get("extracted_at_utc"),
            "effective_date": ocm_doc.get("effective_date"),
            "license_policy": ocm_doc.get("license_policy"),
            "record_count": len(unmatched_ocm_records),
            "notes": (
                "Open Charge Map (opendata=true) Pune District records not matched to the "
                "38 existing OSM stations; kept strictly separate for future Phase 3 review."
            ),
            "records": unmatched_ocm_records,
        },
        "summary": summary,
    }


def _write_enriched_csv(records: list[dict[str, Any]], csv_path: Path) -> None:
    fieldnames = [
        "station_code",
        "dataset_sequence",
        "station_name",
        "operator",
        "brand_raw",
        "latitude",
        "longitude",
        "is_synthetic",
        "enrichment_status",
        "access_classification",
        "station_accessibility",
        "total_power_kw",
        "power_unit",
        "reported_status",
        "is_operational_public_charger",
        "station_capacity",
        "osm_capacity_raw",
        "installed_charger_count",
        "connector_count",
        "operational_charger_count",
        "connectors",
        "qa_status",
        "qa_flags",
        "enrichment_source_ids",
        "enrichment_match_distances_m",
        "source_id",
        "source_url",
        "extracted_at_utc",
        "effective_date",
        "license",
    ]
    csv_path.parent.mkdir(parents=True, exist_ok=True)
    with csv_path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames)
        writer.writeheader()
        for r in records:
            writer.writerow(
                {
                    "station_code": r["station_code"],
                    "dataset_sequence": r["dataset_sequence"],
                    "station_name": r["station_name"],
                    "operator": r["operator"],
                    "brand_raw": r["brand_raw"],
                    "latitude": r["latitude"],
                    "longitude": r["longitude"],
                    "is_synthetic": r["is_synthetic"],
                    "enrichment_status": r["enrichment_status"],
                    "access_classification": r["access_classification"],
                    "station_accessibility": r["station_accessibility"],
                    "total_power_kw": r["total_power_kw"],
                    "power_unit": r["power_unit"],
                    "reported_status": r["reported_status"],
                    "is_operational_public_charger": r["is_operational_public_charger"],
                    "station_capacity": r["station_capacity"],
                    "osm_capacity_raw": r["osm_capacity_raw"],
                    "installed_charger_count": r["installed_charger_count"],
                    "connector_count": r["connector_count"],
                    "operational_charger_count": r["operational_charger_count"],
                    "connectors": "|".join(r["connectors"]),
                    "qa_status": r["qa_status"],
                    "qa_flags": "|".join(r["qa_flags"]),
                    "enrichment_source_ids": "|".join(
                        s["source_id"] for s in r["enrichment_sources"]
                    ),
                    "enrichment_match_distances_m": "|".join(
                        f"{s['source_id']}:{s['match_distance_m']}"
                        for s in r["enrichment_sources"]
                    ),
                    "source_id": r["source_id"],
                    "source_url": r["source_url"],
                    "extracted_at_utc": r["extracted_at_utc"],
                    "effective_date": r["effective_date"],
                    "license": r["license"],
                }
            )


def run_pune_station_enrichment(
    *,
    repo_root: Path | None = None,
    max_distance_m: float = DEFAULT_MAX_MATCH_DISTANCE_M,
) -> dict[str, Any]:
    """Load raw Pune OSM/BEE/OCM inputs and write all processed enrichment artifacts."""
    root = repo_root or Path(__file__).resolve().parents[3]
    osm_geojson = json.loads(
        (root / "data/processed/pune_osm_stations_raw.geojson").read_text(encoding="utf-8")
    )
    osm_raw_path = root / "data/raw/pune_osm_stations_raw.json"
    osm_extracted_at = "2026-12-05T11:00:51Z"
    if osm_raw_path.is_file():
        osm_raw = json.loads(osm_raw_path.read_text(encoding="utf-8"))
        osm_extracted_at = (
            (osm_raw.get("osm3s") or {}).get("timestamp_osm_base")
            or osm_raw.get("extracted_at_utc")
            or osm_extracted_at
        )

    bee_doc = json.loads(
        (root / "data/raw/pune_bee_pcs_raw.json").read_text(encoding="utf-8")
    )
    ocm_doc = json.loads(
        (root / "data/raw/pune_ocm_stations_raw.json").read_text(encoding="utf-8")
    )

    result = enrich_osm_stations(
        osm_geojson,
        bee_doc,
        ocm_doc,
        osm_extracted_at_utc=osm_extracted_at,
        max_distance_m=max_distance_m,
    )

    out_dir = root / "data/processed"
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "pune_osm_stations_enriched.json").write_text(
        json.dumps(result["enriched_json"], indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    (out_dir / "pune_osm_stations_enriched.geojson").write_text(
        json.dumps(result["enriched_geojson"], indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    _write_enriched_csv(
        result["enriched_json"]["stations"],
        out_dir / "pune_osm_stations_enriched.csv",
    )
    (out_dir / "pune_ocm_unmatched_candidates.json").write_text(
        json.dumps(result["unmatched_ocm_json"], indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    return result["summary"]


if __name__ == "__main__":
    summary = run_pune_station_enrichment()
    print(json.dumps(summary, indent=2, ensure_ascii=False))
