
import copy

import pytest

from services.analytics.demand.config import VEHICLE_PARAMETERS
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

    with pytest.raises(ValueError, match="vehicle_count"):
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


@pytest.mark.parametrize("invalid_count", [True, float("nan"), float("inf"), "100"])
def test_rejects_invalid_vehicle_count(
    sample_ev_data,
    calibrated_test_parameters,
    invalid_count,
):
    invalid_data = [
        dict(sample_ev_data[0], vehicle_count=invalid_count)
    ]

    with pytest.raises(ValueError, match="vehicle_count"):
        calculate_demand(
            invalid_data,
            parameter_overrides=calibrated_test_parameters,
        )


@pytest.mark.parametrize("invalid_zone_id", ["", "   ", None, 123])
def test_rejects_invalid_zone_id(
    sample_ev_data,
    calibrated_test_parameters,
    invalid_zone_id,
):
    invalid_data = [
        dict(sample_ev_data[0], zone_id=invalid_zone_id)
    ]

    with pytest.raises(ValueError, match="zone_id"):
        calculate_demand(
            invalid_data,
            parameter_overrides=calibrated_test_parameters,
        )


@pytest.mark.parametrize("invalid_zone_name", ["", "   ", None, 123])
def test_rejects_invalid_zone_name(
    sample_ev_data,
    calibrated_test_parameters,
    invalid_zone_name,
):
    invalid_data = [
        dict(sample_ev_data[0], zone_name=invalid_zone_name)
    ]

    with pytest.raises(ValueError, match="zone_name"):
        calculate_demand(
            invalid_data,
            parameter_overrides=calibrated_test_parameters,
        )


@pytest.mark.parametrize(
    ("parameter", "value"),
    [
        ("vmt_km_day", 0),
        ("vmt_km_day", -1),
        ("vmt_km_day", float("nan")),
        ("energy_kwh_km", 0),
        ("energy_kwh_km", -0.1),
        ("energy_kwh_km", float("inf")),
        ("public_share", -0.1),
        ("public_share", 1.1),
        ("public_share", True),
        ("public_dependency_ratio", -0.1),
        ("public_dependency_ratio", 1.1),
        ("public_dependency_ratio", float("nan")),
    ],
)
def test_rejects_invalid_model_parameters(
    sample_ev_data,
    calibrated_test_parameters,
    parameter,
    value,
):
    overrides = copy.deepcopy(calibrated_test_parameters)
    overrides["E-2W"][parameter] = value

    with pytest.raises(ValueError, match=parameter):
        calculate_demand(
            sample_ev_data,
            parameter_overrides=overrides,
        )


def test_rejects_unknown_category_in_overrides(
    sample_ev_data,
    calibrated_test_parameters,
):
    overrides = {
        **calibrated_test_parameters,
        "E-UNKNOWN": {"vmt_km_day": 20},
    }

    with pytest.raises(ValueError, match="Unknown vehicle category"):
        calculate_demand(sample_ev_data, overrides)


def test_rejects_non_mapping_input_row(calibrated_test_parameters):
    with pytest.raises(ValueError, match="must be a mapping"):
        calculate_demand(
            ["invalid row"],
            parameter_overrides=calibrated_test_parameters,
        )


def test_rejects_non_mapping_parameter_overrides(sample_ev_data):
    with pytest.raises(ValueError, match="parameter_overrides"):
        calculate_demand(sample_ev_data, ["invalid"])


def test_supports_multiple_zones_and_vehicle_categories():
    data = [
        {
            "zone_id": "PUNE-01",
            "zone_name": "Hinjewadi",
            "vehicle_type": "E-2W",
            "vehicle_count": 100,
        },
        {
            "zone_id": "PUNE-02",
            "zone_name": "Wakad",
            "vehicle_type": "E-3W",
            "vehicle_count": 50,
        },
    ]

    overrides = {
        "E-2W": {
            "vmt_km_day": 20,
            "energy_kwh_km": 0.05,
            "public_share": 0.4,
            "public_dependency_ratio": 0.5,
        },
        "E-3W": {
            "vmt_km_day": 80,
            "energy_kwh_km": 0.06,
            "public_share": 0.5,
            "public_dependency_ratio": 0.8,
        },
    }

    result = calculate_demand(data, overrides)

    assert len(result) == 2
    assert result[0]["demand_kwh_day"] == 20.0
    assert result[1]["demand_kwh_day"] == 96.0


def test_zero_vehicle_count_produces_zero_demand(
    sample_ev_data,
    calibrated_test_parameters,
):
    invalid_data = [
        dict(sample_ev_data[0], vehicle_count=0)
    ]

    result = calculate_demand(
        invalid_data,
        calibrated_test_parameters,
    )

    assert result[0]["demand_kwh_day"] == 0.0


def test_parameter_overrides_do_not_modify_global_configuration(
    sample_ev_data,
    calibrated_test_parameters,
):
    original_config = copy.deepcopy(VEHICLE_PARAMETERS)

    calculate_demand(
        sample_ev_data,
        calibrated_test_parameters,
    )

    assert VEHICLE_PARAMETERS == original_config


def test_public_share_and_dependency_boundaries_are_valid(
    sample_ev_data,
):
    overrides = {
        "E-2W": {
            "vmt_km_day": 20,
            "energy_kwh_km": 0.05,
            "public_share": 1.0,
            "public_dependency_ratio": 1.0,
        }
    }

    result = calculate_demand(sample_ev_data, overrides)

    assert result[0]["demand_kwh_day"] == 1000.0
