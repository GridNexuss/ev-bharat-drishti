from fastapi import APIRouter, HTTPException

from services.analytics.optimisation.schemas import MCLPResult
from services.analytics.service import (
    PuneOptimisationRequest,
    execute_pune_optimisation,
)

router = APIRouter(prefix="/optimisation", tags=["Optimisation"])


@router.post("/run", response_model=MCLPResult)
def run_optimisation(
    payload: PuneOptimisationRequest,
) -> MCLPResult:
    """Run budget-constrained EV charging placement optimisation."""
    try:
        return execute_pune_optimisation(payload)
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=503,
            detail="Optimisation input datasets are unavailable.",
        ) from exc
