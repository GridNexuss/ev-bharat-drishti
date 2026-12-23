import math

import pytest

from services.analytics.demand.estimation import (
    aggregate_registration_allocations,
    allocate_rto_registration_cohorts,
    build_population_proportional_rto_zone_weights,
    calculate_active_fleet_demand_scenarios,
    calculate_registration_cohort_demand_scenarios,
)


def _scenario_parameters():
    return {
        "low": {
            "public_factor_kind": "public_share",
            "parameter_source": "synthetic lower-bound assumptions",
            "vehicle_parameters": {
                "E-2W": {
                    "vmt_km_day": 10,
                    "energy_kwh_km": 0.1,
                    "public_share": 0.2,
                }
            },
            "registration_survival_rate_by_vehicle_type": {"E-2W": 0.8},
        },
        "medium": {
            "public_factor_kind": "public_share",
            "parameter_source": "synthetic central assumptions",
            "vehicle_parameters": {
                "E-2W": {
                    "vmt_km_day": 20,
                    "energy_kwh_km": 0.1,
                    "public_share": 0.3,
                }
            },
            "registration_survival_rate_by_vehicle_type": {"E-2W": 0.9},
        },
        "high": {
            "public_factor_kind": "public_share",
            "parameter_source": "synthetic upper-bound assumptions",
            "vehicle_parameters": {
                "E-2W": {
                    "vmt_km_day": 30,
                    "energy_kwh_km": 0.1,
                    "public_share": 0.4,
                }
            },
            "registration_survival_rate_by_vehicle_type": {"E-2W": 1.0},
        },
    }


def _rto_record(
    rto_code="MH-TEST",
    *,
    count=100,
    complete=True,
    period="2025-2026",
):
    return {
        "rto_code": rto_code,
        "registration_period": period,
        "source_id": "SRC-TEST",
        "source_name": "Synthetic VAHAN fixture",
        "source_url": "https://example.test/vahan-fixture",
        "is_synthetic": True,
        "counts": {"E-2W": count},
        "counts_complete_by_category": {"E-2W": complete},
    }


def test_allocation_conserves_counts_and_reports_unallocated_remainder():
    result = allocate_rto_registration_cohorts(
        [_rto_record()],
        {"MH-TEST": {"zone-a": 0.6, "zone-b": 0.2}},
        ["zone-a", "zone-b"],
        vehicle_types=["E-2W"],
    )

    assert [row["registration_count"] for row in result["allocations"]] == [60, 20]
    audit = result["reconciliation"][0]
    assert audit["allocated_registration_count"] == 80
    assert audit["unallocated_registration_count"] == 20
    assert audit["allocation_status"] == "partially_unallocated"
    assert audit["conservation_ok"] is True
    assert all(row["data_status"] == "assumption_based" for row in result["allocations"])
    assert all(row["is_synthetic"] is True for row in result["allocations"])


def test_census_weight_builder_keeps_out_of_zone_population_in_denominator():
    weights = build_population_proportional_rto_zone_weights(
        [
            {
                "census_unit_id": "unit-a",
                "rto_code": "MH-TEST",
                "zone_id": "zone-a",
                "population_2011": 75,
            },
            {
                "census_unit_id": "unit-outside",
                "rto_code": "MH-TEST",
                "zone_id": None,
                "population_2011": 25,
            },
        ],
        ["zone-a", "zone-b"],
    )

    assert weights == {"MH-TEST": {"zone-a": 0.75, "zone-b": 0.0}}
    allocation = allocate_rto_registration_cohorts(
        [_rto_record()], weights, ["zone-a", "zone-b"], vehicle_types=["E-2W"]
    )
    assert allocation["reconciliation"][0]["unallocated_registration_count"] == 25
    assert allocation["reconciliation"][0]["conservation_ok"] is True


@pytest.mark.parametrize(
    "rows",
    [
        [
            {
                "census_unit_id": "unit-a",
                "rto_code": "MH-TEST",
                "zone_id": "zone-a",
                "population_2011": 50,
            },
            {
                "census_unit_id": "unit-a",
                "rto_code": "MH-TEST",
                "zone_id": "zone-b",
                "population_2011": 50,
            },
        ],
        [
            {
                "census_unit_id": "unit-a",
                "rto_code": "MH-TEST",
                "zone_id": "zone-unknown",
                "population_2011": 50,
            }
        ],
        [
            {
                "census_unit_id": "unit-a",
                "rto_code": "MH-TEST",
                "zone_id": None,
                "population_2011": 0,
            }
        ],
    ],
)
def test_census_weight_builder_rejects_ambiguous_or_invalid_units(rows):
    with pytest.raises(ValueError):
        build_population_proportional_rto_zone_weights(rows, ["zone-a", "zone-b"])


def test_missing_crosswalk_keeps_zone_estimates_null_and_count_unallocated():
    result = allocate_rto_registration_cohorts(
        [_rto_record()], {}, ["zone-a", "zone-b"], vehicle_types=["E-2W"]
    )

    assert [row["registration_count"] for row in result["allocations"]] == [None, None]
    assert result["reconciliation"][0]["unallocated_registration_count"] == 100
    assert result["reconciliation"][0]["allocation_status"] == "unallocated_no_crosswalk"
    assert result["reconciliation"][0]["conservation_ok"] is True


def test_zone_aggregation_sums_known_rtos_and_propagates_missing_crosswalk():
    complete = _rto_record("MH-TEST", count=100)
    other = _rto_record("MH-OTHER", count=20)
    result = allocate_rto_registration_cohorts(
        [complete, other],
        {"MH-TEST": {"zone-a": 0.5, "zone-b": 0.5}},
        ["zone-a", "zone-b"],
        vehicle_types=["E-2W"],
    )

    zone_a = next(
        row
        for row in result["zone_registration_totals"]
        if row["zone_id"] == "zone-a"
    )
    assert zone_a["registration_count"] is None
    assert zone_a["count_complete"] is False
    assert zone_a["source_rto_codes"] == ["MH-OTHER", "MH-TEST"]

    combined = aggregate_registration_allocations(
        [row for row in result["allocations"] if row["rto_code"] == "MH-TEST"]
    )
    assert [row["registration_count"] for row in combined] == [50, 50]
    assert all(row["count_complete"] for row in combined)


def test_incomplete_registration_count_is_not_treated_as_zero():
    result = allocate_rto_registration_cohorts(
        [_rto_record(count=None, complete=False)],
        {"MH-TEST": {"zone-a": 1.0}},
        ["zone-a"],
        vehicle_types=["E-2W"],
    )

    assert result["allocations"][0]["registration_count"] is None
    assert result["allocations"][0]["data_status"] == "missing"
    audit = result["reconciliation"][0]
    assert audit["source_registration_count"] is None
    assert audit["unallocated_registration_count"] is None
    assert audit["allocation_status"] == "incomplete_source_count"
    assert audit["conservation_ok"] is False


@pytest.mark.parametrize(
    "weights",
    [
        {"zone-a": 0.7, "zone-b": 0.4},
        {"zone-a": -0.1, "zone-b": 0.5},
        {"zone-a": math.nan, "zone-b": 0.1},
        {"zone-a": True, "zone-b": 0.0},
        {"zone-a": 1.0},
        {"zone-a": 0.5, "zone-b": 0.5, "zone-c": 0.0},
    ],
)
def test_rejects_invalid_or_incomplete_crosswalk_weights(weights):
    with pytest.raises(ValueError):
        allocate_rto_registration_cohorts(
            [_rto_record()],
            {"MH-TEST": weights},
            ["zone-a", "zone-b"],
            vehicle_types=["E-2W"],
        )


def test_rejects_duplicate_rto_periods():
    with pytest.raises(ValueError, match="Duplicate RTO registration period"):
        allocate_rto_registration_cohorts(
            [_rto_record(), _rto_record()],
            {"MH-TEST": {"zone-a": 1.0}},
            ["zone-a"],
            vehicle_types=["E-2W"],
        )


def test_registration_cohort_scenarios_are_separate_and_apply_survival():
    result = calculate_registration_cohort_demand_scenarios(
        [
            {
                "zone_id": "zone-a",
                "zone_name": "Synthetic Zone A",
                "vehicle_type": "E-2W",
                "is_synthetic": True,
                "registration_period": "2025-2026",
                "registration_count": 100,
            }
        ],
        _scenario_parameters(),
    )

    assert [row["scenario"] for row in result] == ["low", "medium", "high"]
    assert [row["estimated_active_vehicle_count"] for row in result] == [80, 90, 100]
    assert [row["demand_kwh_day"] for row in result] == [16, 54, 120]
    assert {row["demand_basis"] for row in result} == {"registration_cohort"}
    assert all(row["is_assumption_based"] for row in result)
    assert all(row["is_synthetic"] is True for row in result)
    assert all(row["estimate_status"] == "assumption_based" for row in result)


def test_active_fleet_scenarios_use_stock_without_cohort_survival():
    result = calculate_active_fleet_demand_scenarios(
        [
            {
                "zone_id": "zone-a",
                "zone_name": "Synthetic Zone A",
                "vehicle_type": "E-2W",
                "is_synthetic": True,
                "active_stock_count": 100,
            }
        ],
        _scenario_parameters(),
    )

    assert [row["estimated_active_vehicle_count"] for row in result] == [100, 100, 100]
    assert [row["demand_kwh_day"] for row in result] == [20, 60, 120]
    assert {row["demand_basis"] for row in result} == {"active_fleet"}


def test_active_fleet_scenarios_accept_scenario_specific_stock_bounds():
    result = calculate_active_fleet_demand_scenarios(
        [
            {
                "zone_id": "zone-a",
                "zone_name": "Synthetic Zone A",
                "vehicle_type": "E-2W",
                "active_stock_count_by_scenario": {
                    "low": 80,
                    "medium": 100,
                    "high": 120,
                },
            }
        ],
        _scenario_parameters(),
    )

    assert [row["source_count"] for row in result] == [80, 100, 120]
    assert [row["demand_kwh_day"] for row in result] == [16, 60, 144]


def test_missing_inputs_and_parameters_return_null_estimates():
    scenarios = _scenario_parameters()
    scenarios["medium"]["vehicle_parameters"]["E-2W"]["energy_kwh_km"] = None
    result = calculate_active_fleet_demand_scenarios(
        [
            {
                "zone_id": "zone-a",
                "zone_name": "Synthetic Zone A",
                "vehicle_type": "E-2W",
                "active_stock_count": None,
                "missing_reason": "No verified active-stock source.",
            }
        ],
        scenarios,
    )

    assert all(row["demand_kwh_day"] is None for row in result)
    assert all(row["estimate_status"] == "incomplete" for row in result)
    assert all(row["missing_reason"] == "No verified active-stock source." for row in result)


def test_missing_cohort_survival_keeps_cohort_active_stock_null():
    scenarios = _scenario_parameters()
    scenarios["high"]["registration_survival_rate_by_vehicle_type"] = {}
    result = calculate_registration_cohort_demand_scenarios(
        [
            {
                "zone_id": "zone-a",
                "zone_name": "Synthetic Zone A",
                "vehicle_type": "E-2W",
                "registration_period": "2025-2026",
                "registration_count": 100,
            }
        ],
        scenarios,
    )

    high = next(row for row in result if row["scenario"] == "high")
    assert high["estimated_active_vehicle_count"] is None
    assert high["demand_kwh_day"] is None
    assert high["estimate_status"] == "incomplete"


def test_rejects_invalid_scenario_parameters_and_counts():
    scenarios = _scenario_parameters()
    scenarios["low"]["vehicle_parameters"]["E-2W"]["public_share"] = 1.2
    with pytest.raises(ValueError, match="public_share"):
        calculate_active_fleet_demand_scenarios(
            [
                {
                    "zone_id": "zone-a",
                    "vehicle_type": "E-2W",
                    "active_stock_count": 10,
                }
            ],
            scenarios,
        )

    with pytest.raises(ValueError, match="active_stock_count"):
        calculate_active_fleet_demand_scenarios(
            [
                {
                    "zone_id": "zone-a",
                    "vehicle_type": "E-2W",
                    "active_stock_count": -1,
                }
            ],
            _scenario_parameters(),
        )
