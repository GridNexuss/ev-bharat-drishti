"""Unit tests for the analytics service interface."""

import pytest
from pydantic import ValidationError

from services.analytics.service import (
    PuneOptimisationRequest,
    execute_pune_optimisation_dict,
)


@pytest.mark.parametrize(
    "field",
    ["budget_inr", "max_travel_minutes", "avg_speed_kmph"],
)
@pytest.mark.parametrize(
    "invalid_value",
    [float("nan"), float("inf"), float("-inf"), True, False],
)
def test_optimisation_request_rejects_non_finite_and_boolean_values(
    field, invalid_value
):
    payload = {
        "budget_inr": 1.0,
        "max_travel_minutes": 15.0,
        "avg_speed_kmph": 25.0,
    }
    payload[field] = invalid_value

    with pytest.raises(ValidationError):
        PuneOptimisationRequest.model_validate(payload)


def test_optimisation_request_preserves_existing_boundaries_without_budget_cap():
    request = PuneOptimisationRequest(
        budget_inr=0,
        max_travel_minutes=60,
        avg_speed_kmph=80,
    )
    uncapped_budget = PuneOptimisationRequest(budget_inr=1e100)

    assert request.budget_inr == 0
    assert request.max_travel_minutes == 60
    assert request.avg_speed_kmph == 80
    assert uncapped_budget.budget_inr == 1e100


def test_execute_pune_optimisation_dict_success() -> None:
    response = execute_pune_optimisation_dict(
        {
            "budget_inr": 25_000_000.0,
            "max_travel_minutes": 15.0,
            "avg_speed_kmph": 25.0,
        }
    )
    assert response["solver_status"] == "optimal"
    assert response["total_cost_inr"] == 25_000_000.0
    assert set(response["selected_candidate_ids"]) == {
        "CAND_001",
        "CAND_003",
        "CAND_004",
        "CAND_006",
    }


def test_execute_pune_optimisation_dict_invalid_budget_raises() -> None:
    with pytest.raises(ValidationError):
        execute_pune_optimisation_dict({"budget_inr": -1000.0})
