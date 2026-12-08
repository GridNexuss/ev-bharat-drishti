from uuid import uuid4

import pytest
from app.database.analytics_runs import _json_snapshot, _validated_response


def _zone(zone_code: str, **updates: object) -> dict[str, object]:
    value: dict[str, object] = {
        "zone_code": zone_code,
        "data_status": "synthetic",
        "demand_kwh_day": None,
        "supply_kwh_day": None,
        "deficit_kwh_day": None,
        "ev_count": None,
        "charger_count": None,
        "ev_to_charger_ratio": None,
        "gai_components": {
            "energy_deficit_score": 0.5,
            "ev_to_charger_ratio_score": 0.4,
            "traffic_throughput_score": 0.6,
            "grid_risk_score": 0.3,
        },
        "gai_score": 45,
        "missing_components": [],
        "calculation_status": "complete",
        "model_version": "test-model-v1",
        "source_ids": ["SYNTHETIC-01"],
        "source_names": ["Synthetic test seed"],
        "is_synthetic": True,
        "qa_flags": ["unverified_sample_seed"],
    }
    value.update(updates)
    return value


def _response(zones: list[dict[str, object]]) -> dict[str, object]:
    return {
        "run_id": str(uuid4()),
        "calculation_status": "complete",
        "model_version": "test-model-v1",
        "zones": zones,
    }


def test_validates_uuid_metrics_and_preserves_null_synthetic_provenance() -> None:
    parsed = _validated_response(_response([_zone("PNQ-PAZ-01")]))

    assert parsed.zones[0].demand_kwh_day is None
    assert parsed.zones[0].is_synthetic is True
    assert parsed.zones[0].qa_flags == ["unverified_sample_seed"]


def test_rejects_non_uuid_run_id() -> None:
    value = _response([_zone("PNQ-PAZ-01")])
    value["run_id"] = "run-123"

    with pytest.raises(ValueError, match="response is invalid"):
        _validated_response(value)


def test_rejects_duplicate_zone_metrics() -> None:
    with pytest.raises(ValueError, match="duplicate zone metrics"):
        _validated_response(_response([_zone("PNQ-PAZ-01"), _zone("PNQ-PAZ-01")]))


def test_rejects_zone_model_version_mismatch() -> None:
    with pytest.raises(ValueError, match="must match"):
        _validated_response(_response([_zone("PNQ-PAZ-01", model_version="other")]))


def test_json_snapshots_preserve_nulls_and_reject_non_json_values() -> None:
    assert _json_snapshot({"unknown": None}, "request_snapshot", required=True) == {
        "unknown": None
    }
    with pytest.raises(ValueError, match="finite JSON"):
        _json_snapshot({"invalid": float("nan")}, "scenario_snapshot")


def test_response_schema_validation_errors_are_rejected() -> None:
    value = _response([_zone("PNQ-PAZ-01", traffic_throughput=12)])
    with pytest.raises(ValueError, match="response is invalid"):
        _validated_response(value)
