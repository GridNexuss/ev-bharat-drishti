"""Export selected EV charging candidate sites to WGS84 GeoJSON and CSV formats."""

import csv
import io
from typing import Any

from services.analytics.optimisation.schemas import CandidateSite, MCLPResult


def build_selected_sites_geojson(
    result: MCLPResult,
    candidates: list[CandidateSite],
    routing_method: str,
    max_travel_minutes: float = 15.0,
    avg_speed_kmph: float = 25.0,
) -> dict[str, Any]:
    """Build an RFC 7946 WGS84 GeoJSON FeatureCollection for selected candidate sites.

    Coordinates strictly follow [longitude, latitude] order per Section 6 spatial contracts.
    """
    selected_set = set(result.selected_candidate_ids)
    features: list[dict[str, Any]] = []

    for site in candidates:
        if site.candidate_id not in selected_set:
            continue
        features.append(
            {
                "type": "Feature",
                "id": site.candidate_id,
                "geometry": {
                    "type": "Point",
                    "coordinates": [site.longitude, site.latitude],
                },
                "properties": {
                    "candidate_id": site.candidate_id,
                    "candidate_name": site.candidate_name,
                    "zone_id": site.zone_id,
                    "site_type": site.site_type,
                    "latitude": site.latitude,
                    "longitude": site.longitude,
                    "capex_inr": site.capex_inr,
                    "capacity_kw": site.capacity_kw,
                    "charger_count": site.charger_count,
                    "data_status": site.data_status,
                    "cost_basis": site.cost_basis,
                    "grid_feasibility": site.grid_feasibility,
                    "is_selected": True,
                },
            }
        )

    return {
        "type": "FeatureCollection",
        "metadata": {
            "pilot_geography": "Pune District, Maharashtra (10 pilot analysis zones)",
            "crs": "EPSG:4326",
            "solver_status": result.solver_status,
            "budget_inr": result.budget_inr,
            "total_cost_inr": result.total_cost_inr,
            "remaining_budget_inr": result.remaining_budget_inr,
            "coverage_percentage": result.coverage_percentage,
            "covered_zone_ids": result.covered_zone_ids,
            "routing_method": routing_method,
            "max_travel_minutes": max_travel_minutes,
            "avg_speed_kmph": avg_speed_kmph,
            "data_provenance_note": (
                "Candidate costs and sites are synthetic demo assumptions; "
                "travel time uses Haversine urban-speed estimate unless Valhalla is active."
            ),
        },
        "features": features,
    }


def build_selected_sites_csv(
    result: MCLPResult,
    candidates: list[CandidateSite],
    routing_method: str,
    max_travel_minutes: float = 15.0,
    avg_speed_kmph: float = 25.0,
) -> str:
    """Serialize selected candidate sites and run summary metrics into a CSV string."""
    selected_set = set(result.selected_candidate_ids)
    buffer = io.StringIO()
    fieldnames = [
        "candidate_id",
        "candidate_name",
        "zone_id",
        "site_type",
        "latitude",
        "longitude",
        "capex_inr",
        "capacity_kw",
        "charger_count",
        "data_status",
        "cost_basis",
        "grid_feasibility",
        "routing_method",
        "run_budget_inr",
        "run_max_travel_minutes",
        "run_avg_speed_kmph",
        "run_coverage_percentage",
    ]
    writer = csv.DictWriter(buffer, fieldnames=fieldnames)
    writer.writeheader()

    for site in candidates:
        if site.candidate_id not in selected_set:
            continue
        writer.writerow(
            {
                "candidate_id": site.candidate_id,
                "candidate_name": site.candidate_name,
                "zone_id": site.zone_id,
                "site_type": site.site_type,
                "latitude": site.latitude,
                "longitude": site.longitude,
                "capex_inr": site.capex_inr,
                "capacity_kw": site.capacity_kw,
                "charger_count": site.charger_count,
                "data_status": site.data_status,
                "cost_basis": site.cost_basis,
                "grid_feasibility": site.grid_feasibility,
                "routing_method": routing_method,
                "run_budget_inr": result.budget_inr,
                "run_max_travel_minutes": max_travel_minutes,
                "run_avg_speed_kmph": avg_speed_kmph,
                "run_coverage_percentage": round(result.coverage_percentage, 2),
            }
        )

    return buffer.getvalue()
