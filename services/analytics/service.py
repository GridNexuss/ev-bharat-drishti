"""Dependency-free service interface exposing Pune EV charger optimisation."""

import json
from math import isfinite
from pathlib import Path
from typing import Annotated, Any
from uuid import UUID

from pydantic import BaseModel, BeforeValidator, Field, StrictBool

from services.analytics.optimisation.exports import (
    build_selected_sites_csv,
    build_selected_sites_geojson,
)
from services.analytics.optimisation.pipeline import (
    DEFAULT_CANDIDATES_PATH,
    DEFAULT_ZONES_PATH,
    load_pune_pilot_inputs,
    run_pune_pilot_optimisation,
    run_pune_pilot_optimisation_with_routing,
)
from services.analytics.optimisation.scenarios import evaluate_budget_scenarios
from services.analytics.optimisation.schemas import MCLPResult


def _prepare_numeric_request_value(value: object) -> object:
    if isinstance(value, bool):
        raise ValueError("Boolean values are not valid numeric request parameters.")
    if isinstance(value, float) and not isfinite(value):
        # FastAPI includes invalid input values in its JSON 422 response.
        return repr(value)
    return value


NumericRequestValue = Annotated[float, BeforeValidator(_prepare_numeric_request_value)]


class PuneOptimisationRequest(BaseModel):
    """Validated service request payload for Pune District pilot optimisation."""

    budget_inr: NumericRequestValue = Field(
        ...,
        ge=0,
        allow_inf_nan=False,
        description="Total available capex budget in INR",
    )
    max_travel_minutes: NumericRequestValue = Field(
        default=15.0,
        gt=0,
        le=60.0,
        allow_inf_nan=False,
        description="Maximum acceptable urban travel time threshold in minutes",
    )
    avg_speed_kmph: NumericRequestValue = Field(
        default=25.0,
        gt=0,
        le=80.0,
        allow_inf_nan=False,
        description="Assumed average urban road speed in km/h",
    )
    analytics_run_id: UUID | None = Field(
        default=None,
        description=(
            "Existing persisted analytics run whose validated GAI scores drive optimization."
        ),
    )
    include_synthetic: StrictBool = Field(
        default=False,
        description="False or omitted selects real_data; true selects illustrative_demo.",
    )


class OptimisationExportModeError(ValueError):
    """Export mode is unsupported by the configured optimization assets."""


def execute_pune_optimisation(
    request: PuneOptimisationRequest,
    candidates_path: Path = DEFAULT_CANDIDATES_PATH,
    zones_path: Path = DEFAULT_ZONES_PATH,
) -> MCLPResult:
    """Run Pune pilot optimisation from a validated request object."""
    return run_pune_pilot_optimisation(
        budget_inr=request.budget_inr,
        max_travel_minutes=request.max_travel_minutes,
        avg_speed_kmph=request.avg_speed_kmph,
        candidates_path=candidates_path,
        zones_path=zones_path,
    )


def execute_pune_optimisation_with_routing(
    request: PuneOptimisationRequest,
    candidates_path: Path = DEFAULT_CANDIDATES_PATH,
    zones_path: Path = DEFAULT_ZONES_PATH,
) -> tuple[MCLPResult, str]:
    """Run Pune pilot optimisation and return the routing method used."""
    return run_pune_pilot_optimisation_with_routing(
        budget_inr=request.budget_inr,
        max_travel_minutes=request.max_travel_minutes,
        avg_speed_kmph=request.avg_speed_kmph,
        candidates_path=candidates_path,
        zones_path=zones_path,
    )


def execute_pune_optimisation_dict(payload: dict[str, Any]) -> dict[str, Any]:
    """Accept raw JSON-like dict payload and return serialized JSON-safe dict result."""
    req = PuneOptimisationRequest.model_validate(payload)
    result = execute_pune_optimisation(req)
    return result.model_dump(mode="json")


def export_pune_optimisation_artifacts(
    payload: dict[str, Any],
    candidates_path: Path = DEFAULT_CANDIDATES_PATH,
    zones_path: Path = DEFAULT_ZONES_PATH,
) -> dict[str, Any]:
    """Return JSON result, WGS84 GeoJSON FeatureCollection, and CSV text for a run."""
    req = PuneOptimisationRequest.model_validate(payload)
    if req.analytics_run_id is not None:
        raise OptimisationExportModeError(
            "Analytics-run exports are not supported by this legacy export pipeline."
        )
    if not req.include_synthetic:
        raise OptimisationExportModeError(
            "Real-data exports are unavailable: configure validated real candidate and "
            "geography assets."
        )
    try:
        raw_candidates = json.loads(candidates_path.read_text(encoding="utf-8"))
        raw_zones = json.loads(zones_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise OptimisationExportModeError(
            "Configured demo export assets are invalid or unavailable."
        ) from exc
    if not isinstance(raw_candidates, dict) or raw_candidates.get("crs") != "EPSG:4326":
        raise OptimisationExportModeError(
            "Demo exports require an explicit EPSG:4326 candidate CRS."
        )
    candidate_records = raw_candidates.get("candidates")
    if (
        not isinstance(raw_candidates, dict)
        or not isinstance(candidate_records, list)
        or not candidate_records
        or raw_candidates.get("data_status") != "synthetic_demo"
        or raw_candidates.get("is_synthetic") is not True
        or any(
            not isinstance(item, dict)
            or item.get("data_status") != "synthetic_demo"
            or item.get("is_synthetic") is not True
            for item in candidate_records
        )
    ):
        raise OptimisationExportModeError(
            "Demo exports require explicitly synthetic candidate provenance."
        )
    if not isinstance(raw_zones, dict):
        raise OptimisationExportModeError("Configured demo geography asset is invalid.")
    features = raw_zones.get("features")
    if features is None:
        features = raw_zones.get("zones", [])
        zone_properties = features
    else:
        if not isinstance(features, list):
            raise OptimisationExportModeError("Configured demo geography asset is invalid.")
        if any(not isinstance(feature, dict) for feature in features):
            raise OptimisationExportModeError("Configured demo geography asset is invalid.")
        zone_properties = [feature.get("properties", {}) for feature in features]
    if (
        not isinstance(zone_properties, list)
        or not zone_properties
        or any(
            not isinstance(item, dict)
            or item.get("data_status") not in {"synthetic_pilot_boundary", "synthetic_demo"}
            or item.get("is_synthetic") is not True
            for item in zone_properties
        )
    ):
        raise OptimisationExportModeError(
            "Demo exports require explicitly synthetic geography provenance."
        )
    result, routing_method = run_pune_pilot_optimisation_with_routing(
        budget_inr=req.budget_inr,
        max_travel_minutes=req.max_travel_minutes,
        avg_speed_kmph=req.avg_speed_kmph,
        candidates_path=candidates_path,
        zones_path=zones_path,
    )
    candidate_collection, _, _ = load_pune_pilot_inputs(
        candidates_path=candidates_path,
        zones_path=zones_path,
    )
    return {
        "result": result.model_dump(mode="json"),
        "geojson": build_selected_sites_geojson(
            result,
            candidate_collection.candidates,
            routing_method=routing_method,
            max_travel_minutes=req.max_travel_minutes,
            avg_speed_kmph=req.avg_speed_kmph,
        ),
        "csv": build_selected_sites_csv(
            result,
            candidate_collection.candidates,
            routing_method=routing_method,
            max_travel_minutes=req.max_travel_minutes,
            avg_speed_kmph=req.avg_speed_kmph,
        ),
    }


def execute_pune_budget_scenarios(
    budgets_inr: list[float] | None = None,
    max_travel_minutes: float = 15.0,
    avg_speed_kmph: float = 25.0,
) -> list[dict[str, Any]]:
    """Run multiple capex budget scenarios and return JSON-serializable summaries."""
    scenarios = evaluate_budget_scenarios(
        budgets_inr=budgets_inr,
        max_travel_minutes=max_travel_minutes,
        avg_speed_kmph=avg_speed_kmph,
    )
    return [item.model_dump(mode="json") for item in scenarios]
