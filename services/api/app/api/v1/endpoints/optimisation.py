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
        return OptimisationResponse(
            **result.model_dump(),
            routing_method=routing_method,
        )
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=503,
            detail="Optimisation input datasets are unavailable.",
        ) from exc
