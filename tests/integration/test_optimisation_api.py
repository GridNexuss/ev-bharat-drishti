import json
from uuid import uuid4

import pytest
from app.api.v1.endpoints import optimisation as optimisation_endpoint
from app.database.session import get_database_engine
from app.main import app
from app.services.analytics_mclp import (
    AnalyticsOptimisationInputError,
    AnalyticsOptimisationResult,
    AnalyticsRunNotFoundError,
    InvalidPersistedAnalyticsRunError,
)
from fastapi.testclient import TestClient

from services.analytics.optimisation import pipeline
from services.analytics.optimisation.pipeline import OptimisationDatasetError
from services.analytics.optimisation.schemas import MCLPResult


@pytest.fixture
def client():
    app.dependency_overrides[get_database_engine] = lambda: object()
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.pop(get_database_engine, None)


def test_optimisation_endpoint_returns_valid_result(client):
    response = client.post(
        "/api/v1/optimisation/run",
        json={
            "budget_inr": 25_000_000,
            "max_travel_minutes": 15,
            "avg_speed_kmph": 25,
            "include_synthetic": True,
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
    assert len(data["selected_candidates"]) == len(data["selected_candidate_ids"])
    assert data["routing_method"] in {
        "valhalla_road_network",
        "haversine_circuity_estimate",
    }


@pytest.mark.parametrize(
    "routing_method",
    ["valhalla_road_network", "haversine_circuity_estimate"],
)
def test_optimisation_response_reports_routing_method_once(client, monkeypatch, routing_method):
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
        json={"budget_inr": 25_000_000, "include_synthetic": True},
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
    schema_ref = openapi["paths"]["/api/v1/optimisation/run"]["post"]["responses"]["200"][
        "content"
    ]["application/json"]["schema"]["$ref"]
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
        json={"budget_inr": 25_000_000, "include_synthetic": True},
    )

    assert response.status_code == 200
    data = response.json()
    assert data["budget_inr"] == 25_000_000
    assert data["max_travel_minutes"] == 15
    assert data["avg_speed_kmph"] == 25


def test_optimisation_response_retains_source_provenance(client, monkeypatch):
    run_id = uuid4()
    result = MCLPResult(
        solver_status="optimal",
        budget_inr=100,
        total_cost_inr=0,
        remaining_budget_inr=100,
        objective_value=0,
        total_possible_weight=1,
        coverage_percentage=0,
        selected_candidate_ids=[],
        selected_candidates=[],
        covered_zone_ids=[],
    )
    monkeypatch.setattr(
        "app.api.v1.endpoints.optimisation.optimise_from_analytics_run",
        lambda *_args, **_kwargs: AnalyticsOptimisationResult(
            result=result,
            routing_method="haversine_circuity_estimate",
            analytics_run_id=run_id,
            analytics_engine_model_version="analytics-engine-v3",
            gai_model_version="gai-v-test",
            input_mode="illustrative_demo",
            candidate_dataset_version="demo-v7",
            candidate_dataset_data_status="synthetic_demo",
            candidate_dataset_is_synthetic=True,
            candidate_pilot_geography="Pune District, Maharashtra",
            candidate_crs="EPSG:4326",
            geography_source_ids=("BOUNDARY-SRC",),
            geography_source_names=("Synthetic pilot zones",),
            geography_data_status="synthetic_pilot_boundary",
            geography_is_synthetic=True,
        ),
    )
    response = client.post(
        "/api/v1/optimisation/run",
        json={
            "budget_inr": 100,
            "analytics_run_id": str(run_id),
            "include_synthetic": True,
        },
    )
    assert response.status_code == 200
    data = response.json()
    assert data["analytics_run_id"] == str(run_id)
    assert data["analytics_engine_model_version"] == "analytics-engine-v3"
    assert data["gai_model_version"] == "gai-v-test"
    assert data["input_mode"] == "illustrative_demo"
    assert data["candidate_dataset_version"] == "demo-v7"
    assert data["candidate_dataset_data_status"] == "synthetic_demo"
    assert data["candidate_dataset_is_synthetic"] is True
    assert data["candidate_crs"] == "EPSG:4326"
    assert data["geography_source_ids"] == ["BOUNDARY-SRC"]
    assert data["geography_data_status"] == "synthetic_pilot_boundary"
    assert data["geography_is_synthetic"] is True


def test_omitted_mode_fails_closed_for_real_data(client):
    response = client.post("/api/v1/optimisation/run", json={"budget_inr": 100})
    assert response.status_code == 422
    assert "real candidate" in response.json()["detail"]


def test_optimisation_preserves_candidate_data_quality_labels(client):
    response = client.post(
        "/api/v1/optimisation/run",
        json={"budget_inr": 25_000_000, "include_synthetic": True},
    )

    assert response.status_code == 200
    candidates = response.json()["selected_candidates"]

    assert candidates
    assert all(candidate["data_status"] == "synthetic_demo" for candidate in candidates)
    assert all(candidate["grid_feasibility"] == "unknown" for candidate in candidates)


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


def test_optimisation_returns_503_when_datasets_are_missing(client, monkeypatch):
    def raise_file_not_found(payload):
        raise FileNotFoundError("Dataset not found")

    monkeypatch.setattr(
        "app.api.v1.endpoints.optimisation.execute_pune_optimisation_with_routing",
        raise_file_not_found,
    )

    response = client.post(
        "/api/v1/optimisation/run",
        json={"budget_inr": 25_000_000, "include_synthetic": True},
    )

    assert response.status_code == 503
    assert response.json() == {"detail": "Optimisation input datasets are unavailable."}


def test_optimisation_returns_503_for_invalid_datasets(client, monkeypatch):
    def raise_invalid_dataset(_payload):
        raise OptimisationDatasetError("sensitive dataset contents")

    monkeypatch.setattr(
        "app.api.v1.endpoints.optimisation.execute_pune_optimisation_with_routing",
        raise_invalid_dataset,
    )

    response = client.post(
        "/api/v1/optimisation/run",
        json={"budget_inr": 1, "include_synthetic": True},
    )

    assert response.status_code == 503
    assert response.json() == {"detail": "Optimisation input datasets are unavailable."}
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


def test_missing_analytics_run_returns_404(client, monkeypatch):
    monkeypatch.setattr(
        optimisation_endpoint,
        "optimise_from_analytics_run",
        lambda *_args, **_kwargs: (_ for _ in ()).throw(AnalyticsRunNotFoundError()),
    )
    response = client.post(
        "/api/v1/optimisation/run",
        json={"budget_inr": 1, "analytics_run_id": str(uuid4())},
    )
    assert response.status_code == 404
    assert response.json() == {"detail": "Analytics run was not found."}


def test_incomplete_analytics_run_returns_422(client, monkeypatch):
    monkeypatch.setattr(
        optimisation_endpoint,
        "optimise_from_analytics_run",
        lambda *_args, **_kwargs: (_ for _ in ()).throw(
            AnalyticsOptimisationInputError(
                "Analytics run is incomplete or unavailable; optimization requires a complete run."
            )
        ),
    )
    response = client.post(
        "/api/v1/optimisation/run",
        json={"budget_inr": 1, "analytics_run_id": str(uuid4())},
    )
    assert response.status_code == 422
    assert response.json() == {
        "detail": (
            "Analytics run is incomplete or unavailable; "
            "optimization requires a complete run."
        )
    }


def test_invalid_persisted_analytics_data_returns_sanitized_500(client, monkeypatch):
    monkeypatch.setattr(
        optimisation_endpoint,
        "optimise_from_analytics_run",
        lambda *_args, **_kwargs: (_ for _ in ()).throw(
            InvalidPersistedAnalyticsRunError("sensitive stored field")
        ),
    )
    response = client.post(
        "/api/v1/optimisation/run",
        json={"budget_inr": 1, "analytics_run_id": str(uuid4())},
    )
    assert response.status_code == 500
    assert response.json() == {"detail": "Stored analytics data failed validation."}
    assert "sensitive stored field" not in response.text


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
