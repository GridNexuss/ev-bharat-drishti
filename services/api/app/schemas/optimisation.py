"""API response schemas for optimisation endpoints."""

from typing import Literal
from uuid import UUID

from pydantic import Field

from services.analytics.optimisation.schemas import MCLPResult


class OptimisationResponse(MCLPResult):
    """MCLP result with effective scenario parameters and routing provenance."""

    routing_method: Literal[
        "valhalla_road_network",
        "haversine_circuity_estimate",
    ] = Field(description="Routing method used to calculate zone-to-candidate coverage.")
    max_travel_minutes: float = Field(
        gt=0,
        le=60,
        description="Effective maximum travel-time threshold used for this run.",
    )
    avg_speed_kmph: float = Field(
        gt=0,
        le=80,
        description="Effective average urban speed used by the routing fallback.",
    )
    analytics_run_id: UUID | None = None
    analytics_engine_model_version: str | None = None
    gai_model_version: str | None = None
    input_mode: Literal["real_data", "illustrative_demo"]
    candidate_dataset_version: str
    candidate_dataset_data_status: Literal["observed", "estimated", "synthetic_demo"]
    candidate_dataset_is_synthetic: bool
    candidate_pilot_geography: str
    candidate_crs: str
    geography_source_ids: list[str] = Field(default_factory=list)
    geography_source_names: list[str] = Field(default_factory=list)
    geography_data_status: str
    geography_is_synthetic: bool
