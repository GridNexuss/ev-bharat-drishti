
"""EV Bharat Drishti - Station-level daily supply calculation."""

import math
from collections.abc import Iterable, Mapping
from typing import Any


def _build_excluded_station(
    station: Mapping[str, Any],
    reason: str,
) -> dict[str, Any]:
    """Build an exclusion record while preserving station provenance."""
    return {
        "station_id": station.get("station_id") or station.get("source_record_id"),
        "reason": reason,
        "source_name": station.get("source_name"),
        "source_url": station.get("source_url"),
        "is_synthetic": station.get("is_synthetic"),
        "zone_id": station.get("zone_id") or station.get("zone_code"),
        "zone_code": station.get("zone_code") or station.get("zone_id"),
    }


def calculate_station_supply(
    stations: Iterable[Mapping[str, Any]],
    *,
    operating_hours_per_day: float,
    utilisation_factor: float,
) -> dict[str, list[dict[str, Any]]]:
    """
    Calculate daily energy supply for eligible charging stations.

    Operating hours and utilisation are explicit scenario inputs.
    They are not assumed to be verified station measurements.

    Returns:
        A dictionary containing calculated and excluded stations.
    """

    if (
        isinstance(operating_hours_per_day, bool)
        or not isinstance(operating_hours_per_day, (int, float))
        or not math.isfinite(operating_hours_per_day)
        or not 0 < operating_hours_per_day <= 24
    ):
        raise ValueError(
            "operating_hours_per_day must be greater than 0 and at most 24."
        )

    if (
        isinstance(utilisation_factor, bool)
        or not isinstance(utilisation_factor, (int, float))
        or not math.isfinite(utilisation_factor)
        or not 0 <= utilisation_factor <= 1
    ):
        raise ValueError(
            "utilisation_factor must be between 0 and 1."
        )

    calculated_stations = []
    excluded_stations = []

    for station in stations:
        station_id = station.get("station_id") or station.get("source_record_id")

        if not station_id:
            excluded_stations.append(
                _build_excluded_station(station, "missing_station_id")
            )
            continue

        if station.get("qa_status") != "passed":
            excluded_stations.append(
                _build_excluded_station(station, "qa_not_passed")
            )
            continue

        if station.get("reported_status") != "operational":
            excluded_stations.append(
                _build_excluded_station(station, "station_not_operational")
            )
            continue

        power = station.get("total_power_kw")

        if (
            isinstance(power, bool)
            or not isinstance(power, (int, float))
            or not math.isfinite(power)
            or power <= 0
        ):
            excluded_stations.append(
                _build_excluded_station(station, "missing_or_invalid_power")
            )
            continue

        daily_supply = (
            power * operating_hours_per_day * utilisation_factor
        )

        calculated_stations.append(
            {
                "station_id": station_id,
                "total_power_kw": power,
                "operating_hours_per_day": operating_hours_per_day,
                "utilisation_factor": utilisation_factor,
                "supply_kwh_day": round(daily_supply, 2),
                "reported_status": station.get("reported_status"),
                "qa_status": station.get("qa_status"),
                "source_record_id": station.get("source_record_id"),
                "source_id": station.get("source_id"),
                "source_name": station.get("source_name"),
                "source_url": station.get("source_url"),
                "data_status": station.get("data_status"),
                "qa_flags": station.get("qa_flags"),
                "is_synthetic": station.get("is_synthetic"),
                "zone_id": station.get("zone_id") or station.get("zone_code"),
                "zone_code": station.get("zone_code") or station.get("zone_id"),
            }
        )

    return {
        "calculated_stations": calculated_stations,
        "excluded_stations": excluded_stations,
    }
