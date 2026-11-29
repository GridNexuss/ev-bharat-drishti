"""Deterministic spatial distance and travel-time coverage matrix builder."""

from math import atan2, cos, radians, sin, sqrt

from pydantic import BaseModel, Field

from services.analytics.optimisation.schemas import CandidateSite, ZoneWeight

EARTH_RADIUS_KM = 6371.0


class ZoneCentroid(BaseModel):
    """WGS84 centroid coordinates for a Pune pilot demand zone."""

    zone_id: str
    latitude: float = Field(
        ..., ge=17.5, le=19.5, description="WGS84 latitude within Pune region"
    )
    longitude: float = Field(
        ..., ge=73.0, le=75.2, description="WGS84 longitude within Pune region"
    )


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Compute great-circle distance in kilometers between two WGS84 coordinates."""
    dlat = radians(lat2 - lat1)
    dlon = radians(lon2 - lon1)
    a = (
        sin(dlat / 2.0) ** 2
        + cos(radians(lat1)) * cos(radians(lat2)) * sin(dlon / 2.0) ** 2
    )
    c = 2.0 * atan2(sqrt(a), sqrt(1.0 - a))
    return EARTH_RADIUS_KM * c


def estimate_travel_minutes(
    distance_km: float,
    avg_speed_kmph: float = 25.0,
    circuity_factor: float = 1.3,
) -> float:
    """Estimate urban road travel time (minutes) from straight-line Haversine distance."""
    if distance_km < 0:
        raise ValueError("Distance must be non-negative.")
    if avg_speed_kmph <= 0 or circuity_factor < 1.0:
        raise ValueError("Average speed must be > 0 and circuity_factor >= 1.0.")
    road_km = distance_km * circuity_factor
    return (road_km / avg_speed_kmph) * 60.0


def build_coverage_matrix(
    zones: list[ZoneWeight],
    zone_centroids: list[ZoneCentroid],
    candidates: list[CandidateSite],
    max_travel_minutes: float = 15.0,
    avg_speed_kmph: float = 25.0,
    circuity_factor: float = 1.3,
) -> list[list[int]]:
    """Build binary coverage matrix A of shape (num_zones, num_candidates).

    A[i][j] = 1 if candidate j can reach zone i within max_travel_minutes, else 0.
    """
    if not zones or not candidates:
        raise ValueError("Zones and candidates lists must not be empty.")
    if max_travel_minutes <= 0:
        raise ValueError("max_travel_minutes must be strictly positive.")

    centroid_by_zone = {zc.zone_id: zc for zc in zone_centroids}
    missing = [z.zone_id for z in zones if z.zone_id not in centroid_by_zone]
    if missing:
        raise ValueError(f"Missing centroid coordinates for zone_ids: {missing}")

    matrix: list[list[int]] = []
    for zone in zones:
        zc = centroid_by_zone[zone.zone_id]
        row: list[int] = []
        for cand in candidates:
            dist_km = haversine_km(
                zc.latitude, zc.longitude, cand.latitude, cand.longitude
            )
            travel_min = estimate_travel_minutes(
                dist_km,
                avg_speed_kmph=avg_speed_kmph,
                circuity_factor=circuity_factor,
            )
            row.append(1 if travel_min <= max_travel_minutes else 0)
        matrix.append(row)

    return matrix
