"""Unit tests for canonical zone mapping, spatial aggregation, and supply contract."""

from __future__ import annotations

from pathlib import Path

import pytest

from services.etl.ingestion.station_importer import ingest_stations_geojson
from services.etl.mapping.zone_adapter import (
    CANONICAL_ZONE_IDS,
    adapt_zone_record,
    assign_zones_to_stations,
    group_stations_by_zone,
    is_eligible_public_supply_station,
    prepare_zone_supply_inputs,
    resolve_canonical_zone_id,
)
from services.etl.validation.qa_checks import run_station_qa_pipeline

ROOT = Path(__file__).resolve().parents[3]
OSM_GEOJSON = ROOT / "data" / "processed" / "pune_osm_stations_raw.geojson"


def test_legacy_zone_id_mapping_and_record_adapter() -> None:
    assert resolve_canonical_zone_id("ZONE_01") == "PNQ-PAZ-01"
    assert resolve_canonical_zone_id("ZONE_10") == "PNQ-PAZ-10"
    assert resolve_canonical_zone_id("PUNE-01") == "PNQ-PAZ-01"
    assert resolve_canonical_zone_id("PUNE-02") == "PNQ-PAZ-02"
    assert resolve_canonical_zone_id("PNQ-PAZ-05") == "PNQ-PAZ-05"
    assert resolve_canonical_zone_id("UNKNOWN-99") is None

    adapted = adapt_zone_record({"zone_id": "ZONE_01", "demand_kwh": 1200})
    assert adapted["zone_id"] == "PNQ-PAZ-01"
    assert adapted["legacy_zone_id"] == "ZONE_01"
    assert adapted["demand_kwh"] == 1200


def test_pune_osm_spatial_assignment_preserves_provenance_and_leaves_outside_none() -> None:
    raw_records = ingest_stations_geojson(
        OSM_GEOJSON,
        source_name="OpenStreetMap Overpass",
        source_url="https://overpass-api.de/api/interpreter",
    )
    qa_records = run_station_qa_pipeline(raw_records)["records"]

    mapped = assign_zones_to_stations(qa_records)
    assert len(mapped) == 38
    assigned = [r for r in mapped if r["zone_id"] is not None]
    assert {r["zone_id"] for r in assigned}.issubset(set(CANONICAL_ZONE_IDS))
    assert len(assigned) >= 1
    assert assigned[0]["zone_boundary_provenance"]["data_status"] == "synthetic_pilot_boundary"
    assert assigned[0]["zone_boundary_provenance"]["is_synthetic"] is True

    outside_station = [{"source_record_id": "OUTSIDE-1", "latitude": 19.076, "longitude": 72.877}]
    outside_mapped = assign_zones_to_stations(outside_station)
    assert outside_mapped[0]["zone_id"] is None
    assert outside_mapped[0]["zone_assignment_status"] == "outside"


def test_overlapping_boundaries_are_ambiguous_and_not_double_counted() -> None:
    overlapping_zones = [
        {
            "type": "Feature",
            "properties": {"zone_id": "PNQ-PAZ-01", "data_status": "synthetic_pilot_boundary"},
            "geometry": {
                "type": "Polygon",
                "coordinates": [
                    [
                        [73.70, 18.50],
                        [73.80, 18.50],
                        [73.80, 18.60],
                        [73.70, 18.60],
                        [73.70, 18.50],
                    ]
                ],
            },
        },
        {
            "type": "Feature",
            "properties": {"zone_id": "PNQ-PAZ-02", "data_status": "synthetic_pilot_boundary"},
            "geometry": {
                "type": "Polygon",
                "coordinates": [
                    [
                        [73.75, 18.50],
                        [73.85, 18.50],
                        [73.85, 18.60],
                        [73.75, 18.60],
                        [73.75, 18.50],
                    ]
                ],
            },
        },
    ]
    station = {"source_record_id": "OVERLAP-1", "latitude": 18.55, "longitude": 73.77}
    mapped = assign_zones_to_stations([station], zone_features=overlapping_zones)
    assert len(mapped) == 1
    assert mapped[0]["zone_id"] is None
    assert mapped[0]["zone_assignment_status"] == "ambiguous"
    assert mapped[0]["candidate_zone_ids"] == ["PNQ-PAZ-01", "PNQ-PAZ-02"]

    grouped = group_stations_by_zone(mapped)
    assert len(grouped["PNQ-PAZ-01"]) == 0
    assert len(grouped["PNQ-PAZ-02"]) == 0
    assert len(grouped["UNASSIGNED"]) == 1


def test_existing_zone_id_is_validated_spatially() -> None:
    station = {
        "source_record_id": "MISMATCH-1",
        "zone_id": "PNQ-PAZ-10",
        "latitude": 18.5912,
        "longitude": 73.7389,
    }
    mapped = assign_zones_to_stations([station])
    assert mapped[0]["zone_id"] == "PNQ-PAZ-01"
    assert mapped[0]["reported_zone_id"] == "PNQ-PAZ-10"
    assert mapped[0]["zone_assignment_mismatch"] is True


def test_supply_eligibility_nested_geojson_and_synthetic_exclusions() -> None:
    base = {
        "source_record_id": "OSM-NODE-1",
        "qa_status": "passed",
        "reported_status": "operational",
        "access_classification": "OPEN",
        "raw_payload": {"properties": {"access_raw": "yes"}},
        "total_power_kw": 60.0,
        "is_synthetic": False,
    }
    assert is_eligible_public_supply_station(base) is True
    assert is_eligible_public_supply_station({**base, "is_synthetic": True}) is False
    assert (
        is_eligible_public_supply_station(
            {**base, "is_synthetic": True}, include_synthetic=True
        )
        is True
    )
    assert (
        is_eligible_public_supply_station(
            {**base, "is_synthetic": True, "data_status": "unverified_sample_seed"},
            include_synthetic=True,
        )
        is False
    )
    assert (
        is_eligible_public_supply_station(
            {**base, "raw_payload": {"properties": {"access_raw": "private"}}}
        )
        is False
    )
    assert (
        is_eligible_public_supply_station(
            {**base, "raw_payload": {"properties": {"data_status": "unverified_sample_seed"}}}
        )
        is False
    )


def test_prepare_zone_supply_inputs_requires_explicit_scenario_parameters() -> None:
    sample = [
        {
            "source_record_id": "OSM-NODE-VALID",
            "latitude": 18.5912,
            "longitude": 73.7389,
            "qa_status": "passed",
            "reported_status": "operational",
            "access_classification": "OPEN",
            "raw_payload": {"properties": {"access_raw": "yes"}},
            "total_power_kw": 50.0,
            "is_synthetic": False,
        }
    ]
    with pytest.raises(TypeError):
        prepare_zone_supply_inputs(sample)  # type: ignore[call-arg]

    with pytest.raises(ValueError):
        prepare_zone_supply_inputs(
            sample, utilisation_factor=1.5, operating_hours_per_day=16.0
        )

    result = prepare_zone_supply_inputs(
        sample, utilisation_factor=0.30, operating_hours_per_day=18.0
    )
    assert len(result["eligible_stations"]) == 1
    station = result["eligible_stations"][0]
    assert station["utilisation_factor"] == 0.30
    assert station["operating_hours_per_day"] == 18.0
    assert station["station_accessibility"] == "yes"
    assert station["zone_boundary_provenance"]["is_synthetic"] is True


def test_supply_contract_zero_utilisation_and_null_connectors() -> None:
    import pytest

    from services.etl.mapping.zone_adapter import build_supply_station_contract

    station = {
        "source_record_id": "OSM-NODE-ZERO",
        "zone_code": "PNQ-PAZ-01",
        "qa_status": "passed",
        "reported_status": "operational",
        "access_classification": "open",
        "raw_payload": {"properties": {"access_raw": "yes"}},
        "total_power_kw": 60.0,
        "connectors": None,
        "is_synthetic": True,
    }
    contract = build_supply_station_contract(
        station, utilisation_factor=0.0, operating_hours_per_day=12.0
    )
    assert contract["utilisation_factor"] == 0.0
    assert contract["connectors"] is None
    assert contract["access_classification"] == "OPEN"
    assert contract["is_synthetic"] is True

    with pytest.raises(ValueError):
        build_supply_station_contract(
            station, utilisation_factor=None, operating_hours_per_day=12.0  # type: ignore[arg-type]
        )


def test_prepare_zone_supply_inputs_synthetic_modes_and_provenance() -> None:
    from services.etl.mapping.zone_adapter import prepare_zone_supply_inputs

    synth_station = {
        "source_record_id": "SYNTH-01",
        "zone_code": "PNQ-PAZ-01",
        "zone_assignment_status": "assigned",
        "qa_status": "passed",
        "reported_status": "operational",
        "access_classification": "OPEN",
        "raw_payload": {"properties": {"access_raw": "yes"}},
        "total_power_kw": 50.0,
        "is_synthetic": True,
    }
    seed_station = {
        **synth_station,
        "source_record_id": "SEED-01",
        "data_status": "unverified_sample_seed",
    }

    real_mode = prepare_zone_supply_inputs(
        [synth_station, seed_station],
        utilisation_factor=0.5,
        operating_hours_per_day=12.0,
        pre_assigned=True,
    )
    assert len(real_mode["eligible_stations"]) == 0
    assert real_mode["scenario_provenance"]["include_synthetic"] is False
    excluded_reasons = {
        s["source_record_id"]: s["exclusion_reasons"] for s in real_mode["excluded_stations"]
    }
    assert "synthetic_station" in excluded_reasons["SYNTH-01"]
    assert "unverified_sample_seed" in excluded_reasons["SEED-01"]

    demo_mode = prepare_zone_supply_inputs(
        [synth_station, seed_station],
        utilisation_factor=0.5,
        operating_hours_per_day=12.0,
        include_synthetic=True,
        pre_assigned=True,
    )
    assert len(demo_mode["eligible_stations"]) == 1
    assert demo_mode["eligible_stations"][0]["source_record_id"] == "SYNTH-01"
    assert demo_mode["eligible_stations"][0]["is_synthetic"] is True
    assert demo_mode["scenario_provenance"]["include_synthetic"] is True
    assert len(demo_mode["excluded_stations"]) == 1
    assert demo_mode["excluded_stations"][0]["source_record_id"] == "SEED-01"


def test_station_normalizer_preserves_raw_payload_provenance_and_separate_access() -> None:
    from services.etl.cleaning.station_normalizer import normalize_station_record

    raw = {
        "source_id": "SRC-OSM-01",
        "source_record_id": "SYNTH-STATION-777",
        "source_name": "OpenStreetMap Overpass",
        "source_url": "https://example.invalid/synthetic-station-777",
        "access_classification": "open",
        "station_name": "Synthetic Station Gamma",
        "operator": "ExampleChargeCo",
        "latitude": 18.56,
        "longitude": 73.78,
        "connectors": ["ccs-2"],
        "charger_count": 4,
        "total_power_kw": 120.0,
        "reported_status": "active",
        "is_synthetic": None,
        "raw_payload": {
            "type": "Feature",
            "properties": {"raw_tags": {"access": "yes"}},
        },
    }
    norm = normalize_station_record(raw)
    assert norm["source_id"] == "SRC-OSM-01"
    assert norm["access_classification"] == "OPEN"
    assert norm["station_accessibility"] == "yes"
    assert norm["is_synthetic"] is None
    assert norm["charger_count"] == 4
    assert norm["total_power_kw"] == 120.0
    assert norm["raw_payload"]["properties"]["raw_tags"]["access"] == "yes"


def test_unknown_is_synthetic_remains_null_and_ineligible_in_both_modes() -> None:
    station = {
        "source_record_id": "UNK-SYN-1",
        "zone_code": "PNQ-PAZ-01",
        "zone_assignment_status": "assigned",
        "qa_status": "passed",
        "reported_status": "operational",
        "access_classification": "OPEN",
        "station_accessibility": "yes",
        "total_power_kw": 50.0,
    }
    for include_syn in (False, True):
        res = prepare_zone_supply_inputs(
            [station],
            utilisation_factor=0.4,
            operating_hours_per_day=16.0,
            include_synthetic=include_syn,
            pre_assigned=True,
        )
        assert res["eligible_stations"] == []
        assert len(res["excluded_stations"]) == 1
        excluded = res["excluded_stations"][0]
        assert excluded["is_synthetic"] is None
        assert "unknown_synthetic_classification" in excluded["exclusion_reasons"]


def test_zone_supply_completeness_distinguishes_complete_partial_and_unknown() -> None:
    valid_paz1 = {
        "source_record_id": "PAZ1-OK",
        "zone_code": "PNQ-PAZ-01",
        "zone_assignment_status": "assigned",
        "qa_status": "passed",
        "reported_status": "operational",
        "access_classification": "OPEN",
        "station_accessibility": "yes",
        "total_power_kw": 60.0,
        "is_synthetic": False,
    }
    valid_paz2 = {**valid_paz1, "source_record_id": "PAZ2-OK", "zone_code": "PNQ-PAZ-02"}
    excluded_paz2 = {
        **valid_paz2,
        "source_record_id": "PAZ2-NOPWR",
        "total_power_kw": None,
    }

    res = prepare_zone_supply_inputs(
        [valid_paz1, valid_paz2, excluded_paz2],
        utilisation_factor=0.3,
        operating_hours_per_day=16.0,
        pre_assigned=True,
    )
    summary = res["zone_input_summary"]
    assert set(summary.keys()) == set(CANONICAL_ZONE_IDS)
    assert summary["PNQ-PAZ-01"]["supply_completeness"] == "complete"
    assert summary["PNQ-PAZ-01"]["total_assigned_station_count"] == 1
    assert summary["PNQ-PAZ-01"]["excluded_station_count"] == 0

    assert summary["PNQ-PAZ-02"]["supply_completeness"] == "partial"
    assert summary["PNQ-PAZ-02"]["eligible_station_count"] == 1
    assert summary["PNQ-PAZ-02"]["excluded_station_count"] == 1
    assert summary["PNQ-PAZ-02"]["total_assigned_station_count"] == 2
    assert summary["PNQ-PAZ-02"]["exclusion_reason_counts"] == {
        "missing_or_invalid_power_kw": 1
    }

    assert summary["PNQ-PAZ-03"]["supply_completeness"] == "unknown"
    assert summary["PNQ-PAZ-03"]["supply_input_status"] == "unknown"


def test_quarantine_zone_metric_inputs_and_unique_demand_rows() -> None:
    from services.etl.mapping.zone_adapter import (
        quarantine_zone_metric_inputs,
        validate_unique_demand_rows,
    )

    result = quarantine_zone_metric_inputs(
        {
            "PNQ-PAZ-01": {
                "value": 1200.0,
                "metric": "vehicles_per_day",
                "source_id": "SRC-TRAFFIC-01",
                "data_status": "provisional",
            },
            "PNQ-PAZ-02": {
                "value": 850.0,
                "metric": "vehicles_per_day",
                "data_status": "provisional",
            },
            "PNQ-PAZ-03": {
                "value": None,
                "data_status": "unknown",
            },
        },
        metric_name="traffic_throughput",
    )
    assert set(result["accepted"].keys()) == {"PNQ-PAZ-01", "PNQ-PAZ-03"}
    assert result["accepted"]["PNQ-PAZ-03"]["value"] is None
    assert len(result["quarantined"]) == 1
    assert result["quarantined"][0]["zone_code"] == "PNQ-PAZ-02"
    assert result["warnings"][0]["code"] == "quarantined_missing_provenance"

    valid_rows = validate_unique_demand_rows(
        [
            {"zone_id": "ZONE_01", "vehicle_type": "e-2w", "vehicle_count": 500},
            {"zone_code": "PNQ-PAZ-01", "vehicle_type": "E-4W", "vehicle_count": 200},
        ]
    )
    assert valid_rows[0]["zone_code"] == "PNQ-PAZ-01"
    assert valid_rows[0]["vehicle_type"] == "E-2W"

    with pytest.raises(ValueError, match="Duplicate demand record"):
        validate_unique_demand_rows(
            [
                {"zone_code": "PNQ-PAZ-01", "vehicle_type": "E-2W", "vehicle_count": 500},
                {"zone_id": "ZONE_01", "vehicle_type": "e-2w", "vehicle_count": 300},
            ]
        )


@pytest.mark.parametrize(
    "ordered_items",
    [
        [
            (
                "ZONE_01",
                {
                    "value": 1200.0,
                    "metric": "vehicles_per_day",
                    "source_id": "SRC-TRAFFIC-01",
                    "data_status": "provisional",
                },
            ),
            (
                "PNQ-PAZ-01",
                {
                    "value": 1500.0,
                    "metric": "vehicles_per_day",
                    "source_id": "SRC-TRAFFIC-02",
                    "data_status": "provisional",
                },
            ),
            (
                "PNQ-PAZ-02",
                {
                    "value": 900.0,
                    "metric": "vehicles_per_day",
                    "source_id": "SRC-TRAFFIC-01",
                    "data_status": "provisional",
                },
            ),
        ],
        [
            (
                "PNQ-PAZ-01",
                {
                    "value": 1500.0,
                    "metric": "vehicles_per_day",
                    "source_id": "SRC-TRAFFIC-02",
                    "data_status": "provisional",
                },
            ),
            (
                "ZONE_01",
                {
                    "value": 1200.0,
                    "metric": "vehicles_per_day",
                    "source_id": "SRC-TRAFFIC-01",
                    "data_status": "provisional",
                },
            ),
            (
                "PNQ-PAZ-02",
                {
                    "value": 900.0,
                    "metric": "vehicles_per_day",
                    "source_id": "SRC-TRAFFIC-01",
                    "data_status": "provisional",
                },
            ),
        ],
    ],
    ids=["legacy_then_canonical", "canonical_then_legacy"],
)
def test_quarantine_zone_metric_inputs_detects_duplicate_canonical_keys_both_orders(
    ordered_items: list[tuple[str, dict[str, object]]],
) -> None:
    from services.etl.mapping.zone_adapter import quarantine_zone_metric_inputs

    result = quarantine_zone_metric_inputs(
        dict(ordered_items),
        metric_name="traffic_throughput",
    )

    assert set(result["accepted"].keys()) == {"PNQ-PAZ-02"}
    assert "PNQ-PAZ-01" not in result["accepted"]

    assert len(result["quarantined"]) == 2
    assert all(q["zone_code"] == "PNQ-PAZ-01" for q in result["quarantined"])
    assert all(q["reason"] == "duplicate_canonical_zone_key" for q in result["quarantined"])
    assert {q["raw_zone_key"] for q in result["quarantined"]} == {"ZONE_01", "PNQ-PAZ-01"}
    assert {q["record"]["value"] for q in result["quarantined"]} == {1200.0, 1500.0}
    assert all(
        q["conflicting_raw_zone_keys"] == ["PNQ-PAZ-01", "ZONE_01"]
        for q in result["quarantined"]
    )

    assert len(result["warnings"]) == 1
    assert result["warnings"][0] == {
        "code": "quarantined_duplicate_canonical_zone_key",
        "zone_code": "PNQ-PAZ-01",
        "metric_name": "traffic_throughput",
        "conflicting_raw_zone_keys": ["PNQ-PAZ-01", "ZONE_01"],
    }
