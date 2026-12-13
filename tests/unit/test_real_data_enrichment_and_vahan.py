"""Regression tests for enrichment, VAHAN isolation, and analytics compatibility."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from services.etl.enrichment.station_enricher import (
    enrich_osm_stations,
    run_pune_station_enrichment,
)
from services.etl.ingestion.vahan_rto_parser import run_vahan_rto_ingestion
from services.etl.mapping.zone_adapter import (
    CANONICAL_ZONE_IDS,
    evaluate_supply_eligibility,
)

REPO_ROOT = Path(__file__).resolve().parents[2]


def _has_full_enrichment_inputs(root: Path) -> bool:
    return (
        (root / "data/processed/pune_osm_stations_raw.geojson").is_file()
        and (root / "data/raw/pune_bee_pcs_raw.json").is_file()
        and (root / "data/raw/pune_ocm_stations_raw.json").is_file()
    )


def _has_vahan_raw_exports(root: Path) -> bool:
    vdir = root / "data/raw/vahan"
    return vdir.is_dir() and any(
        p.is_file() and p.suffix.lower() == ".xlsx" for p in vdir.iterdir()
    )


def test_enriched_pune_stations_preserve_base_38_and_zero_fabrication(
    tmp_path: Path,
) -> None:
    if not _has_full_enrichment_inputs(REPO_ROOT):
        pytest.skip(
            "Local/raw enrichment datasets not present in environment; "
            "skipping full-dataset enrichment test without fabricating data."
        )

    out_dir = tmp_path / "processed"
    out_dir.mkdir(parents=True, exist_ok=True)
    for rel in (
        "data/processed/pune_osm_stations_raw.geojson",
        "data/raw/pune_bee_pcs_raw.json",
        "data/raw/pune_ocm_stations_raw.json",
    ):
        target = tmp_path / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes((REPO_ROOT / rel).read_bytes())

    summary = run_pune_station_enrichment(repo_root=tmp_path)
    assert summary["base_station_count"] == 38
    assert summary["after_enrichment"]["total_enriched_stations"] == 10
    assert summary["after_enrichment"]["enriched_bee_and_ocm"] == 2
    assert summary["after_enrichment"]["enriched_bee_only"] == 8
    assert summary["after_enrichment"]["unmatched_osm_only"] == 28
    assert summary["after_enrichment"]["ocm_unmatched_preserved"] == 34

    enriched = json.loads(
        (tmp_path / "data/processed/pune_osm_stations_enriched.json").read_text(
            encoding="utf-8"
        )
    )
    stations = enriched["stations"]
    assert len(stations) == 38

    collided = next(s for s in stations if s["station_code"] == "OSM-NODE-10797010207")
    assert collided["enrichment_status"] == "unmatched_osm_only"
    assert collided["total_power_kw"] is None
    assert "shared_external_site_collision" in collided["qa_flags"]

    for code in ("OSM-NODE-12350440058", "OSM-NODE-12350467611"):
        rec = next(s for s in stations if s["station_code"] == code)
        assert rec["station_capacity"] is None
        assert rec["total_power_kw"] is None
        assert "non_numeric_osm_capacity_tag" in rec["qa_flags"]

    bee_only = [s for s in stations if s["enrichment_status"] == "enriched_bee_only"]
    assert len(bee_only) == 8
    for rec in bee_only:
        assert rec["reported_status"] == "unknown"
        assert rec["operational_charger_count"] is None
        assert rec["installed_charger_count"] is not None
        assert rec["connector_count"] is not None
        assert all(
            src.get("source_url") and src.get("extracted_at_utc") and src.get("license")
            for src in rec["enrichment_sources"]
        )


def test_collision_guard_unit_behavior() -> None:
    osm_fixture = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [73.80, 18.50]},
                "properties": {
                    "station_code": "OSM-A",
                    "name": "Tata Power A",
                    "operator": "Tata Power",
                    "access_raw": "yes",
                    "access_classification": "public",
                    "raw_tags": {"capacity": "2"},
                },
            },
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [73.8002, 18.5002]},
                "properties": {
                    "station_code": "OSM-B",
                    "name": "Tata Power B",
                    "operator": "Tata Power",
                    "access_raw": "yes",
                    "access_classification": "public",
                    "raw_tags": {},
                },
            },
        ],
    }
    bee_fixture = {
        "source_id": "SRC-BEE-PCS-01",
        "source_name": "BEE PCS",
        "source_url": "https://example.invalid/bee.pdf",
        "effective_date": "2025-10-26",
        "extracted_at_utc": "2026-12-12T00:00:00Z",
        "records": [
            {
                "bee_row_id": "R-1",
                "cpo_name": "Tata Power",
                "latitude": 18.50002,
                "longitude": 73.80002,
                "charger_rating_kw": 30.0,
                "connector_count": 2,
                "connector_type_raw": "CCS2",
            }
        ],
    }
    ocm_fixture = {
        "source_id": "SRC-OCM-01",
        "source_name": "OCM",
        "source_url": "https://example.invalid/ocm",
        "extracted_at_utc": "2026-12-12T00:00:00Z",
        "effective_date": "2026-12-12",
        "records": [],
    }
    out = enrich_osm_stations(osm_fixture, bee_fixture, ocm_fixture)
    by_code = {s["station_code"]: s for s in out["enriched_json"]["stations"]}
    assert by_code["OSM-A"]["installed_charger_count"] == 1
    assert by_code["OSM-B"]["installed_charger_count"] is None
    assert "shared_external_site_collision" in by_code["OSM-B"]["qa_flags"]


def test_vahan_rto_data_strictly_isolated_and_scenario_assumptions_none(
    tmp_path: Path,
) -> None:
    if not _has_vahan_raw_exports(REPO_ROOT):
        pytest.skip(
            "Local VAHAN raw exports not present in environment; "
            "skipping VAHAN parser test without fabricating data."
        )

    vahan = run_vahan_rto_ingestion(
        raw_dir=REPO_ROOT / "data/raw/vahan",
        out_dir=tmp_path / "vahan_out",
    )
    assert vahan["zone_mapping_allowed"] is False
    codes = {r["rto_code"] for r in vahan["rto_records"]}
    assert {"MH-12", "MH-14", "MH-42"}.issubset(codes)
    for rec in vahan["rto_records"]:
        assert rec["zone_mapping_scope"] == "rto_level_only_not_zone_mapped"
        assert rec["source_url"].startswith("https://vahan.parivahan.gov.in/")
        assert rec["extracted_at_utc"]
        assert rec["registration_period"]
        for cat in ("E-2W", "E-3W", "E-4W", "E-BUS"):
            assert isinstance(rec["counts"][cat], int)
            assert rec["counts"][cat] >= 0

    real_inputs = json.loads(
        (REPO_ROOT / "data/model_inputs/pune_real_model_inputs.json").read_text(
            encoding="utf-8"
        )
    )
    assert real_inputs.get("scenario_assumptions") is None
    assert set(real_inputs["zone_inputs"].keys()) == set(CANONICAL_ZONE_IDS)
    for z in real_inputs["zone_inputs"].values():
        assert z.get("ev_count") is None
        assert z.get("charger_count") is None


def test_real_and_demo_input_isolation_and_supply_eligibility() -> None:
    enriched_path = REPO_ROOT / "data/processed/pune_osm_stations_enriched.json"
    if not enriched_path.is_file():
        pytest.skip("Enriched station JSON not generated in this environment.")

    enriched = json.loads(enriched_path.read_text(encoding="utf-8"))
    stations = enriched["stations"]

    assert all(rec.get("is_synthetic") is False for rec in stations)

    dual_op = next(s for s in stations if s["station_code"] == "OSM-WAY-1152420782")
    assert evaluate_supply_eligibility(dual_op, require_assigned_zone=False) == []

    bee_only = next(s for s in stations if s["station_code"] == "OSM-NODE-10013758817")
    exclusions = evaluate_supply_eligibility(bee_only, require_assigned_zone=False)
    assert "non_operational_status" in exclusions

    demo_zones = json.loads(
        (REPO_ROOT / "data/sample/pune_pilot_zones.geojson").read_text(
            encoding="utf-8"
        )
    )
    features = demo_zones.get("features") or []
    assert features
    assert all(
        (f.get("properties") or {}).get("data_status") == "synthetic_pilot_boundary"
        for f in features
    )
