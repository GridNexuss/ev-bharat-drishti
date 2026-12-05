"""End-to-end unit tests for the Pune pilot dataset optimisation pipeline."""

from services.analytics.optimisation.pipeline import run_pune_pilot_optimisation


def test_pune_pilot_end_to_end_pipeline() -> None:
    # MILP solver selects 3 optimal hubs (total INR 2.05 Cr, objective 535.0)
    # covering 6 canonical PNQ-PAZ zones within INR 2.05 Cr budget.
    result = run_pune_pilot_optimisation(
        budget_inr=20_500_000.0, max_travel_minutes=15.0
    )

    assert result.solver_status == "optimal"
    assert result.total_cost_inr == 20_500_000.0
    assert result.remaining_budget_inr == 0.0
    assert result.objective_value == 535.0
    assert set(result.selected_candidate_ids) == {
        "CAND_001",
        "CAND_004",
        "CAND_007",
    }
    assert set(result.covered_zone_ids) == {
        "PNQ-PAZ-01",
        "PNQ-PAZ-04",
        "PNQ-PAZ-05",
        "PNQ-PAZ-06",
        "PNQ-PAZ-07",
        "PNQ-PAZ-08",
    }
