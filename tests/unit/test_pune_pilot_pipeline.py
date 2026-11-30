"""End-to-end unit tests for the Pune pilot dataset optimisation pipeline."""

from services.analytics.optimisation.pipeline import run_pune_pilot_optimisation


def test_pune_pilot_end_to_end_pipeline() -> None:
    # MILP solver selects 4 optimal hubs (total INR 2.00 Cr, objective 307.0)
    # beating greedy 3-hub selection (278.0) within INR 2.05 Cr budget.
    result = run_pune_pilot_optimisation(
        budget_inr=20_500_000.0, max_travel_minutes=15.0
    )

    assert result.solver_status == "optimal"
    assert result.total_cost_inr == 20_000_000.0
    assert result.remaining_budget_inr == 500_000.0
    assert result.objective_value == 307.0
    assert set(result.selected_candidate_ids) == {
        "CAND_001",
        "CAND_004",
        "CAND_007",
        "CAND_009",
    }
    assert set(result.covered_zone_ids) == {"ZONE_01", "ZONE_04", "ZONE_07", "ZONE_09"}
