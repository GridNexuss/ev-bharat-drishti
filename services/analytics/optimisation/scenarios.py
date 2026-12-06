"""Multi-budget scenario evaluation for Pune District EV charger placement."""

from pathlib import Path

from pydantic import BaseModel, Field

from services.analytics.optimisation.pipeline import (
    DEFAULT_CANDIDATES_PATH,
    DEFAULT_ZONES_PATH,
    run_pune_pilot_optimisation,
)

DEFAULT_BUDGET_SCENARIOS_INR: list[float] = [
    10_000_000.0,
    20_000_000.0,
    25_000_000.0,
    35_000_000.0,
    50_000_000.0,
]


class BudgetScenarioSummary(BaseModel):
    """Summary metrics for a single capex budget scenario."""

    budget_inr: float = Field(..., ge=0)
    solver_status: str
    selected_hub_count: int = Field(..., ge=0)
    selected_candidate_ids: list[str]
    total_cost_inr: float = Field(..., ge=0)
    remaining_budget_inr: float = Field(..., ge=0)
    covered_zone_count: int = Field(..., ge=0)
    coverage_percentage: float = Field(..., ge=0, le=100)


def evaluate_budget_scenarios(
    budgets_inr: list[float] | None = None,
    max_travel_minutes: float = 15.0,
    avg_speed_kmph: float = 25.0,
    candidates_path: Path = DEFAULT_CANDIDATES_PATH,
    zones_path: Path = DEFAULT_ZONES_PATH,
) -> list[BudgetScenarioSummary]:
    """Run MCLP optimisation across multiple capex budgets for trade-off analysis."""
    target_budgets = budgets_inr if budgets_inr is not None else DEFAULT_BUDGET_SCENARIOS_INR
    summaries: list[BudgetScenarioSummary] = []

    for budget in target_budgets:
        res = run_pune_pilot_optimisation(
            budget_inr=budget,
            max_travel_minutes=max_travel_minutes,
            avg_speed_kmph=avg_speed_kmph,
            candidates_path=candidates_path,
            zones_path=zones_path,
        )
        summaries.append(
            BudgetScenarioSummary(
                budget_inr=res.budget_inr,
                solver_status=res.solver_status,
                selected_hub_count=len(res.selected_candidate_ids),
                selected_candidate_ids=res.selected_candidate_ids,
                total_cost_inr=res.total_cost_inr,
                remaining_budget_inr=res.remaining_budget_inr,
                covered_zone_count=len(res.covered_zone_ids),
                coverage_percentage=round(res.coverage_percentage, 2),
            )
        )

    return summaries
