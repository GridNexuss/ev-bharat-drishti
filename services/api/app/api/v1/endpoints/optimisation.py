from app.schemas.optimisation import OptimisationResponse
from fastapi import APIRouter, HTTPException

from services.analytics.service import (
    PuneOptimisationRequest,
    execute_pune_optimisation_with_routing,
)

router = APIRouter(prefix="/optimisation", tags=["Optimisation"])


@router.post("/run", response_model=OptimisationResponse)
def run_optimisation(
    payload: PuneOptimisationRequest,
) -> OptimisationResponse:
    """Run budget-constrained EV charging placement optimisation."""
    try:
        result, routing_method = execute_pune_optimisation_with_routing(payload)
        result_data = result.model_dump()
        result_data["budget_inr"] = payload.budget_inr
        return OptimisationResponse(
            **result_data,
            routing_method=routing_method,
            max_travel_minutes=payload.max_travel_minutes,
            avg_speed_kmph=payload.avg_speed_kmph,
        )
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=503,
            detail="Optimisation input datasets are unavailable.",
        ) from exc
