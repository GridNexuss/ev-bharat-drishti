from datetime import datetime, timezone
from uuid import uuid4

import pytest
from app.database.analytics_runs import (
    _json_snapshot,
    _validated_request_snapshot,
    _validated_response,
    get_analytics_run,
    get_analytics_zone_metrics,
    save_analytics_run,
)
from app.schemas.analytics import AnalyticsRunRequest, AnalyticsRunResponse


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


def test_zone_engine_model_version_must_match_run_engine_version() -> None:
    response = _response([_zone("PNQ-PAZ-01", model_version="gai-test-version")])
    response["model_version"] = "analytics-engine-test-version"
    with pytest.raises(ValueError, match="response is invalid"):
        _validated_response(response)


def test_engine_and_gai_versions_survive_repository_round_trip() -> None:
    class QueryResult:
        def __init__(self, row=None, values=None):
            self.row = row
            self.values = values or []

        def mappings(self):
            return self

        def one_or_none(self):
            return self.row

        def scalars(self):
            return self

        def all(self):
            return self.values

    class FakeRepositoryEngine:
        def __init__(self):
            self.parent = None
            self.metrics = []
            self.call_count = 0

        def begin(self):
            return self

        def connect(self):
            return self

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def execute(self, statement, parameters=None):
            self.call_count += 1
            if self.call_count == 1:
                values = {column.key: bind.value for column, bind in statement._values.items()}
                now = datetime.now(timezone.utc)
                self.parent = {
                    **values,
                    "created_at": now,
                    "completed_at": now,
                }
                return QueryResult()
            if self.call_count == 2:
                self.metrics = parameters
                return QueryResult()
            if self.call_count == 3:
                return QueryResult(row=self.parent)
            if self.call_count == 4:
                return QueryResult(values=[row["metrics"] for row in self.metrics])
            raise AssertionError(f"Unexpected repository statement: {statement}")

    repository = FakeRepositoryEngine()
    response = _response([_zone("PNQ-PAZ-01", model_version="analytics-engine-v9")])
    response["model_version"] = "analytics-engine-v9"
    run_id = save_analytics_run(
        repository,
        response,
        request_snapshot={"zone_codes": None, "include_synthetic": True},
        scenario_snapshot={
            "effective_provenance": {"gai": {"model_version": "gai-model-v4"}}
        },
    )

    retrieved = get_analytics_run(repository, run_id)
    assert retrieved is not None
    assert retrieved["model_version"] == "analytics-engine-v9"
    assert retrieved["zones"][0].model_version == "analytics-engine-v9"
    assert (
        retrieved["scenario_snapshot"]["effective_provenance"]["gai"]["model_version"]
        == "gai-model-v4"
    )


def test_rejects_inconsistent_zone_engine_model_versions() -> None:
    with pytest.raises(ValueError, match="response is invalid"):
        _validated_response(
            _response(
                [
                    _zone("PNQ-PAZ-01", model_version="test-model-v1"),
                    _zone("PNQ-PAZ-02", model_version="different-engine-v2"),
                ]
            )
        )


def test_json_snapshots_preserve_nulls_and_reject_non_json_values() -> None:
    assert _json_snapshot({"unknown": None}, "request_snapshot", required=True) == {"unknown": None}
    with pytest.raises(ValueError, match="finite JSON"):
        _json_snapshot({"invalid": float("nan")}, "scenario_snapshot")


def test_response_schema_validation_errors_are_rejected() -> None:
    value = _response([_zone("PNQ-PAZ-01", traffic_throughput=12)])
    with pytest.raises(ValueError, match="response is invalid"):
        _validated_response(value)


def test_request_snapshot_is_validated_and_requested_zones_must_match_results() -> None:
    request = AnalyticsRunRequest(zone_codes=[" PNQ-PAZ-01 "])
    assert _validated_request_snapshot(request, ["PNQ-PAZ-01"]) == {
        "zone_codes": ["PNQ-PAZ-01"],
        "include_synthetic": None,
    }

    with pytest.raises(ValueError, match="must match"):
        _validated_request_snapshot({"zone_codes": ["PNQ-PAZ-01"]}, ["PNQ-PAZ-02"])


def test_revalidates_mutated_analytics_response_model() -> None:
    response = AnalyticsRunResponse.model_validate(_response([_zone("PNQ-PAZ-01")]))
    response.zones[0].gai_score = 101

    with pytest.raises(ValueError, match="response is invalid"):
        _validated_response(response)


def test_revalidates_mutated_request_model() -> None:
    request = AnalyticsRunRequest(zone_codes=["PNQ-PAZ-01"])
    request.zone_codes.append("PNQ-PAZ-01")

    with pytest.raises(ValueError, match="request snapshot is invalid"):
        _validated_request_snapshot(request, ["PNQ-PAZ-01"])


@pytest.mark.parametrize("limit", [1.0, True, "2"])
def test_rejects_non_integer_pagination_limits(limit: object) -> None:
    with pytest.raises(ValueError, match="limit must be"):
        get_analytics_zone_metrics(None, uuid4(), limit=limit)  # type: ignore[arg-type]


@pytest.mark.parametrize("offset", [0.0, True, "2"])
def test_rejects_non_integer_pagination_offsets(offset: object) -> None:
    with pytest.raises(ValueError, match="offset must be"):
        get_analytics_zone_metrics(None, uuid4(), offset=offset)  # type: ignore[arg-type]
