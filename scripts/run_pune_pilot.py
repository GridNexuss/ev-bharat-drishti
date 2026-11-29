"""CLI runner to execute Pune District EV charger site optimisation on sample data."""

import json
from pathlib import Path

from services.analytics.service import (
    PuneOptimisationRequest,
    execute_pune_optimisation,
)

OUTPUT_PATH = Path("data/processed/pune_pilot_optimisation_result.json")


def main() -> None:
    request = PuneOptimisationRequest(
        budget_inr=25_000_000.0,
        max_travel_minutes=15.0,
        avg_speed_kmph=25.0,
    )
    result = execute_pune_optimisation(request)

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(
        json.dumps(result.model_dump(mode="json"), indent=2) + "\n",
        encoding="utf-8",
    )

    print(f"Solver Status     : {result.solver_status}")
    print(f"Budget (INR)      : {result.budget_inr:,.0f}")
    print(f"Total Cost (INR)  : {result.total_cost_inr:,.0f}")
    print(f"Remaining (INR)   : {result.remaining_budget_inr:,.0f}")
    print(f"Coverage (%)      : {result.coverage_percentage:.2f}%")
    print(f"Selected Hubs     : {', '.join(result.selected_candidate_ids)}")
    print(f"Exported JSON     : {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
