"""Assign local BEE catalogue points to provisional OSM Pune subdistricts."""

from __future__ import annotations

import argparse
import hashlib
import json
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from shapely.geometry import shape

ROOT = Path(__file__).resolve().parents[1]
BEE_PATH = ROOT / "data" / "raw" / "bee" / "pune-bee-pcs-catalogue.geojson"
BOUNDARY_ROOT = ROOT / "data" / "raw" / "osm" / "pune-administrative-boundaries"
OUTPUT_ROOT = ROOT / "data" / "raw" / "bee" / "derived"


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _key(properties: dict[str, Any]) -> tuple[Any, ...]:
    return tuple(
        properties.get(field)
        for field in (
            "operator",
            "location",
            "latitude",
            "longitude",
            "charger_type",
            "charger_rating_kw",
            "connector_rating_kw",
            "connector_count",
        )
    )


def assign_points(
    bee: dict[str, Any], boundaries: dict[str, Any]
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Assign each point to exactly one provisional subdistrict or leave it unmatched."""
    if boundaries.get("crs", {}).get("properties", {}).get("name") != "OGC:CRS84":
        raise ValueError("Boundary collection must use OGC:CRS84.")

    district_features = [
        feature
        for feature in boundaries["features"]
        if feature["properties"].get("boundary_type") == "district"
    ]
    zones = [
        feature
        for feature in boundaries["features"]
        if feature["properties"].get("boundary_type") == "subdistrict"
    ]
    if len(district_features) != 1 or len(zones) != 14:
        raise ValueError("Expected one district polygon and 14 provisional zones.")
    district = shape(district_features[0]["geometry"])
    zone_geometries = [(feature, shape(feature["geometry"])) for feature in zones]
    for feature, geom in [(district_features[0], district), *zone_geometries]:
        if geom.is_empty or not geom.is_valid or geom.geom_type not in {
            "Polygon",
            "MultiPolygon",
        }:
            raise ValueError(f"Invalid polygon for {feature['properties'].get('name')}.")

    output_features: list[dict[str, Any]] = []
    status_counts: Counter[str] = Counter()
    zone_counts: Counter[str] = Counter()
    district_outside = 0
    point_keys: Counter[tuple[Any, ...]] = Counter()
    coordinate_keys: Counter[tuple[Any, Any]] = Counter()

    for source_feature in bee.get("features", []):
        point = shape(source_feature["geometry"])
        if point.geom_type != "Point" or point.is_empty:
            raise ValueError("BEE catalogue contains a non-point or empty geometry.")
        source = dict(source_feature.get("properties", {}))
        if source.get("longitude") is None or source.get("latitude") is None:
            raise ValueError("BEE point is missing source coordinates.")

        candidates = [
            feature["properties"]
            for feature, polygon in zone_geometries
            if polygon.covers(point)
        ]
        if not district.covers(point):
            district_outside += 1
        if len(candidates) == 1:
            status = "assigned"
            zone = candidates[0]
            zone_id = zone.get("source_record_id")
            zone_name = zone.get("name")
            zone_counts[zone_id] += 1
        elif len(candidates) > 1:
            status = "boundary_ambiguous"
            zone_id = None
            zone_name = None
        else:
            status = "unmatched"
            zone_id = None
            zone_name = None

        status_counts[status] += 1
        point_keys[_key(source)] += 1
        coordinate_keys[(source.get("longitude"), source.get("latitude"))] += 1
        output_properties = {
            **source,
            "planning_zone_status": status,
            "planning_zone_id": zone_id,
            "planning_zone_name": zone_name,
            "planning_zone_candidate_ids": [
                item.get("source_record_id") for item in candidates
            ],
            "inside_district_boundary": district.covers(point),
        }
        output_features.append(
            {
                "type": "Feature",
                "geometry": source_feature["geometry"],
                "properties": output_properties,
            }
        )

    total = len(output_features)
    report = {
        "source_record_count": total,
        "zone_count": len(zones),
        "assigned_record_count": status_counts["assigned"],
        "unmatched_record_count": status_counts["unmatched"],
        "boundary_ambiguous_record_count": status_counts["boundary_ambiguous"],
        "outside_district_count": district_outside,
        "duplicate_composite_key_groups": sum(count > 1 for count in point_keys.values()),
        "duplicate_composite_key_excess_records": sum(
            count - 1 for count in point_keys.values() if count > 1
        ),
        "unique_composite_key_count": len(point_keys),
        "duplicate_coordinate_groups": sum(
            count > 1 for count in coordinate_keys.values()
        ),
        "duplicate_coordinate_excess_records": sum(
            count - 1 for count in coordinate_keys.values() if count > 1
        ),
        "unique_coordinate_pair_count": len(coordinate_keys),
        "assigned_by_zone": dict(sorted(zone_counts.items())),
        "assignment_method": (
            "Shapely polygon covers point; multiple candidates are ambiguous"
        ),
        "crs": "OGC:CRS84; coordinates interpreted as longitude, latitude",
        "warnings": [
            "Provisional OSM admin_level=6 zones are not reconciled boundaries.",
            "BEE catalogue coordinates are source-reported and not independently surveyed.",
            "BEE reuse terms remain unverified; derived records must remain local.",
            "Duplicate coordinates are not evidence of duplicate physical locations.",
        ],
    }
    result = {
        "type": "FeatureCollection",
        "name": "Local BEE Pune provisional zone assignment",
        "crs": boundaries["crs"],
        "features": output_features,
    }
    return result, report


def _load_json(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def acquire_local_assignment(
    bee_path: Path = BEE_PATH, boundary_root: Path = BOUNDARY_ROOT
) -> Path:
    snapshots = sorted(path for path in boundary_root.iterdir() if path.is_dir())
    if not snapshots:
        raise FileNotFoundError(f"No local boundary snapshot under {boundary_root}.")
    boundary_path = snapshots[-1] / "pune-admin-boundaries.geojson"
    result, report = assign_points(_load_json(bee_path), _load_json(boundary_path))
    snapshot_id = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    output_dir = OUTPUT_ROOT / snapshot_id
    output_dir.mkdir(parents=True, exist_ok=True)
    assignment_path = output_dir / "pune-bee-zone-assignment.geojson"
    report_path = output_dir / "validation.json"
    assignment_path.write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    report_path.write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    manifest = {
        "created_at": datetime.now(timezone.utc).isoformat(),
        "bee_source_path": str(bee_path.relative_to(ROOT)),
        "bee_source_sha256": _sha256(bee_path),
        "boundary_source_path": str(boundary_path.relative_to(ROOT)),
        "boundary_source_sha256": _sha256(boundary_path),
        "output_sha256": _sha256(assignment_path),
        "validation_sha256": _sha256(report_path),
        "source_licence_status": "BEE reuse unverified; all derived output is local-only",
    }
    (output_dir / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    return output_dir


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.parse_args()
    output = acquire_local_assignment()
    print(output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
