import pytest
from app.schemas.analytics import (
    AnalyticsRunRequest,
    AnalyticsRunResponse,
    GAIComponentScores,
    GAIComponentWeights,
    PaginatedZoneAnalyticsMetricsResponse,
    ZoneAnalyticsMetrics,
)
from app.schemas.common import PaginationMeta
from pydantic import ValidationError


def _complete_zone_payload() -> dict[str, object]:
    return {
        "zone_code": "PNQ-PAZ-01",
        "demand_kwh_day": 120.5,
        "supply_kwh_day": 80.0,
        "deficit_kwh_day": 40.5,
        "ev_count": 1200,
        "charger_count": 12,
        "ev_to_charger_ratio": 100.0,
        "traffic_throughput": 2400.0,
        "traffic_metric": "source-defined traffic index",
        "traffic_source": "traffic-source",
        "grid_risk": -0.25,
        "grid_risk_metric": "source-defined feeder score",
        "grid_risk_source": "grid-source",
        "gai_components": {
            "energy_deficit_score": 0.8,
            "ev_to_charger_ratio_score": 0.6,
            "traffic_throughput_score": 0.4,
            "grid_risk_score": 0.2,
        },
        "gai_score": 56.0,
        "missing_components": [],
        "calculation_status": "complete",
        "model_version": "provisional-0.1",
        "data_status": "synthetic",
        "source_ids": ["SRC-DEMAND", "SRC-SUPPLY"],
        "source_names": ["Demand source", "Supply source"],
        "is_synthetic": True,
        "qa_flags": ["synthetic_input"],
    }


def _incomplete_zone_payload() -> dict[str, object]:
    payload = _complete_zone_payload()
    payload["gai_components"] = {
        "energy_deficit_score": 0.8,
        "ev_to_charger_ratio_score": 0.6,
        "traffic_throughput_score": 0.4,
        "grid_risk_score": None,
    }
    payload["gai_score"] = None
    payload["missing_components"] = ["grid_risk"]
    payload["calculation_status"] = "incomplete"
    return payload


def test_complete_analytics_result_preserves_scores_weights_and_provenance():
    zone = ZoneAnalyticsMetrics.model_validate(_complete_zone_payload())
    response = AnalyticsRunResponse(
        run_id="run-001",
        calculation_status="complete",
        model_version="provisional-0.1",
        zones=[zone],
    )

    serialized = response.model_dump(mode="json")
    assert serialized["run_id"] == "run-001"
    assert serialized["zones"][0]["gai_score"] == 56.0
    assert serialized["zones"][0]["gai_components"]["weights"] == {
        "energy_deficit": 0.35,
        "ev_to_charger_ratio": 0.25,
        "traffic_throughput": 0.25,
        "grid_risk": 0.15,
    }
    assert serialized["zones"][0]["source_ids"] == ["SRC-DEMAND", "SRC-SUPPLY"]
    assert serialized["zones"][0]["is_synthetic"] is True


def test_incomplete_analytics_result_requires_null_gai_and_missing_component():
    zone = ZoneAnalyticsMetrics.model_validate(_incomplete_zone_payload())
    assert zone.gai_score is None
    assert zone.missing_components == ["grid_risk"]


def test_incomplete_status_requires_some_but_not_all_components():
    payload = _complete_zone_payload()
    payload["gai_components"] = {
        "energy_deficit_score": None,
        "ev_to_charger_ratio_score": None,
        "traffic_throughput_score": None,
        "grid_risk_score": None,
    }
    payload["gai_score"] = None
    payload["missing_components"] = [
        "energy_deficit",
        "ev_to_charger_ratio",
        "traffic_throughput",
        "grid_risk",
    ]
    payload["calculation_status"] = "incomplete"

    with pytest.raises(ValidationError):
        ZoneAnalyticsMetrics.model_validate(payload)


def test_unavailable_status_requires_all_components_to_be_missing():
    payload = _incomplete_zone_payload()
    payload["calculation_status"] = "unavailable"

    with pytest.raises(ValidationError):
        ZoneAnalyticsMetrics.model_validate(payload)


@pytest.mark.parametrize(
    ("gai_score", "missing_components", "calculation_status"),
    [
        (56.0, ["grid_risk"], "incomplete"),
        (None, [], "incomplete"),
        (None, ["grid_risk"], "complete"),
        (
            None,
            [
                "energy_deficit",
                "ev_to_charger_ratio",
                "traffic_throughput",
                "grid_risk",
            ],
            "incomplete",
        ),
        (None, ["grid_risk"], "unavailable"),
    ],
)
def test_incomplete_gai_rejects_inconsistent_status(
    gai_score, missing_components, calculation_status
):
    payload = _incomplete_zone_payload()
    payload["gai_score"] = gai_score
    payload["missing_components"] = missing_components
    payload["calculation_status"] = calculation_status

    with pytest.raises(ValidationError):
        ZoneAnalyticsMetrics.model_validate(payload)


def test_gai_weights_reject_values_that_change_the_proposed_weights():
    with pytest.raises(ValidationError, match="must retain proposed values"):
        GAIComponentWeights(energy_deficit=0.36)


def test_unknown_metrics_and_provenance_remain_null():
    payload = _complete_zone_payload()
    for field in (
        "demand_kwh_day",
        "supply_kwh_day",
        "deficit_kwh_day",
        "ev_count",
        "charger_count",
        "ev_to_charger_ratio",
        "traffic_throughput",
        "traffic_metric",
        "traffic_source",
        "grid_risk",
        "grid_risk_metric",
        "grid_risk_source",
        "source_ids",
        "source_names",
        "is_synthetic",
        "qa_flags",
    ):
        payload[field] = None
    payload["gai_components"] = {
        "energy_deficit_score": None,
        "ev_to_charger_ratio_score": None,
        "traffic_throughput_score": None,
        "grid_risk_score": None,
    }
    payload["gai_score"] = None
    payload["missing_components"] = [
        "energy_deficit",
        "ev_to_charger_ratio",
        "traffic_throughput",
        "grid_risk",
    ]
    payload["calculation_status"] = "unavailable"

    zone = ZoneAnalyticsMetrics.model_validate(payload)
    serialized = zone.model_dump(mode="json")
    assert serialized["demand_kwh_day"] is None
    assert serialized["ev_count"] is None
    assert serialized["traffic_throughput"] is None
    assert serialized["grid_risk"] is None
    assert serialized["source_ids"] is None
    assert serialized["is_synthetic"] is None


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("demand_kwh_day", -0.1),
        ("supply_kwh_day", -0.1),
        ("deficit_kwh_day", -0.1),
        ("ev_count", -1),
        ("charger_count", -1),
        ("ev_to_charger_ratio", -0.1),
        ("traffic_throughput", -0.1),
        ("gai_score", -0.1),
        ("gai_score", 100.1),
    ],
)
def test_analytics_metrics_reject_negative_values_and_out_of_range_gai(
    field, value
):
    payload = _complete_zone_payload()
    payload[field] = value

    with pytest.raises(ValidationError):
        ZoneAnalyticsMetrics.model_validate(payload)


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("ev_count", 1.5),
        ("charger_count", 1.5),
    ],
)
def test_analytics_metrics_reject_fractional_counts(field, value):
    payload = _complete_zone_payload()
    payload[field] = value

    with pytest.raises(ValidationError):
        ZoneAnalyticsMetrics.model_validate(payload)


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("ev_count", True),
        ("charger_count", False),
    ],
)
def test_analytics_metrics_reject_boolean_counts(field, value):
    payload = _complete_zone_payload()
    payload[field] = value

    with pytest.raises(ValidationError):
        ZoneAnalyticsMetrics.model_validate(payload)


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("demand_kwh_day", True),
        ("ev_to_charger_ratio", False),
        ("traffic_throughput", True),
        ("grid_risk", False),
        ("gai_score", True),
    ],
)
def test_analytics_metrics_reject_boolean_numeric_values(field, value):
    payload = _complete_zone_payload()
    payload[field] = value

    with pytest.raises(ValidationError):
        ZoneAnalyticsMetrics.model_validate(payload)


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("demand_kwh_day", float("nan")),
        ("supply_kwh_day", float("inf")),
        ("deficit_kwh_day", float("-inf")),
        ("ev_to_charger_ratio", float("nan")),
        ("traffic_throughput", float("inf")),
        ("grid_risk", float("nan")),
        ("gai_score", float("inf")),
    ],
)
def test_analytics_metrics_reject_non_finite_numbers(field, value):
    payload = _complete_zone_payload()
    payload[field] = value

    with pytest.raises(ValidationError):
        ZoneAnalyticsMetrics.model_validate(payload)


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("energy_deficit_score", -0.1),
        ("ev_to_charger_ratio_score", 1.1),
        ("traffic_throughput_score", float("nan")),
        ("grid_risk_score", float("inf")),
        ("energy_deficit_score", True),
    ],
)
def test_gai_component_scores_reject_values_outside_zero_to_one(field, value):
    scores = {
        "energy_deficit_score": 0.2,
        "ev_to_charger_ratio_score": 0.4,
        "traffic_throughput_score": 0.6,
        "grid_risk_score": 0.8,
    }
    scores[field] = value

    with pytest.raises(ValidationError):
        GAIComponentScores.model_validate(scores)


def test_zero_chargers_have_null_ratio_not_an_invented_number():
    payload = _complete_zone_payload()
    payload["charger_count"] = 0
    payload["ev_to_charger_ratio"] = None
    payload["gai_components"] = {
        "energy_deficit_score": 0.8,
        "ev_to_charger_ratio_score": None,
        "traffic_throughput_score": 0.4,
        "grid_risk_score": 0.2,
    }
    payload["gai_score"] = None
    payload["missing_components"] = ["ev_to_charger_ratio"]
    payload["calculation_status"] = "incomplete"

    zone = ZoneAnalyticsMetrics.model_validate(payload)
    assert zone.ev_to_charger_ratio is None

    payload["ev_to_charger_ratio"] = 0.0
    with pytest.raises(ValidationError):
        ZoneAnalyticsMetrics.model_validate(payload)


def test_traffic_and_grid_risk_values_require_source_specific_descriptions():
    payload = _complete_zone_payload()
    payload["traffic_metric"] = None

    with pytest.raises(ValidationError, match="traffic_metric and traffic_source"):
        ZoneAnalyticsMetrics.model_validate(payload)

    payload = _complete_zone_payload()
    payload["grid_risk_source"] = None
    with pytest.raises(ValidationError, match="grid_risk_metric and grid_risk_source"):
        ZoneAnalyticsMetrics.model_validate(payload)


def test_zone_metrics_page_reuses_existing_pagination_schema():
    zone = ZoneAnalyticsMetrics.model_validate(_complete_zone_payload())
    response = PaginatedZoneAnalyticsMetricsResponse(
        zones=[zone],
        pagination=PaginationMeta(limit=10, offset=0, returned=1, total=1),
    )

    assert response.pagination.returned == 1
    assert response.zones[0].zone_code == "PNQ-PAZ-01"


def test_zone_metrics_page_rejects_pagination_returned_mismatch():
    zone = ZoneAnalyticsMetrics.model_validate(_complete_zone_payload())

    with pytest.raises(ValidationError, match="must match the number of returned zones"):
        PaginatedZoneAnalyticsMetricsResponse(
            zones=[zone],
            pagination=PaginationMeta(limit=10, offset=0, returned=0, total=1),
        )


@pytest.mark.parametrize(
    ("data_status", "is_synthetic"),
    [
        ("verified", False),
        ("provisional", False),
        ("curated_seed", False),
        ("synthetic", True),
        ("unknown", False),
    ],
)
def test_data_status_is_independent_from_synthetic_flag(data_status, is_synthetic):
    payload = _complete_zone_payload()
    payload["data_status"] = data_status
    payload["is_synthetic"] = is_synthetic

    zone = ZoneAnalyticsMetrics.model_validate(payload)
    assert zone.data_status == data_status
    assert zone.is_synthetic is is_synthetic


def test_data_status_rejects_unrecognized_classification():
    payload = _complete_zone_payload()
    payload["data_status"] = "unverified"

    with pytest.raises(ValidationError):
        ZoneAnalyticsMetrics.model_validate(payload)


@pytest.mark.parametrize("field", ["zone_code", "model_version"])
def test_zone_metrics_reject_blank_code_and_model_version(field):
    payload = _complete_zone_payload()
    payload[field] = " \t "

    with pytest.raises(ValidationError):
        ZoneAnalyticsMetrics.model_validate(payload)


def test_analytics_run_requires_nonblank_run_id_and_model_version():
    response_payload = {
        "calculation_status": "unavailable",
        "model_version": "provisional-0.1",
        "zones": [],
    }

    with pytest.raises(ValidationError):
        AnalyticsRunResponse.model_validate(response_payload)

    response_payload["run_id"] = " \t "
    with pytest.raises(ValidationError):
        AnalyticsRunResponse.model_validate(response_payload)

    response_payload["run_id"] = "run-001"
    response_payload["model_version"] = "   "
    with pytest.raises(ValidationError):
        AnalyticsRunResponse.model_validate(response_payload)


def test_run_status_must_match_zone_statuses():
    complete_zone = ZoneAnalyticsMetrics.model_validate(_complete_zone_payload())
    incomplete_zone = ZoneAnalyticsMetrics.model_validate(_incomplete_zone_payload())

    valid_mixed_run = AnalyticsRunResponse(
        run_id="run-mixed",
        calculation_status="incomplete",
        model_version="provisional-0.1",
        zones=[complete_zone, incomplete_zone],
    )
    assert valid_mixed_run.calculation_status == "incomplete"

    with pytest.raises(ValidationError, match="must be 'incomplete'"):
        AnalyticsRunResponse(
            run_id="run-contradiction",
            calculation_status="complete",
            model_version="provisional-0.1",
            zones=[incomplete_zone],
        )

    with pytest.raises(ValidationError, match="must be 'complete'"):
        AnalyticsRunResponse(
            run_id="run-contradiction",
            calculation_status="incomplete",
            model_version="provisional-0.1",
            zones=[complete_zone],
        )


def test_empty_analytics_run_is_unavailable():
    response = AnalyticsRunResponse(
        run_id="run-empty",
        calculation_status="unavailable",
        model_version="provisional-0.1",
        zones=[],
    )

    assert response.zones == []

    for status in ("complete", "incomplete"):
        with pytest.raises(ValidationError, match="must be 'unavailable'"):
            AnalyticsRunResponse(
                run_id="run-empty",
                calculation_status=status,
                model_version="provisional-0.1",
                zones=[],
            )


def test_analytics_request_fields_are_provisional_and_validated():
    request = AnalyticsRunRequest(
        zone_codes=["PNQ-PAZ-01", "PNQ-PAZ-02"],
        include_synthetic=None,
    )

    assert request.zone_codes == ["PNQ-PAZ-01", "PNQ-PAZ-02"]

    with pytest.raises(ValidationError):
        AnalyticsRunRequest(zone_codes=["PNQ-PAZ-01", "PNQ-PAZ-01"])
