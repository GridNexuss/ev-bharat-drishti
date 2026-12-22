from __future__ import annotations

import argparse
import hashlib
import json
import math
import sys
import urllib.parse
import urllib.request
from collections import Counter
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

BOUNDARY_RELATION_ID = 1_986_140
BOUNDARY_NAME = "Pune District"
BOUNDARY_WIKIDATA = "Q1797336"
BOUNDARY_URL = (
    f"https://www.openstreetmap.org/relation/{BOUNDARY_RELATION_ID}"
)
OVERPASS_ENDPOINT = "https://overpass-api.de/api/interpreter"
SOURCE_ID = "SRC-OSM-PUNE-DISTRICT-01"
SOURCE_NAME = "OpenStreetMap"
SOURCE_LICENSE = "Open Database License (ODbL) 1.0"
ATTRIBUTION = "\u00a9 OpenStreetMap contributors"
LOCAL_DATA_ROOT = (
    Path(__file__).resolve().parents[1]
    / "data"
    / "raw"
    / "osm"
    / "pune-district"
)


class AcquisitionError(ValueError):
    """Raised when the OSM response cannot be safely interpreted."""


@dataclass(frozen=True)
class AcquisitionResult:
    boundary_tags: dict[str, str]
    boundary_version: int
    boundary_timestamp: str
    extracted_at: str
    query: str
    records: list[dict[str, Any]]
    quality_report: dict[str, Any]


def build_overpass_query() -> str:
    """Build an OSM query scoped to the verified Pune District relation."""
    return f"""[out:json][timeout:180];
rel({BOUNDARY_RELATION_ID})->.puneDistrict;
.puneDistrict out tags geom;
.puneDistrict map_to_area->.searchArea;
(
  nwr["amenity"="charging_station"](area.searchArea);
  nwr["man_made"="charge_point"](area.searchArea);
);
out center tags;"""


def fetch_overpass_response(
    endpoint: str = OVERPASS_ENDPOINT,
    timeout_seconds: int = 240,
) -> dict[str, Any]:
    query = build_overpass_query()
    body = urllib.parse.urlencode({"data": query}).encode("utf-8")
    request = urllib.request.Request(
        endpoint,
        data=body,
        headers={
            "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
            "User-Agent": "EV-Bharat-Drishti/0.1 (OpenStreetMap acquisition pipeline)",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout_seconds) as response:
            response_body = response.read().decode("utf-8")
    except OSError as exc:
        raise AcquisitionError(f"Overpass request failed: {exc}") from exc
    try:
        payload = json.loads(response_body)
    except json.JSONDecodeError as exc:
        raise AcquisitionError("Overpass endpoint returned invalid JSON.") from exc
    if not isinstance(payload, dict):
        raise AcquisitionError("Overpass response must be a JSON object.")
    return payload


def _verified_boundary(
    elements: list[dict[str, Any]],
) -> tuple[dict[str, str], int, str]:
    relations = [
        element
        for element in elements
        if element.get("type") == "relation"
        and element.get("id") == BOUNDARY_RELATION_ID
    ]
    if len(relations) != 1:
        raise AcquisitionError(
            "Expected exactly one response for Pune District relation "
            f"{BOUNDARY_RELATION_ID}."
        )
    tags = relations[0].get("tags")
    if not isinstance(tags, dict):
        raise AcquisitionError("Pune District relation has no tags.")
    if (
        tags.get("boundary") != "administrative"
        or tags.get("admin_level") != "5"
        or tags.get("wikidata") != BOUNDARY_WIKIDATA
        or BOUNDARY_NAME not in {tags.get("name"), tags.get("official_name")}
    ):
        raise AcquisitionError(
            "Pune District relation tags do not match the expected district, "
            "administrative level, and Wikidata identity."
        )
    version = relations[0].get("version")
    timestamp = relations[0].get("timestamp")
    if isinstance(version, bool) or not isinstance(version, int) or version <= 0:
        raise AcquisitionError("Pune District relation has no valid OSM version.")
    if not isinstance(timestamp, str) or not timestamp:
        raise AcquisitionError("Pune District relation has no OSM timestamp.")
    return {str(key): str(value) for key, value in tags.items()}, version, timestamp


def _coordinate(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    coordinate = float(value)
    return coordinate if math.isfinite(coordinate) else None


def _element_coordinates(element: dict[str, Any]) -> tuple[float | None, float | None]:
    center = element.get("center")
    latitude = element.get("lat")
    longitude = element.get("lon")
    if isinstance(center, dict):
        latitude = latitude if latitude is not None else center.get("lat")
        longitude = longitude if longitude is not None else center.get("lon")
    lat, lon = _coordinate(latitude), _coordinate(longitude)
    if lat is not None and not -90 <= lat <= 90:
        lat = None
    if lon is not None and not -180 <= lon <= 180:
        lon = None
    if lat is None or lon is None:
        return None, None
    return lat, lon


def _record_from_element(
    element: dict[str, Any], extracted_at: str
) -> dict[str, Any]:
    osm_type = element.get("type")
    osm_id = element.get("id")
    tags = element.get("tags")
    if osm_type not in {"node", "way", "relation"}:
        raise AcquisitionError(f"Unsupported OSM element type: {osm_type!r}.")
    if isinstance(osm_id, bool) or not isinstance(osm_id, int) or osm_id <= 0:
        raise AcquisitionError(f"Invalid OSM element id: {osm_id!r}.")
    if not isinstance(tags, dict):
        tags = {}

    latitude, longitude = _element_coordinates(element)
    source_record_id = f"OSM-{osm_type.upper()}-{osm_id}"
    source_url = f"https://www.openstreetmap.org/{osm_type}/{osm_id}"
    properties: dict[str, Any] = {
        "source_id": SOURCE_ID,
        "source_name": SOURCE_NAME,
        "source_record_id": source_record_id,
        "source_url": source_url,
        "access_classification": "OPEN",
        "licence_or_access_basis": SOURCE_LICENSE,
        "attribution": ATTRIBUTION,
        "fetched_at": extracted_at,
        "effective_date": None,
        "data_status": "osm_unverified",
        "is_synthetic": False,
        "osm_type": osm_type,
        "osm_id": osm_id,
        "station_name": tags.get("name"),
        "operator": tags.get("operator"),
        "station_accessibility": tags.get("access"),
        "reported_status": tags.get("operational_status"),
        "connectors": sorted(
            key for key in tags if key.startswith("socket:")
        ) or None,
        "latitude": latitude,
        "longitude": longitude,
        "total_power_kw": None,
        "raw_tags": dict(tags),
    }
    geometry = (
        {
            "type": "Point",
            "coordinates": [longitude, latitude],
        }
        if latitude is not None and longitude is not None
        else None
    )
    return {"type": "Feature", "geometry": geometry, "properties": properties}


def normalize_overpass_response(
    payload: dict[str, Any], extracted_at: str
) -> AcquisitionResult:
    elements = payload.get("elements")
    if not isinstance(elements, list):
        raise AcquisitionError("Overpass response has no elements array.")
    if not isinstance(payload.get("osm3s"), dict):
        raise AcquisitionError("Overpass response is missing OSM metadata.")

    boundary_tags, boundary_version, boundary_timestamp = _verified_boundary(elements)
    unique: dict[tuple[str, int], dict[str, Any]] = {}
    candidates = 0
    duplicates_removed = 0
    for element in elements:
        if not isinstance(element, dict):
            raise AcquisitionError("Overpass response contains a non-object element.")
        if (
            element.get("type") == "relation"
            and element.get("id") == BOUNDARY_RELATION_ID
        ):
            continue
        candidates += 1
        key = (str(element.get("type")), element.get("id"))
        if key in unique:
            duplicates_removed += 1
            continue
        unique[key] = element

    records = [
        _record_from_element(element, extracted_at)
        for element in unique.values()
    ]
    types = Counter(record["properties"]["osm_type"] for record in records)
    missing = {
        field: sum(record["properties"].get(field) is None for record in records)
        for field in (
            "station_name",
            "operator",
            "station_accessibility",
            "reported_status",
            "connectors",
            "latitude",
            "total_power_kw",
        )
    }
    quality_report = {
        "candidate_elements": candidates,
        "unique_station_records": len(records),
        "duplicate_osm_elements_removed": duplicates_removed,
        "records_by_osm_type": dict(sorted(types.items())),
        "missing_values": missing,
        "warnings": [
            "OSM charging-station tags are community reports and are not an "
            "independent verification of operational status.",
            "OSM source reuse terms do not establish that a charger is "
            "physically open to the public.",
            "Missing OSM values remain null; no operational, power, or access "
            "values were inferred.",
        ],
    }
    return AcquisitionResult(
        boundary_tags=boundary_tags,
        boundary_version=boundary_version,
        boundary_timestamp=boundary_timestamp,
        extracted_at=extracted_at,
        query=build_overpass_query(),
        records=records,
        quality_report=quality_report,
    )


def _write_json(path: Path, value: Any) -> bytes:
    data = (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    path.write_bytes(data)
    return data


def write_snapshot(
    output_dir: Path,
    payload: dict[str, Any],
    result: AcquisitionResult,
    endpoint: str = OVERPASS_ENDPOINT,
) -> Path:
    output_dir.mkdir(parents=True, exist_ok=False)
    raw_bytes = _write_json(output_dir / "overpass-response.json", payload)
    stations = {
        "type": "FeatureCollection",
        "name": "Pune District OSM charging stations",
        "attribution": ATTRIBUTION,
        "licence": SOURCE_LICENSE,
        "features": result.records,
    }
    stations_bytes = _write_json(output_dir / "charging-stations.geojson", stations)
    _write_json(output_dir / "data-quality.json", result.quality_report)
    manifest = {
        "source_id": SOURCE_ID,
        "source_name": SOURCE_NAME,
        "source_endpoint": endpoint,
        "source_query": result.query,
        "boundary": {
            "name": BOUNDARY_NAME,
            "osm_relation_id": BOUNDARY_RELATION_ID,
            "source_url": BOUNDARY_URL,
            "tags": result.boundary_tags,
            "osm_version": result.boundary_version,
            "last_edited_at": result.boundary_timestamp,
            "admin_level_interpretation": "District (India admin_level=5)",
        },
        "extracted_at": result.extracted_at,
        "osm_base_timestamp": payload.get("osm3s", {}).get(
            "timestamp_osm_base"
        ),
        "licence": SOURCE_LICENSE,
        "attribution": ATTRIBUTION,
        "unique_station_records": len(result.records),
        "raw_response_sha256": hashlib.sha256(raw_bytes).hexdigest(),
        "geojson_sha256": hashlib.sha256(stations_bytes).hexdigest(),
        "reuse_note": (
            "OSM data is reusable under ODbL 1.0 with attribution; a publicly "
            "distributed adapted database may carry share-alike obligations."
        ),
    }
    _write_json(output_dir / "manifest.json", manifest)
    return output_dir


def _default_output_dir(extracted_at: str) -> Path:
    folder = extracted_at.replace(":", "").replace("-", "").replace("T", "-")
    return LOCAL_DATA_ROOT / folder.replace("Z", "Z")


def acquire(
    endpoint: str = OVERPASS_ENDPOINT,
    output_dir: Path | None = None,
) -> Path:
    payload = fetch_overpass_response(endpoint)
    extracted_at = (
        datetime.now(timezone.utc)
        .replace(microsecond=0)
        .isoformat()
        .replace("+00:00", "Z")
    )
    result = normalize_overpass_response(payload, extracted_at)
    return write_snapshot(
        output_dir or _default_output_dir(extracted_at),
        payload,
        result,
        endpoint,
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Acquire Pune District OSM charging data into ignored local storage."
    )
    parser.add_argument("--endpoint", default=OVERPASS_ENDPOINT)
    parser.add_argument("--output-dir", type=Path)
    args = parser.parse_args(argv)
    if args.output_dir is not None:
        requested_dir = args.output_dir.resolve()
        local_root = LOCAL_DATA_ROOT.resolve()
        if not requested_dir.is_relative_to(local_root):
            print(
                f"Output must remain under ignored local storage: {local_root}",
                file=sys.stderr,
            )
            return 1
    try:
        snapshot_dir = acquire(args.endpoint, args.output_dir)
    except Exception as exc:
        print(f"OSM acquisition failed: {exc}", file=sys.stderr)
        return 1
    print(f"Saved OSM Pune District snapshot to {snapshot_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
