"""End-to-end Pune pilot optimisation pipeline combining spatial routing and MCLP."""

import json
from pathlib import Path

from services.analytics.optimisation.mclp import solve_mclp
from services.analytics.optimisation.schemas import (
    CandidateSiteCollection,
    MCLPResult,
    ZoneWeight,
)
from services.analytics.routing.coverage import ZoneCentroid
from services.analytics.routing.valhalla import (
    DEFAULT_VALHALLA_URL,
    build_coverage_matrix_with_routing,
)

DEFAULT_CANDIDATES_PATH = Path("data/candidates/pune_candidate_sites_sample.json")
DEFAULT_ZONES_PATH = Path("data/sample/pune_demand_zones_sample.json")


def load_pune_pilot_inputs(
    candidates_path: Path = DEFAULT_CANDIDATES_PATH,
    zones_path: Path = DEFAULT_ZONES_PATH,
) -> tuple[CandidateSiteCollection, list[ZoneWeight], list[ZoneCentroid]]:
    """Load and validate Pune pilot candidate sites, zone weights, and zone centroids."""
    raw_candidates = json.loads(candidates_path.read_text(encoding="utf-8"))
    candidate_collection = CandidateSiteCollection.model_validate(raw_candidates)

    raw_zones = json.loads(zones_path.read_text(encoding="utf-8"))
    zone_weights = [
        ZoneWeight(
            zone_id=z["zone_id"],
            zone_name=z["zone_name"],
            priority_weight=z["priority_weight"],
        )
        for z in raw_zones["zones"]
    ]
    zone_centroids = [
        ZoneCentroid(
            zone_id=z["zone_id"],
            latitude=z["latitude"],
            longitude=z["longitude"],
        )
        for z in raw_zones["zones"]
    ]
    return candidate_collection, zone_weights, zone_centroids


def run_pune_pilot_optimisation(
    budget_inr: float,
    max_travel_minutes: float = 15.0,
    avg_speed_kmph: float = 25.0,
    candidates_path: Path = DEFAULT_CANDIDATES_PATH,
    zones_path: Path = DEFAULT_ZONES_PATH,
    valhalla_url: str | None = DEFAULT_VALHALLA_URL,
) -> MCLPResult:
    """Execute full Pune pilot workflow: load data -> build coverage matrix -> solve MCLP."""
    result, _ = run_pune_pilot_optimisation_with_routing(
        budget_inr=budget_inr,
        max_travel_minutes=max_travel_minutes,
        avg_speed_kmph=avg_speed_kmph,
        candidates_path=candidates_path,
        zones_path=zones_path,
        valhalla_url=valhalla_url,
    )
    return result


def run_pune_pilot_optimisation_with_routing(
    budget_inr: float,
    max_travel_minutes: float = 15.0,
    avg_speed_kmph: float = 25.0,
    candidates_path: Path = DEFAULT_CANDIDATES_PATH,
    zones_path: Path = DEFAULT_ZONES_PATH,
    valhalla_url: str | None = DEFAULT_VALHALLA_URL,
) -> tuple[MCLPResult, str]:
    """Run the pilot workflow and retain the routing method used for coverage."""
    candidate_collection, zones, centroids = load_pune_pilot_inputs(
        candidates_path=candidates_path,
        zones_path=zones_path,
    )
    coverage_matrix, routing_method = build_coverage_matrix_with_routing(
        zones=zones,
        zone_centroids=centroids,
        candidates=candidate_collection.candidates,
        max_travel_minutes=max_travel_minutes,
        avg_speed_kmph=avg_speed_kmph,
        valhalla_url=valhalla_url,
        allow_haversine_fallback=True,
    )
    return solve_mclp(
        zones=zones,
        candidates=candidate_collection.candidates,
        coverage_matrix=coverage_matrix,
        budget_inr=budget_inr,
    ), routing_method
