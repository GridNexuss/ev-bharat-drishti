from typing import Annotated

from app.database.session import get_database_engine
from app.schemas.optimisation import OptimisationResponse
from app.services.analytics_mclp import (
    AnalyticsOptimisationInputError,
    AnalyticsRunNotFoundError,
    InvalidPersistedAnalyticsRunError,
    OptimisationConfigurationError,
    optimise_from_analytics_run,
)
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import Engine

from services.analytics.optimisation.pipeline import load_pune_pilot_inputs
from services.analytics.service import (
    PuneOptimisationRequest,
    execute_pune_optimisation_with_routing,
)

router = APIRouter(prefix="/optimisation", tags=["Optimisation"])


@router.post("/run", response_model=OptimisationResponse)
def run_optimisation(
    payload: PuneOptimisationRequest,
    engine: Annotated[Engine, Depends(get_database_engine)],
) -> OptimisationResponse:
    """Run MCLP using an existing analytics snapshot or the demo-only legacy flow."""
    try:
        mode = "illustrative_demo" if payload.include_synthetic else "real_data"
        if payload.analytics_run_id is not None:
            integrated = optimise_from_analytics_run(
                engine,
                analytics_run_id=payload.analytics_run_id,
                input_mode=mode,
                budget_inr=payload.budget_inr,
                max_travel_minutes=payload.max_travel_minutes,
                avg_speed_kmph=payload.avg_speed_kmph,
            )
            result_data = integrated.result.model_dump()
            result_data["budget_inr"] = payload.budget_inr
            return OptimisationResponse(
                **result_data,
                routing_method=integrated.routing_method,
                max_travel_minutes=payload.max_travel_minutes,
                avg_speed_kmph=payload.avg_speed_kmph,
                analytics_run_id=integrated.analytics_run_id,
                analytics_engine_model_version=integrated.analytics_engine_model_version,
                gai_model_version=integrated.gai_model_version,
                input_mode=integrated.input_mode,
                candidate_dataset_version=integrated.candidate_dataset_version,
                candidate_dataset_data_status=integrated.candidate_dataset_data_status,
                candidate_dataset_is_synthetic=integrated.candidate_dataset_is_synthetic,
                candidate_pilot_geography=integrated.candidate_pilot_geography,
                candidate_crs=integrated.candidate_crs,
                geography_source_ids=list(integrated.geography_source_ids),
                geography_source_names=list(integrated.geography_source_names),
                geography_data_status=integrated.geography_data_status,
                geography_is_synthetic=integrated.geography_is_synthetic,
            )
        if not payload.include_synthetic:
            raise AnalyticsOptimisationInputError(
                "Real-data optimization requires analytics_run_id and validated real candidate "
                "and planning-geography datasets."
            )

        # Preserve the existing standalone demo workflow. It has no analytics run
        # provenance and is available only under the explicit demo opt-in.
        result, routing_method = execute_pune_optimisation_with_routing(payload)
        collection, _, _ = load_pune_pilot_inputs()
        result_data = result.model_dump()
        result_data["budget_inr"] = payload.budget_inr
        return OptimisationResponse(
            **result_data,
            routing_method=routing_method,
            max_travel_minutes=payload.max_travel_minutes,
            avg_speed_kmph=payload.avg_speed_kmph,
            input_mode=mode,
            candidate_dataset_version=collection.dataset_version,
            candidate_dataset_data_status=collection.data_status,
            candidate_dataset_is_synthetic=collection.is_synthetic,
            candidate_pilot_geography=collection.pilot_geography,
            candidate_crs=collection.crs,
            geography_source_names=["GridNexus Pilot Zone Fixture (WGS84)"],
            geography_data_status="synthetic_pilot_boundary",
            geography_is_synthetic=True,
        )
    except AnalyticsOptimisationInputError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except AnalyticsRunNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Analytics run was not found.") from exc
    except InvalidPersistedAnalyticsRunError as exc:
        raise HTTPException(
            status_code=500, detail="Stored analytics data failed validation."
        ) from exc
    except OptimisationConfigurationError as exc:
        raise HTTPException(
            status_code=503, detail="Optimization data or configuration is unavailable."
        ) from exc
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=503,
            detail="Optimisation input datasets are unavailable.",
        ) from exc
