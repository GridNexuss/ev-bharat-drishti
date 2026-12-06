
"""EV Bharat Drishti - Daily public charging demand model."""

import math
from collections.abc import Iterable, Mapping
from typing import Any

from services.analytics.demand.config import VEHICLE_PARAMETERS


def _validate_number(
    name: str,
    value: Any,
    vehicle_type: str,
    *,
    minimum: float = 0,
    maximum: float | None = None,
    minimum_exclusive: bool = False,
) -> None:
    """Validate a finite numeric model parameter."""
    valid_type = (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
    )

    if not valid_type or not math.isfinite(value):
        raise ValueError(
            f"Invalid {name} for {vehicle_type}: {value}"
        )

    if minimum_exclusive:
        invalid_minimum = value <= minimum
    else:
        invalid_minimum = value < minimum

    if invalid_minimum or (
        maximum is not None and value > maximum
    ):
        raise ValueError(
            f"Invalid {name} for {vehicle_type}: {value}"
        )


def calculate_demand(
    ev_data: Iterable[Mapping[str, Any]],
    parameter_overrides: Mapping[str, Mapping[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """
    Calculate daily public charging demand by zone and vehicle category.

    Formula:
        Demand = vehicle_count
                 * vmt_km_day
                 * energy_kwh_km
                 * public_share
                 * public_dependency_ratio

    Missing or uncalibrated parameters raise ValueError.
    Parameter overrides do not modify the global configuration.
    """

    if parameter_overrides is not None and not isinstance(
        parameter_overrides, Mapping
    ):
        raise ValueError("parameter_overrides must be a mapping.")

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

            if not isinstance(overrides, Mapping):
                raise ValueError(
                    f"Overrides for {vehicle_type} must be a mapping."
                )

            parameters[vehicle_type].update(overrides)

    results = []

    required_fields = {
        "zone_id",
        "zone_name",
        "vehicle_type",
        "vehicle_count",
    }

    for row in ev_data:
        if not isinstance(row, Mapping):
            raise ValueError("Each EV input row must be a mapping.")

        missing_fields = required_fields - row.keys()

        if missing_fields:
            raise ValueError(
                f"Missing input fields: {sorted(missing_fields)}"
            )

        zone_id = row["zone_id"]
        zone_name = row["zone_name"]
        vehicle_type = row["vehicle_type"]

        if not isinstance(zone_id, str) or not zone_id.strip():
            raise ValueError("zone_id must be a non-empty string.")

        if not isinstance(zone_name, str) or not zone_name.strip():
            raise ValueError("zone_name must be a non-empty string.")

        if not isinstance(vehicle_type, str):
            raise ValueError("vehicle_type must be a string.")

        if vehicle_type not in parameters:
            raise ValueError(
                f"Unknown vehicle category: {vehicle_type}"
            )

        count = row["vehicle_count"]

        _validate_number(
            "vehicle_count",
            count,
            vehicle_type,
        )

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

        _validate_number(
            "vmt_km_day",
            vmt,
            vehicle_type,
            minimum_exclusive=True,
        )

        _validate_number(
            "energy_kwh_km",
            energy,
            vehicle_type,
            minimum_exclusive=True,
        )

        _validate_number(
            "public_share",
            public_share,
            vehicle_type,
            maximum=1,
        )

        _validate_number(
            "public_dependency_ratio",
            dependency,
            vehicle_type,
            maximum=1,
        )

        demand = count * vmt * energy * public_share * dependency

        results.append(
            {
                "zone_id": zone_id,
                "zone_name": zone_name,
                "vehicle_type": vehicle_type,
                "vehicle_count": count,
                "demand_kwh_day": round(demand, 2),
            }
        )

    return results
