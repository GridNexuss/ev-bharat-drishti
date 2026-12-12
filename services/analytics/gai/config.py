
"""Configuration for the EV Bharat Drishti Gap Assessment Index."""

GAI_MODEL_VERSION = "1.0.0"

GAI_WEIGHTS = {
    "deficit": 0.35,
    "ev_charger_ratio": 0.25,
    "traffic_throughput": 0.25,
    "grid_risk": 0.15,
}

NORMALIZATION_METHOD = "min_max"

# When every comparable zone has the same component value,
# assign 0.5 so that the component contributes neutrally.
EQUAL_VALUE_NORMALIZED_SCORE = 0.5

GAI_SCORE_MIN = 0.0
GAI_SCORE_MAX = 100.0

REQUIRED_ZONE_FIELDS = {
    "zone_id",
    "demand_kwh_day",
    "supply_kwh_day",
    "ev_count",
    "charger_count",
    "traffic_throughput",
    "traffic_metric",
    "traffic_source",
    "grid_risk",
    "data_status",
}

COMPONENT_WEIGHTS = {
    "deficit": GAI_WEIGHTS["deficit"],
    "ev_charger_ratio": GAI_WEIGHTS["ev_charger_ratio"],
    "traffic_throughput": GAI_WEIGHTS["traffic_throughput"],
    "grid_risk": GAI_WEIGHTS["grid_risk"],
}
