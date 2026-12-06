"""End-to-end Pune pilot optimisation pipeline combining spatial routing and MCLP."""

import json
from pathlib import Path

from pydantic import ValidationError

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


class OptimisationDatasetError(Exception):
    """Raised when a required optimisation dataset is unavailable or invalid."""


def _read_dataset(path: Path) -> object:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise OptimisationDatasetError("Required optimisation dataset is unavailable.") from exc


def load_pune_pilot_inputs(
    candidates_path: Path = DEFAULT_CANDIDATES_PATH,
    zones_path: Path = DEFAULT_ZONES_PATH,
) -> tuple[CandidateSiteCollection, list[ZoneWeight], list[ZoneCentroid]]:
    """Load and validate Pune pilot candidate sites, zone weights, and zone centroids."""
    try:
        candidate_collection = CandidateSiteCollection.model_validate(
            _read_dataset(candidates_path)
        )
    except ValidationError as exc:
        raise OptimisationDatasetError(
            "Required optimisation dataset is invalid."
        ) from exc

    raw_zones = _read_dataset(zones_path)
    if not isinstance(raw_zones, dict) or not isinstance(raw_zones.get("zones"), list):
        raise OptimisationDatasetError("Required optimisation zone dataset is invalid.")

    raw_zone_records = raw_zones["zones"]
    if not raw_zone_records or any(not isinstance(zone, dict) for zone in raw_zone_records):
        raise OptimisationDatasetError("Required optimisation zone dataset is invalid.")

    try:
        zone_weights = [
            ZoneWeight(
                zone_id=zone.get("zone_id"),
                zone_name=zone.get("zone_name"),
                priority_weight=zone.get("priority_weight"),
            )
            for zone in raw_zone_records
        ]
        zone_centroids = [
            ZoneCentroid(
                zone_id=zone.get("zone_id"),
                latitude=zone.get("latitude"),
                longitude=zone.get("longitude"),
            )
            for zone in raw_zone_records
        ]
    except ValidationError as exc:
        raise OptimisationDatasetError(
            "Required optimisation zone dataset is invalid."
        ) from exc

    if not candidate_collection.candidates:
        raise OptimisationDatasetError("Required optimisation candidate dataset is invalid.")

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
