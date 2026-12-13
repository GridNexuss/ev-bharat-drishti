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


def _parse_int(raw: str) -> int:
    cleaned = (raw or "").replace(",", "").strip()
    if not cleaned:
        return 0
    try:
        return int(float(cleaned))
    except ValueError:
        return 0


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
    headers = rows[3] if len(rows) > 3 else []
    ev_indices = [
        i for i, h in enumerate(headers) if h.upper().strip() in EV_FUEL_COLUMNS
    ]

    if rto_override is not None:
        rto_code, rto_label = rto_override
    elif xlsx_path.name in RTO_BY_FILENAME:
        rto_code, rto_label = RTO_BY_FILENAME[xlsx_path.name]
    else:
        match = re.search(r"\bMH[- ]?(\d{2})\b", title.upper())
        rto_code = f"MH-{match.group(1)}" if match else "UNKNOWN"
        rto_label = title or xlsx_path.name

    period_match = re.search(r"\(([^()]+)\)\s*$", title)
    registration_period = period_match.group(1).strip() if period_match else "Till Today"

    buckets = {"E-2W": 0, "E-3W": 0, "E-4W": 0, "E-BUS": 0, "OTHER": 0}
    class_rows: list[dict[str, Any]] = []

    for row in rows[4:]:
        if len(row) < 3:
            continue
        vclass = row[1].strip() if len(row) > 1 else ""
        if not vclass or vclass.upper() in {"TOTAL", "GRAND TOTAL"}:
            continue
        fuel_counts = {
            headers[i]: _parse_int(row[i] if i < len(row) else "0")
            for i in ev_indices
        }
        ev_total = sum(fuel_counts.values())
        bucket = map_vehicle_class_to_ev_bucket(vclass)
        buckets[bucket] += ev_total
        if ev_total > 0:
            class_rows.append(
                {
                    "vehicle_class": vclass,
                    "ev_category": bucket,
                    "ev_count": ev_total,
                    "fuel_breakdown": fuel_counts,
                }
            )

    core_total = buckets["E-2W"] + buckets["E-3W"] + buckets["E-4W"] + buckets["E-BUS"]
    all_ev_total = core_total + buckets["OTHER"]

    return {
        "rto_code": rto_code,
        "rto_label": rto_label,
        "source_title": title,
        "district": "Pune",
        "state": "Maharashtra",
        "registration_period": registration_period,
        "extracted_at_utc": extracted_at_utc,
        "source_id": "SRC-VAHAN-01",
        "source_name": "VAHAN 4 Dashboard (Ministry of Road Transport and Highways)",
        "source_url": VAHAN_DASHBOARD_URL,
        "source_file": xlsx_path.name,
        "is_synthetic": False,
        "zone_mapping_scope": "rto_level_only_not_zone_mapped",
        "fuel_columns_used": [headers[i] for i in ev_indices],
        "counts": {
            "E-2W": buckets["E-2W"],
            "E-3W": buckets["E-3W"],
            "E-4W": buckets["E-4W"],
            "E-BUS": buckets["E-BUS"],
            "OTHER": buckets["OTHER"],
            "core_categories_total": core_total,
            "all_ev_classes_total": all_ev_total,
        },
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
    rto_records.sort(key=lambda r: r["rto_code"])

    combined = {"E-2W": 0, "E-3W": 0, "E-4W": 0, "E-BUS": 0, "OTHER": 0}
    for rec in rto_records:
        for k in combined:
            combined[k] += rec["counts"][k]
    core_sum = combined["E-2W"] + combined["E-3W"] + combined["E-4W"] + combined["E-BUS"]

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
        "source_id": "SRC-VAHAN-01",
        "source_name": "VAHAN 4 Dashboard",
        "source_url": VAHAN_DASHBOARD_URL,
        "extracted_at_utc": extracted_at,
        "mh61_present_in_live_dropdown": False,
        "rto_count": len(rto_records),
        "combined_counts": {
            **combined,
            "core_categories_total": core_sum,
            "all_ev_classes_total": core_sum + combined["OTHER"],
        },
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
