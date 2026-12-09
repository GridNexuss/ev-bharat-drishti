from typing import Annotated
from uuid import UUID

from app.database.analytics_runs import get_analytics_run, get_analytics_zone_metrics
from app.database.session import get_database_engine
from app.schemas.analytics import (
    PaginatedZoneAnalyticsMetricsResponse,
    StoredAnalyticsRunResponse,
)
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import Engine

router = APIRouter(tags=["Analytics"])


@router.get(
    "/analytics/runs/{run_id}",
    response_model=StoredAnalyticsRunResponse,
)
def read_analytics_run(
    run_id: UUID,
    engine: Annotated[Engine, Depends(get_database_engine)],
) -> StoredAnalyticsRunResponse:
    """Return a stored analytics snapshot without recalculating its metrics."""

    stored = get_analytics_run(engine, run_id)
    if stored is None:
        raise HTTPException(status_code=404, detail="Analytics run not found")
    return StoredAnalyticsRunResponse.model_validate(stored)


@router.get(
    "/zones/metrics",
    response_model=PaginatedZoneAnalyticsMetricsResponse,
)
def read_zone_analytics_metrics(
    run_id: Annotated[UUID, Query(...)],
    engine: Annotated[Engine, Depends(get_database_engine)],
    zone_code: Annotated[
        str | None, Query(min_length=1, max_length=64, pattern=r".*\S.*")
    ] = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> PaginatedZoneAnalyticsMetricsResponse:
    """Page stored zone metrics for one immutable analytics run."""

    result = get_analytics_zone_metrics(
        engine,
        run_id,
        limit=limit,
        offset=offset,
        zone_code=zone_code,
    )
    if result is None:
        raise HTTPException(status_code=404, detail="Analytics run not found")
    return result
