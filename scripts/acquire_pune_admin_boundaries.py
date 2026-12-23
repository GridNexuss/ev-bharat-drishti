"""Acquire Pune administrative boundary polygons from OpenStreetMap."""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from shapely.geometry import shape
from shapely.ops import unary_union

SOURCE_ID = "SRC-OSM-PUNE-ADMIN-BOUNDARIES-01"
SOURCE_NAME = "OpenStreetMap"
SOURCE_LICENSE = "Open Database License (ODbL) 1.0"
ATTRIBUTION = "\u00a9 OpenStreetMap contributors"
COPYRIGHT_URL = "https://www.openstreetmap.org/copyright"
BOUNDARY_RELATION_ID = 1_986_140
OVERPASS_ENDPOINTS = (
    "https://overpass-api.de/api/interpreter",
    "https://z.overpass-api.de/api/interpreter",
)
NOMINATIM_ENDPOINT = "https://nominatim.openstreetmap.org/lookup"
LOCAL_DATA_ROOT = (
    Path(__file__).resolve().parents[1]
    / "data"
    / "raw"
    / "osm"
    / "pune-administrative-boundaries"
)

# Pune District's public Tahsils page currently lists these 16 names. This is
# used only as a coverage check, not as a geometry source or OSM identifier.
OFFICIAL_TAHSIL_NAMES = (
    "Haveli",
    "Pune City",
    "Maval",
    "Mulshi",
    "Shirur",
    "Baramati",
    "Daund",
    "Indapur",
    "Bhor",
    "Velha",
    "Purandar",
    "Khed",
    "Junnar",
    "Ambegaon",
    "Pimpri-Chinchwad",
    "Loni Kalbhor",
)
OFFICIAL_TAHSILS_URL = "https://pune.gov.in/en/tahsils/"
NAME_ALIASES = {
    "mawal": "maval",
    "purandhar": "purandar",
    "velhe": "velha",
}


class BoundaryAcquisitionError(ValueError):
    """Raised when boundary source data cannot be safely validated."""


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _utc_now() -> str:
    return (
        datetime.now(timezone.utc)
        .replace(microsecond=0)
        .isoformat()
        .replace("+00:00", "Z")
    )


def build_overpass_query() -> str:
    """Return relation metadata for Pune District and its admin-level-6 areas."""
    return f"""[out:json][timeout:180];
rel({BOUNDARY_RELATION_ID})->.pune;
.pune map_to_area->.districtArea;
(.pune; rel["boundary"="administrative"]["admin_level"="6"](area.districtArea););
out body;"""


def _request_json(
    url: str,
    *,
    data: bytes | None = None,
    timeout_seconds: int = 240,
) -> dict[str, Any]:
    headers = {"User-Agent": "EV-Bharat-Drishti/0.1 (Pune boundary acquisition)"}
    if data is not None:
        headers["Content-Type"] = "application/x-www-form-urlencoded; charset=utf-8"
    request = urllib.request.Request(url, data=data, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=timeout_seconds) as response:
            value = json.loads(response.read().decode("utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise BoundaryAcquisitionError(f"Boundary request failed: {exc}") from exc
    if not isinstance(value, dict):
        raise BoundaryAcquisitionError("Boundary endpoint returned a non-object JSON value.")
    return value


def fetch_relation_catalog(
    endpoints: tuple[str, ...] = OVERPASS_ENDPOINTS,
) -> tuple[dict[str, Any], str]:
    """Fetch OSM relation tags and identifiers, trying public Overpass mirrors."""
    encoded = urllib.parse.urlencode({"data": build_overpass_query()}).encode("utf-8")
    failures: list[str] = []
    for endpoint in endpoints:
        try:
            return _request_json(endpoint, data=encoded), endpoint
        except BoundaryAcquisitionError as exc:
            failures.append(f"{endpoint}: {exc}")
    raise BoundaryAcquisitionError("All Overpass endpoints failed: " + "; ".join(failures))


def _nominatim_lookup(
    osm_id: int,
    endpoint: str = NOMINATIM_ENDPOINT,
) -> list[dict[str, Any]]:
    query = urllib.parse.urlencode(
        {"osm_ids": f"R{osm_id}", "polygon_geojson": 1, "format": "jsonv2"}
    )
    url = f"{endpoint}?{query}"
    request = urllib.request.Request(
        url,
        headers={"User-Agent": "EV-Bharat-Drishti/0.1 (Pune boundary acquisition)"},
    )
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            value = json.loads(response.read().decode("utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise BoundaryAcquisitionError(f"Nominatim lookup failed for R{osm_id}: {exc}") from exc
    if not isinstance(value, list):
        raise BoundaryAcquisitionError(f"Nominatim returned an invalid response for R{osm_id}.")
    return value


def _relation_catalog(payload: dict[str, Any]) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    elements = payload.get("elements")
    if not isinstance(elements, list):
        raise BoundaryAcquisitionError("Overpass response has no elements array.")
    relations = [e for e in elements if isinstance(e, dict) and e.get("type") == "relation"]
    districts = [e for e in relations if e.get("id") == BOUNDARY_RELATION_ID]
    if len(districts) != 1:
        raise BoundaryAcquisitionError("Expected exactly one Pune District relation.")
    district = districts[0]
    district_tags = district.get("tags", {})
    if (
        district_tags.get("boundary") != "administrative"
        or district_tags.get("admin_level") != "5"
        or district_tags.get("wikidata") != "Q1797336"
    ):
        raise BoundaryAcquisitionError("Pune District relation identity tags do not match.")
    subdistricts = [
        relation
        for relation in relations
        if relation.get("id") != BOUNDARY_RELATION_ID
        and relation.get("tags", {}).get("boundary") == "administrative"
        and relation.get("tags", {}).get("admin_level") == "6"
    ]
    if len({relation.get("id") for relation in subdistricts}) != len(subdistricts):
        raise BoundaryAcquisitionError("Duplicate OSM subdistrict relation identifiers found.")
    return district, sorted(subdistricts, key=lambda r: str(r.get("tags", {}).get("name", "")))


def normalize_sources(
    catalog_payload: dict[str, Any],
    nominatim_responses: dict[int, list[dict[str, Any]]],
    retrieved_at: str,
    official_names: tuple[str, ...] = OFFICIAL_TAHSIL_NAMES,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Build a GeoJSON collection and validation metrics from saved source responses."""
    district, subdistricts = _relation_catalog(catalog_payload)
    relations = [district, *subdistricts]
    features: list[dict[str, Any]] = []
    for relation in relations:
        osm_id = relation.get("id")
        if isinstance(osm_id, bool) or not isinstance(osm_id, int):
            raise BoundaryAcquisitionError("OSM relation has an invalid identifier.")
        results = nominatim_responses.get(osm_id)
        if not results:
            raise BoundaryAcquisitionError(f"No Nominatim geometry for relation R{osm_id}.")
        matches = [
            result
            for result in results
            if result.get("osm_type") == "relation" and result.get("osm_id") == osm_id
        ]
        if len(matches) != 1:
            raise BoundaryAcquisitionError(f"Nominatim identity mismatch for relation R{osm_id}.")
        geometry = matches[0].get("geojson")
        if not isinstance(geometry, dict):
            raise BoundaryAcquisitionError(f"No GeoJSON geometry for relation R{osm_id}.")
        tags = relation.get("tags", {})
        features.append(
            {
                "type": "Feature",
                "id": f"OSM-RELATION-{osm_id}",
                "geometry": geometry,
                "properties": {
                    "source_id": SOURCE_ID,
                    "source_name": SOURCE_NAME,
                    "source_record_id": f"OSM-RELATION-{osm_id}",
                    "osm_id": osm_id,
                    "osm_url": f"https://www.openstreetmap.org/relation/{osm_id}",
                    "osm_version": relation.get("version"),
                    "osm_last_edited_at": relation.get("timestamp"),
                    "admin_level": tags.get("admin_level"),
                    "name": tags.get("name"),
                    "official_name": tags.get("official_name"),
                    "wikidata": tags.get("wikidata"),
                    "boundary_type": (
                        "district" if osm_id == BOUNDARY_RELATION_ID else "subdistrict"
                    ),
                    "lgd_code": None,
                    "effective_date": None,
                    "retrieved_at": retrieved_at,
                    "attribution": ATTRIBUTION,
                    "licence": SOURCE_LICENSE,
                },
            }
        )
    collection = {
        "type": "FeatureCollection",
        "name": "Pune District and OSM-mapped subdistrict boundaries",
        "attribution": ATTRIBUTION,
        "licence": SOURCE_LICENSE,
        "crs": {"type": "name", "properties": {"name": "OGC:CRS84"}},
        "features": features,
    }
    report = validate_boundary_collection(collection, official_names)
    return collection, report


def _canonical_name(value: str) -> str:
    normalized = " ".join(value.casefold().replace("-", " ").split())
    if normalized.endswith(" subdistrict"):
        normalized = normalized[: -len(" subdistrict")]
    return NAME_ALIASES.get(normalized, normalized)


def validate_boundary_collection(
    collection: dict[str, Any],
    official_names: tuple[str, ...] = OFFICIAL_TAHSIL_NAMES,
) -> dict[str, Any]:
    features = collection.get("features")
    if not isinstance(features, list) or not features:
        raise BoundaryAcquisitionError("Boundary FeatureCollection must contain features.")
    if collection.get("crs", {}).get("properties", {}).get("name") != "OGC:CRS84":
        raise BoundaryAcquisitionError("Boundary coordinates must declare OGC:CRS84.")

    district_features = [
        f for f in features if f.get("properties", {}).get("boundary_type") == "district"
    ]
    if len(district_features) != 1:
        raise BoundaryAcquisitionError("Expected exactly one district feature.")
    relation_ids = [feature.get("properties", {}).get("osm_id") for feature in features]
    if len(set(relation_ids)) != len(relation_ids):
        raise BoundaryAcquisitionError("Duplicate OSM relation identifiers in collection.")
    district_feature = district_features[0]
    geometries = []
    for feature in features:
        properties = feature.get("properties", {})
        geometry_data = feature.get("geometry")
        try:
            geometry = shape(geometry_data)
        except Exception as exc:
            raise BoundaryAcquisitionError("Invalid GeoJSON geometry encoding.") from exc
        if geometry.geom_type not in {"Polygon", "MultiPolygon"}:
            raise BoundaryAcquisitionError("Administrative boundaries must be polygons.")
        if geometry.is_empty or geometry.area <= 0 or not geometry.is_valid:
            raise BoundaryAcquisitionError(
                f"Invalid or zero-area geometry for {properties.get('source_record_id')}."
            )
        min_x, min_y, max_x, max_y = geometry.bounds
        if min_x < -180 or max_x > 180 or min_y < -90 or max_y > 90:
            raise BoundaryAcquisitionError("Coordinates fall outside valid lon/lat bounds.")
        expected_level = "5" if properties.get("boundary_type") == "district" else "6"
        if properties.get("admin_level") != expected_level:
            raise BoundaryAcquisitionError("Administrative identifier level mismatch.")
        if isinstance(properties.get("osm_id"), bool) or not isinstance(
            properties.get("osm_id"), int
        ):
            raise BoundaryAcquisitionError("Missing OSM relation identifier.")
        geometries.append(geometry)

    district = shape(district_feature["geometry"])
    children = [
        shape(feature["geometry"])
        for feature in features
        if feature is not district_feature
    ]
    union = unary_union(children) if children else district.__class__()
    union_inside_area = union.intersection(district).area
    gap_area = district.difference(union).area
    outside_area = union.difference(district).area
    total_child_area = sum(geometry.area for geometry in children)
    overlap_area = max(0.0, total_child_area - union.area)
    denominator = district.area

    observed_names = {
        _canonical_name(str(feature.get("properties", {}).get("name", "")))
        for feature in features
        if feature.get("properties", {}).get("boundary_type") == "subdistrict"
    }
    expected = {_canonical_name(name) for name in official_names}
    missing_names = sorted(expected - observed_names)
    unexpected_names = sorted(observed_names - expected) if official_names else []
    observed_values = [
        feature.get("properties", {}).get("name")
        for feature in features
        if feature.get("properties", {}).get("boundary_type") == "subdistrict"
    ]
    named_values = [str(value) for value in observed_values if value]
    missing_wikidata_count = sum(
        not feature.get("properties", {}).get("wikidata")
        for feature in features
        if feature.get("properties", {}).get("boundary_type") == "subdistrict"
    )
    return {
        "crs": "OGC:CRS84",
        "district_relation_id": district_feature["properties"]["osm_id"],
        "valid_polygon_count": len(geometries),
        "invalid_polygon_count": 0,
        "subdistrict_relation_count": len(children),
        "subdistrict_name_count": len(set(named_values)),
        "subdistrict_missing_wikidata_count": missing_wikidata_count,
        "subdistrict_names": sorted(
            str(feature["properties"].get("name"))
            for feature in features
            if feature["properties"].get("boundary_type") == "subdistrict"
        ),
        "official_tahsil_count": len(official_names),
        "missing_official_names": missing_names,
        "unexpected_names": unexpected_names,
        "district_covered_fraction": min(1.0, union_inside_area / denominator),
        "district_gap_fraction": gap_area / denominator,
        "subdistrict_outside_fraction": outside_area / denominator,
        "subdistrict_overlap_fraction": overlap_area / denominator,
        "coverage_status": (
            "complete"
            if (
                not missing_names
                and missing_wikidata_count == 0
                and len(named_values) == len(set(named_values))
                and gap_area / denominator <= 0.01
                and outside_area / denominator <= 0.01
                and overlap_area / denominator <= 0.01
            )
            else "incomplete_or_inconsistent"
        ),
        "warnings": [
            "OSM is community-maintained and is not a legal or survey boundary.",
            "Area ratios are planar longitude/latitude QA indicators, "
            "not surveyed area measurements.",
            "OSM relation IDs are source identifiers, not LGD codes.",
        ],
    }


def _write_json(path: Path, value: Any) -> bytes:
    data = (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    path.write_bytes(data)
    return data


def write_snapshot(
    output_dir: Path,
    collection: dict[str, Any],
    quality_report: dict[str, Any],
    raw_overpass: dict[str, Any],
    raw_nominatim: dict[str, Any],
    endpoint: str,
    retrieved_at: str,
) -> Path:
    output_dir.mkdir(parents=True, exist_ok=False)
    overpass_bytes = _write_json(output_dir / "overpass-relations.json", raw_overpass)
    nominatim_bytes = _write_json(output_dir / "nominatim-geometries.json", raw_nominatim)
    geojson_bytes = _write_json(output_dir / "pune-admin-boundaries.geojson", collection)
    _write_json(output_dir / "validation.json", quality_report)
    manifest = {
        "source_id": SOURCE_ID,
        "source_name": SOURCE_NAME,
        "source_endpoint": endpoint,
        "nominatim_endpoint": NOMINATIM_ENDPOINT,
        "overpass_query": build_overpass_query(),
        "retrieved_at": retrieved_at,
        "district_relation_id": BOUNDARY_RELATION_ID,
        "subdistrict_relation_ids": [
            feature["properties"]["osm_id"]
            for feature in collection["features"]
            if feature["properties"]["boundary_type"] == "subdistrict"
        ],
        "attribution": ATTRIBUTION,
        "licence": SOURCE_LICENSE,
        "licence_url": COPYRIGHT_URL,
        "official_name_reference": OFFICIAL_TAHSILS_URL,
        "files": {
            "overpass-relations.json": _sha256(overpass_bytes),
            "nominatim-geometries.json": _sha256(nominatim_bytes),
            "pune-admin-boundaries.geojson": _sha256(geojson_bytes),
        },
        "quality_report": quality_report,
        "redistribution_note": (
            "OSM-derived data may be reused under ODbL 1.0 with OpenStreetMap "
            "attribution; public distribution of an adapted database may carry "
            "share-alike obligations."
        ),
    }
    _write_json(output_dir / "manifest.json", manifest)
    return output_dir


def acquire(output_dir: Path | None = None) -> Path:
    catalog, endpoint = fetch_relation_catalog()
    district, subdistricts = _relation_catalog(catalog)
    relations = [district, *subdistricts]
    nominatim_responses: dict[int, list[dict[str, Any]]] = {}
    for index, relation in enumerate(relations):
        osm_id = relation["id"]
        if index:
            time.sleep(1.05)
        nominatim_responses[osm_id] = _nominatim_lookup(osm_id)
    retrieved_at = _utc_now()
    collection, quality_report = normalize_sources(catalog, nominatim_responses, retrieved_at)
    if output_dir is None:
        output_dir = LOCAL_DATA_ROOT / retrieved_at.replace(":", "").replace("-", "")
    raw_nominatim = {
        str(osm_id): response for osm_id, response in nominatim_responses.items()
    }
    return write_snapshot(
        output_dir,
        collection,
        quality_report,
        catalog,
        raw_nominatim,
        endpoint,
        retrieved_at,
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Acquire ODbL Pune administrative polygons into ignored local storage."
    )
    parser.add_argument("--output-dir", type=Path)
    args = parser.parse_args(argv)
    if args.output_dir is not None and not args.output_dir.resolve().is_relative_to(
        LOCAL_DATA_ROOT.resolve()
    ):
        print(f"Output must be under ignored local storage: {LOCAL_DATA_ROOT}", file=sys.stderr)
        return 1
    try:
        output_dir = acquire(args.output_dir)
    except BoundaryAcquisitionError as exc:
        print(f"Boundary acquisition failed: {exc}", file=sys.stderr)
        return 1
    print(f"Saved Pune boundary snapshot to {output_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
