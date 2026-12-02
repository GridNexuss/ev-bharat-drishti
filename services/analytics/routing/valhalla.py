"""Valhalla road-network routing client and travel-time coverage matrix builder."""

import json
import os
import urllib.error
import urllib.request
from typing import Any

from pydantic import BaseModel, Field

from services.analytics.optimisation.schemas import CandidateSite, ZoneWeight
from services.analytics.routing.coverage import ZoneCentroid, build_coverage_matrix

DEFAULT_VALHALLA_URL = os.getenv("VALHALLA_URL", "http://localhost:8002")


class ValhallaMatrixResponse(BaseModel):
    """Parsed travel-time (minutes) and road-distance (km) matrices from Valhalla."""

    durations_minutes: list[list[float | None]]
    distances_km: list[list[float | None]]
    routing_method: str = Field(default="valhalla_road_network")


def check_valhalla_health(
    base_url: str = DEFAULT_VALHALLA_URL,
    timeout_seconds: float = 2.0,
) -> bool:
    """Return True if a Valhalla routing instance responds on /status."""
    status_url = f"{base_url.rstrip('/')}/status"
    try:
        with urllib.request.urlopen(status_url, timeout=timeout_seconds) as resp:
            return resp.status == 200
    except (urllib.error.URLError, TimeoutError, ValueError):
        return False


def fetch_valhalla_time_distance_matrix(
    sources: list[tuple[float, float]],
    targets: list[tuple[float, float]],
    base_url: str = DEFAULT_VALHALLA_URL,
    costing: str = "auto",
    timeout_seconds: float = 10.0,
) -> ValhallaMatrixResponse:
    """Query Valhalla /sources_to_targets for road travel time and distance."""
    if not sources or not targets:
        raise ValueError("Sources and targets must not be empty.")

    payload: dict[str, Any] = {
        "sources": [{"lat": lat, "lon": lon} for lat, lon in sources],
        "targets": [{"lat": lat, "lon": lon} for lat, lon in targets],
        "costing": costing,
        "units": "kilometers",
    }
    endpoint = f"{base_url.rstrip('/')}/sources_to_targets"
    req = urllib.request.Request(
        endpoint,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    with urllib.request.urlopen(req, timeout=timeout_seconds) as resp:
        body = json.loads(resp.read().decode("utf-8"))

    raw_matrix = body.get("sources_to_targets")
    if not isinstance(raw_matrix, list) or len(raw_matrix) != len(sources):
        raise ValueError("Unexpected Valhalla sources_to_targets response shape.")

    durations_min: list[list[float | None]] = []
    distances_km: list[list[float | None]] = []

    for row in raw_matrix:
        dur_row: list[float | None] = []
        dist_row: list[float | None] = []
        for cell in row:
            time_sec = cell.get("time")
            dist_val = cell.get("distance")
            dur_row.append((float(time_sec) / 60.0) if time_sec is not None else None)
            dist_row.append(float(dist_val) if dist_val is not None else None)
        durations_min.append(dur_row)
        distances_km.append(dist_row)

    return ValhallaMatrixResponse(
        durations_minutes=durations_min,
        distances_km=distances_km,
        routing_method="valhalla_road_network",
    )


def build_coverage_matrix_with_routing(
    zones: list[ZoneWeight],
    zone_centroids: list[ZoneCentroid],
    candidates: list[CandidateSite],
    max_travel_minutes: float = 15.0,
    avg_speed_kmph: float = 25.0,
    circuity_factor: float = 1.3,
    valhalla_url: str | None = DEFAULT_VALHALLA_URL,
    allow_haversine_fallback: bool = True,
) -> tuple[list[list[int]], str]:
    """Build binary coverage matrix using Valhalla road network when available."""
    if not zones or not candidates:
        raise ValueError("Zones and candidates lists must not be empty.")
    if max_travel_minutes <= 0:
        raise ValueError("max_travel_minutes must be strictly positive.")

    centroid_by_zone = {zc.zone_id: zc for zc in zone_centroids}
    missing = [z.zone_id for z in zones if z.zone_id not in centroid_by_zone]
    if missing:
        raise ValueError(f"Missing centroid coordinates for zone_ids: {missing}")

    if valhalla_url:
        try:
            sources = [
                (centroid_by_zone[z.zone_id].latitude, centroid_by_zone[z.zone_id].longitude)
                for z in zones
            ]
            targets = [(c.latitude, c.longitude) for c in candidates]
            valhalla_res = fetch_valhalla_time_distance_matrix(
                sources=sources,
                targets=targets,
                base_url=valhalla_url,
            )
            matrix = [
                [
                    1 if (t_min is not None and t_min <= max_travel_minutes) else 0
                    for t_min in row
                ]
                for row in valhalla_res.durations_minutes
            ]
            return matrix, valhalla_res.routing_method
        except (urllib.error.URLError, TimeoutError, ValueError, OSError):
            if not allow_haversine_fallback:
                raise

    fallback_matrix = build_coverage_matrix(
        zones=zones,
        zone_centroids=zone_centroids,
        candidates=candidates,
        max_travel_minutes=max_travel_minutes,
        avg_speed_kmph=avg_speed_kmph,
        circuity_factor=circuity_factor,
    )
    return fallback_matrix, "haversine_circuity_estimate"
