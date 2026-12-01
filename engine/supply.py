
def calculate_supply(chargers):
    """
    Calculate estimated daily charging energy
    supply for each zone.

    Input: List of charger dictionaries.
    Output: List of zone-wise supply dictionaries.
    """

    zone_supply = {}

    for charger in chargers:

        status = charger["status"].lower()

        # Include operational chargers only
        if status not in ["operational", "active"]:
            continue

        zone_id = charger["zone_id"]
        zone_name = charger["zone_name"]

        power = charger["rated_power_kw"]
        utilisation = charger["utilisation"]
        hours = charger["operating_hours"]

        # Calculate daily energy supply
        supply = power * utilisation * hours

        if zone_id not in zone_supply:
            zone_supply[zone_id] = {
                "zone_id": zone_id,
                "zone_name": zone_name,
                "supply_kwh_day": 0.0
            }

        zone_supply[zone_id]["supply_kwh_day"] += supply

    # Round final values
    results = []

    for zone in zone_supply.values():
        zone["supply_kwh_day"] = round(
            zone["supply_kwh_day"], 2
        )
        results.append(zone)

    return results
