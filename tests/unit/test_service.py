"""Unit tests for the analytics service interface."""

import pytest
from pydantic import ValidationError

from services.analytics.service import execute_pune_optimisation_dict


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
