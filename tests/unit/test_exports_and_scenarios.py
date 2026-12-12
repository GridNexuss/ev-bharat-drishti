"""Unit tests for WGS84 GeoJSON/CSV exports and multi-budget scenarios."""

import csv
import io

from services.analytics.service import (
    execute_pune_budget_scenarios,
    export_pune_optimisation_artifacts,
)


def test_export_pune_optimisation_artifacts_geojson_and_csv() -> None:
    artifacts = export_pune_optimisation_artifacts(
        {"budget_inr": 25_000_000.0, "include_synthetic": True}
    )
    geojson = artifacts["geojson"]

    assert geojson["type"] == "FeatureCollection"
    assert geojson["metadata"]["crs"] == "EPSG:4326"
    assert len(geojson["features"]) == 3

    # Verify WGS84 [longitude, latitude] coordinate order (Pune lon ~73.x, lat ~18.x)
    first_coords = geojson["features"][0]["geometry"]["coordinates"]
    assert 73.0 <= first_coords[0] <= 75.2
    assert 17.5 <= first_coords[1] <= 19.5

    # Verify CSV rows match selected hubs and canonical PNQ-PAZ zone IDs
    rows = list(csv.DictReader(io.StringIO(artifacts["csv"])))
    assert len(rows) == 3
    assert {row["candidate_id"] for row in rows} == {
        "CAND_001",
        "CAND_004",
        "CAND_007",
    }
    assert all(row["zone_id"].startswith("PNQ-PAZ-") for row in rows)


def test_execute_pune_budget_scenarios_monotonic_coverage() -> None:
    scenarios = execute_pune_budget_scenarios(
        budgets_inr=[10_000_000.0, 25_000_000.0, 50_000_000.0]
    )
    assert len(scenarios) == 3
    coverages = [item["coverage_percentage"] for item in scenarios]
    assert coverages == sorted(coverages)
    assert scenarios[-1]["coverage_percentage"] > scenarios[0]["coverage_percentage"]
    assert scenarios[-1]["coverage_percentage"] == 100.0
