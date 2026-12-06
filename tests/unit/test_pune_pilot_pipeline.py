"""End-to-end unit tests for the Pune pilot dataset optimisation pipeline."""

import json

import pytest

from services.analytics.optimisation.pipeline import (
    OptimisationDatasetError,
    load_pune_pilot_inputs,
    run_pune_pilot_optimisation,
)


def _write_valid_candidate_dataset(path) -> None:
    path.write_text(
        json.dumps(
            {
                "dataset_version": "test",
                "candidates": [
                    {
                        "candidate_id": "CAND_001",
                        "candidate_name": "Test Hub",
                        "zone_id": "ZONE_01",
                        "site_type": "bus_depot",
                        "latitude": 18.5,
                        "longitude": 73.8,
                        "capex_inr": 100.0,
                        "capacity_kw": 100.0,
                        "charger_count": 1,
                        "cost_basis": "test",
                    }
                ],
            }
        ),
        encoding="utf-8",
    )


def _write_valid_zone_dataset(path) -> None:
    path.write_text(
        json.dumps(
            {
                "zones": [
                    {
                        "zone_id": "ZONE_01",
                        "zone_name": "Test zone",
                        "priority_weight": 1.0,
                        "latitude": 18.5,
                        "longitude": 73.8,
                    }
                ]
            }
        ),
        encoding="utf-8",
    )


def _write_valid_datasets(tmp_path):
    candidates_path = tmp_path / "candidates.json"
    zones_path = tmp_path / "zones.json"
    _write_valid_candidate_dataset(candidates_path)
    _write_valid_zone_dataset(zones_path)
    return candidates_path, zones_path


def test_missing_required_dataset_raises_controlled_dataset_error(tmp_path) -> None:
    zones_path = tmp_path / "zones.json"
    _write_valid_zone_dataset(zones_path)

    with pytest.raises(OptimisationDatasetError):
        load_pune_pilot_inputs(
            candidates_path=tmp_path / "missing-candidates.json",
            zones_path=zones_path,
        )


def test_malformed_dataset_json_raises_controlled_dataset_error(tmp_path) -> None:
    candidates_path = tmp_path / "candidates.json"
    zones_path = tmp_path / "zones.json"
    candidates_path.write_text("{", encoding="utf-8")
    _write_valid_zone_dataset(zones_path)

    with pytest.raises(OptimisationDatasetError):
        load_pune_pilot_inputs(candidates_path, zones_path)


def test_invalid_candidate_schema_raises_controlled_dataset_error(tmp_path) -> None:
    candidates_path = tmp_path / "candidates.json"
    zones_path = tmp_path / "zones.json"
    candidates_path.write_text(
        json.dumps({"dataset_version": "test", "candidates": [{}]}),
        encoding="utf-8",
    )
    _write_valid_zone_dataset(zones_path)

    with pytest.raises(OptimisationDatasetError):
        load_pune_pilot_inputs(candidates_path, zones_path)


def test_malformed_zone_json_raises_controlled_dataset_error(tmp_path) -> None:
    candidates_path, zones_path = _write_valid_datasets(tmp_path)
    zones_path.write_text("{", encoding="utf-8")

    with pytest.raises(OptimisationDatasetError):
        load_pune_pilot_inputs(candidates_path, zones_path)


@pytest.mark.parametrize(
    "zone_payload",
    [
        [],
        {"not_zones": []},
        {"zones": {}},
    ],
)
def test_invalid_zone_root_structure_raises_controlled_dataset_error(
    tmp_path, zone_payload
) -> None:
    candidates_path, zones_path = _write_valid_datasets(tmp_path)
    zones_path.write_text(json.dumps(zone_payload), encoding="utf-8")

    with pytest.raises(OptimisationDatasetError):
        load_pune_pilot_inputs(candidates_path, zones_path)


def test_empty_candidate_dataset_raises_controlled_dataset_error(tmp_path) -> None:
    candidates_path = tmp_path / "candidates.json"
    zones_path = tmp_path / "zones.json"
    candidates_path.write_text(
        json.dumps({"dataset_version": "test", "candidates": []}),
        encoding="utf-8",
    )
    _write_valid_zone_dataset(zones_path)

    with pytest.raises(OptimisationDatasetError):
        load_pune_pilot_inputs(candidates_path, zones_path)


def test_empty_zone_dataset_raises_controlled_dataset_error(tmp_path) -> None:
    candidates_path, zones_path = _write_valid_datasets(tmp_path)
    zones_path.write_text('{"zones":[]}', encoding="utf-8")

    with pytest.raises(OptimisationDatasetError):
        load_pune_pilot_inputs(candidates_path, zones_path)


def test_invalid_required_zone_fields_raise_controlled_dataset_error(tmp_path) -> None:
    candidates_path = tmp_path / "candidates.json"
    zones_path = tmp_path / "zones.json"
    _write_valid_candidate_dataset(candidates_path)
    zones_path.write_text(
        json.dumps(
            {
                "zones": [
                    {
                        "zone_id": "ZONE_01",
                        "zone_name": "Test zone",
                        "latitude": 18.5,
                        "longitude": 73.8,
                    }
                ]
            }
        ),
        encoding="utf-8",
    )

    with pytest.raises(OptimisationDatasetError):
        load_pune_pilot_inputs(candidates_path, zones_path)


def test_pune_pilot_end_to_end_pipeline() -> None:
    # MILP solver selects 3 optimal hubs (total INR 2.05 Cr, objective 535.0)
    # covering 6 canonical PNQ-PAZ zones within INR 2.05 Cr budget.
    result = run_pune_pilot_optimisation(
        budget_inr=20_500_000.0, max_travel_minutes=15.0
    )

    assert result.solver_status == "optimal"
    assert result.total_cost_inr == 20_500_000.0
    assert result.remaining_budget_inr == 0.0
    assert result.objective_value == 535.0
    assert set(result.selected_candidate_ids) == {
        "CAND_001",
        "CAND_004",
        "CAND_007",
    }
    assert set(result.covered_zone_ids) == {
        "PNQ-PAZ-01",
        "PNQ-PAZ-04",
        "PNQ-PAZ-05",
        "PNQ-PAZ-06",
        "PNQ-PAZ-07",
        "PNQ-PAZ-08",
    }
