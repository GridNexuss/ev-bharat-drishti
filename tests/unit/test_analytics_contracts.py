import pytest

from services.analytics.contracts import AnalyticsEngineResult


def test_build_normalizes_result_collections():
    result = AnalyticsEngineResult.build(
        response={"run_id": "run-1"},
        excluded_stations=[{"station_id": "station-1"}],
        scenario_provenance={"include_synthetic": False},
        input_provenance={"demand": {"status": "missing"}},
    )

    assert result.response == {"run_id": "run-1"}
    assert result.excluded_stations == ({"station_id": "station-1"},)
    assert result.scenario_provenance["include_synthetic"] is False
    assert result.input_provenance["demand"]["status"] == "missing"


def test_result_rejects_non_mapping_response():
    with pytest.raises(TypeError, match="response must be a mapping"):
        AnalyticsEngineResult(response=[], excluded_stations=())


def test_result_rejects_invalid_excluded_station_record():
    with pytest.raises(TypeError, match="Each excluded station"):
        AnalyticsEngineResult(
            response={},
            excluded_stations=({"station_id": "ok"}, "invalid"),
        )
