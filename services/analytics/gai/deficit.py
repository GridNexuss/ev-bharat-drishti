
"""Zone-level demand deficit and EV-to-charger indicators."""

import math
from collections.abc import Mapping
from typing import Any


def _validate_non_negative_number(
    field_name: str,
    value: Any,
    zone_id: str,
) -> None:
    """Reject invalid numeric inputs without treating missing values as zero."""
    if (
        isinstance(value, bool)
        or not isinstance(value, (int, float))
        or not math.isfinite(value)
        or value < 0
    ):
        raise ValueError(
            f"{field_name} for zone {zone_id} must be a "
            f"finite, non-negative number or None."
        )


def calculate_zone_indicators(
    zone: Mapping[str, Any],
) -> dict[str, Any]:
    """
    Calculate energy deficit and EV-to-charger ratio for one zone.

    charger_count must represent validated operational public
    charging points, not unverified station records.

    Missing inputs remain None. Zero chargers produce an undefined
    ratio rather than infinity or an artificial zero.
    """
    if not isinstance(zone, Mapping):
        raise ValueError("Zone input must be a mapping.")

    zone_id = zone.get("zone_id")

    if not isinstance(zone_id, str) or not zone_id.strip():
        raise ValueError("zone_id must be a non-empty string.")

    required_fields = (
        "demand_kwh_day",
        "supply_kwh_day",
        "ev_count",
        "charger_count",
    )

    for field in required_fields:
        if field not in zone:
            raise ValueError(f"Missing required field: {field}")

        value = zone[field]

        if value is not None:
            _validate_non_negative_number(field, value, zone_id)

    demand = zone["demand_kwh_day"]
    supply = zone["supply_kwh_day"]
    ev_count = zone["ev_count"]
    charger_count = zone["charger_count"]

    missing_components = []

    if demand is None or supply is None:
        deficit = None
        missing_components.append("deficit")
    else:
        deficit = round(max(0.0, demand - supply), 2)

    if ev_count is None or charger_count is None:
        ev_charger_ratio = None
        missing_components.append("ev_charger_ratio")
        ratio_status = "missing_input"
    elif charger_count == 0:
        ev_charger_ratio = None
        missing_components.append("ev_charger_ratio")
        ratio_status = "zero_operational_chargers"
    else:
        ev_charger_ratio = round(ev_count / charger_count, 4)
        ratio_status = "calculated"

    return {
        "zone_id": zone_id,
        "demand_kwh_day": demand,
        "supply_kwh_day": supply,
        "deficit_kwh_day": deficit,
        "ev_count": ev_count,
        "charger_count": charger_count,
        "ev_charger_ratio": ev_charger_ratio,
        "ratio_status": ratio_status,
        "missing_components": missing_components,
    }
