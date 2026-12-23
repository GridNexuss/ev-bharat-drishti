"""Demand calculations and provisional source-allocation helpers."""

from services.analytics.demand.estimation import (
    aggregate_registration_allocations,
    allocate_rto_registration_cohorts,
    build_population_proportional_rto_zone_weights,
    calculate_active_fleet_demand_scenarios,
    calculate_registration_cohort_demand_scenarios,
)
from services.analytics.demand.model import calculate_demand

__all__ = [
    "aggregate_registration_allocations",
    "allocate_rto_registration_cohorts",
    "build_population_proportional_rto_zone_weights",
    "calculate_active_fleet_demand_scenarios",
    "calculate_demand",
    "calculate_registration_cohort_demand_scenarios",
]
