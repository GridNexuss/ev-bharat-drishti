
import pandas as pd

from engine.config import VEHICLE_PARAMETERS


def calculate_demand(ev_data: pd.DataFrame) -> pd.DataFrame:
    """
    Calculate daily public charging demand
    for each zone and vehicle category.
    """

    results = []

    for _, row in ev_data.iterrows():

        vehicle_type = row["vehicle_type"]
        count = row["vehicle_count"]

        params = VEHICLE_PARAMETERS[vehicle_type]

        energy = params["energy_kwh_km"]

        if energy is None:
            raise ValueError(
                f"Energy consumption for {vehicle_type} "
                "needs calibration."
            )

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
            "demand_kwh_day": demand,
        })

    return pd.DataFrame(results)
