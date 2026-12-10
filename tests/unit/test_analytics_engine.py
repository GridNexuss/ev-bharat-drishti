import pytest

from services.analytics.engine import run_analytics
from services.etl.mapping.zone_adapter import CANONICAL_ZONE_IDS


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
    assert one_zone.response["zones"][0]["gai_components"] == all_zones.response["zones"][0]["gai_components"]


def test_engine_rejects_unknown_zone_filter():
    with pytest.raises(ValueError, match="canonical"):
        run_analytics(run_id="run-invalid", zone_codes=["ZONE_01"])


def test_engine_requires_explicit_run_id_and_synthetic_policy():
    with pytest.raises(ValueError, match="run_id"):
        run_analytics(run_id=" ")
    with pytest.raises(ValueError, match="include_synthetic_inputs"):
        run_analytics(run_id="run-invalid", include_synthetic_inputs="yes")
