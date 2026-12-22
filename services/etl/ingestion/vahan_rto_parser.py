"""Deterministic parser for VAHAN 4 Vehicle Class Wise Fuel Data exports."""

from __future__ import annotations

import csv
import json
import re
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

VAHAN_DASHBOARD_URL = (
    "https://vahan.parivahan.gov.in/vahan4dashboard/vahan/view/reportview.xhtml"
)
EV_FUEL_COLUMNS = frozenset({"ELECTRIC(BOV)", "PURE EV"})

RTO_BY_FILENAME: dict[str, tuple[str, str]] = {
    "reportTable.xlsx": ("MH-12", "PUNE - MH12"),
    "reportTable (1).xlsx": ("MH-14", "RTO PIMPRI CHINCHWAD - MH14"),
    "reportTable (2).xlsx": ("MH-42", "BARAMATI - MH42"),
}


def _read_xlsx_rows(path: Path) -> list[list[str]]:
    ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    with zipfile.ZipFile(path) as zf:
        shared: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in root.findall("m:si", ns):
                shared.append(
                    "".join(t.text or "" for t in si.findall(".//m:t", ns))
                )
        sheet_name = next(
            n
            for n in sorted(zf.namelist())
            if n.startswith("xl/worksheets/sheet") and n.endswith(".xml")
        )
        sroot = ET.fromstring(zf.read(sheet_name))
        rows: list[list[str]] = []
        for row in sroot.findall(".//m:sheetData/m:row", ns):
            vals: dict[int, str] = {}
            for c in row.findall("m:c", ns):
                ref = c.attrib.get("r", "")
                col_letters = "".join(ch for ch in ref if ch.isalpha())
                idx = 0
                for ch in col_letters:
                    idx = idx * 26 + (ord(ch.upper()) - ord("A") + 1)
                t = c.attrib.get("t")
                v = c.find("m:v", ns)
                is_el = c.find("m:is", ns)
                if t == "s" and v is not None and v.text is not None:
                    val = shared[int(v.text)]
                elif t == "inlineStr" and is_el is not None:
                    val = "".join(x.text or "" for x in is_el.findall(".//m:t", ns))
                elif v is not None and v.text is not None:
                    val = v.text
                else:
                    val = ""
                vals[idx - 1] = re.sub(r"\s+", " ", val).strip()
            if vals:
                max_i = max(vals)
                rows.append([vals.get(i, "") for i in range(max_i + 1)])
        return rows


def _parse_count(raw: str | None) -> tuple[int | None, str | None]:
    """Parse a reported non-negative integer count without inventing zeroes."""
    value = "" if raw is None else str(raw).strip()
    if not value:
        return None, "missing_count"
    if value.startswith("-") and re.fullmatch(r"-[\d,]+(?:\.\d+)?", value):
        raise ValueError(f"Registration count cannot be negative: {value!r}")
    if re.fullmatch(r"(?:\d+|\d{1,3}(?:,\d{3})+)\.\d+", value):
        raise ValueError(f"Registration count must be an integer: {value!r}")
    if re.fullmatch(r"\d{1,3}(?:,\d{3})+", value):
        value = value.replace(",", "")
    elif "," in value:
        return None, "malformed_count"
    if not re.fullmatch(r"\d+", value):
        return None, "malformed_count"
    return int(value), None


def _parse_int(raw: str | None) -> int | None:
    """Compatibility wrapper; callers needing QA detail should use _parse_count."""
    return _parse_count(raw)[0]


def map_vehicle_class_to_ev_bucket(vehicle_class: str) -> str:
    vc = (vehicle_class or "").upper().strip()
    if any(
        k in vc
        for k in (
            "TWO WHEELER",
            "2WN",
            "2WT",
            "M-CYCLE",
            "SCOOTER",
            "MOPED",
            "MOTOR CYCLE",
        )
    ):
        return "E-2W"
    if any(
        k in vc
        for k in (
            "THREE WHEELER",
            "3WN",
            "3WT",
            "E-RICKSHAW",
            "E-CART",
            "AUTO RICKSHAW",
            "THREE SEATER",
        )
    ):
        return "E-3W"
    if any(
        k in vc
        for k in (
            "BUS",
            "OMNI BUS",
            "MINI BUS",
            "STAGE CARRIAGE",
            "CONTRACT CARRIAGE",
        )
    ):
        return "E-BUS"
    if any(
        k in vc
        for k in (
            "MOTOR CAR",
            "LMV",
            "JEEP",
            "FOUR WHEELER",
            "4W",
            "CAB",
            "MAXI CAB",
            "LUXURY CAB",
            "PRIVATE SERVICE VEHICLE",
            "ADAPTED VEHICLE",
        )
    ):
        return "E-4W"
    return "OTHER"


def parse_vahan_export_file(
    xlsx_path: Path,
    *,
    extracted_at_utc: str,
    rto_override: tuple[str, str] | None = None,
) -> dict[str, Any]:
    rows = _read_xlsx_rows(xlsx_path)
    title = rows[0][0] if rows and rows[0] else ""
    header_index = next(
        (
            index
            for index, row in enumerate(rows)
            if any(
                str(value).upper().strip() in EV_FUEL_COLUMNS
                for value in row
            )
        ),
        None,
    )
    headers = rows[header_index] if header_index is not None else []
    data_start_index = header_index + 1 if header_index is not None else len(rows)
    ev_indices = [
        i for i, h in enumerate(headers) if h.upper().strip() in EV_FUEL_COLUMNS
    ]
    vehicle_class_index = next(
        (
            i
            for i, h in enumerate(headers)
            if h.upper().strip() == "VEHICLE CLASS"
        ),
        1,
    )

    if not ev_indices:
        raise ValueError("VAHAN export has no supported EV fuel count columns")

    title_codes = {
        f"MH-{code}" for code in re.findall(r"\bMH[- ]?(\d{2})\b", title.upper())
    }
    if len(title_codes) > 1:
        raise ValueError(f"Conflicting RTO identities in workbook title: {title!r}")
    title_code = next(iter(title_codes), None)
    filename_identity = RTO_BY_FILENAME.get(xlsx_path.name)
    expected_code = rto_override[0] if rto_override else (
        filename_identity[0] if filename_identity else None
    )
    if title_code is None:
        raise ValueError(f"Workbook title has no verifiable RTO identity: {title!r}")
    if expected_code is not None and title_code != expected_code:
        raise ValueError(
            f"RTO identity conflict for {xlsx_path.name!r}: filename/override "
            f"maps to {expected_code}, workbook title says {title_code}"
        )
    rto_code = expected_code or title_code
    rto_label = (
        rto_override[1] if rto_override else
        filename_identity[1] if filename_identity else title
    )

    period_match = re.search(r"\(([^()]+)\)\s*$", title)
    registration_period = period_match.group(1).strip() if period_match else "Till Today"

    categories = ("E-2W", "E-3W", "E-4W", "E-BUS", "OTHER")
    known_subtotals = dict.fromkeys(categories, 0)
    category_rows = dict.fromkeys(categories, 0)
    category_complete = dict.fromkeys(categories, True)
    class_rows: list[dict[str, Any]] = []
    qa_flags: list[str] = []

    for row_number, row in enumerate(
        rows[data_start_index:], start=data_start_index + 1
    ):
        if len(row) <= vehicle_class_index:
            continue
        vclass = row[vehicle_class_index].strip()
        if not vclass or vclass.upper() in {"TOTAL", "GRAND TOTAL"}:
            continue
        bucket = map_vehicle_class_to_ev_bucket(vclass)
        category_rows[bucket] += 1
        fuel_counts: dict[str, int | None] = {}
        row_complete = True
        row_known_total = 0
        for index in ev_indices:
            header = headers[index]
            raw_value = row[index] if index < len(row) else ""
            parsed, issue = _parse_count(raw_value)
            fuel_counts[header] = parsed
            if issue:
                row_complete = False
                category_complete[bucket] = False
                qa_flags.append(f"{issue}:{row_number}:{vclass}:{header}")
            if parsed is not None:
                row_known_total += parsed
        known_subtotals[bucket] += row_known_total
        if row_complete:
            class_rows.append(
                {
                    "vehicle_class": vclass,
                    "ev_category": bucket,
                    "ev_count": row_known_total,
                    "fuel_breakdown": fuel_counts,
                    "counts_complete": True,
                }
            )
        elif row_known_total > 0:
            class_rows.append(
                {
                    "vehicle_class": vclass,
                    "ev_category": bucket,
                    "ev_count": None,
                    "known_subtotal": row_known_total,
                    "fuel_breakdown": fuel_counts,
                    "counts_complete": False,
                }
            )

    counts_complete_by_category = {
        category: category_rows[category] > 0 and category_complete[category]
        for category in categories
    }
    counts: dict[str, int | None] = {
        category: known_subtotals[category]
        if counts_complete_by_category[category]
        else None
        for category in categories
    }
    core_complete = all(counts_complete_by_category[c] for c in categories[:4])
    all_complete = core_complete and counts_complete_by_category["OTHER"]
    core_total = (
        sum(known_subtotals[c] for c in categories[:4])
        if core_complete
        else None
    )
    all_ev_total = core_total + known_subtotals["OTHER"] if all_complete else None
    counts.update(
        {
            "core_categories_total": core_total,
            "all_ev_classes_total": all_ev_total,
        }
    )

    return {
        "rto_code": rto_code,
        "rto_label": rto_label,
        "source_title": title,
        "district": "Pune",
        "state": "Maharashtra",
        "registration_period": registration_period,
        "extracted_at_utc": extracted_at_utc,
        "source_id": "SRC-VAHAN-03",
        "source_name": "VAHAN 4 Dashboard (Ministry of Road Transport and Highways)",
        "source_url": VAHAN_DASHBOARD_URL,
        "source_file": xlsx_path.name,
        "is_synthetic": False,
        "zone_mapping_scope": "rto_level_only_not_zone_mapped",
        "fuel_columns_used": [headers[i] for i in ev_indices],
        "source_verification_status": "source_file_present_not_independently_verified",
        "license_verification_status": "unverified_terms",
        "counts_completeness_status": (
            "complete_for_reported_category_rows"
            if all(counts_complete_by_category.values())
            else "incomplete"
        ),
        "counts_complete_by_category": counts_complete_by_category,
        "known_subtotals": known_subtotals,
        "qa_flags": qa_flags,
        "counts": counts,
        "non_zero_vehicle_classes": class_rows,
    }


def run_vahan_rto_ingestion(
    *,
    raw_dir: Path | None = None,
    out_dir: Path | None = None,
) -> dict[str, Any]:
    root = Path(__file__).resolve().parents[3]
    in_dir = raw_dir or (root / "data/raw/vahan")
    target_dir = out_dir or (root / "data/processed/vahan")
    target_dir.mkdir(parents=True, exist_ok=True)

    extracted_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    xlsx_files = sorted(
        p for p in in_dir.iterdir() if p.is_file() and p.suffix.lower() == ".xlsx"
    )
    rto_records = [
        parse_vahan_export_file(p, extracted_at_utc=extracted_at) for p in xlsx_files
    ]
    seen_periods: dict[tuple[str, str], str] = {}
    for rec in rto_records:
        key = (rec["rto_code"], rec["registration_period"])
        if key in seen_periods:
            raise ValueError(
                "Duplicate VAHAN export for RTO and registration period: "
                f"{rec['rto_code']} ({rec['registration_period']}) from "
                f"{seen_periods[key]} "
                f"and {rec['source_file']}"
            )
        seen_periods[key] = rec["source_file"]
    periods = {rec["registration_period"] for rec in rto_records}
    if len(periods) > 1:
        raise ValueError(
            "Cannot aggregate VAHAN exports with incompatible registration periods: "
            + ", ".join(sorted(periods))
        )
    rto_records.sort(key=lambda r: r["rto_code"])

    categories = ("E-2W", "E-3W", "E-4W", "E-BUS", "OTHER")
    combined_known = {category: 0 for category in categories}
    combined_complete = {category: bool(rto_records) for category in categories}
    for rec in rto_records:
        for category in categories:
            value = rec["counts"][category]
            if value is None:
                combined_complete[category] = False
            combined_known[category] += rec["known_subtotals"][category]
    combined: dict[str, int | None] = {
        category: combined_known[category] if combined_complete[category] else None
        for category in categories
    }
    core_complete = all(combined_complete[c] for c in categories[:4])
    all_complete = core_complete and combined_complete["OTHER"]
    combined["core_categories_total"] = (
        sum(combined_known[c] for c in categories[:4]) if core_complete else None
    )
    combined["all_ev_classes_total"] = (
        combined["core_categories_total"] + combined_known["OTHER"]
        if all_complete
        else None
    )
    known_core_total = sum(combined_known[c] for c in categories[:4])
    known_all_classes_total = sum(combined_known[c] for c in categories)
    combined_known["core_categories_total"] = known_core_total
    combined_known["all_ev_classes_total"] = known_all_classes_total

    payload = {
        "dataset_name": "pune_district_vahan_rto_ev_registrations",
        "pilot_geography": "Pune District, Maharashtra, India",
        "granularity": "rto_jurisdiction",
        "zone_mapping_allowed": False,
        "zone_mapping_note": (
            "Strictly RTO-level registrations; must NOT be represented as "
            "PNQ-PAZ-01..10 zone-level EV populations."
        ),
        "is_synthetic": False,
        "source_id": "SRC-VAHAN-03",
        "source_name": "VAHAN 4 Dashboard",
        "source_url": VAHAN_DASHBOARD_URL,
        "extracted_at_utc": extracted_at,
        "mh61_present_in_live_dropdown": None,
        "mh61_dropdown_presence_status": "unknown_not_live_verified",
        "rto_count": len(rto_records),
        "source_verification_status": (
            "source_files_present_not_independently_verified"
            if rto_records
            else "raw_source_files_missing"
        ),
        "license_verification_status": "unverified_terms",
        "counts_completeness_status": (
            "complete_for_reported_category_rows"
            if all(combined_complete.values())
            else "incomplete"
        ),
        "counts_complete_by_category": combined_complete,
        "known_subtotals": combined_known,
        "combined_counts": combined,
        "rto_records": rto_records,
    }

    (target_dir / "pune_rto_ev_registrations.json").write_text(
        json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8"
    )

    csv_path = target_dir / "pune_rto_ev_registrations.csv"
    with csv_path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(
            handle,
            fieldnames=[
                "rto_code",
                "rto_label",
                "district",
                "state",
                "registration_period",
                "extracted_at_utc",
                "source_id",
                "source_url",
                "source_file",
                "E-2W",
                "E-3W",
                "E-4W",
                "E-BUS",
                "OTHER",
                "core_categories_total",
                "all_ev_classes_total",
                "is_synthetic",
                "zone_mapping_scope",
                "source_verification_status",
                "license_verification_status",
                "counts_completeness_status",
                "counts_complete",
                "qa_flags",
                "known_subtotal_E-2W",
                "known_subtotal_E-3W",
                "known_subtotal_E-4W",
                "known_subtotal_E-BUS",
                "known_subtotal_OTHER",
                "counts_complete_E-2W",
                "counts_complete_E-3W",
                "counts_complete_E-4W",
                "counts_complete_E-BUS",
                "counts_complete_OTHER",
            ],
        )
        writer.writeheader()
        for rec in rto_records:
            writer.writerow(
                {
                    "rto_code": rec["rto_code"],
                    "rto_label": rec["rto_label"],
                    "district": rec["district"],
                    "state": rec["state"],
                    "registration_period": rec["registration_period"],
                    "extracted_at_utc": rec["extracted_at_utc"],
                    "source_id": rec["source_id"],
                    "source_url": rec["source_url"],
                    "source_file": rec["source_file"],
                    **rec["counts"],
                    "is_synthetic": rec["is_synthetic"],
                    "zone_mapping_scope": rec["zone_mapping_scope"],
                    "source_verification_status": rec["source_verification_status"],
                    "license_verification_status": rec["license_verification_status"],
                    "counts_completeness_status": rec["counts_completeness_status"],
                    "counts_complete": all(rec["counts_complete_by_category"].values()),
                    "qa_flags": "|".join(rec["qa_flags"]),
                    **{
                        f"known_subtotal_{key}": value
                        for key, value in rec["known_subtotals"].items()
                    },
                    **{
                        f"counts_complete_{key}": value
                        for key, value in rec["counts_complete_by_category"].items()
                    },
                }
            )

    return payload


if __name__ == "__main__":
    out = run_vahan_rto_ingestion()
    print(
        json.dumps(
            {
                "rto_count": out["rto_count"],
                "combined_counts": out["combined_counts"],
                "rtos": [
                    {"rto_code": r["rto_code"], "counts": r["counts"]}
                    for r in out["rto_records"]
                ],
            },
            indent=2,
        )
    )
