from __future__ import annotations

import pytest

from scripts.acquire_pune_admin_boundaries import (
    BOUNDARY_RELATION_ID,
    BoundaryAcquisitionError,
    normalize_sources,
    validate_boundary_collection,
)


def _synthetic_catalog() -> dict[str, object]:
    return {
        "elements": [
            {
                "type": "relation",
                "id": BOUNDARY_RELATION_ID,
                "tags": {
                    "boundary": "administrative",
                    "admin_level": "5",
                    "name": "Pune",
                    "wikidata": "Q1797336",
                },
            },
            {
                "type": "relation",
                "id": 900001,
                "tags": {
                    "boundary": "administrative",
                    "admin_level": "6",
                    "name": "Synthetic West",
                    "wikidata": "Q999001",
                },
            },
            {
                "type": "relation",
                "id": 900002,
                "tags": {
                    "boundary": "administrative",
                    "admin_level": "6",
                    "name": "Synthetic East",
                    "wikidata": "Q999002",
                },
            },
        ]
    }


def _polygon(west: float, east: float) -> dict[str, object]:
    return {
        "type": "Polygon",
        "coordinates": [
            [
                [west, 18.0],
                [east, 18.0],
                [east, 19.0],
                [west, 19.0],
                [west, 18.0],
            ]
        ],
    }


def _synthetic_geometries() -> dict[int, list[dict[str, object]]]:
    return {
        BOUNDARY_RELATION_ID: [
            {
                "osm_type": "relation",
                "osm_id": BOUNDARY_RELATION_ID,
                "geojson": _polygon(73.0, 75.0),
            }
        ],
        900001: [
            {
                "osm_type": "relation",
                "osm_id": 900001,
                "geojson": _polygon(73.0, 74.0),
            }
        ],
        900002: [
            {
                "osm_type": "relation",
                "osm_id": 900002,
                "geojson": _polygon(74.0, 75.0),
            }
        ],
    }


def test_normalization_validates_synthetic_tiling_and_crs() -> None:
    collection, report = normalize_sources(
        _synthetic_catalog(),
        _synthetic_geometries(),
        "2026-12-22T00:00:00Z",
        official_names=("Synthetic West", "Synthetic East"),
    )

    assert len(collection["features"]) == 3
    assert report["crs"] == "OGC:CRS84"
    assert report["valid_polygon_count"] == 3
    assert report["district_covered_fraction"] == pytest.approx(1.0)
    assert report["district_gap_fraction"] == pytest.approx(0.0)
    assert report["subdistrict_overlap_fraction"] == pytest.approx(0.0)
    assert report["coverage_status"] == "complete"
    assert collection["features"][0]["properties"]["osm_last_edited_at"] is None


def test_validation_reports_missing_official_units_without_filling_them() -> None:
    collection, report = normalize_sources(
        _synthetic_catalog(),
        _synthetic_geometries(),
        "2026-12-22T00:00:00Z",
        official_names=("Synthetic West", "Synthetic East", "Unmapped Official Unit"),
    )

    assert report["missing_official_names"] == ["unmapped official unit"]
    assert report["coverage_status"] == "incomplete_or_inconsistent"
    assert all(feature["properties"]["lgd_code"] is None for feature in collection["features"])


def test_invalid_self_crossing_polygon_is_rejected() -> None:
    collection, _ = normalize_sources(
        _synthetic_catalog(),
        _synthetic_geometries(),
        "2026-12-22T00:00:00Z",
        official_names=(),
    )
    collection["features"][1]["geometry"] = {
        "type": "Polygon",
        "coordinates": [[[73.0, 18.0], [74.0, 19.0], [73.0, 19.0], [74.0, 18.0], [73.0, 18.0]]],
    }

    with pytest.raises(BoundaryAcquisitionError, match="Invalid or zero-area"):
        validate_boundary_collection(collection, official_names=())


def test_relation_identifier_mismatch_is_rejected() -> None:
    geometries = _synthetic_geometries()
    geometries[900001][0]["osm_id"] = 900099

    with pytest.raises(BoundaryAcquisitionError, match="identity mismatch"):
        normalize_sources(
            _synthetic_catalog(),
            geometries,
            "2026-12-22T00:00:00Z",
            official_names=(),
        )
