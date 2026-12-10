"""Validate real vs. synthetic model input files and scenario separation."""

from __future__ import annotations

import json
from pathlib import Path

from services.etl.mapping.zone_adapter import CANONICAL_ZONE_IDS

ROOT = Path(__file__).resolve().parents[2]
REAL_INPUTS_PATH = ROOT / "data" / "model_inputs" / "pune_real_model_inputs.json"
DEMO_INPUTS_PATH = ROOT / "data" / "model_inputs" / "pune_synthetic_demo_inputs.json"
ASSUMPTIONS_DOC_PATH = ROOT / "docs" / "model-inputs-and-assumptions.md"

EXPECTED_VEHICLE_CATEGORIES = {"E-2W", "E-3W", "E-4W", "E-BUS"}


def test_real_model_inputs_preserve_provenance_and_null_gaps() -> None:
    payload = json.loads(REAL_INPUTS_PATH.read_text(encoding="utf-8"))

    assert payload["dataset_kind"] == "real_analytical_inputs"
    assert payload["is_synthetic"] is False
    assert payload["data_status"] == "partial_with_missing_real_series"

    stations_meta = payload["sources"]["stations"]
    assert stations_meta["source_id"] == "SRC-OSM-01"
    assert stations_meta["record_count"] == 38
    assert len(stations_meta["source_record_ids"]) == 38
    assert stations_meta["total_power_kw_populated_count"] == 0
    assert stations_meta["operational_status_known_count"] == 0

    zone_inputs = payload["zone_inputs"]
    assert set(zone_inputs.keys()) == set(CANONICAL_ZONE_IDS)
    for zone_code, record in zone_inputs.items():
        assert record["zone_code"] == zone_code
        assert record["ev_count"] is None
        assert record["charger_count"] is None
        assert record["is_synthetic"] is False
        assert record["data_status"] == "missing"

    for dataset in payload["unavailable_real_datasets"].values():
        assert dataset["value"] is None
        assert dataset["data_status"] == "missing"

    assert payload["demand_rows"] == []


def test_synthetic_demo_inputs_cover_all_ten_zones_and_stay_isolated() -> None:
    payload = json.loads(DEMO_INPUTS_PATH.read_text(encoding="utf-8"))

    assert payload["dataset_kind"] == "synthetic_demo_only"
    assert payload["is_synthetic"] is True
    assert payload["data_status"] == "synthetic_demo"

    scenario = payload["scenario_assumptions"]
    assert 0 < scenario["operating_hours_per_day"] <= 24
    assert 0 <= scenario["utilisation_factor"] <= 1

    assert set(payload["zone_inputs"].keys()) == set(CANONICAL_ZONE_IDS)
    assert set(payload["traffic_inputs"].keys()) == set(CANONICAL_ZONE_IDS)
    assert set(payload["grid_risk_inputs"].keys()) == set(CANONICAL_ZONE_IDS)

    for code in CANONICAL_ZONE_IDS:
        z = payload["zone_inputs"][code]
        t = payload["traffic_inputs"][code]
        g = payload["grid_risk_inputs"][code]
        assert z["is_synthetic"] is True and z["data_status"] == "synthetic_demo"
        assert t["is_synthetic"] is True and t["data_status"] == "synthetic_demo"
        assert g["is_synthetic"] is True and g["data_status"] == "synthetic_demo"
        assert z["ev_count"] > 0 and z["charger_count"] > 0
        assert t["value"] > 0
        assert 0.0 <= g["value"] <= 1.0

    demand_rows = payload["demand_rows"]
    assert len(demand_rows) == 40
    seen_pairs: set[tuple[str, str]] = set()
    for row in demand_rows:
        assert row["is_synthetic"] is True
        assert row["data_status"] == "synthetic_demo"
        assert row["zone_code"] in CANONICAL_ZONE_IDS
        assert row["vehicle_type"] in EXPECTED_VEHICLE_CATEGORIES
        assert row["vehicle_count"] > 0
        assert row["vmt_km_day"] > 0
        assert row["energy_kwh_km"] > 0
        assert 0 < row["public_share"] <= 1
        seen_pairs.add((row["zone_code"], row["vehicle_type"]))

    assert len(seen_pairs) == 40


def test_model_inputs_assumptions_doc_exists_and_is_clean() -> None:
    text = ASSUMPTIONS_DOC_PATH.read_text(encoding="utf-8")
    assert "pune_real_model_inputs.json" in text
    assert "pune_synthetic_demo_inputs.json" in text
    assert "?" not in text
