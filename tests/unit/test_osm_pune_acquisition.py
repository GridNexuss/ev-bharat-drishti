from __future__ import annotations

import json
from pathlib import Path

import pytest

from scripts.acquire_osm_pune_charging_stations import (
    ATTRIBUTION,
    BOUNDARY_RELATION_ID,
    SOURCE_ID,
    AcquisitionError,
    build_overpass_query,
    main,
    normalize_overpass_response,
    write_snapshot,
)

EXTRACTED_AT = "2026-12-21T09:40:00Z"


@pytest.fixture
def overpass_payload() -> dict[str, object]:
    return {
        "version": 0.6,
        "generator": "controlled fixture",
        "osm3s": {"timestamp_osm_base": "2026-12-21T09:00:00Z"},
        "elements": [
            {
                "type": "relation",
                "id": BOUNDARY_RELATION_ID,
                "version": 7,
                "timestamp": "2026-12-20T16:00:00Z",
                "members": [],
                "tags": {
                    "boundary": "administrative",
                    "admin_level": "5",
                    "name": "Pune",
                    "official_name": "Pune District",
                    "wikidata": "Q1797336",
                },
            },
            {
                "type": "node",
                "id": 1001,
                "lat": 18.52,
                "lon": 73.86,
                "tags": {
                    "amenity": "charging_station",
                    "name": "Fixture Charger",
                    "operator": "Fixture Operator",
                    "access": "customers",
                    "socket:type2": "2",
                },
            },
            {
                "type": "node",
                "id": 1001,
                "lat": 18.52,
                "lon": 73.86,
                "tags": {"amenity": "charging_station"},
            },
            {
                "type": "way",
                "id": 1002,
                "center": {"lat": 18.61, "lon": 74.01},
                "tags": {"man_made": "charge_point"},
            },
            {
                "type": "node",
                "id": 1003,
                "tags": {"amenity": "charging_station"},
            },
        ],
    }


def test_query_uses_fixed_pune_district_boundary_relation() -> None:
    query = build_overpass_query()

    assert f"rel({BOUNDARY_RELATION_ID})" in query
    assert ".puneDistrict out tags geom" in query
    assert ".puneDistrict map_to_area->.searchArea" in query
    assert 'nwr["amenity"="charging_station"](area.searchArea)' in query
    assert 'nwr["man_made"="charge_point"](area.searchArea)' in query


def test_normalization_deduplicates_osm_identity_and_preserves_nulls(
    overpass_payload: dict[str, object],
) -> None:
    result = normalize_overpass_response(overpass_payload, EXTRACTED_AT)

    assert len(result.records) == 3
    assert result.quality_report["candidate_elements"] == 4
    assert result.quality_report["duplicate_osm_elements_removed"] == 1
    assert result.quality_report["unique_station_records"] == 3

    node = result.records[0]
    props = node["properties"]
    assert props["source_id"] == SOURCE_ID
    assert props["source_record_id"] == "OSM-NODE-1001"
    assert props["source_url"] == "https://www.openstreetmap.org/node/1001"
    assert props["attribution"] == ATTRIBUTION
    assert props["fetched_at"] == EXTRACTED_AT
    assert props["effective_date"] is None
    assert props["station_accessibility"] == "customers"
    assert props["reported_status"] is None
    assert props["connectors"] == ["socket:type2"]

    way = result.records[1]
    assert way["geometry"]["coordinates"] == [74.01, 18.61]
    missing = result.records[2]
    assert missing["geometry"] is None
    assert missing["properties"]["station_name"] is None
    assert missing["properties"]["station_accessibility"] is None
    assert result.quality_report["missing_values"]["station_name"] == 2
    assert result.quality_report["missing_values"]["latitude"] == 1


def test_normalization_rejects_unverified_or_wrong_boundary(
    overpass_payload: dict[str, object],
) -> None:
    elements = overpass_payload["elements"]
    assert isinstance(elements, list)
    boundary = elements[0]
    boundary["tags"]["admin_level"] = "6"

    with pytest.raises(AcquisitionError, match="do not match"):
        normalize_overpass_response(overpass_payload, EXTRACTED_AT)


def test_snapshot_writes_raw_export_quality_and_provenance_without_overwrite(
    tmp_path: Path,
    overpass_payload: dict[str, object],
) -> None:
    result = normalize_overpass_response(overpass_payload, EXTRACTED_AT)
    destination = tmp_path / "snapshot"

    write_snapshot(destination, overpass_payload, result)

    assert {path.name for path in destination.iterdir()} == {
        "overpass-response.json",
        "charging-stations.geojson",
        "data-quality.json",
        "manifest.json",
    }
    exported = json.loads(
        (destination / "charging-stations.geojson").read_text(encoding="utf-8")
    )
    manifest = json.loads(
        (destination / "manifest.json").read_text(encoding="utf-8")
    )
    assert len(exported["features"]) == 3
    assert exported["attribution"] == ATTRIBUTION
    assert manifest["boundary"]["osm_relation_id"] == BOUNDARY_RELATION_ID
    assert manifest["boundary"]["osm_version"] == 7
    assert manifest["boundary"]["last_edited_at"] == "2026-12-20T16:00:00Z"
    assert manifest["extracted_at"] == EXTRACTED_AT
    assert len(manifest["raw_response_sha256"]) == 64
    assert len(manifest["geojson_sha256"]) == 64

    with pytest.raises(FileExistsError):
        write_snapshot(destination, overpass_payload, result)


def test_cli_rejects_output_outside_ignored_local_storage(tmp_path: Path) -> None:
    assert main(["--output-dir", str(tmp_path / "public-output")]) == 1
