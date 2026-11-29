"""Unit tests for spatial routing coverage matrix and end-to-end MCLP integration."""

import pytest

from services.analytics.optimisation.mclp import solve_mclp
from services.analytics.optimisation.schemas import CandidateSite, ZoneWeight
from services.analytics.routing.coverage import (
    ZoneCentroid,
    build_coverage_matrix,
    estimate_travel_minutes,
    haversine_km,
)


def _sample_pune_data() -> tuple[
    list[ZoneWeight], list[ZoneCentroid], list[CandidateSite]
]:
    zones = [
        ZoneWeight(
            zone_id="ZONE_HINJEWADI",
            zone_name="Hinjewadi IT Park",
            priority_weight=95.0,
        ),
        ZoneWeight(zone_id="ZONE_KOTHRUD", zone_name="Kothrud", priority_weight=80.0),
        ZoneWeight(zone_id="ZONE_HADAPSAR", zone_name="Hadapsar", priority_weight=85.0),
    ]
    centroids = [
        ZoneCentroid(zone_id="ZONE_HINJEWADI", latitude=18.5913, longitude=73.7389),
        ZoneCentroid(zone_id="ZONE_KOTHRUD", latitude=18.5074, longitude=73.8077),
        ZoneCentroid(zone_id="ZONE_HADAPSAR", latitude=18.5089, longitude=73.9259),
    ]
    candidates = [
        CandidateSite(
            candidate_id="CAND_WAKAD",
            candidate_name="Wakad Hub",
            zone_id="ZONE_HINJEWADI",
            site_type="it_park",
            latitude=18.5987,
            longitude=73.7688,
            capex_inr=1500000.0,
            capacity_kw=120.0,
            charger_count=4,
            cost_basis="assumption_pm_edrive_benchmark",
        ),
        CandidateSite(
            candidate_id="CAND_MAGARPATTA",
            candidate_name="Magarpatta Hub",
            zone_id="ZONE_HADAPSAR",
            site_type="mall_commercial",
            latitude=18.5158,
            longitude=73.9272,
            capex_inr=1500000.0,
            capacity_kw=120.0,
            charger_count=4,
            cost_basis="assumption_pm_edrive_benchmark",
        ),
    ]
    return zones, centroids, candidates


def test_haversine_and_travel_time() -> None:
    dist = haversine_km(18.5913, 73.7389, 18.5987, 73.7688)
    assert 2.5 < dist < 4.0
    minutes = estimate_travel_minutes(dist, avg_speed_kmph=25.0, circuity_factor=1.3)
    assert 8.0 < minutes < 15.0


def test_build_coverage_matrix_and_mclp_integration() -> None:
    zones, centroids, candidates = _sample_pune_data()
    matrix = build_coverage_matrix(
        zones, centroids, candidates, max_travel_minutes=15.0
    )

    # Wakad covers Hinjewadi (row 0, col 0), Magarpatta covers Hadapsar (row 2, col 1),
    # Kothrud (row 1) is >15 min away from both.
    assert matrix == [
        [1, 0],
        [0, 0],
        [0, 1],
    ]

    result = solve_mclp(zones, candidates, matrix, budget_inr=3000000.0)
    assert result.solver_status == "optimal"
    assert set(result.selected_candidate_ids) == {"CAND_WAKAD", "CAND_MAGARPATTA"}
    assert set(result.covered_zone_ids) == {"ZONE_HINJEWADI", "ZONE_HADAPSAR"}


def test_missing_zone_centroid_raises() -> None:
    zones, centroids, candidates = _sample_pune_data()
    with pytest.raises(ValueError, match="Missing centroid coordinates"):
        build_coverage_matrix(zones, centroids[:2], candidates)
