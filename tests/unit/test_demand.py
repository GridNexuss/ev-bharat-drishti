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


def test_calculates_daily_demand(
    sample_ev_data,
    calibrated_test_parameters,
):
    result = calculate_demand(
        sample_ev_data,
        parameter_overrides=calibrated_test_parameters,
        public_factor_kind="public_share",
    )

    assert len(result) == 1
    assert result[0]["zone_id"] == "PUNE-01"
    assert result[0]["vehicle_type"] == "E-2W"
    assert result[0]["demand_kwh_day"] == 400.0


def test_calculates_demand_using_dependency_ratio(sample_ev_data):
    overrides = {
        "E-2W": {
            "vmt_km_day": 20,
            "energy_kwh_km": 0.05,
            "public_dependency_ratio": 0.5,
        }
    }

    result = calculate_demand(
        sample_ev_data,
        parameter_overrides=overrides,
        public_factor_kind="public_dependency_ratio",
    )

    assert result[0]["demand_kwh_day"] == 500.0


def test_does_not_require_inactive_factor(sample_ev_data):
    overrides = {
        "E-2W": {
            "vmt_km_day": 20,
            "energy_kwh_km": 0.05,
            "public_share": 0.4,
            "public_dependency_ratio": None,
        }
    }

    result = calculate_demand(
        sample_ev_data,
        parameter_overrides=overrides,
        public_factor_kind="public_share",
    )

    assert result[0]["demand_kwh_day"] == 400.0


def test_ignores_invalid_inactive_factor(sample_ev_data):
    overrides = {
        "E-2W": {
            "vmt_km_day": 20,
            "energy_kwh_km": 0.05,
            "public_share": 0.4,
            "public_dependency_ratio": float("nan"),
        }
    }

    result = calculate_demand(
        sample_ev_data,
        parameter_overrides=overrides,
        public_factor_kind="public_share",
    )

    assert result[0]["demand_kwh_day"] == 400.0


def test_rejects_missing_selected_factor(sample_ev_data):
    overrides = {
        "E-2W": {
            "vmt_km_day": 20,
            "energy_kwh_km": 0.05,
            "public_share": None,
        }
    }

    with pytest.raises(ValueError, match="public_share"):
        calculate_demand(
            sample_ev_data,
            parameter_overrides=overrides,
            public_factor_kind="public_share",
        )


@pytest.mark.parametrize(
    "invalid_kind",
    ["", "invalid_factor", None, 123],
)
def test_rejects_invalid_public_factor_kind(
    sample_ev_data,
    invalid_kind,
):
    with pytest.raises(ValueError, match="public_factor_kind"):
        calculate_demand(
            sample_ev_data,
            public_factor_kind=invalid_kind,
        )


def test_rejects_invalid_factor_kind_with_empty_input():
    with pytest.raises(ValueError, match="public_factor_kind"):
        calculate_demand(
            [],
            public_factor_kind="invalid_factor",
        )


def test_rejects_negative_vehicle_count(
    calibrated_test_parameters,
):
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
            public_factor_kind="public_share",
        )


def test_rejects_unknown_vehicle_category(sample_ev_data):
    invalid_data = [dict(sample_ev_data[0], vehicle_type="E-UNKNOWN")]

    with pytest.raises(ValueError, match="Unknown vehicle category"):
        calculate_demand(
            invalid_data,
            public_factor_kind="public_share",
        )


def test_rejects_missing_input_field(
    calibrated_test_parameters,
):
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
            public_factor_kind="public_share",
        )


@pytest.mark.parametrize(
    "invalid_count",
    [True, float("nan"), float("inf"), "100"],
)
def test_rejects_invalid_vehicle_count(
    sample_ev_data,
    calibrated_test_parameters,
    invalid_count,
):
    invalid_data = [dict(sample_ev_data[0], vehicle_count=invalid_count)]

    with pytest.raises(ValueError, match="vehicle_count"):
        calculate_demand(
            invalid_data,
            parameter_overrides=calibrated_test_parameters,
            public_factor_kind="public_share",
        )


@pytest.mark.parametrize(
    "invalid_zone_id",
    ["", "   ", None, 123],
)
def test_rejects_invalid_zone_id(
    sample_ev_data,
    calibrated_test_parameters,
    invalid_zone_id,
):
    invalid_data = [dict(sample_ev_data[0], zone_id=invalid_zone_id)]

    with pytest.raises(ValueError, match="zone_id"):
        calculate_demand(
            invalid_data,
            parameter_overrides=calibrated_test_parameters,
            public_factor_kind="public_share",
        )


@pytest.mark.parametrize(
    "invalid_zone_name",
    ["", "   ", None, 123],
)
def test_rejects_invalid_zone_name(
    sample_ev_data,
    calibrated_test_parameters,
    invalid_zone_name,
):
    invalid_data = [dict(sample_ev_data[0], zone_name=invalid_zone_name)]

    with pytest.raises(ValueError, match="zone_name"):
        calculate_demand(
            invalid_data,
            parameter_overrides=calibrated_test_parameters,
            public_factor_kind="public_share",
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

    factor_kind = (
        parameter
        if parameter
        in (
            "public_share",
            "public_dependency_ratio",
        )
        else "public_share"
    )

    with pytest.raises(ValueError, match=parameter):
        calculate_demand(
            sample_ev_data,
            parameter_overrides=overrides,
            public_factor_kind=factor_kind,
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
        calculate_demand(
            sample_ev_data,
            parameter_overrides=overrides,
            public_factor_kind="public_share",
        )


def test_rejects_non_mapping_input_row(
    calibrated_test_parameters,
):
    with pytest.raises(ValueError, match="must be a mapping"):
        calculate_demand(
            ["invalid row"],
            parameter_overrides=calibrated_test_parameters,
            public_factor_kind="public_share",
        )


def test_rejects_non_mapping_parameter_overrides(sample_ev_data):
    with pytest.raises(ValueError, match="parameter_overrides"):
        calculate_demand(
            sample_ev_data,
            ["invalid"],
            public_factor_kind="public_share",
        )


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
        },
        "E-3W": {
            "vmt_km_day": 80,
            "energy_kwh_km": 0.06,
            "public_share": 0.5,
        },
    }

    result = calculate_demand(
        data,
        parameter_overrides=overrides,
        public_factor_kind="public_share",
    )

    assert len(result) == 2
    assert result[0]["demand_kwh_day"] == 40.0
    assert result[1]["demand_kwh_day"] == 120.0


def test_zero_vehicle_count_produces_zero_demand(
    sample_ev_data,
    calibrated_test_parameters,
):
    zero_count_data = [dict(sample_ev_data[0], vehicle_count=0)]

    result = calculate_demand(
        zero_count_data,
        parameter_overrides=calibrated_test_parameters,
        public_factor_kind="public_share",
    )

    assert result[0]["demand_kwh_day"] == 0.0


def test_parameter_overrides_do_not_modify_global_configuration(
    sample_ev_data,
    calibrated_test_parameters,
):
    original_config = copy.deepcopy(VEHICLE_PARAMETERS)

    calculate_demand(
        sample_ev_data,
        parameter_overrides=calibrated_test_parameters,
        public_factor_kind="public_share",
    )

    assert VEHICLE_PARAMETERS == original_config


def test_public_factor_boundary_is_valid(sample_ev_data):
    overrides = {
        "E-2W": {
            "vmt_km_day": 20,
            "energy_kwh_km": 0.05,
            "public_share": 1.0,
        }
    }

    result = calculate_demand(
        sample_ev_data,
        parameter_overrides=overrides,
        public_factor_kind="public_share",
    )

    assert result[0]["demand_kwh_day"] == 1000.0
