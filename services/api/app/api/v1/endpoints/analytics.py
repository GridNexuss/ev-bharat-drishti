from typing import Annotated
from uuid import UUID

from app.core.config import settings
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
from app.services.analytics_input_provider import (
    CANONICAL_ZONE_IDS,
    AnalyticsInputProvider,
    AnalyticsInputProviderError,
    AnalyticsInputSelectionError,
    AnalyticsInputSnapshot,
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
    """Return the production adapter while keeping the dependency overrideable."""

    from app.services.analytics_engine_adapter import production_analytics_engine

    return production_analytics_engine


def get_analytics_persister() -> AnalyticsPersister:
    """Return the existing atomic persistence function; overrideable in tests."""

    return save_analytics_run


def get_analytics_run_configuration() -> AnalyticsRunConfiguration:
    """Return external scenario overrides; request inputs resolve separately."""

    return AnalyticsRunConfiguration()


def get_analytics_input_provider() -> AnalyticsInputProvider:
    """Return the configured canonical dataset provider; overrideable in tests."""

    return AnalyticsInputProvider(settings)


def _resolve_request_configuration(
    request: AnalyticsRunRequest,
    configuration: AnalyticsRunConfiguration,
    input_provider: AnalyticsInputProvider,
    engine: Engine,
    effective_policy: bool,
) -> AnalyticsRunConfiguration:
    # Always resolve a fresh canonical snapshot so injected configuration cannot
    # bypass request policy or zone-selection checks.
    snapshot = input_provider.resolve_request_snapshot(
        include_synthetic_inputs=effective_policy,
        zone_codes=request.zone_codes,
        engine=engine,
    )
    dataset_scenario = snapshot.dataset.scenario_assumptions
    configured_scenario = configuration.scenario_snapshot
    if dataset_scenario is not None:
        if configured_scenario is not None and dict(configured_scenario) != dict(
            dataset_scenario
        ):
            raise AnalyticsPolicyConflictError(
                "Configured scenario conflicts with the selected dataset assumptions."
            )
        scenario_snapshot = dataset_scenario
    else:
        scenario_snapshot = (
            configured_scenario
            if configured_scenario is not None
            else {
                "availability": "unavailable",
                "data_status": "missing",
                "unavailable_inputs": ["scenario_assumptions"],
                "reason": "Real-mode scenario assumptions are not configured.",
            }
        )
    if scenario_snapshot is None:
        raise AnalyticsPolicyUnresolvedError(
            "Scenario parameters are unavailable for the selected analytical inputs."
        )
    if not scenario_snapshot:
        raise AnalyticsPolicyUnresolvedError(
            "Scenario configuration must be explicitly resolved."
        )

    if configuration.input_snapshot is not None:
        supplied = configuration.input_snapshot
        if not isinstance(supplied, AnalyticsInputSnapshot):
            raise AnalyticsPolicyConflictError(
                "Configured input snapshot is not a validated provider snapshot."
            )
        requested_zones = AnalyticsInputProvider._selected_zone_codes(
            request.zone_codes
        )
        if (
            supplied.include_synthetic_inputs is not effective_policy
            or supplied.selected_zone_codes != requested_zones
            or supplied.dataset.dataset_kind != snapshot.dataset.dataset_kind
            or set(supplied.dataset.zone_inputs) != set(CANONICAL_ZONE_IDS)
        ):
            raise AnalyticsPolicyConflictError(
                "Configured input snapshot conflicts with the resolved request."
            )

    source_ids = sorted(
        {
            str(station["source_id"])
            for station in snapshot.station_inputs
            if station.get("source_id") is not None
        }
    )
    source_names = sorted(
        {
            str(station["source_name"])
            for station in snapshot.station_inputs
            if station.get("source_name") is not None
        }
    )
    input_provenance = {
        "input_dataset": {
            "dataset_kind": snapshot.dataset.dataset_kind,
            "data_status": snapshot.dataset.data_status,
            "source_provenance": snapshot.dataset.source_provenance,
            "planning_boundary_provenance": (
                snapshot.dataset.planning_boundary_provenance
            ),
        },
        "station_inputs": {
            "source_ids": source_ids,
            "source_names": source_names,
            "candidate_record_ids": [
                station.get("source_record_id")
                for station in snapshot.candidate_station_inputs
            ],
            "record_ids": [
                station.get("source_record_id") for station in snapshot.station_inputs
            ],
            "candidate_count": len(snapshot.candidate_station_inputs),
            "eligible_count": len(snapshot.station_inputs),
            "excluded": list(snapshot.excluded_station_inputs),
        },
        "selection": {
            "zone_codes": list(snapshot.selected_zone_codes),
            "include_synthetic_inputs": effective_policy,
        },
        "analytical_scope_zone_codes": sorted(snapshot.dataset.zone_inputs),
    }
    provenance = (
        {"configuration_provenance": dict(configuration.provenance_snapshot),
         "validated_input_provenance": input_provenance}
        if configuration.provenance_snapshot is not None
        else input_provenance
    )
    return AnalyticsRunConfiguration(
        scenario_snapshot=scenario_snapshot,
        provenance_snapshot=provenance,
        include_synthetic_inputs=effective_policy,
        input_snapshot=snapshot,
    )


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
    input_provider: Annotated[
        AnalyticsInputProvider, Depends(get_analytics_input_provider)
    ],
    database_engine: Annotated[Engine, Depends(get_database_engine)],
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
        configuration = _resolve_request_configuration(
            request,
            configuration,
            input_provider,
            database_engine,
            effective_policy,
        )
        run_request = request
        if request.zone_codes is not None:
            input_snapshot = configuration.input_snapshot
            if not isinstance(input_snapshot, AnalyticsInputSnapshot):
                raise AnalyticsPolicyUnresolvedError(
                    "Validated request input snapshot is unavailable."
                )
            run_request = request.model_copy(
                update={"zone_codes": list(input_snapshot.selected_zone_codes)}
            )
        result = orchestrator.run(
            run_request,
            scenario_snapshot=configuration.scenario_snapshot,
            provenance_snapshot=configuration.provenance_snapshot,
            include_synthetic=effective_policy,
            input_snapshot=configuration.input_snapshot,
        )
    except (InvalidAnalyticsZonesError, AnalyticsInputSelectionError) as exc:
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
    except AnalyticsInputProviderError as exc:
        raise HTTPException(
            status_code=503,
            detail="Configured analytics inputs are unavailable or invalid.",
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
