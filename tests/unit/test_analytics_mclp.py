import json
from datetime import datetime, timezone
from unittest.mock import Mock
from uuid import UUID, uuid4

import pytest
from app.services import analytics_mclp

from services.analytics.optimisation.pipeline import DEFAULT_CANDIDATES_PATH
from services.analytics.optimisation.schemas import CandidateSiteCollection, ZoneWeight
from services.etl.mapping.zone_adapter import CANONICAL_ZONE_IDS


def _stored_run(
    *,
    mode: str = "illustrative_demo",
    incomplete: str | None = None,
    null_score: str | None = None,
    zones: list[str] | None = None,
) -> dict:
    synthetic = mode == "illustrative_demo"
    codes = zones if zones is not None else list(CANONICAL_ZONE_IDS)
    metrics = []
    for code in codes:
        score = None if code == null_score or code == incomplete else 50.0
        status = "incomplete" if code == incomplete else "complete"
        metrics.append(
            {
                "zone_code": code,
                "data_status": "synthetic" if synthetic else "verified",
                "gai_components": {
                    "energy_deficit_score": None if status == "incomplete" else 0.5,
                    "ev_to_charger_ratio_score": 0.5,
                    "traffic_throughput_score": 0.5,
                    "grid_risk_score": 0.5,
                },
                "gai_score": score,
                "missing_components": ["energy_deficit"] if status == "incomplete" else [],
                "calculation_status": status,
                "model_version": "analytics-engine-test-v1",
                "is_synthetic": synthetic,
                "qa_flags": ["synthetic_demo_fixture"] if synthetic else None,
            }
        )
    return {
        "run_id": str(uuid4()),
        "calculation_status": "complete" if incomplete is None else "incomplete",
        "model_version": "analytics-engine-test-v1",
        "request_snapshot": {"zone_codes": None, "include_synthetic": synthetic},
        "scenario_snapshot": {
            "effective_provenance": {
                "include_synthetic_inputs": synthetic,
                "gai": {"model_version": "gai-test-v1"},
            }
        },
        "provenance_snapshot": {
            "orchestration": {
                "effective_include_synthetic_inputs": synthetic,
                "planning_boundary_provenance": [
                    {
                        "zone_code": code,
                        "source_id": "SYN-BOUNDARY",
                        "source_name": "Synthetic planning zones",
                        "is_synthetic": True,
                        "properties": {
                            "is_synthetic": True,
                            "data_status": "synthetic_pilot_boundary",
                        },
                    }
                    for code in CANONICAL_ZONE_IDS
                ],
            }
        },
        "created_at": datetime.now(timezone.utc),
        "completed_at": datetime.now(timezone.utc),
        "zones": metrics,
    }


def test_persisted_analytics_run_is_used_without_recalculating_gai(monkeypatch):
    stored = _stored_run()
    monkeypatch.setattr(analytics_mclp, "get_analytics_run", lambda *_: stored)
    collection = CandidateSiteCollection.model_validate(
        json.loads(DEFAULT_CANDIDATES_PATH.read_text(encoding="utf-8"))
    )
    monkeypatch.setattr(analytics_mclp, "_candidate_collection", lambda *_: collection)
    geography = (
        [
            ZoneWeight(zone_id=code, zone_name=f"Zone {i}", priority_weight=0)
            for i, code in enumerate(CANONICAL_ZONE_IDS)
        ],
        [
            analytics_mclp.ZoneCentroid(zone_id=code, latitude=18.5, longitude=73.8)
            for code in CANONICAL_ZONE_IDS
        ],
        ("BOUNDARY-SRC",),
        ("Synthetic planning zones",),
        "synthetic_pilot_boundary",
        True,
    )
    monkeypatch.setattr(analytics_mclp, "_load_geography", lambda *_: geography)
    monkeypatch.setattr(
        analytics_mclp,
        "build_coverage_matrix_with_routing",
        lambda **kwargs: (
            [[1] * len(kwargs["candidates"]) for _ in kwargs["zones"]],
            "haversine_circuity_estimate",
        ),
    )
    engine_run = Mock(side_effect=AssertionError("GAI must not be recalculated"))
    monkeypatch.setattr("services.analytics.engine.run_analytics", engine_run)
    result = analytics_mclp.optimise_from_analytics_run(
        object(),
        analytics_run_id=UUID(stored["run_id"]),
        input_mode="illustrative_demo",
        budget_inr=10_000_000,
        max_travel_minutes=15,
        avg_speed_kmph=25,
    )
    assert result.analytics_run_id == UUID(stored["run_id"])
    assert result.analytics_engine_model_version == "analytics-engine-test-v1"
    assert result.gai_model_version == "gai-test-v1"
    assert result.candidate_dataset_version == "0.2.0-canonical-paz"
    assert result.geography_is_synthetic is True
    engine_run.assert_not_called()


def test_real_mode_rejects_committed_demo_candidates():
    with pytest.raises(analytics_mclp.OptimisationConfigurationError, match="real candidate"):
        analytics_mclp._candidate_collection(DEFAULT_CANDIDATES_PATH, "real_data")


def test_configured_valid_real_candidate_collection_is_selectable(tmp_path):
    raw = json.loads(DEFAULT_CANDIDATES_PATH.read_text(encoding="utf-8"))
    raw["data_status"] = "observed"
    raw["is_synthetic"] = False
    raw["candidates"] = [raw["candidates"][0]]
    raw["candidates"][0]["data_status"] = "observed"
    raw["candidates"][0]["is_synthetic"] = False
    path = tmp_path / "configured-real-candidates.json"
    path.write_text(json.dumps(raw), encoding="utf-8")
    collection = analytics_mclp._candidate_collection(path, "real_data")
    assert collection.data_status == "observed"
    assert collection.is_synthetic is False


def test_candidate_collection_preserves_unknown_grid_feasibility():
    collection = analytics_mclp._candidate_collection(DEFAULT_CANDIDATES_PATH, "illustrative_demo")
    assert collection.candidates[0].grid_feasibility == "unknown"
    assert collection.data_status == "synthetic_demo"
    assert collection.is_synthetic is True


def test_postgis_geography_uses_projected_centroids_and_rejects_synthetic_real_mode():
    rows = [
        {
            "zone_code": code,
            "zone_name": f"Canonical {index}",
            "source_id": "SYN-BOUNDARY",
            "source_name": "Synthetic planning polygons",
            "is_synthetic": True,
            "properties": {"data_status": "synthetic_pilot_boundary", "is_synthetic": True},
            "srid": 4326,
            "is_valid": True,
            "is_empty": False,
            "longitude": 73.8 + index / 100,
            "latitude": 18.5 + index / 100,
        }
        for index, code in enumerate(CANONICAL_ZONE_IDS)
    ]

    class Rows:
        def mappings(self):
            return self

        def all(self):
            return rows

    class Connection:
        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def execute(self, statement):
            assert "ST_Transform" in str(statement)
            return Rows()

    class Database:
        def connect(self):
            return Connection()

    weights, centroids, source_ids, _, data_status, is_synthetic = analytics_mclp._load_geography(
        Database(), "illustrative_demo"
    )
    assert len(weights) == len(CANONICAL_ZONE_IDS)
    assert centroids[0].latitude == rows[0]["latitude"]
    assert source_ids == ("SYN-BOUNDARY",)
    assert data_status == "synthetic_pilot_boundary"
    assert is_synthetic is True
    with pytest.raises(analytics_mclp.OptimisationConfigurationError, match="conflicts"):
        analytics_mclp._load_geography(Database(), "real_data")


@pytest.mark.parametrize(
    "kwargs,match",
    [
        ({"mode": "real_data"}, "mode does not match"),
        ({"null_score": "PNQ-PAZ-01"}, "Stored analytics run is invalid"),
        ({"incomplete": "PNQ-PAZ-01"}, "incomplete or unavailable"),
        ({"zones": list(CANONICAL_ZONE_IDS[:-1])}, "each canonical pilot zone"),
        (
            {"zones": list(CANONICAL_ZONE_IDS[:-1]) + [CANONICAL_ZONE_IDS[0]]},
            "each canonical pilot zone",
        ),
    ],
)
def test_run_validation_rejects_mode_score_status_and_zone_mismatches(monkeypatch, kwargs, match):
    stored = _stored_run(**kwargs)
    monkeypatch.setattr(analytics_mclp, "get_analytics_run", lambda *_: stored)
    expected_error = (
        analytics_mclp.AnalyticsOptimisationInputError
        if kwargs.get("mode") == "real_data" or kwargs.get("incomplete")
        else analytics_mclp.InvalidPersistedAnalyticsRunError
    )
    with pytest.raises(expected_error, match=match):
        analytics_mclp._validated_run(object(), UUID(stored["run_id"]), "illustrative_demo")
    if kwargs.get("incomplete"):
        assert stored["calculation_status"] == "incomplete"
        assert stored["zones"][0]["gai_score"] is None


def test_candidate_schema_rejects_duplicate_ids_and_inconsistent_provenance():
    raw = json.loads(DEFAULT_CANDIDATES_PATH.read_text(encoding="utf-8"))
    raw["candidates"][1]["candidate_id"] = raw["candidates"][0]["candidate_id"]
    with pytest.raises(ValueError, match="unique"):
        CandidateSiteCollection.model_validate(raw)
    raw = json.loads(DEFAULT_CANDIDATES_PATH.read_text(encoding="utf-8"))
    raw["candidates"][0]["is_synthetic"] = False
    with pytest.raises(ValueError, match="must agree"):
        CandidateSiteCollection.model_validate(raw)


@pytest.mark.parametrize(
    "field,value",
    [
        ("latitude", True),
        ("longitude", float("inf")),
        ("capex_inr", float("nan")),
        ("capacity_kw", False),
    ],
)
def test_candidate_schema_rejects_boolean_and_nonfinite_numeric_values(field, value):
    raw = json.loads(DEFAULT_CANDIDATES_PATH.read_text(encoding="utf-8"))
    raw["candidates"][0][field] = value
    with pytest.raises(ValueError):
        CandidateSiteCollection.model_validate(raw)


def test_candidate_schema_rejects_unsupported_coordinate_crs():
    raw = json.loads(DEFAULT_CANDIDATES_PATH.read_text(encoding="utf-8"))
    raw["crs"] = "EPSG:3857"
    with pytest.raises(ValueError, match="EPSG:4326"):
        CandidateSiteCollection.model_validate(raw)


@pytest.mark.parametrize(
    "mutate",
    [
        lambda run: run["request_snapshot"].update(include_synthetic=False),
        lambda run: run["scenario_snapshot"]["effective_provenance"].update(
            include_synthetic_inputs=False
        ),
        lambda run: run["zones"][0].update(data_status="verified"),
        lambda run: run["zones"][0].update(is_synthetic=False),
        lambda run: run["provenance_snapshot"]["orchestration"]["planning_boundary_provenance"][0][
            "properties"
        ].update(data_status="verified"),
        lambda run: run["provenance_snapshot"]["orchestration"]["planning_boundary_provenance"][
            0
        ].update(is_synthetic=False),
    ],
)
def test_stored_run_rejects_contradictory_mode_provenance(monkeypatch, mutate):
    stored = _stored_run()
    mutate(stored)
    monkeypatch.setattr(analytics_mclp, "get_analytics_run", lambda *_: stored)
    with pytest.raises(analytics_mclp.InvalidPersistedAnalyticsRunError):
        analytics_mclp._validated_run(object(), UUID(stored["run_id"]), "illustrative_demo")


def test_stored_run_rejects_missing_boundary_provenance(monkeypatch):
    stored = _stored_run()
    stored["provenance_snapshot"]["orchestration"]["planning_boundary_provenance"].pop()
    monkeypatch.setattr(analytics_mclp, "get_analytics_run", lambda *_: stored)
    with pytest.raises(analytics_mclp.InvalidPersistedAnalyticsRunError, match="boundary"):
        analytics_mclp._validated_run(object(), UUID(stored["run_id"]), "illustrative_demo")


@pytest.mark.parametrize("field", ["source_id", "source_name"])
def test_stored_run_rejects_missing_boundary_source_identity(monkeypatch, field):
    stored = _stored_run()
    stored["provenance_snapshot"]["orchestration"]["planning_boundary_provenance"][0][field] = None
    monkeypatch.setattr(analytics_mclp, "get_analytics_run", lambda *_: stored)
    with pytest.raises(analytics_mclp.InvalidPersistedAnalyticsRunError, match="boundary"):
        analytics_mclp._validated_run(object(), UUID(stored["run_id"]), "illustrative_demo")


@pytest.mark.parametrize(
    "synthetic_status", ["synthetic_demo_provisional", "custom_synthetic_boundary"]
)
def test_real_mode_rejects_unknown_synthetic_boundary_status(monkeypatch, synthetic_status):
    stored = _stored_run()
    stored["request_snapshot"]["include_synthetic"] = False
    stored["scenario_snapshot"]["effective_provenance"]["include_synthetic_inputs"] = False
    stored["provenance_snapshot"]["orchestration"]["effective_include_synthetic_inputs"] = False
    for zone in stored["zones"]:
        zone["data_status"] = "verified"
        zone["is_synthetic"] = False
        zone["qa_flags"] = None
    for boundary in stored["provenance_snapshot"]["orchestration"]["planning_boundary_provenance"]:
        boundary["is_synthetic"] = False
        boundary["properties"]["is_synthetic"] = False
        boundary["properties"]["data_status"] = synthetic_status
    monkeypatch.setattr(analytics_mclp, "get_analytics_run", lambda *_: stored)
    with pytest.raises(analytics_mclp.InvalidPersistedAnalyticsRunError, match="synthetic"):
        analytics_mclp._validated_run(object(), UUID(stored["run_id"]), "real_data")


def test_retrieved_run_id_must_match_requested_id(monkeypatch):
    stored = _stored_run()
    monkeypatch.setattr(analytics_mclp, "get_analytics_run", lambda *_: stored)
    with pytest.raises(analytics_mclp.InvalidPersistedAnalyticsRunError, match="Retrieved run_id"):
        analytics_mclp._validated_run(object(), uuid4(), "illustrative_demo")


def test_validated_stored_response_run_id_must_match_requested_id(monkeypatch):
    stored = _stored_run()
    requested_id = UUID(stored["run_id"])
    original_validate = analytics_mclp.StoredAnalyticsRunResponse.model_validate.__func__

    def changed_response_id(cls, value, *args, **kwargs):
        parsed = original_validate(cls, value, *args, **kwargs)
        parsed.run_id = str(uuid4())
        return parsed

    monkeypatch.setattr(
        analytics_mclp.StoredAnalyticsRunResponse,
        "model_validate",
        classmethod(changed_response_id),
    )
    monkeypatch.setattr(analytics_mclp, "get_analytics_run", lambda *_: stored)
    with pytest.raises(
        analytics_mclp.InvalidPersistedAnalyticsRunError, match="Stored response run_id"
    ):
        analytics_mclp._validated_run(object(), requested_id, "illustrative_demo")


def test_geography_rejects_conflicting_database_property_provenance(monkeypatch):
    rows = [
        {
            "zone_code": code,
            "zone_name": f"Canonical {index}",
            "source_id": "SYN-BOUNDARY",
            "source_name": "Synthetic planning polygons",
            "is_synthetic": True,
            "properties": {"data_status": "synthetic_pilot_boundary", "is_synthetic": index != 0},
            "srid": 4326,
            "is_valid": True,
            "is_empty": False,
            "longitude": 73.8,
            "latitude": 18.5,
        }
        for index, code in enumerate(CANONICAL_ZONE_IDS)
    ]

    class Rows:
        def mappings(self):
            return self

        def all(self):
            return rows

    class Connection:
        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def execute(self, _statement):
            return Rows()

    class Database:
        def connect(self):
            return Connection()

    with pytest.raises(analytics_mclp.OptimisationConfigurationError, match="provenance"):
        analytics_mclp._load_geography(Database(), "illustrative_demo")


@pytest.mark.parametrize("identity_field", ["source_id", "source_name"])
def test_geography_rejects_planning_boundary_source_identity_mismatch(identity_field):
    rows = [
        {
            "zone_code": code,
            "zone_name": f"Canonical {index}",
            "source_id": "SYN-BOUNDARY",
            "source_name": "Synthetic planning polygons",
            "is_synthetic": True,
            "properties": {"data_status": "synthetic_pilot_boundary", "is_synthetic": True},
            "srid": 4326,
            "is_valid": True,
            "is_empty": False,
            "longitude": 73.8,
            "latitude": 18.5,
        }
        for index, code in enumerate(CANONICAL_ZONE_IDS)
    ]
    provenance = [
        {
            "zone_code": code,
            "source_id": "SYN-BOUNDARY",
            "source_name": "Synthetic planning polygons",
            "is_synthetic": True,
            "properties": {"data_status": "synthetic_pilot_boundary", "is_synthetic": True},
        }
        for code in CANONICAL_ZONE_IDS
    ]
    provenance[0][identity_field] = "DIFFERENT-SOURCE"

    class Rows:
        def mappings(self):
            return self

        def all(self):
            return rows

    class Connection:
        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def execute(self, _statement):
            return Rows()

    class Database:
        def connect(self):
            return Connection()

    with pytest.raises(analytics_mclp.OptimisationConfigurationError, match="conflicts"):
        analytics_mclp._load_geography(Database(), "illustrative_demo", provenance)


@pytest.mark.parametrize(
    "geometry_values",
    [(False, False), (True, True)],
)
def test_geography_rejects_invalid_or_empty_polygons(geometry_values):
    valid, empty = geometry_values
    rows = [
        {
            "zone_code": code,
            "zone_name": f"Canonical {index}",
            "source_id": "SYN-BOUNDARY",
            "source_name": "Synthetic planning polygons",
            "is_synthetic": True,
            "properties": {"data_status": "synthetic_pilot_boundary", "is_synthetic": True},
            "srid": 4326,
            "is_valid": valid if index == 0 else True,
            "is_empty": empty if index == 0 else False,
            "longitude": 73.8,
            "latitude": 18.5,
        }
        for index, code in enumerate(CANONICAL_ZONE_IDS)
    ]

    class Rows:
        def mappings(self):
            return self

        def all(self):
            return rows

    class Connection:
        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def execute(self, _statement):
            return Rows()

    class Database:
        def connect(self):
            return Connection()

    with pytest.raises(analytics_mclp.OptimisationConfigurationError, match="invalid geometry"):
        analytics_mclp._load_geography(Database(), "illustrative_demo")


def test_database_geography_rejects_unknown_synthetic_status_in_real_mode():
    rows = [
        {
            "zone_code": code,
            "zone_name": f"Canonical {index}",
            "source_id": "REAL-BOUNDARY",
            "source_name": "Planning boundary source",
            "is_synthetic": False,
            "properties": {
                "data_status": "synthetic_demo_provisional",
                "is_synthetic": False,
            },
            "srid": 4326,
            "is_valid": True,
            "is_empty": False,
            "longitude": 73.8,
            "latitude": 18.5,
        }
        for index, code in enumerate(CANONICAL_ZONE_IDS)
    ]

    class Rows:
        def mappings(self):
            return self

        def all(self):
            return rows

    class Connection:
        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def execute(self, _statement):
            return Rows()

    class Database:
        def connect(self):
            return Connection()

    with pytest.raises(analytics_mclp.OptimisationConfigurationError, match="synthetic"):
        analytics_mclp._load_geography(Database(), "real_data")


@pytest.mark.parametrize(
    "payload",
    [
        {"budget_inr": 10, "include_synthetic": False},
        {"budget_inr": 10, "include_synthetic": 1},
    ],
)
def test_export_mode_defaults_closed_and_requires_boolean_opt_in(payload):
    from services.analytics.service import (
        OptimisationExportModeError,
        export_pune_optimisation_artifacts,
    )

    if payload["include_synthetic"] is False:
        with pytest.raises(OptimisationExportModeError, match="Real-data exports"):
            export_pune_optimisation_artifacts(payload)
    else:
        with pytest.raises(ValueError):
            export_pune_optimisation_artifacts(payload)


def test_identical_inputs_produce_identical_mclp_results(monkeypatch):
    stored = _stored_run()
    monkeypatch.setattr(analytics_mclp, "get_analytics_run", lambda *_: stored)
    collection = analytics_mclp._candidate_collection(DEFAULT_CANDIDATES_PATH, "illustrative_demo")
    monkeypatch.setattr(analytics_mclp, "_candidate_collection", lambda *_: collection)
    geography = (
        [
            ZoneWeight(zone_id=code, zone_name=f"Zone {i}", priority_weight=0)
            for i, code in enumerate(CANONICAL_ZONE_IDS)
        ],
        [
            analytics_mclp.ZoneCentroid(zone_id=code, latitude=18.5, longitude=73.8)
            for code in CANONICAL_ZONE_IDS
        ],
        (),
        ("Synthetic planning zones",),
        "synthetic_pilot_boundary",
        True,
    )
    monkeypatch.setattr(analytics_mclp, "_load_geography", lambda *_: geography)
    monkeypatch.setattr(
        analytics_mclp,
        "build_coverage_matrix_with_routing",
        lambda **kwargs: (
            [[1] * len(kwargs["candidates"]) for _ in kwargs["zones"]],
            "haversine_circuity_estimate",
        ),
    )
    args = dict(
        engine=object(),
        analytics_run_id=UUID(stored["run_id"]),
        input_mode="illustrative_demo",
        budget_inr=10_000_000,
        max_travel_minutes=15,
        avg_speed_kmph=25,
    )
    first = analytics_mclp.optimise_from_analytics_run(**args)
    second = analytics_mclp.optimise_from_analytics_run(**args)
    assert first.result == second.result
