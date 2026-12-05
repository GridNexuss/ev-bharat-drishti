
"""EV Bharat Drishti - Daily public charging demand model."""

import math
from collections.abc import Iterable, Mapping
from typing import Any

from services.analytics.demand.config import VEHICLE_PARAMETERS


def calculate_demand(
    ev_data: Iterable[Mapping[str, Any]],
    parameter_overrides: Mapping[str, Mapping[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """
    Calculate daily public charging demand by zone and vehicle category.

    Required input fields:
        zone_id, zone_name, vehicle_type, vehicle_count

    Parameter overrides can supply calibrated vehicle parameters
    without modifying the default configuration.

    Raises:
        ValueError: If input or required model parameters are invalid
                    or unavailable.
    """
    parameters = {
        vehicle_type: values.copy()
        for vehicle_type, values in VEHICLE_PARAMETERS.items()
    }

    if parameter_overrides is not None:
        for vehicle_type, overrides in parameter_overrides.items():
            if vehicle_type not in parameters:
                raise ValueError(
                    f"Unknown vehicle category in overrides: {vehicle_type}"
                )
            parameters[vehicle_type].update(overrides)

    results = []

    for row in ev_data:
        required_fields = {
            "zone_id",
            "zone_name",
            "vehicle_type",
            "vehicle_count",
        }
        missing_fields = required_fields - row.keys()

        if missing_fields:
            raise ValueError(
                f"Missing input fields: {sorted(missing_fields)}"
            )

        vehicle_type = row["vehicle_type"]

        if vehicle_type not in parameters:
            raise ValueError(f"Unknown vehicle category: {vehicle_type}")

        count = row["vehicle_count"]

        if (
            isinstance(count, bool)
            or not isinstance(count, (int, float))
            or not math.isfinite(count)
            or count < 0
        ):
            raise ValueError(f"Invalid vehicle count: {count}")

        params = parameters[vehicle_type]

        required_parameters = (
            "vmt_km_day",
            "energy_kwh_km",
            "public_share",
            "public_dependency_ratio",
        )

        for parameter in required_parameters:
            if params.get(parameter) is None:
                raise ValueError(
                    f"{parameter} for {vehicle_type} "
                    "is unavailable or uncalibrated."
                )

        vmt = params["vmt_km_day"]
        energy = params["energy_kwh_km"]
        public_share = params["public_share"]
        dependency = params["public_dependency_ratio"]

        for name, value in (
            ("vmt_km_day", vmt),
            ("energy_kwh_km", energy),
            ("public_share", public_share),
            ("public_dependency_ratio", dependency),
        ):
            if (
                isinstance(value, bool)
                or not isinstance(value, (int, float))
                or not math.isfinite(value)
                or value < 0
            ):
                raise ValueError(f"Invalid {name} for {vehicle_type}: {value}")

        if not 0 <= public_share <= 1:
            raise ValueError(
                f"public_share for {vehicle_type} must be between 0 and 1."
            )

        if not 0 <= dependency <= 1:
            raise ValueError(
                "public_dependency_ratio for "
                f"{vehicle_type} must be between 0 and 1."
            )

        demand = count * vmt * energy * public_share * dependency

        results.append(
            {
                "zone_id": row["zone_id"],
                "zone_name": row["zone_name"],
                "vehicle_type": vehicle_type,
                "vehicle_count": count,
                "demand_kwh_day": round(demand, 2),
            }
        )

    return results
