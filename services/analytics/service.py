"""Dependency-free service interface exposing Pune EV charger optimisation."""

from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field

from services.analytics.optimisation.pipeline import (
    DEFAULT_CANDIDATES_PATH,
    DEFAULT_ZONES_PATH,
    run_pune_pilot_optimisation,
)
from services.analytics.optimisation.schemas import MCLPResult


class PuneOptimisationRequest(BaseModel):
    """Validated service request payload for Pune District pilot optimisation."""

    budget_inr: float = Field(
        ..., ge=0, description="Total available capex budget in INR"
    )
    max_travel_minutes: float = Field(
        default=15.0,
        gt=0,
        le=60.0,
        description="Maximum acceptable urban travel time threshold in minutes",
    )
    avg_speed_kmph: float = Field(
        default=25.0,
        gt=0,
        le=80.0,
        description="Assumed average urban road speed in km/h",
    )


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


def execute_pune_optimisation_dict(payload: dict[str, Any]) -> dict[str, Any]:
    """Accept raw JSON-like dict payload and return serialized JSON-safe dict result."""
    req = PuneOptimisationRequest.model_validate(payload)
    result = execute_pune_optimisation(req)
    return result.model_dump(mode="json")
