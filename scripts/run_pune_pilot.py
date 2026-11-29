"""CLI runner to execute Pune District EV charger site optimisation on sample data."""

from services.analytics.optimisation.pipeline import run_pune_pilot_optimisation


def main() -> None:
    budget_inr = 25_000_000.0  # INR 2.5 Crore pilot capex budget
    result = run_pune_pilot_optimisation(budget_inr=budget_inr, max_travel_minutes=15.0)

    print(f"Solver Status     : {result.solver_status}")
    print(f"Budget (INR)      : {result.budget_inr:,.0f}")
    print(f"Total Cost (INR)  : {result.total_cost_inr:,.0f}")
    print(f"Remaining (INR)   : {result.remaining_budget_inr:,.0f}")
    print(f"Coverage (%)      : {result.coverage_percentage:.2f}%")
    print(f"Selected Hubs     : {', '.join(result.selected_candidate_ids)}")
    for site in result.selected_candidates:
        print(
            f"  - {site.candidate_id}: {site.candidate_name} (INR {site.capex_inr:,.0f})"
        )


if __name__ == "__main__":
    main()
