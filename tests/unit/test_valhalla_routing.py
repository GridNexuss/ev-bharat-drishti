"""Unit tests for Valhalla road-network routing client and fallback behavior."""

import io
import json
from unittest.mock import patch
from urllib.error import URLError

import pytest

from services.analytics.optimisation.schemas import CandidateSite, ZoneWeight
from services.analytics.routing.coverage import ZoneCentroid
from services.analytics.routing.valhalla import build_coverage_matrix_with_routing


class _DummyHTTPResponse(io.BytesIO):
    def __init__(self, payload: dict, status: int = 200) -> None:
        super().__init__(json.dumps(payload).encode("utf-8"))
        self.status = status

    def __enter__(self) -> "_DummyHTTPResponse":
        return self

    def __exit__(self, *args: object) -> None:
        self.close()


def _sample_inputs() -> tuple[list[ZoneWeight], list[ZoneCentroid], list[CandidateSite]]:
    zones = [ZoneWeight(zone_id="ZONE_01", zone_name="Swargate", priority_weight=100.0)]
    centroids = [ZoneCentroid(zone_id="ZONE_01", latitude=18.5018, longitude=73.8636)]
    candidates = [
        CandidateSite(
            candidate_id="CAND_001",
            candidate_name="Swargate Hub",
            zone_id="ZONE_01",
            site_type="bus_depot",
            latitude=18.5025,
            longitude=73.8640,
            capex_inr=6_500_000.0,
            capacity_kw=240.0,
            charger_count=4,
            cost_basis="assumption_pm_edrive_fast_hub_benchmark",
        )
    ]
    return zones, centroids, candidates


def test_build_coverage_matrix_uses_valhalla_when_available() -> None:
    zones, centroids, candidates = _sample_inputs()
    mock_payload = {
        "sources_to_targets": [[{"time": 480, "distance": 3.2}]]  # 8 minutes
    }

    with patch(
        "urllib.request.urlopen",
        return_value=_DummyHTTPResponse(mock_payload),
    ):
        matrix, method = build_coverage_matrix_with_routing(
            zones=zones,
            zone_centroids=centroids,
            candidates=candidates,
            max_travel_minutes=15.0,
            valhalla_url="http://localhost:8002",
        )

    assert method == "valhalla_road_network"
    assert matrix == [[1]]


def test_build_coverage_matrix_falls_back_when_valhalla_offline() -> None:
    zones, centroids, candidates = _sample_inputs()
    with patch(
        "services.analytics.routing.valhalla.fetch_valhalla_time_distance_matrix",
        side_effect=URLError("Valhalla unavailable"),
    ):
        matrix, method = build_coverage_matrix_with_routing(
            zones=zones,
            zone_centroids=centroids,
            candidates=candidates,
            max_travel_minutes=15.0,
            valhalla_url="http://valhalla.test",
            allow_haversine_fallback=True,
        )
    assert method == "haversine_circuity_estimate"
    assert matrix == [[1]]


def test_build_coverage_matrix_raises_when_fallback_disabled() -> None:
    zones, centroids, candidates = _sample_inputs()
    with (
        patch(
            "services.analytics.routing.valhalla.fetch_valhalla_time_distance_matrix",
            side_effect=URLError("Valhalla unavailable"),
        ),
        pytest.raises(URLError),
    ):
        build_coverage_matrix_with_routing(
            zones=zones,
            zone_centroids=centroids,
            candidates=candidates,
            valhalla_url="http://valhalla.test",
            allow_haversine_fallback=False,
        )
