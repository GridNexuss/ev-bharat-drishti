import csv
import io
import json

import pytest
from app.api.v1.endpoints import exports
from app.main import app
from fastapi.testclient import TestClient

from services.analytics.optimisation import pipeline
from services.analytics.optimisation.pipeline import OptimisationDatasetError
from services.analytics.service import export_pune_optimisation_artifacts


@pytest.fixture
def client():
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def deterministic_datasets(tmp_path, monkeypatch):
    candidates_path = tmp_path / "candidates.json"
    zones_path = tmp_path / "zones.json"
    candidates_path.write_text(
        json.dumps(
            {
                "dataset_version": "test",
                "candidates": [
                    {
                        "candidate_id": "CAND_001",
                        "candidate_name": "North Hub",
                        "zone_id": "ZONE_01",
                        "site_type": "toll_plaza",
                        "latitude": 18.5,
                        "longitude": 73.8,
                        "capex_inr": 100.0,
                        "capacity_kw": 100.0,
                        "charger_count": 2,
                        "data_status": "synthetic_demo",
                        "cost_basis": "test_assumption",
                        "grid_feasibility": "unknown",
                    },
                    {
                        "candidate_id": "CAND_002",
                        "candidate_name": "Central Hub",
                        "zone_id": "ZONE_01",
                        "site_type": "bus_depot",
                        "latitude": 18.6,
                        "longitude": 73.9,
                        "capex_inr": 150.0,
                        "capacity_kw": 150.0,
                        "charger_count": 3,
                        "data_status": "estimated",
                        "cost_basis": "benchmark_assumption",
                        "grid_feasibility": "verified",
                    },
                    {
                        "candidate_id": "CAND_003",
                        "candidate_name": "South Hub",
                        "zone_id": "ZONE_03",
                        "site_type": "it_park",
                        "latitude": 18.4,
                        "longitude": 73.7,
                        "capex_inr": 100.0,
                        "capacity_kw": 100.0,
                        "charger_count": 2,
                        "data_status": "synthetic_demo",
                        "cost_basis": "test_assumption",
                        "grid_feasibility": "unknown",
                    },
                ],
            }
        ),
        encoding="utf-8",
    )
    zones_path.write_text(
        json.dumps(
            {
                "zones": [
                    {
                        "zone_id": "ZONE_01",
                        "zone_name": "North",
                        "priority_weight": 1.0,
                        "latitude": 18.5,
                        "longitude": 73.8,
                    },
                    {
                        "zone_id": "ZONE_02",
                        "zone_name": "Central",
                        "priority_weight": 1.0,
                        "latitude": 18.6,
                        "longitude": 73.9,
                    },
                    {
                        "zone_id": "ZONE_03",
                        "zone_name": "South",
                        "priority_weight": 1.0,
                        "latitude": 18.4,
                        "longitude": 73.7,
                    },
                ]
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setattr(
        pipeline,
        "build_coverage_matrix_with_routing",
        lambda **kwargs: ([[1, 1, 0], [1, 1, 0], [0, 0, 1]], "valhalla_road_network"),
    )
    monkeypatch.setattr(
        exports,
        "export_pune_optimisation_artifacts",
        lambda payload: export_pune_optimisation_artifacts(
            payload,
            candidates_path=candidates_path,
            zones_path=zones_path,
        ),
    )


def test_geojson_download_has_correct_headers_and_features(
    client, deterministic_datasets
):
    response = client.post(
        "/api/v1/exports/optimisation/geojson",
        json={"budget_inr": 200.0},
    )

    assert response.status_code == 200
    assert response.headers["content-type"] == "application/geo+json"
    assert response.headers["content-disposition"] == (
        'attachment; filename="pune-optimisation.geojson"'
    )

    geojson = response.json()
    assert geojson["type"] == "FeatureCollection"
    assert geojson["metadata"]["routing_method"] == "valhalla_road_network"
    assert {feature["id"] for feature in geojson["features"]} == {
        "CAND_001",
        "CAND_003",
    }

    first_feature = geojson["features"][0]
    longitude, latitude = first_feature["geometry"]["coordinates"]
    assert longitude == 73.8
    assert latitude == 18.5
    assert first_feature["properties"]["data_status"] == "synthetic_demo"
    assert first_feature["properties"]["cost_basis"] == "test_assumption"
    assert first_feature["properties"]["grid_feasibility"] == "unknown"


def test_csv_download_has_correct_headers_and_candidate_data(
    client, deterministic_datasets
):
    response = client.post(
        "/api/v1/exports/optimisation/csv",
        json={"budget_inr": 200.0},
    )

    assert response.status_code == 200
    assert response.headers["content-type"] == "text/csv; charset=utf-8"
    assert response.headers["content-disposition"] == (
        'attachment; filename="pune-optimisation.csv"'
    )

    rows = list(csv.DictReader(io.StringIO(response.text)))
    assert {row["candidate_id"] for row in rows} == {"CAND_001", "CAND_003"}
    assert {row["routing_method"] for row in rows} == {"valhalla_road_network"}
    assert all(row["data_status"] == "synthetic_demo" for row in rows)
    assert all(row["cost_basis"] == "test_assumption" for row in rows)
    assert all(row["grid_feasibility"] == "unknown" for row in rows)


@pytest.mark.parametrize(
    ("path", "payload"),
    [
        ("/api/v1/exports/optimisation/geojson", {"budget_inr": -1}),
        ("/api/v1/exports/optimisation/csv", {"max_travel_minutes": 15}),
        ("/api/v1/exports/optimisation/geojson", {"budget_inr": True}),
        ("/api/v1/exports/optimisation/csv", {"budget_inr": float("inf")}),
        (
            "/api/v1/exports/optimisation/geojson",
            {"budget_inr": 1, "max_travel_minutes": float("nan")},
        ),
        (
            "/api/v1/exports/optimisation/csv",
            {"budget_inr": 1, "avg_speed_kmph": False},
        ),
    ],
)
def test_export_endpoints_reject_invalid_payloads(client, path, payload):
    response = client.post(
        path,
        content=json.dumps(payload, allow_nan=True),
        headers={"Content-Type": "application/json"},
    )

    assert response.status_code == 422


def test_export_returns_503_when_input_datasets_are_missing(client, monkeypatch):
    def missing_datasets(_payload):
        raise FileNotFoundError("Missing optimization inputs")

    monkeypatch.setattr(exports, "export_pune_optimisation_artifacts", missing_datasets)

    response = client.post(
        "/api/v1/exports/optimisation/csv",
        json={"budget_inr": 200.0},
    )

    assert response.status_code == 503
    assert response.json() == {
        "detail": "Optimisation input datasets are unavailable."
    }


def test_export_returns_503_for_invalid_datasets(client, monkeypatch):
    def invalid_dataset(_payload):
        raise OptimisationDatasetError("sensitive dataset contents")

    monkeypatch.setattr(exports, "export_pune_optimisation_artifacts", invalid_dataset)

    response = client.post(
        "/api/v1/exports/optimisation/csv",
        json={"budget_inr": 200.0},
    )

    assert response.status_code == 503
    assert response.json() == {
        "detail": "Optimisation input datasets are unavailable."
    }
    assert "sensitive dataset contents" not in response.text


def test_zero_budget_returns_empty_downloads(client, deterministic_datasets):
    response = client.post(
        "/api/v1/exports/optimisation/geojson",
        json={"budget_inr": 0.0},
    )

    assert response.status_code == 200
    assert response.json()["features"] == []
