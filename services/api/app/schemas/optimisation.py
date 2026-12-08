"""API response schemas for optimisation endpoints."""

from typing import Literal

from pydantic import Field

from services.analytics.optimisation.schemas import MCLPResult


class OptimisationResponse(MCLPResult):
    """MCLP result with effective scenario parameters and routing provenance."""

    routing_method: Literal[
        "valhalla_road_network",
        "haversine_circuity_estimate",
    ] = Field(
        description="Routing method used to calculate zone-to-candidate coverage."
    )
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
