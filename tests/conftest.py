"""Shared test fixtures for isolating external services."""

import pytest

from services.analytics.optimisation import pipeline
from services.analytics.optimisation.schemas import CandidateSite, ZoneWeight
from services.analytics.routing.coverage import ZoneCentroid, build_coverage_matrix


@pytest.fixture(autouse=True)
def deterministic_optimisation_routing(monkeypatch):
    """Keep normal optimisation tests independent of a running Valhalla service."""

    def build_haversine_coverage(
        zones: list[ZoneWeight],
        zone_centroids: list[ZoneCentroid],
        candidates: list[CandidateSite],
        max_travel_minutes: float = 15.0,
        avg_speed_kmph: float = 25.0,
        circuity_factor: float = 1.3,
        valhalla_url: str | None = None,
        allow_haversine_fallback: bool = True,
    ) -> tuple[list[list[int]], str]:
        del valhalla_url, allow_haversine_fallback
        matrix = build_coverage_matrix(
            zones=zones,
            zone_centroids=zone_centroids,
            candidates=candidates,
            max_travel_minutes=max_travel_minutes,
            avg_speed_kmph=avg_speed_kmph,
            circuity_factor=circuity_factor,
        )
        return matrix, "haversine_circuity_estimate"

    monkeypatch.setattr(
        pipeline,
        "build_coverage_matrix_with_routing",
        build_haversine_coverage,
    )
