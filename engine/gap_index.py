
def calculate_gap(demand_data, supply_data):
    """
    Compare daily charging demand and supply
    and calculate the energy deficit for each zone.

    Inputs:
        demand_data: Output from calculate_demand()
        supply_data: Output from calculate_supply()

    Returns:
        Zone-wise demand, supply and deficit.
    """

    zone_data = {}

    # Aggregate demand by zone
    for row in demand_data:
        zone_id = row["zone_id"]

        if zone_id not in zone_data:
            zone_data[zone_id] = {
                "zone_id": zone_id,
                "zone_name": row["zone_name"],
                "demand_kwh_day": 0.0,
                "supply_kwh_day": 0.0
            }

        zone_data[zone_id]["demand_kwh_day"] += (
            row["demand_kwh_day"]
        )

    # Add supply by zone
    for row in supply_data:
        zone_id = row["zone_id"]

        if zone_id not in zone_data:
            zone_data[zone_id] = {
                "zone_id": zone_id,
                "zone_name": row["zone_name"],
                "demand_kwh_day": 0.0,
                "supply_kwh_day": 0.0
            }

        zone_data[zone_id]["supply_kwh_day"] += (
            row["supply_kwh_day"]
        )

    # Calculate deficit
    results = []

    for zone in zone_data.values():

        demand = zone["demand_kwh_day"]
        supply = zone["supply_kwh_day"]

        deficit = max(0, demand - supply)

        zone["demand_kwh_day"] = round(demand, 2)
        zone["supply_kwh_day"] = round(supply, 2)
        zone["deficit_kwh_day"] = round(deficit, 2)

        results.append(zone)

    return results
