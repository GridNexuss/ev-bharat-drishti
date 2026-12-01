
from typing import Iterable, Mapping, Any

from engine.config import VEHICLE_PARAMETERS


def calculate_demand(
    ev_data: Iterable[Mapping[str, Any]]
) -> list[dict[str, Any]]:
    """
    Calculate daily public charging demand
    for each zone and vehicle category.

    Returns a list of dictionaries.
    """

    results = []

    for row in ev_data:

        # Read input values
        vehicle_type = row["vehicle_type"]
        count = row["vehicle_count"]

        # Validate vehicle category
        if vehicle_type not in VEHICLE_PARAMETERS:
            raise ValueError(
                f"Unknown vehicle category: {vehicle_type}"
            )

        # Validate vehicle count
        if (
            isinstance(count, bool)
            or not isinstance(count, (int, float))
            or count < 0
        ):
            raise ValueError(
                f"Invalid vehicle count: {count}"
            )

        # Get vehicle parameters
        params = VEHICLE_PARAMETERS[vehicle_type]

        energy = params["energy_kwh_km"]

        # Stop if energy consumption is not calibrated
        if energy is None:
            raise ValueError(
                f"Energy consumption for {vehicle_type} "
                "needs calibration."
            )

        # Calculate daily public charging demand
        demand = (
            count
            * params["vmt_km_day"]
            * energy
            * params["public_share"]
        )

        results.append({
            "zone_id": row["zone_id"],
            "zone_name": row["zone_name"],
            "vehicle_type": vehicle_type,
            "vehicle_count": count,
            "demand_kwh_day": round(demand, 2),
        })

    return results
raii