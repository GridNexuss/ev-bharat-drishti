
import pytest

from services.analytics.demand.model import calculate_demand


@pytest.fixture
def sample_ev_data():
    return [
        {
            "zone_id": "PUNE-01",
            "zone_name": "Hinjewadi",
            "vehicle_type": "E-2W",
            "vehicle_count": 1000,
        }
    ]


@pytest.fixture
def calibrated_test_parameters():
    return {
        "E-2W": {
            "vmt_km_day": 20,
            "energy_kwh_km": 0.05,
            "public_share": 0.4,
            "public_dependency_ratio": 0.5,
        }
    }


def test_calculates_daily_demand(sample_ev_data, calibrated_test_parameters):
    result = calculate_demand(
        sample_ev_data,
        parameter_overrides=calibrated_test_parameters,
    )

    assert len(result) == 1
    assert result[0]["zone_id"] == "PUNE-01"
    assert result[0]["vehicle_type"] == "E-2W"
    assert result[0]["demand_kwh_day"] == 200.0


def test_rejects_missing_dependency_ratio(sample_ev_data):
    with pytest.raises(ValueError, match="public_dependency_ratio"):
        calculate_demand(sample_ev_data)


def test_rejects_negative_vehicle_count(calibrated_test_parameters):
    invalid_data = [
        {
            "zone_id": "PUNE-01",
            "zone_name": "Hinjewadi",
            "vehicle_type": "E-2W",
            "vehicle_count": -10,
        }
    ]

    with pytest.raises(ValueError, match="Invalid vehicle count"):
        calculate_demand(
            invalid_data,
            parameter_overrides=calibrated_test_parameters,
        )


def test_rejects_unknown_vehicle_category(sample_ev_data):
    invalid_data = [dict(sample_ev_data[0], vehicle_type="E-UNKNOWN")]

    with pytest.raises(ValueError, match="Unknown vehicle category"):
        calculate_demand(invalid_data)


def test_rejects_missing_input_field(calibrated_test_parameters):
    invalid_data = [
        {
            "zone_id": "PUNE-01",
            "vehicle_type": "E-2W",
            "vehicle_count": 1000,
        }
    ]

    with pytest.raises(ValueError, match="Missing input fields"):
        calculate_demand(
            invalid_data,
            parameter_overrides=calibrated_test_parameters,
        )
