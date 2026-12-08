import json

import pytest
from app.main import app
from fastapi.testclient import TestClient

from services.analytics.optimisation import pipeline
from services.analytics.optimisation.pipeline import OptimisationDatasetError


@pytest.fixture
def client():
    with TestClient(app) as test_client:
        yield test_client


def test_optimisation_endpoint_returns_valid_result(client):
    response = client.post(
        "/api/v1/optimisation/run",
        json={
            "budget_inr": 25_000_000,
            "max_travel_minutes": 15,
            "avg_speed_kmph": 25,
        },
    )

    assert response.status_code == 200

    data = response.json()
    assert data["solver_status"] == "optimal"
    assert data["budget_inr"] == 25_000_000
    assert data["max_travel_minutes"] == 15
    assert data["avg_speed_kmph"] == 25
    assert data["total_cost_inr"] <= data["budget_inr"]
    assert 0 <= data["coverage_percentage"] <= 100
    assert len(data["selected_candidates"]) == len(
        data["selected_candidate_ids"]
    )
    assert data["routing_method"] in {
        "valhalla_road_network",
        "haversine_circuity_estimate",
    }


@pytest.mark.parametrize(
    "routing_method",
    ["valhalla_road_network", "haversine_circuity_estimate"],
)
def test_optimisation_response_reports_routing_method_once(
    client, monkeypatch, routing_method
):
    original_builder = pipeline.build_coverage_matrix_with_routing
    builder_calls = 0

    def build_with_routing_method(**kwargs):
        nonlocal builder_calls
        builder_calls += 1
        matrix, _ = original_builder(**kwargs)
        return matrix, routing_method

    monkeypatch.setattr(
        pipeline,
        "build_coverage_matrix_with_routing",
        build_with_routing_method,
    )

    response = client.post(
        "/api/v1/optimisation/run",
        json={"budget_inr": 25_000_000},
    )

    assert response.status_code == 200
    data = response.json()
    assert data["routing_method"] == routing_method
    assert data["max_travel_minutes"] == 15
    assert data["avg_speed_kmph"] == 25
    assert builder_calls == 1
    assert {
        "solver_status",
        "budget_inr",
        "total_cost_inr",
        "remaining_budget_inr",
        "objective_value",
        "total_possible_weight",
        "coverage_percentage",
        "selected_candidate_ids",
        "selected_candidates",
        "covered_zone_ids",
        "model_note",
        "max_travel_minutes",
        "avg_speed_kmph",
    }.issubset(data)


def test_optimisation_openapi_documents_routing_method(client):
    response = client.get("/openapi.json")

    assert response.status_code == 200
    openapi = response.json()
    schema_ref = openapi["paths"]["/api/v1/optimisation/run"]["post"][
        "responses"
    ]["200"]["content"]["application/json"]["schema"]["$ref"]
    response_schema = openapi["components"]["schemas"][schema_ref.rsplit("/", 1)[1]]

    assert response_schema["properties"]["routing_method"]["enum"] == [
        "valhalla_road_network",
        "haversine_circuity_estimate",
    ]
    assert {"budget_inr", "max_travel_minutes", "avg_speed_kmph"}.issubset(
        response_schema["properties"]
    )


def test_optimisation_response_uses_effective_default_scenario_parameters(client):
    response = client.post(
        "/api/v1/optimisation/run",
        json={"budget_inr": 25_000_000},
    )

    assert response.status_code == 200
    data = response.json()
    assert data["budget_inr"] == 25_000_000
    assert data["max_travel_minutes"] == 15
    assert data["avg_speed_kmph"] == 25


def test_optimisation_preserves_candidate_data_quality_labels(client):
    response = client.post(
        "/api/v1/optimisation/run",
        json={"budget_inr": 25_000_000},
    )

    assert response.status_code == 200
    candidates = response.json()["selected_candidates"]

    assert candidates
    assert all(
        candidate["data_status"] == "synthetic_demo"
        for candidate in candidates
    )
    assert all(
        candidate["grid_feasibility"] == "unknown"
        for candidate in candidates
    )


@pytest.mark.parametrize(
    "payload",
    [
        {"budget_inr": -1000},
        {"budget_inr": 1, "max_travel_minutes": 61},
        {"budget_inr": 1, "avg_speed_kmph": 81},
        {"max_travel_minutes": 15},
        {"budget_inr": True},
        {"budget_inr": float("nan")},
        {"budget_inr": float("inf")},
        {"budget_inr": float("-inf")},
        {"budget_inr": 1, "max_travel_minutes": True},
        {"budget_inr": 1, "max_travel_minutes": float("nan")},
        {"budget_inr": 1, "avg_speed_kmph": False},
        {"budget_inr": 1, "avg_speed_kmph": float("inf")},
    ],
)
def test_optimisation_rejects_invalid_requests(client, payload):
    response = client.post(
        "/api/v1/optimisation/run",
        content=json.dumps(payload, allow_nan=True),
        headers={"Content-Type": "application/json"},
    )

    assert response.status_code == 422


def test_optimisation_returns_503_when_datasets_are_missing(
    client, monkeypatch
):
    def raise_file_not_found(payload):
        raise FileNotFoundError("Dataset not found")

    monkeypatch.setattr(
        "app.api.v1.endpoints.optimisation.execute_pune_optimisation_with_routing",
        raise_file_not_found,
    )

    response = client.post(
        "/api/v1/optimisation/run",
        json={"budget_inr": 25_000_000},
    )

    assert response.status_code == 503
    assert response.json() == {
        "detail": "Optimisation input datasets are unavailable."
    }


def test_optimisation_returns_503_for_invalid_datasets(client, monkeypatch):
    def raise_invalid_dataset(_payload):
        raise OptimisationDatasetError("sensitive dataset contents")

    monkeypatch.setattr(
        "app.api.v1.endpoints.optimisation.execute_pune_optimisation_with_routing",
        raise_invalid_dataset,
    )

    response = client.post(
        "/api/v1/optimisation/run",
        json={"budget_inr": 1},
    )

    assert response.status_code == 503
    assert response.json() == {
        "detail": "Optimisation input datasets are unavailable."
    }
    assert "sensitive dataset contents" not in response.text


def test_validation_error_is_sanitized_and_preserves_detail_array(client):
    response = client.post(
        "/api/v1/optimisation/run",
        json={"budget_inr": -1},
    )

    assert response.status_code == 422
    error = response.json()["detail"][0]
    assert set(error) == {"loc", "msg", "type"}
    assert error["loc"] == ["body", "budget_inr"]
    assert error["type"] == "greater_than_equal"
    assert error["msg"]
    assert "input" not in response.text
    assert "ctx" not in response.text


def test_validation_error_does_not_echo_invalid_input(client):
    sensitive_input = "private-validation-marker"
    response = client.post(
        "/api/v1/optimisation/run",
        json={"budget_inr": sensitive_input},
    )

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["body", "budget_inr"]
    assert sensitive_input not in response.text


def test_non_finite_validation_error_is_serializable_and_sanitized(client):
    response = client.post(
        "/api/v1/optimisation/run",
        content=json.dumps({"budget_inr": float("inf")}, allow_nan=True),
        headers={"Content-Type": "application/json"},
    )

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["body", "budget_inr"]
    assert "input" not in response.text
    assert "Infinity" not in response.text
