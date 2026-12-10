from typing import Annotated
from uuid import UUID

from app.database.analytics_runs import (
    get_analytics_run,
    get_analytics_zone_metrics,
    save_analytics_run,
)
from app.database.session import get_database_engine, get_db
from app.schemas.analytics import (
    AnalyticsRunRequest,
    AnalyticsRunResponse,
    PaginatedZoneAnalyticsMetricsResponse,
    StoredAnalyticsRunResponse,
)
from app.services.analytics_orchestration import (
    AnalyticsEngine,
    AnalyticsEngineExecutionError,
    AnalyticsEngineUnavailableError,
    AnalyticsOrchestrator,
    AnalyticsPersistenceFailureError,
    AnalyticsPersister,
    AnalyticsPolicyConflictError,
    AnalyticsPolicyUnresolvedError,
    AnalyticsRunConfiguration,
    AnalyticsSnapshotUnresolvedError,
    InvalidAnalyticsEngineOutputError,
    InvalidAnalyticsZonesError,
)
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import Engine
from sqlalchemy.orm import Session

router = APIRouter(tags=["Analytics"])


def get_analytics_engine() -> AnalyticsEngine | None:
    """Production engine registration remains unavailable pending integration."""

    return None


def get_analytics_persister() -> AnalyticsPersister:
    """Return the existing atomic persistence function; overrideable in tests."""

    return save_analytics_run


def get_analytics_run_configuration() -> AnalyticsRunConfiguration:
    """Return unresolved configuration until scenario and provenance providers exist."""

    return AnalyticsRunConfiguration()


def get_analytics_orchestrator(
    db: Annotated[Session, Depends(get_db)],
    engine: Annotated[AnalyticsEngine | None, Depends(get_analytics_engine)],
    persister: Annotated[AnalyticsPersister, Depends(get_analytics_persister)],
) -> AnalyticsOrchestrator:
    """Build the workflow from overridable database, engine, and persistence dependencies."""

    return AnalyticsOrchestrator(
        db,
        engine,
        persister=persister,
        require_engine_envelope=True,
    )


@router.post(
    "/analytics/runs",
    response_model=AnalyticsRunResponse,
    status_code=201,
)
def create_analytics_run(
    request: AnalyticsRunRequest,
    response: Response,
    orchestrator: Annotated[
        AnalyticsOrchestrator, Depends(get_analytics_orchestrator)
    ],
    configuration: Annotated[
        AnalyticsRunConfiguration, Depends(get_analytics_run_configuration)
    ],
) -> AnalyticsRunResponse:
    """Create a persisted analytics snapshot only when all dependencies resolve."""

    try:
        configured_policy = configuration.include_synthetic_inputs
        if configured_policy is not None and type(configured_policy) is not bool:
            raise AnalyticsPolicyUnresolvedError(
                "Configured synthetic policy must be a boolean."
            )
        requested_policy = request.include_synthetic
        effective_policy = requested_policy if requested_policy is not None else False
        if (
            configured_policy is not None
            and configured_policy != effective_policy
        ):
            raise AnalyticsPolicyConflictError(
                "Request and resolved synthetic inclusion policy disagree."
            )
        result = orchestrator.run(
            request,
            scenario_snapshot=configuration.scenario_snapshot,
            provenance_snapshot=configuration.provenance_snapshot,
            include_synthetic=effective_policy,
        )
    except InvalidAnalyticsZonesError as exc:
        raise HTTPException(status_code=422, detail="Invalid requested zones.") from exc
    except AnalyticsPolicyConflictError as exc:
        raise HTTPException(
            status_code=422,
            detail="Request conflicts with the resolved analytics policy.",
        ) from exc
    except (
        AnalyticsEngineUnavailableError,
        AnalyticsPolicyUnresolvedError,
        AnalyticsSnapshotUnresolvedError,
    ) as exc:
        raise HTTPException(
            status_code=503,
            detail="Analytics engine or required configuration is unavailable.",
        ) from exc
    except (
        AnalyticsEngineExecutionError,
        InvalidAnalyticsEngineOutputError,
        AnalyticsPersistenceFailureError,
    ) as exc:
        raise HTTPException(
            status_code=500,
            detail="Analytics run could not be completed.",
        ) from exc

    response.headers["Location"] = f"/api/v1/analytics/runs/{result.run_id}"
    return result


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
