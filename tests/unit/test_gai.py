import pytest

from services.analytics.gai.deficit import calculate_zone_indicators
from services.analytics.gai.model import calculate_gai
from services.analytics.gai.normalization import normalize_values


@pytest.fixture
def sample_zone():
    return {
        "zone_id": "PNQ-PAZ-01",
        "demand_kwh_day": 1200.0,
        "supply_kwh_day": 800.0,
        "ev_count": 5000,
        "charger_count": 20,
    }


def test_calculates_energy_deficit(sample_zone):
    result = calculate_zone_indicators(sample_zone)

    assert result["deficit_kwh_day"] == 400.0


def test_zero_deficit_when_supply_exceeds_demand(sample_zone):
    sample_zone["supply_kwh_day"] = 1500.0

    result = calculate_zone_indicators(sample_zone)

    assert result["deficit_kwh_day"] == 0.0


def test_calculates_ev_charger_ratio(sample_zone):
    result = calculate_zone_indicators(sample_zone)

    assert result["ev_charger_ratio"] == 250.0
    assert result["ratio_status"] == "calculated"


def test_missing_demand_preserves_unknown_deficit(sample_zone):
    sample_zone["demand_kwh_day"] = None

    result = calculate_zone_indicators(sample_zone)

    assert result["deficit_kwh_day"] is None
    assert "deficit" in result["missing_components"]


def test_missing_supply_preserves_unknown_deficit(sample_zone):
    sample_zone["supply_kwh_day"] = None

    result = calculate_zone_indicators(sample_zone)

    assert result["deficit_kwh_day"] is None


def test_zero_chargers_produces_unknown_ratio(sample_zone):
    sample_zone["charger_count"] = 0

    result = calculate_zone_indicators(sample_zone)

    assert result["ev_charger_ratio"] is None
    assert result["ratio_status"] == "zero_operational_chargers"


def test_missing_ev_count_produces_unknown_ratio(sample_zone):
    sample_zone["ev_count"] = None

    result = calculate_zone_indicators(sample_zone)

    assert result["ev_charger_ratio"] is None
    assert result["ratio_status"] == "missing_input"


@pytest.mark.parametrize(
    "field",
    ["demand_kwh_day", "supply_kwh_day", "ev_count", "charger_count"],
)
@pytest.mark.parametrize("invalid_value", [-1, float("nan"), float("inf"), True])
def test_rejects_invalid_numeric_inputs(sample_zone, field, invalid_value):
    sample_zone[field] = invalid_value

    with pytest.raises(ValueError):
        calculate_zone_indicators(sample_zone)


def test_rejects_missing_required_field(sample_zone):
    del sample_zone["charger_count"]

    with pytest.raises(ValueError, match="charger_count"):
        calculate_zone_indicators(sample_zone)


def test_rejects_empty_zone_id(sample_zone):
    sample_zone["zone_id"] = ""

    with pytest.raises(ValueError, match="zone_id"):
        calculate_zone_indicators(sample_zone)

def test_min_max_normalization():
    result = normalize_values([100, 300, 500])

    assert result == [0.0, 0.5, 1.0]


def test_normalization_preserves_missing_values():
    result = normalize_values([100, None, 500])

    assert result == [0.0, None, 1.0]


def test_equal_values_receive_neutral_score():
    result = normalize_values([50, 50, 50])

    assert result == [0.5, 0.5, 0.5]


def test_single_value_receives_neutral_score():
    result = normalize_values([100])

    assert result == [0.5]


def test_all_missing_values_remain_missing():
    result = normalize_values([None, None, None])

    assert result == [None, None, None]


@pytest.mark.parametrize(
    "invalid_value",
    [float("nan"), float("inf"), True, "100"],
)
def test_normalization_rejects_invalid_values(invalid_value):
    with pytest.raises(ValueError):
        normalize_values([invalid_value])


def test_normalization_accepts_negative_values():
    assert normalize_values([-10, 0, 10]) == [0.0, 0.5, 1.0]

def make_gai_zone(zone_id, demand, supply, evs, chargers, traffic, grid):
    return {
        "zone_id": zone_id,
        "demand_kwh_day": demand,
        "supply_kwh_day": supply,
        "ev_count": evs,
        "charger_count": chargers,
        "traffic_throughput": traffic,
        "traffic_metric": "vehicles_per_day",
        "traffic_source": "synthetic_test",
        "grid_risk": grid,
        "data_status": "synthetic_demo",
    }


@pytest.fixture
def gai_zones():
    return [
        make_gai_zone(
            "PNQ-PAZ-01", 1000, 500, 1000, 10, 1000, 0.2
        ),
        make_gai_zone(
            "PNQ-PAZ-02", 1000, 800, 1000, 20, 2000, 0.5
        ),
        make_gai_zone(
            "PNQ-PAZ-03", 1000, 1000, 1000, 50, 3000, 0.8
        ),
    ]


def test_calculates_weighted_gai_score(gai_zones):
    results = calculate_gai(gai_zones)

    assert len(results) == 3
    assert all(result["score_status"] == "calculated" for result in results)
    assert all(result["gai_score"] is not None for result in results)

    assert results[0]["gai_score"] == 60.0
    assert results[2]["gai_score"] == 40.0


def test_higher_component_values_produce_higher_inadequacy_score(gai_zones):
    results = calculate_gai(gai_zones)

    assert (
        results[0]["gai_score"]
        > results[1]["gai_score"]
        > results[2]["gai_score"]
    )


def test_missing_component_does_not_produce_overall_score(gai_zones):
    gai_zones[0]["grid_risk"] = None

    results = calculate_gai(gai_zones)

    assert results[0]["gai_score"] is None
    assert results[0]["score_status"] == "incomplete_data"
    assert "grid_risk" in results[0]["missing_components"]


def test_missing_component_weight_is_not_redistributed(gai_zones):
    gai_zones[0]["grid_risk"] = None

    results = calculate_gai(gai_zones)

    assert results[0]["gai_score"] is None
    assert results[0]["component_weights"]["grid_risk"] == 0.15


def test_rejects_duplicate_zone_ids(gai_zones):
    gai_zones[1]["zone_id"] = gai_zones[0]["zone_id"]

    with pytest.raises(ValueError, match="Duplicate"):
        calculate_gai(gai_zones)


def test_rejects_incomparable_traffic_metrics(gai_zones):
    gai_zones[1]["traffic_metric"] = "vehicles_per_hour"

    with pytest.raises(ValueError, match="traffic_metric"):
        calculate_gai(gai_zones)


@pytest.mark.parametrize("invalid_grid_risk", [-0.1, 1.1, float("nan"), True])
def test_rejects_invalid_grid_risk(gai_zones, invalid_grid_risk):
    gai_zones[0]["grid_risk"] = invalid_grid_risk

    with pytest.raises(ValueError, match="grid_risk"):
        calculate_gai(gai_zones)


def test_rejects_missing_required_gai_field(gai_zones):
    del gai_zones[0]["traffic_source"]

    with pytest.raises(ValueError, match="traffic_source"):
        calculate_gai(gai_zones)


def test_empty_zone_list_returns_empty_result():
    assert calculate_gai([]) == []


def test_gai_result_contains_model_metadata(gai_zones):
    result = calculate_gai(gai_zones)[0]

    assert result["gai_model_version"] == "1.0.0"
    assert result["normalization_method"] == "min_max"
    assert result["component_weights"]["deficit"] == 0.35


def test_missing_traffic_metadata_is_allowed_when_throughput_is_missing(gai_zones):
    for zone in gai_zones:
        zone["traffic_throughput"] = None
        zone["traffic_metric"] = None
        zone["traffic_source"] = None

    results = calculate_gai(gai_zones)

    assert all(result["component_scores"]["traffic_throughput"] is None for result in results)
    assert all(result["gai_score"] is None for result in results)


def test_missing_traffic_metadata_is_rejected_when_throughput_exists(gai_zones):
    gai_zones[0]["traffic_metric"] = None

    with pytest.raises(ValueError, match="traffic_metric"):
        calculate_gai(gai_zones)


def test_traffic_metric_comparison_ignores_zones_without_traffic(gai_zones):
    gai_zones[1]["traffic_throughput"] = None
    gai_zones[1]["traffic_metric"] = None
    gai_zones[1]["traffic_source"] = None

    results = calculate_gai(gai_zones)

    assert results[1]["component_scores"]["traffic_throughput"] is None


def test_incomparable_populated_traffic_metrics_are_rejected(gai_zones):
    gai_zones[1]["traffic_throughput"] = None
    gai_zones[1]["traffic_metric"] = None
    gai_zones[1]["traffic_source"] = None
    gai_zones[2]["traffic_metric"] = "vehicles_per_hour"

    with pytest.raises(ValueError, match="traffic_metric"):
        calculate_gai(gai_zones)


def test_gai_exposes_normalization_bounds_for_reproducibility(gai_zones):
    results = calculate_gai(gai_zones)

    bounds = results[0]["normalization_bounds"]
    assert bounds["deficit"] == {"minimum": 0.0, "maximum": 500.0}
    assert bounds["ev_charger_ratio"] == {"minimum": 20.0, "maximum": 100.0}
    assert bounds["traffic_throughput"] == {"minimum": 1000, "maximum": 3000}
    assert bounds["grid_risk"] == {"minimum": 0.2, "maximum": 0.8}
