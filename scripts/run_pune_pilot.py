"""CLI runner to execute Pune District EV charger site optimisation and exports."""

import json
from pathlib import Path

from services.analytics.service import (
    execute_pune_budget_scenarios,
    export_pune_optimisation_artifacts,
)

PROCESSED_DIR = Path("data/processed")
JSON_OUTPUT_PATH = PROCESSED_DIR / "pune_pilot_optimisation_result.json"
GEOJSON_OUTPUT_PATH = PROCESSED_DIR / "pune_pilot_selected_sites.geojson"
CSV_OUTPUT_PATH = PROCESSED_DIR / "pune_pilot_selected_sites.csv"
SCENARIOS_OUTPUT_PATH = PROCESSED_DIR / "pune_pilot_budget_scenarios.json"


def main() -> None:
    artifacts = export_pune_optimisation_artifacts(
        {
            "budget_inr": 25_000_000.0,
            "max_travel_minutes": 15.0,
            "avg_speed_kmph": 25.0,
        }
    )
    scenarios = execute_pune_budget_scenarios()

    PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    JSON_OUTPUT_PATH.write_text(
        json.dumps(artifacts["result"], indent=2) + "\n",
        encoding="utf-8",
    )
    GEOJSON_OUTPUT_PATH.write_text(
        json.dumps(artifacts["geojson"], indent=2) + "\n",
        encoding="utf-8",
    )
    CSV_OUTPUT_PATH.write_text(artifacts["csv"], encoding="utf-8")
    SCENARIOS_OUTPUT_PATH.write_text(
        json.dumps(scenarios, indent=2) + "\n",
        encoding="utf-8",
    )

    result = artifacts["result"]
    print(f"Solver Status     : {result['solver_status']}")
    print(f"Budget (INR)      : {result['budget_inr']:,.0f}")
    print(f"Total Cost (INR)  : {result['total_cost_inr']:,.0f}")
    print(f"Coverage (%)      : {result['coverage_percentage']:.2f}%")
    print(f"Selected Hubs     : {', '.join(result['selected_candidate_ids'])}")
    print(f"GeoJSON Features  : {len(artifacts['geojson']['features'])}")
    print(f"Budget Scenarios  : {len(scenarios)} runs exported")


if __name__ == "__main__":
    main()
