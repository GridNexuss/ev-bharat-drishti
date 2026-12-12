import pytest
from app.schemas.analytics import AnalyticsRunResponse

from services.analytics.engine import ENGINE_MODEL_VERSION, run_analytics
from services.analytics.gai.config import GAI_MODEL_VERSION
from services.etl.mapping.zone_adapter import CANONICAL_ZONE_IDS


def _assert_engine_internal_model_versions(result):
    """The production adapter maps internal GAI versions to the public engine version."""
    assert result.response["model_version"] == ENGINE_MODEL_VERSION
    assert all(
        zone["model_version"] == GAI_MODEL_VERSION for zone in result.response["zones"]
    )


def test_engine_returns_all_canonical_zones_and_preserves_missing_inputs():
    result = run_analytics(run_id="run-test-1")

    assert result.response["run_id"] == "run-test-1"
    assert [zone["zone_code"] for zone in result.response["zones"]] == list(CANONICAL_ZONE_IDS)
    assert all(zone["demand_kwh_day"] is None for zone in result.response["zones"])
    assert all(zone["supply_kwh_day"] is None for zone in result.response["zones"])
    assert all(zone["gai_score"] is None for zone in result.response["zones"])
    assert result.response["calculation_status"] == "unavailable"
    assert result.scenario_provenance["gai"]["normalization_applied_before_zone_filter"] is True
    assert result.input_provenance["zones"]["PNQ-PAZ-01"]["demand"]["value"] is None


def test_engine_normalizes_null_per_zone_records_as_missing():
    zone_code = CANONICAL_ZONE_IDS[0]
    result = run_analytics(
        run_id="run-null-zone-records",
        zone_inputs={zone_code: None},
        traffic_inputs={zone_code: None},
        grid_risk_inputs={zone_code: None},
    )

    zone = result.response["zones"][0]
    audit = result.input_provenance["zones"][zone_code]
    assert zone["ev_count"] is None
    assert zone["traffic_throughput"] is None
    assert zone["grid_risk"] is None
    assert zone["gai_score"] is None
    assert zone["calculation_status"] == "unavailable"
    assert audit["traffic"]["missing_reason"] == "traffic_inputs not supplied"
    assert audit["grid_risk"]["missing_reason"] == "grid_risk_inputs not supplied"


def test_engine_normalizes_all_zones_before_filtering_output():
    zone_inputs = {
        code: {"ev_count": 100 + index, "charger_count": 10, "data_status": "provisional"}
        for index, code in enumerate(CANONICAL_ZONE_IDS)
    }
    traffic_inputs = {
        code: {"value": index * 10, "metric": "vehicles_per_day", "source_name": "test-source"}
        for index, code in enumerate(CANONICAL_ZONE_IDS)
    }
    grid_inputs = {
        code: {"value": index / 10, "metric": "risk_index_0_1", "source_name": "test-grid"}
        for index, code in enumerate(CANONICAL_ZONE_IDS)
    }

    all_zones = run_analytics(
        run_id="run-all", zone_inputs=zone_inputs, traffic_inputs=traffic_inputs,
        grid_risk_inputs=grid_inputs,
    )
    one_zone = run_analytics(
        run_id="run-one", zone_inputs=zone_inputs, traffic_inputs=traffic_inputs,
        grid_risk_inputs=grid_inputs, zone_codes=[CANONICAL_ZONE_IDS[0]],
    )

    assert len(all_zones.response["zones"]) == 10
    assert len(one_zone.response["zones"]) == 1
    assert (
        one_zone.response["zones"][0]["gai_components"]
        == all_zones.response["zones"][0]["gai_components"]
    )


def test_engine_rejects_unknown_zone_filter():
    with pytest.raises(ValueError, match="canonical"):
        run_analytics(run_id="run-invalid", zone_codes=["ZONE_01"])


def test_engine_requires_explicit_run_id_and_synthetic_policy():
    with pytest.raises(ValueError, match="run_id"):
        run_analytics(run_id=" ")
    with pytest.raises(ValueError, match="include_synthetic_inputs"):
        run_analytics(run_id="run-invalid", include_synthetic_inputs="yes")



def test_engine_result_keeps_engine_and_gai_versions_for_adapter_normalization():
    result = run_analytics(run_id="run-schema-check")

    assert result.response["run_id"] == "run-schema-check"
    assert len(result.response["zones"]) == 10
    _assert_engine_internal_model_versions(result)


def test_engine_calculates_demand_only_with_explicit_single_factor_and_all_categories():
    categories = ("E-2W", "E-3W", "E-4W", "E-BUS")
    demand_rows = [
        {
            "zone_code": CANONICAL_ZONE_IDS[0],
            "zone_name": "Pilot Zone 1",
            "vehicle_type": category,
            "vehicle_count": 100,
        }
        for category in categories
    ]
    demand_scenario = {
        "public_factor_by_vehicle_type": {
            category: {
                "kind": "public_share",
                "value": 0.5,
                "source_name": "explicit test scenario",
                "data_status": "provisional",
            }
            for category in categories
        },
        "vehicle_parameters": {
            category: {
                "vmt_km_day": 20,
                "energy_kwh_km": 0.1,
            }
            for category in categories
        },
    }

    result = run_analytics(
        run_id="run-demand-complete",
        demand_rows=demand_rows,
        demand_scenario=demand_scenario,
    )
    first_zone = result.response["zones"][0]
    second_zone = result.response["zones"][1]

    assert first_zone["demand_kwh_day"] == 400.0
    assert second_zone["demand_kwh_day"] is None
    assert len(result.scenario_provenance["demand"]["partial_category_results"]) == 4
    zone_status = result.scenario_provenance["demand"]["zone_status"]
    assert zone_status[CANONICAL_ZONE_IDS[0]] == "calculated"
    assert zone_status[CANONICAL_ZONE_IDS[1]] == "incomplete"
    _assert_engine_internal_model_versions(result)


def test_engine_keeps_partial_demand_categories_out_of_zone_total():
    demand_rows = [
        {
            "zone_code": CANONICAL_ZONE_IDS[0],
            "zone_name": "Pilot Zone 1",
            "vehicle_type": "E-2W",
            "vehicle_count": 100,
        }
    ]
    demand_scenario = {
        "public_factor_by_vehicle_type": {
            "E-2W": {
                "kind": "public_dependency_ratio",
                "value": 0.4,
                "source_name": "explicit test scenario",
            }
        },
        "vehicle_parameters": {
            "E-2W": {"vmt_km_day": 20, "energy_kwh_km": 0.1}
        },
    }

    result = run_analytics(
        run_id="run-demand-partial",
        demand_rows=demand_rows,
        demand_scenario=demand_scenario,
    )

    partial_result = result.scenario_provenance["demand"]["partial_category_results"][0]
    assert partial_result["demand_kwh_day"] == 80.0
    assert result.response["zones"][0]["demand_kwh_day"] is None
    assert (
        result.scenario_provenance["demand"]["zone_status"][CANONICAL_ZONE_IDS[0]]
        == "incomplete"
    )

def _supply_station(station_id, *, synthetic=False):
    return {
        "station_id": station_id,
        "source_record_id": station_id,
        "zone_code": CANONICAL_ZONE_IDS[0],
        "zone_assignment_status": "assigned",
        "qa_status": "passed",
        "reported_status": "operational",
        "access_classification": "OPEN",
        "station_accessibility": "yes",
        "total_power_kw": 10,
        "is_synthetic": synthetic,
        "data_status": "provisional",
    }


def test_engine_uses_preassigned_station_zones_and_aggregates_supply():
    stations = [
        _supply_station("ST-001"),
        _supply_station("ST-002"),
    ]

    result = run_analytics(
        run_id="run-preassigned-supply",
        stations=stations,
        stations_pre_assigned=True,
        supply_scenario={
            "operating_hours_per_day": 10,
            "utilisation_factor": 0.5,
        },
    )

    first_zone = result.response["zones"][0]
    assert first_zone["supply_kwh_day"] == 100.0
    assert result.scenario_provenance["stations_pre_assigned"] is True
    assert result.scenario_provenance["supply"]["eligible_station_count"] == 2
    assert result.scenario_provenance["supply"]["calculated_station_count"] == 2
    assert result.excluded_stations == ()
    _assert_engine_internal_model_versions(result)


def test_partial_assigned_station_candidates_cannot_produce_complete_gai():
    categories = ("E-2W", "E-3W", "E-4W", "E-BUS")
    zone_inputs = {
        code: {
            "ev_count": 100 + index,
            "charger_count": 5,
            "source_id": f"zone-source-{index}",
            "source_name": "Test zone source",
            "data_status": "provisional",
            "is_synthetic": False,
        }
        for index, code in enumerate(CANONICAL_ZONE_IDS)
    }
    traffic_inputs = {
        code: {
            "value": 1000 + index,
            "metric": "vehicles_per_day",
            "source_name": "Test traffic source",
            "data_status": "provisional",
            "is_synthetic": False,
        }
        for index, code in enumerate(CANONICAL_ZONE_IDS)
    }
    grid_risk_inputs = {
        code: {
            "value": index / 10,
            "metric": "risk_index_0_1",
            "source_name": "Test grid source",
            "data_status": "provisional",
            "is_synthetic": False,
        }
        for index, code in enumerate(CANONICAL_ZONE_IDS)
    }
    demand_rows = [
        {
            "zone_code": zone_code,
            "vehicle_type": category,
            "vehicle_count": 100,
            "source_id": f"demand-{zone_code}-{category}",
            "source_name": "Test demand source",
            "data_status": "provisional",
            "is_synthetic": False,
        }
        for zone_code in CANONICAL_ZONE_IDS
        for category in categories
    ]
    demand_scenario = {
        "public_factor_by_vehicle_type": {
            category: {
                "kind": "public_share",
                "value": 0.5,
                "source_name": "Test scenario",
                "data_status": "provisional",
                "is_synthetic": False,
            }
            for category in categories
        },
        "vehicle_parameters": {
            category: {"vmt_km_day": 20, "energy_kwh_km": 0.1}
            for category in categories
        },
    }
    first_zone = CANONICAL_ZONE_IDS[0]
    eligible = _supply_station("ST-ELIGIBLE")
    excluded = _supply_station("ST-EXCLUDED")
    excluded["total_power_kw"] = None
    stations = [eligible, excluded] + [
        _supply_station(f"ST-{index}") for index in range(1, len(CANONICAL_ZONE_IDS))
    ]
    stations[2]["zone_code"] = CANONICAL_ZONE_IDS[1]
    for index, station in enumerate(stations[3:], start=2):
        station["zone_code"] = CANONICAL_ZONE_IDS[index]

    result = run_analytics(
        run_id="run-partial-candidate-supply",
        stations=stations,
        stations_pre_assigned=True,
        supply_scenario={
            "operating_hours_per_day": 10,
            "utilisation_factor": 0.5,
        },
        demand_rows=demand_rows,
        demand_scenario=demand_scenario,
        zone_inputs=zone_inputs,
        traffic_inputs=traffic_inputs,
        grid_risk_inputs=grid_risk_inputs,
    )

    zone = result.response["zones"][0]
    completeness = result.scenario_provenance["supply"]["zone_input_summary"]
    assert completeness[first_zone]["eligible_station_count"] == 1
    assert completeness[first_zone]["excluded_station_count"] == 1
    assert completeness[first_zone]["supply_completeness"] == "partial"
    assert zone["supply_kwh_day"] == 50.0  # eligible subtotal remains auditable
    assert zone["deficit_kwh_day"] is None, zone
    assert zone["gai_components"]["energy_deficit_score"] is None
    assert zone["gai_score"] is None
    assert zone["calculation_status"] == "incomplete"
    assert "energy_deficit" in zone["missing_components"]
    assert "partial_supply_evidence" in zone["qa_flags"]
    assert all(
        item["calculation_status"] == "complete"
        for item in result.response["zones"][1:]
    )
    public_response = {
        **result.response,
        "zones": [
            {**zone, "model_version": result.response["model_version"]}
            for zone in result.response["zones"]
        ],
    }
    validated = AnalyticsRunResponse.model_validate(public_response)
    assert validated.calculation_status == "incomplete"


def test_engine_excludes_synthetic_supply_unless_explicitly_included():
    stations = [
        _supply_station("ST-REAL"),
        _supply_station("ST-SYNTHETIC", synthetic=True),
    ]
    scenario = {
        "operating_hours_per_day": 10,
        "utilisation_factor": 0.5,
    }

    excluded = run_analytics(
        run_id="run-synthetic-excluded",
        stations=stations,
        stations_pre_assigned=True,
        supply_scenario=scenario,
    )
    included = run_analytics(
        run_id="run-synthetic-included",
        stations=stations,
        stations_pre_assigned=True,
        include_synthetic_inputs=True,
        supply_scenario=scenario,
    )

    assert excluded.response["zones"][0]["supply_kwh_day"] == 50.0
    assert len(excluded.excluded_stations) == 1
    assert included.response["zones"][0]["supply_kwh_day"] == 100.0
    assert included.excluded_stations == ()
    assert included.scenario_provenance["include_synthetic_inputs"] is True


def test_engine_marks_invalid_grid_risk_unavailable_without_aborting_run():
    zone = CANONICAL_ZONE_IDS[0]
    result = run_analytics(
        run_id="run-invalid-grid-risk",
        grid_risk_inputs={
            zone: {
                "value": 1.2,
                "metric": "risk_index_0_1",
                "source_name": "invalid-test-source",
                "data_status": "provisional",
            }
        },
    )

    first_zone = result.response["zones"][0]
    audit = result.input_provenance["zones"][zone]["grid_risk"]

    assert first_zone["grid_risk"] is None
    assert first_zone["gai_components"]["grid_risk_score"] is None
    assert first_zone["gai_score"] is None
    assert audit["value"] == 1.2
    assert audit["validation"]["status"] == "invalid"
    assert audit["validation"]["raw_value"] == 1.2
    assert audit["validation"]["value_used_for_gai"] is None
    assert result.response["calculation_status"] == "unavailable"
    _assert_engine_internal_model_versions(result)


def test_engine_accepts_missing_traffic_metadata_when_traffic_is_missing():
    result = run_analytics(run_id="run-no-traffic-metadata")

    assert all(
        zone["traffic_throughput"] is None
        and zone["traffic_metric"] is None
        and zone["traffic_source"] is None
        for zone in result.response["zones"]
    )


def test_engine_retains_component_input_provenance_and_normalization_bounds():
    zone = CANONICAL_ZONE_IDS[0]
    result = run_analytics(
        run_id="run-component-provenance",
        zone_inputs={
            zone: {
                "ev_count": 1250,
                "charger_count": 25,
                "source_id": "ev-registry",
                "source_name": "EV Registry",
                "source_url": "https://example.test/ev",
                "data_status": "provisional",
            }
        },
        traffic_inputs={
            zone: {
                "value": 5000,
                "metric": "vehicles_per_day",
                "source_id": "traffic-feed",
                "source_name": "Traffic Feed",
                "source_url": "https://example.test/traffic",
                "data_status": "provisional",
            }
        },
        grid_risk_inputs={
            zone: {
                "value": 0.4,
                "metric": "risk_index_0_1",
                "source_id": "grid-feed",
                "source_name": "Grid Feed",
                "source_url": "https://example.test/grid",
                "data_status": "provisional",
            }
        },
    )

    audit = result.input_provenance["zones"][zone]
    assert audit["ev_count"]["value"] == 1250
    assert audit["ev_count"]["source_id"] == "ev-registry"
    assert audit["charger_count"]["source_name"] == "EV Registry"
    assert audit["traffic"]["source_id"] == "traffic-feed"
    assert audit["grid_risk"]["source_id"] == "grid-feed"
    assert set(audit["gai_components"]) == {
        "energy_deficit", "ev_to_charger_ratio",
        "traffic_throughput", "grid_risk",
    }
    bounds = result.scenario_provenance["gai"]["normalization_bounds"]
    assert bounds["traffic_throughput"]["minimum"] == 5000
    assert bounds["traffic_throughput"]["maximum"] == 5000
    assert bounds["grid_risk"]["minimum"] == 0.4
    assert bounds["grid_risk"]["maximum"] == 0.4


def test_engine_retains_demand_parameters_and_station_level_supply_provenance():
    zone = CANONICAL_ZONE_IDS[0]
    categories = ("E-2W", "E-3W", "E-4W", "E-BUS")
    demand_rows = [
        {
            "zone_code": zone,
            "vehicle_type": category,
            "vehicle_count": 100,
            "source_id": f"demand-{category}",
            "source_name": "EV Census",
            "data_status": "provisional",
        }
        for category in categories
    ]
    demand_scenario = {
        "public_factor_by_vehicle_type": {
            category: {
                "kind": "public_share",
                "value": 0.5,
                "source_id": f"factor-{category}",
                "source_name": "Scenario Study",
                "data_status": "provisional",
            }
            for category in categories
        },
        "vehicle_parameters": {
            category: {"vmt_km_day": 20, "energy_kwh_km": 0.1}
            for category in categories
        },
    }
    station = _supply_station("ST-PROV")
    station.update({
        "source_id": "station-source",
        "source_name": "Charging Registry",
        "source_url": "https://example.test/station",
    })
    result = run_analytics(
        run_id="run-full-input-trace",
        demand_rows=demand_rows,
        demand_scenario=demand_scenario,
        stations=[station],
        stations_pre_assigned=True,
        supply_scenario={"operating_hours_per_day": 10, "utilisation_factor": 0.5},
    )

    audit = result.input_provenance["zones"][zone]
    assert len(audit["demand"]["category_results"]) == 4
    demand_category = audit["demand"]["category_results"][0]
    assert demand_category["provenance"]["input_record"]["source_id"].startswith(
        "demand-"
    )
    assert (
        demand_category["provenance"]["effective_parameters"]["vmt_km_day"]
        == 20
    )
    assert audit["supply"]["station_results"][0]["source_id"] == "station-source"


def test_engine_rejects_duplicate_zone_vehicle_demand_records():
    zone = CANONICAL_ZONE_IDS[0]
    duplicate = {
        "zone_code": zone,
        "vehicle_type": "E-2W",
        "vehicle_count": 100,
    }

    with pytest.raises(ValueError, match="duplicate demand rows"):
        run_analytics(
            run_id="run-duplicate-demand",
            demand_rows=[duplicate, dict(duplicate)],
        )


def test_engine_filters_synthetic_inputs_across_analytics_sources():
    first, second = CANONICAL_ZONE_IDS[:2]
    categories = ("E-2W", "E-3W", "E-4W", "E-BUS")
    synthetic_demand = [
        {
            "zone_code": first,
            "vehicle_type": category,
            "vehicle_count": 100,
            "data_status": "synthetic",
            "source_id": f"synthetic-demand-{category}",
        }
        for category in categories
    ]
    factors = {
        category: {
            "kind": "public_share",
            "value": 0.5,
            "data_status": "provisional",
            "source_id": f"factor-{category}",
        }
        for category in categories
    }
    excluded = run_analytics(
        run_id="run-filter-all-synthetic",
        demand_rows=synthetic_demand,
        demand_scenario={"public_factor_by_vehicle_type": factors},
        zone_inputs={
            first: {"ev_count": 900, "data_status": "synthetic", "source_id": "synthetic-ev"}
        },
       traffic_inputs={
             first: {
                 "value": 9000,
                 "metric": "vehicles_per_day",
                "source_name": "synthetic-test-traffic",
                "data_status": "synthetic",
            },
            second: {
                "value": 50,
                "metric": "vehicles_per_day",
                "source_name": "provisional-test-traffic",
                "data_status": "provisional",
            },
        },
        grid_risk_inputs={
             first: {
                "value": 0.9,
                "metric": "risk_index_0_1",
                "data_status": "synthetic",
                "source_name": "synthetic-test-grid",
            }
        },
    )

    first_zone = excluded.response["zones"][0]
    assert first_zone["ev_count"] is None
    assert first_zone["traffic_throughput"] is None
    assert first_zone["grid_risk"] is None
    assert first_zone["demand_kwh_day"] is None
    assert excluded.scenario_provenance["gai"]["normalization_bounds"]["traffic_throughput"] == {
        "minimum": 50,
        "maximum": 50,
    }
    excluded_records = excluded.scenario_provenance["excluded_synthetic_inputs"]
    assert len(excluded_records["zone_inputs"]) == 1
    assert len(excluded_records["traffic_inputs"]) == 1
    assert len(excluded_records["grid_risk_inputs"]) == 1
    assert len(excluded_records["demand_rows"]) == 4

    included = run_analytics(
        run_id="run-include-synthetic-all",
        demand_rows=synthetic_demand,
        demand_scenario={"public_factor_by_vehicle_type": factors},
        zone_inputs={
            first: {"ev_count": 900, "data_status": "synthetic", "source_id": "synthetic-ev"}
        },
       traffic_inputs={
             first: {
                 "value": 9000,
                 "metric": "vehicles_per_day",
                "source_name": "synthetic-test-traffic",
                "data_status": "synthetic",
            },
            second: {
                "value": 50,
                "metric": "vehicles_per_day",
                "source_name": "provisional-test-traffic",
                "data_status": "provisional",
            },
        },
        grid_risk_inputs={
            first: {"value": 0.9, "metric": "risk_index_0_1", "data_status": "synthetic"}
        },
        include_synthetic_inputs=True,
    )
    included_first = included.response["zones"][0]
    assert included_first["ev_count"] == 900
    assert included_first["traffic_throughput"] == 9000
    assert included_first["grid_risk"] == 0.9
    assert included_first["data_status"] == "synthetic"
    assert included.input_provenance["zones"][first]["demand"]["category_results"]


def test_engine_filters_synthetic_demand_factors_when_disabled():
    zone = CANONICAL_ZONE_IDS[0]
    categories = ("E-2W", "E-3W", "E-4W", "E-BUS")
    rows = [
        {"zone_code": zone, "vehicle_type": category, "vehicle_count": 100}
        for category in categories
    ]
    factors = {
        category: {
            "kind": "public_share",
            "value": 0.5,
            "source_id": f"factor-{category}",
            "data_status": "synthetic" if category == "E-2W" else "provisional",
        }
        for category in categories
    }
    result = run_analytics(
        run_id="run-synthetic-factor",
        demand_rows=rows,
        demand_scenario={"public_factor_by_vehicle_type": factors},
    )

    assert result.response["zones"][0]["demand_kwh_day"] is None
    excluded = result.scenario_provenance["excluded_synthetic_inputs"]["demand_factors"]
    assert excluded[0]["vehicle_type"] == "E-2W"


def test_engine_response_contains_available_source_and_qa_provenance():
    zone = CANONICAL_ZONE_IDS[0]
    result = run_analytics(
        run_id="run-response-provenance",
        zone_inputs={
            zone: {
                "ev_count": 100,
                "source_id": "ev-source",
                "source_name": "EV Register",
                "qa_flags": ["count_estimated"],
                "data_status": "provisional",
            }
        },
        traffic_inputs={
            zone: {
                "value": 500,
                "metric": "vehicles_per_day",
                "source_id": "traffic-source",
                "source_name": "Traffic Feed",
                "qa_flags": ["traffic_interpolated"],
                "data_status": "provisional",
            }
        },
    )

    payload = result.response["zones"][0]
    assert payload["source_ids"] == ["ev-source", "traffic-source"]
    assert payload["source_names"] == ["EV Register", "Traffic Feed"]
    assert payload["qa_flags"] == ["count_estimated", "traffic_interpolated"]


def test_engine_returns_grid_risk_for_each_requested_zone():
    first, second = CANONICAL_ZONE_IDS[:2]
    result = run_analytics(
        run_id="run-zone-grid-values",
        zone_codes=[first, second],
        grid_risk_inputs={
            first: {"value": 0.2, "metric": "risk_index_0_1", "source_name": "grid-a"},
            second: {"value": 0.8, "metric": "risk_index_0_1", "source_name": "grid-b"},
        },
    )

    assert [zone["grid_risk"] for zone in result.response["zones"]] == [0.2, 0.8]
