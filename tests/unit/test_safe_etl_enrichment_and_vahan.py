"""Dataset-free ETL regression tests using explicit synthetic fixtures."""

from __future__ import annotations

import csv
import json
from pathlib import Path

import pytest

import services.etl.enrichment.station_enricher as station_enricher
from services.etl.enrichment.station_enricher import enrich_osm_stations
from services.etl.ingestion import vahan_rto_parser
from services.etl.ingestion.vahan_rto_parser import run_vahan_rto_ingestion


def _small_vahan_rows(
    *,
    rto_code: str = "MH-12",
    period: str = "Till Today",
    other_bov: str = "5",
    bov_counts: tuple[str, ...] | None = None,
    pure_ev_counts: tuple[str, ...] = ("0", "0", "0", "0", "0"),
) -> list[list[str]]:
    """Small parser fixture, not a representation of source measurements."""
    classes = ("Two Wheeler", "Three Wheeler", "Motor Car", "Bus", "Other Vehicle")
    if bov_counts is None:
        bov_counts = ("1", "2", "3", "4", other_bov)
    if len(bov_counts) != len(classes) or len(pure_ev_counts) != len(classes):
        raise ValueError("Each fixture must provide one count per vehicle class.")
    rows = [
        [f"Vehicle Class Wise Fuel Data of {rto_code} ( {period} )"],
        ["synthetic test fixture"],
        ["synthetic test fixture"],
        ["", "Vehicle Class", "", "ELECTRIC(BOV)", "PURE EV"],
    ]
    rows.extend(
        ["", vehicle_class, "", bov, pure_ev]
        for vehicle_class, bov, pure_ev in zip(
            classes, bov_counts, pure_ev_counts, strict=True
        )
    )
    return rows


def test_station_enrichment_fixture_preserves_identity_and_collision_guard(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setitem(
        station_enricher._OPERATOR_ALIASES,
        "example charge operator",
        "example_charge_operator",
    )
    osm_fixture = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [73.80, 18.50]},
                "properties": {
                    "station_code": "OSM-A",
                    "name": "Fixture Station A",
                    "operator": "Example Charge Operator",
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
                    "name": "Fixture Station B",
                    "operator": "Example Charge Operator",
                    "access_raw": "yes",
                    "access_classification": "public",
                    "raw_tags": {},
                },
            },
        ],
    }
    bee_fixture = {
        "source_id": "SRC-BEE-PCS-01",
        "source_name": "Synthetic BEE Fixture",
        "source_url": "https://example.invalid/bee-fixture",
        "effective_date": "2025-10-26",
        "extracted_at_utc": "2026-12-12T00:00:00Z",
        "records": [
            {
                "bee_row_id": "FIXTURE-1",
                "cpo_name": "Example Charge Operator",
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
        "source_name": "Synthetic OCM Fixture",
        "source_url": "https://example.invalid/ocm-fixture",
        "extracted_at_utc": "2026-12-12T00:00:00Z",
        "effective_date": "2026-12-12",
        "records": [],
    }

    output = enrich_osm_stations(osm_fixture, bee_fixture, ocm_fixture)
    stations = {row["station_code"]: row for row in output["enriched_json"]["stations"]}

    assert set(stations) == {"OSM-A", "OSM-B"}
    assert stations["OSM-A"]["station_code"] == "OSM-A"
    assert stations["OSM-A"]["longitude"] == 73.8
    assert stations["OSM-A"]["latitude"] == 18.5
    assert stations["OSM-A"]["installed_charger_count"] == 1
    assert stations["OSM-B"]["installed_charger_count"] is None
    assert "shared_external_site_collision" in stations["OSM-B"]["qa_flags"]
    assert stations["OSM-A"]["source_id"] == "SRC-OSM-01"
    bee_source = next(
        source
        for source in stations["OSM-A"]["enrichment_sources"]
        if source["source_id"] == "SRC-BEE-PCS-01"
    )
    assert bee_source["license_verification_status"] == "unverified"


def test_vahan_count_parser_preserves_zero_and_missing_values() -> None:
    assert vahan_rto_parser._parse_count("0") == (0, None)
    assert vahan_rto_parser._parse_count("  ") == (None, "missing_count")
    assert vahan_rto_parser._parse_count(None) == (None, "missing_count")
    assert vahan_rto_parser._parse_count("1,234") == (1234, None)
    assert vahan_rto_parser._parse_count("12,34") == (None, "malformed_count")
    assert vahan_rto_parser._parse_count("N/A") == (None, "malformed_count")


@pytest.mark.parametrize(
    ("value", "message"),
    [("-1", "negative"), ("-1,000", "negative"), ("1.5", "integer")],
)
def test_vahan_count_parser_rejects_negative_and_fractional_values(
    value: str, message: str
) -> None:
    with pytest.raises(ValueError, match=message):
        vahan_rto_parser._parse_count(value)


def test_vahan_parser_accepts_synthetic_export_header_layout(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Controlled synthetic workbook rows; this fixture contains no source data.
    rows = [
        ["Sample RTO MH12 Vehicle Class and Fuel Data (2025-2026)"],
        [
            "Vehicle Class",
            "DIESEL",
            "ELECTRIC(BOV)",
            "PETROL",
            "PURE EV",
            "Total",
        ],
        ["M-CYCLE/SCOOTER", "0", "10", "20", "2", "32"],
        ["MOTOR CAR", "0", "30", "40", "5", "75"],
        ["THREE WHEELER (PASSENGER)", "0", "20", "0", "0", "20"],
        ["BUS", "0", "4", "0", "1", "5"],
        ["OTHER VEHICLE", "0", "6", "0", "0", "6"],
    ]
    monkeypatch.setattr(vahan_rto_parser, "_read_xlsx_rows", lambda _path: rows)

    record = vahan_rto_parser.parse_vahan_export_file(
        tmp_path / "reportTable.xlsx",
        extracted_at_utc="2026-12-21T20:38:40Z",
    )

    assert record["rto_code"] == "MH-12"
    assert record["registration_period"] == "2025-2026"
    assert record["counts"]["E-2W"] == 12
    assert record["counts"]["E-3W"] == 20
    assert record["counts"]["E-4W"] == 35
    assert record["counts"]["E-BUS"] == 5
    assert record["counts"]["OTHER"] == 6
    assert record["counts_complete_by_category"]["E-2W"] is True


@pytest.mark.parametrize(
    ("missing_value", "expected_flag"),
    [("", "missing_count"), ("N/A", "malformed_count")],
)
def test_vahan_partial_rto_counts_keep_null_and_known_subtotal(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    missing_value: str,
    expected_flag: str,
) -> None:
    monkeypatch.setattr(
        vahan_rto_parser,
        "_read_xlsx_rows",
        lambda _path: _small_vahan_rows(other_bov=missing_value),
    )

    record = vahan_rto_parser.parse_vahan_export_file(
        tmp_path / "synthetic-fixture.xlsx",
        extracted_at_utc="2026-12-12T00:00:00Z",
    )

    assert record["source_id"] == "SRC-VAHAN-03"
    assert record["counts"]["E-2W"] == 1
    assert record["counts"]["core_categories_total"] == 10
    assert record["counts"]["OTHER"] is None
    assert record["counts"]["all_ev_classes_total"] is None
    assert record["known_subtotals"]["OTHER"] == 0
    assert record["counts_complete_by_category"]["OTHER"] is False
    assert any(flag.startswith(f"{expected_flag}:") for flag in record["qa_flags"])
    assert record["zone_mapping_scope"] == "rto_level_only_not_zone_mapped"


def test_vahan_complete_and_partial_multiple_rto_aggregates(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Two explicit synthetic fixtures: complete totals and an incomplete E-2W row.
    raw_dir = tmp_path / "synthetic-raw"
    raw_dir.mkdir()
    for filename in ("reportTable.xlsx", "reportTable (1).xlsx"):
        (raw_dir / filename).write_bytes(b"synthetic fixture placeholder")

    complete_rows = {
        "reportTable.xlsx": _small_vahan_rows(),
        "reportTable (1).xlsx": _small_vahan_rows(
            rto_code="MH-14",
            bov_counts=("0", "20", "30", "40", "6")
        ),
    }
    monkeypatch.setattr(
        vahan_rto_parser, "_read_xlsx_rows", lambda path: complete_rows[path.name]
    )
    complete = run_vahan_rto_ingestion(raw_dir=raw_dir, out_dir=tmp_path / "complete")

    assert [row["rto_code"] for row in complete["rto_records"]] == ["MH-12", "MH-14"]
    assert complete["rto_records"][1]["counts"]["E-2W"] == 0
    complete_categories = ("E-2W", "E-3W", "E-4W", "E-BUS", "OTHER")
    expected_complete = {
        "E-2W": 1,
        "E-3W": 22,
        "E-4W": 33,
        "E-BUS": 44,
        "OTHER": 11,
        "core_categories_total": 100,
        "all_ev_classes_total": 111,
    }
    assert complete["known_subtotals"] == expected_complete
    assert complete["combined_counts"] == expected_complete
    assert complete["known_subtotals"]["core_categories_total"] == sum(
        complete["known_subtotals"][category] for category in complete_categories[:4]
    )
    assert complete["known_subtotals"]["all_ev_classes_total"] == sum(
        complete["known_subtotals"][category] for category in complete_categories
    )

    partial_rows = {
        "reportTable.xlsx": _small_vahan_rows(),
        "reportTable (1).xlsx": _small_vahan_rows(
            rto_code="MH-14",
            bov_counts=("7", "20", "30", "40", "6"),
            pure_ev_counts=("", "0", "0", "0", "0"),
        ),
    }
    monkeypatch.setattr(
        vahan_rto_parser, "_read_xlsx_rows", lambda path: partial_rows[path.name]
    )
    partial = run_vahan_rto_ingestion(raw_dir=raw_dir, out_dir=tmp_path / "partial")

    assert partial["rto_records"][1]["counts"]["E-2W"] is None
    assert partial["rto_records"][1]["known_subtotals"]["E-2W"] == 7
    assert any(
        flag.startswith("missing_count:")
        for flag in partial["rto_records"][1]["qa_flags"]
    )
    expected_partial = {
        "E-2W": 8,
        "E-3W": 22,
        "E-4W": 33,
        "E-BUS": 44,
        "OTHER": 11,
        "core_categories_total": 107,
        "all_ev_classes_total": 118,
    }
    assert partial["known_subtotals"] == expected_partial
    assert partial["combined_counts"]["E-2W"] is None
    assert partial["combined_counts"]["core_categories_total"] is None
    assert partial["combined_counts"]["all_ev_classes_total"] is None
    assert partial["combined_counts"]["E-3W"] == expected_partial["E-3W"]
    assert partial["known_subtotals"]["all_ev_classes_total"] == sum(
        partial["known_subtotals"][category] for category in complete_categories
    )
    assert partial["counts_completeness_status"] == "incomplete"


def test_vahan_json_csv_outputs_keep_nulls_explicit_and_fixture_scoped(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    raw_dir = tmp_path / "synthetic-raw"
    raw_dir.mkdir()
    (raw_dir / "reportTable.xlsx").write_bytes(b"synthetic fixture placeholder")
    monkeypatch.setattr(
        vahan_rto_parser,
        "_read_xlsx_rows",
        lambda _path: _small_vahan_rows(other_bov=""),
    )

    payload = run_vahan_rto_ingestion(raw_dir=raw_dir, out_dir=tmp_path / "output")
    written = json.loads(
        (tmp_path / "output/pune_rto_ev_registrations.json").read_text(encoding="utf-8")
    )
    with (tmp_path / "output/pune_rto_ev_registrations.csv").open(
        encoding="utf-8", newline=""
    ) as handle:
        row = next(csv.DictReader(handle))

    assert payload["source_id"] == "SRC-VAHAN-03"
    assert payload["zone_mapping_allowed"] is False
    assert written["rto_records"][0]["counts"]["OTHER"] is None
    assert row["OTHER"] == ""
    assert row["known_subtotal_OTHER"] == "0"
    assert row["counts_complete_OTHER"] == "False"
    assert row["license_verification_status"] == "unverified_terms"
    assert payload["mh61_present_in_live_dropdown"] is None
    assert payload["mh61_dropdown_presence_status"] == "unknown_not_live_verified"


@pytest.mark.parametrize(
    ("filename", "title_code", "error"),
    [
        ("reportTable.xlsx", "MH-14", "identity conflict"),
        ("unknown.xlsx", "", "no verifiable RTO identity"),
    ],
)
def test_vahan_rejects_conflicting_or_unknown_rto_identity(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    filename: str,
    title_code: str,
    error: str,
) -> None:
    rows = _small_vahan_rows(rto_code=title_code or "unidentified")
    if not title_code:
        rows[0][0] = "Vehicle Class Wise Fuel Data ( Till Today )"
    monkeypatch.setattr(vahan_rto_parser, "_read_xlsx_rows", lambda _path: rows)
    with pytest.raises(ValueError, match=error):
        vahan_rto_parser.parse_vahan_export_file(
            tmp_path / filename, extracted_at_utc="2026-12-12T00:00:00Z"
        )


def test_vahan_rejects_duplicate_rto_period_and_mixed_periods(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    raw_dir = tmp_path / "synthetic-raw"
    raw_dir.mkdir()
    (raw_dir / "reportTable.xlsx").write_bytes(b"synthetic fixture")
    (raw_dir / "copy.xlsx").write_bytes(b"synthetic fixture")
    fixture = _small_vahan_rows()
    monkeypatch.setattr(vahan_rto_parser, "_read_xlsx_rows", lambda _path: fixture)
    with pytest.raises(ValueError, match="Duplicate VAHAN export"):
        run_vahan_rto_ingestion(raw_dir=raw_dir, out_dir=tmp_path / "duplicate")

    (raw_dir / "copy.xlsx").unlink()
    (raw_dir / "reportTable (1).xlsx").write_bytes(b"synthetic fixture")
    fixtures = {
        "reportTable.xlsx": _small_vahan_rows(rto_code="MH-12", period="2024-25"),
        "reportTable (1).xlsx": _small_vahan_rows(
            rto_code="MH-14", period="2025-26"
        ),
    }
    monkeypatch.setattr(
        vahan_rto_parser, "_read_xlsx_rows", lambda path: fixtures[path.name]
    )
    with pytest.raises(ValueError, match="incompatible registration periods"):
        run_vahan_rto_ingestion(raw_dir=raw_dir, out_dir=tmp_path / "mixed-periods")
