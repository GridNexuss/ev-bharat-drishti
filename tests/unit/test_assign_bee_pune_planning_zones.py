from __future__ import annotations

from scripts.assign_bee_pune_planning_zones import assign_points


def _polygon(left: float, right: float) -> dict[str, object]:
    return {
        "type": "Polygon",
        "coordinates": [[[left, 0], [right, 0], [right, 1], [left, 1], [left, 0]]],
    }


def _boundaries() -> dict[str, object]:
    features = [
        {
            "type": "Feature",
            "geometry": _polygon(0, 14),
            "properties": {"boundary_type": "district", "source_record_id": "DISTRICT"},
        }
    ]
    for index in range(14):
        features.append(
            {
                "type": "Feature",
                "geometry": _polygon(index, index + 1),
                "properties": {
                    "boundary_type": "subdistrict",
                    "source_record_id": f"ZONE-{index}",
                    "name": f"Synthetic Zone {index}",
                },
            }
        )
    return {
        "type": "FeatureCollection",
        "crs": {"type": "name", "properties": {"name": "OGC:CRS84"}},
        "features": features,
    }


def _bee_points() -> dict[str, object]:
    coordinates = [(0.5, 0.5), (0.5, 0.5), (1.0, 0.5), (15.0, 0.5)]
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [lon, lat]},
                "properties": {
                    "operator": "Synthetic Operator",
                    "location": f"Synthetic test row {index}",
                    "longitude": lon,
                    "latitude": lat,
                    "charger_type": None,
                    "charger_rating_kw": None,
                    "connector_count": None,
                },
            }
            for index, (lon, lat) in enumerate(coordinates)
        ],
    }


def test_assign_points_reports_unmatched_ambiguous_and_duplicate_records() -> None:
    result, report = assign_points(_bee_points(), _boundaries())

    assert report["source_record_count"] == 4
    assert report["assigned_record_count"] == 2
    assert report["boundary_ambiguous_record_count"] == 1
    assert report["unmatched_record_count"] == 1
    assert report["duplicate_coordinate_groups"] == 1
    assert report["duplicate_coordinate_excess_records"] == 1
    assert report["duplicate_composite_key_excess_records"] == 0
    assert result["features"][0]["properties"]["planning_zone_id"] == "ZONE-0"
    assert result["features"][2]["properties"]["planning_zone_candidate_ids"] == [
        "ZONE-0",
        "ZONE-1",
    ]


def test_assignment_rejects_non_crs84_boundary_input() -> None:
    boundaries = _boundaries()
    boundaries["crs"]["properties"]["name"] = "EPSG:3857"

    try:
        assign_points(_bee_points(), boundaries)
    except ValueError as exc:
        assert "OGC:CRS84" in str(exc)
    else:
        raise AssertionError("Expected CRS validation to fail.")
