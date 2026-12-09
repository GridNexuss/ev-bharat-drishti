
import pytest

from services.analytics.supply.model import calculate_station_supply


@pytest.fixture
def operational_station():
    return {
        "station_id": "ST-001",
        "total_power_kw": 60,
        "reported_status": "operational",
        "qa_status": "passed",
        "source_name": "Test Source",
        "source_url": "https://example.com",
        "is_synthetic": False,
    }


def test_calculates_daily_station_supply(operational_station):
    result = calculate_station_supply(
        [operational_station],
        operating_hours_per_day=12,
        utilisation_factor=0.25,
    )

    calculated = result["calculated_stations"]

    assert len(calculated) == 1
    assert calculated[0]["station_id"] == "ST-001"
    assert calculated[0]["supply_kwh_day"] == 180.0
    assert result["excluded_stations"] == []


def test_excludes_offline_station(operational_station):
    operational_station["reported_status"] = "offline"

    result = calculate_station_supply(
        [operational_station],
        operating_hours_per_day=12,
        utilisation_factor=0.25,
    )

    assert result["calculated_stations"] == []
    assert result["excluded_stations"][0]["reason"] == (
        "station_not_operational"
    )


def test_excludes_station_with_failed_qa(operational_station):
    operational_station["qa_status"] = "needs_review"

    result = calculate_station_supply(
        [operational_station],
        operating_hours_per_day=12,
        utilisation_factor=0.25,
    )

    assert result["calculated_stations"] == []
    assert result["excluded_stations"][0]["reason"] == "qa_not_passed"


@pytest.mark.parametrize("power", [None, 0, -10, float("nan"), float("inf")])
def test_excludes_station_with_invalid_power(operational_station, power):
    operational_station["total_power_kw"] = power

    result = calculate_station_supply(
        [operational_station],
        operating_hours_per_day=12,
        utilisation_factor=0.25,
    )

    assert result["calculated_stations"] == []
    assert result["excluded_stations"][0]["reason"] == (
        "missing_or_invalid_power"
    )


@pytest.mark.parametrize("hours", [0, -1, 25, float("nan"), float("inf")])
def test_rejects_invalid_operating_hours(hours):
    with pytest.raises(ValueError, match="operating_hours_per_day"):
        calculate_station_supply(
            [],
            operating_hours_per_day=hours,
            utilisation_factor=0.25,
        )


@pytest.mark.parametrize(
    "utilisation",
    [-0.1, 1.1, float("nan"), float("inf"), True],
)
def test_rejects_invalid_utilisation(utilisation):
    with pytest.raises(ValueError, match="utilisation_factor"):
        calculate_station_supply(
            [],
            operating_hours_per_day=12,
            utilisation_factor=utilisation,
        )


def test_preserves_synthetic_station_identification(operational_station):
    operational_station["is_synthetic"] = True

    result = calculate_station_supply(
        [operational_station],
        operating_hours_per_day=12,
        utilisation_factor=0.25,
    )

    assert result["calculated_stations"][0]["is_synthetic"] is True


def test_preserves_zone_ids_in_calculated_station(operational_station):
    operational_station["zone_id"] = "PNQ-PAZ-01"
    operational_station["zone_code"] = "PNQ-PAZ-01"

    result = calculate_station_supply(
        [operational_station],
        operating_hours_per_day=12,
        utilisation_factor=0.25,
    )

    station = result["calculated_stations"][0]
    assert station["zone_id"] == "PNQ-PAZ-01"
    assert station["zone_code"] == "PNQ-PAZ-01"


def test_preserves_zone_ids_in_excluded_station(operational_station):
    operational_station["zone_id"] = "PNQ-PAZ-02"
    operational_station["zone_code"] = "PNQ-PAZ-02"
    operational_station["reported_status"] = "offline"

    result = calculate_station_supply(
        [operational_station],
        operating_hours_per_day=12,
        utilisation_factor=0.25,
    )

    station = result["excluded_stations"][0]
    assert station["zone_id"] == "PNQ-PAZ-02"
    assert station["zone_code"] == "PNQ-PAZ-02"