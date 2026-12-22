from __future__ import annotations

import argparse
import hashlib
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SOURCE_ID = "SRC-BEE-PCS-01"
SOURCE_NAME = "Bureau of Energy Efficiency (BEE) Point-in-Time Public Charging Station Catalogue"
SOURCE_URL = "https://beeindia.gov.in/WriteReadData/RTF1984/EV_PCS_Data_29277.pdf"
EV_YATRA_URL = "https://evyatra.beeindia.gov.in"
EFFECTIVE_DATE = "2025-10-26"
ATTRIBUTION = "Bureau of Energy Efficiency, Ministry of Power, Government of India"
RAW_ROOT = Path(__file__).resolve().parents[1] / "data" / "raw" / "bee"

COORDINATE_RE = re.compile(
    r"(?<![\d.])(18(?:\.\d+)?|19(?:\.\d+)?)\s+(73(?:\.\d+)?|74(?:\.\d+)?)\s*(.*)$"
)
TRAILER_RE = re.compile(
    r"^(.*?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+)\s*$"
)


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _number(value: str | None) -> float | None:
    if value is None:
        return None
    try:
        number = float(value)
        return number if number.is_integer() is False or number >= 0 else None
    except ValueError:
        return None


def normalize_pune_lines(text: str, extracted_at: str) -> dict[str, Any]:
    records: list[dict[str, Any]] = []
    district_lines = 0

    for raw_line in text.splitlines():
        line = re.sub(r"\s+", " ", raw_line).strip()
        if not re.search(r"Maharashtra\s+Pune\s+", line):
            continue
        district_lines += 1

        match = COORDINATE_RE.search(line)
        if match is None:
            continue

        latitude = _number(match.group(1))
        longitude = _number(match.group(2))
        trailer = match.group(3).strip()
        if latitude is None or longitude is None:
            continue
        if not (17.5 <= latitude <= 19.5 and 73.0 <= longitude <= 75.0):
            continue

        before_coordinates = line[: match.start()].strip()
        marker = re.search(r"Maharashtra\s+Pune\s+", before_coordinates)
        location = before_coordinates[marker.end():].strip() if marker else None
        if location:
            location = re.sub(r"^Pune\s+", "", location).strip()
        location = location or None

        ownership_match = re.search(r"\b(Govt\.|Private)\b", line)
        operator = line[: ownership_match.start()].strip() if ownership_match else None
        operator = operator or None

        trailer_match = TRAILER_RE.match(trailer)
        charger_type = None
        charger_rating = None
        connector_rating = None
        connector_count = None
        if trailer_match:
            charger_type = trailer_match.group(1).strip() or None
            charger_rating = _number(trailer_match.group(2))
            connector_rating = _number(trailer_match.group(3))
            try:
                connector_count = int(trailer_match.group(4))
            except ValueError:
                connector_count = None

        records.append(
            {
                "source_id": SOURCE_ID,
                "source_name": SOURCE_NAME,
                "source_url": SOURCE_URL,
                "ev_yatra_url": EV_YATRA_URL,
                "effective_date": EFFECTIVE_DATE,
                "extracted_at": extracted_at,
                "attribution": ATTRIBUTION,
                "access_classification": "CONDITIONAL",
                "licence_or_access_basis": (
                    "Government catalogue; reuse licence and bulk redistribution "
                    "terms remain unverified"
                ),
                "operator": operator,
                "station_name": None,
                "location": location,
                "city": None,
                "district": "Pune",
                "state": "Maharashtra",
                "latitude": latitude,
                "longitude": longitude,
                "charger_type": charger_type,
                "charger_rating_kw": charger_rating,
                "connector_rating_kw": connector_rating,
                "connector_count": connector_count,
                "operational_status": None,
                "is_synthetic": False,
            }
        )

    unique_keys = {
        (
            record["operator"],
            record["location"],
            record["latitude"],
            record["longitude"],
            record["charger_type"],
            record["charger_rating_kw"],
            record["connector_count"],
        )
        for record in records
    }
    unique_coordinates = {
        (record["latitude"], record["longitude"]) for record in records
    }

    quality_report = {
        "district_labelled_lines": district_lines,
        "candidate_coordinate_records": len(records),
        "unique_catalogue_row_keys": len(unique_keys),
        "unique_coordinate_pairs": len(unique_coordinates),
        "missing_values": {
            field: sum(record[field] is None for record in records)
            for field in (
                "operator",
                "station_name",
                "location",
                "charger_type",
                "charger_rating_kw",
                "connector_rating_kw",
                "connector_count",
                "operational_status",
            )
        },
        "warnings": [
            "The PDF is a point-in-time catalogue, not a live operational-status feed.",
            "Pune district values are source-reported district labels.",
            "Coordinates are catalogue coordinates and have not been independently surveyed.",
            "Reuse licence and bulk redistribution terms remain unverified.",
            "One catalogue row may describe a charger/connector entry rather than a "
            "unique station.",
        ],
    }
    return {"records": records, "quality_report": quality_report}


def write_snapshot(
    pdf_path: Path,
    text_path: Path,
    normalized: dict[str, Any],
    extracted_at: str,
) -> Path:
    output_dir = RAW_ROOT
    output_dir.mkdir(parents=True, exist_ok=True)

    if not pdf_path.is_file():
        raise FileNotFoundError(pdf_path)

    records = normalized["records"]
    quality_report = normalized["quality_report"]
    json_path = output_dir / "pune-bee-pcs-catalogue.json"
    json_path.write_text(
        json.dumps(
            {
                "source_id": SOURCE_ID,
                "source_name": SOURCE_NAME,
                "source_url": SOURCE_URL,
                "effective_date": EFFECTIVE_DATE,
                "extracted_at": extracted_at,
                "records": records,
            },
            indent=2,
            ensure_ascii=False,
        )
        + "\n",
        encoding="utf-8",
    )

    features = [
        {
            "type": "Feature",
            "geometry": {
                "type": "Point",
                "coordinates": [record["longitude"], record["latitude"]],
            },
            "properties": record,
        }
        for record in records
    ]
    geojson_path = output_dir / "pune-bee-pcs-catalogue.geojson"
    geojson_path.write_text(
        json.dumps(
            {
                "type": "FeatureCollection",
                "name": "Pune District BEE point-in-time charging catalogue",
                "attribution": ATTRIBUTION,
                "features": features,
            },
            indent=2,
            ensure_ascii=False,
        )
        + "\n",
        encoding="utf-8",
    )

    quality_path = output_dir / "data-quality.json"
    quality_path.write_text(
        json.dumps(quality_report, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    manifest = {
        "source_id": SOURCE_ID,
        "source_name": SOURCE_NAME,
        "source_url": SOURCE_URL,
        "ev_yatra_url": EV_YATRA_URL,
        "effective_date": EFFECTIVE_DATE,
        "extracted_at": extracted_at,
        "attribution": ATTRIBUTION,
        "access_classification": "CONDITIONAL",
        "licence_or_access_basis": (
            "Government catalogue source and attribution retained; reuse licence "
            "and bulk redistribution terms unverified"
        ),
        "raw_pdf": {
            "file_name": pdf_path.name,
            "sha256": _sha256(pdf_path),
            "bytes": pdf_path.stat().st_size,
        },
        "raw_text": (
            {
                "file_name": text_path.name,
                "sha256": _sha256(text_path),
                "bytes": text_path.stat().st_size,
            }
            if text_path.is_file()
            else None
        ),
        "normalized_json": json_path.name,
        "normalized_geojson": geojson_path.name,
        "quality_report": quality_report,
        "reuse_note": (
            "Retain BEE attribution. The point-in-time catalogue does not establish "
            "live operational status. No open reuse licence is claimed."
        ),
    }
    (output_dir / "manifest.json").write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    return output_dir


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--pdf",
        type=Path,
        default=RAW_ROOT / "EV_PCS_Data_29277.pdf",
    )
    parser.add_argument(
        "--text",
        type=Path,
        default=RAW_ROOT / "EV_PCS_Data_29277.txt",
    )
    parser.add_argument(
        "--extracted-at",
        help="Retain a fixed UTC timestamp when reproducing a prior snapshot.",
    )
    args = parser.parse_args(argv)

    extracted_at = args.extracted_at or (
        datetime.now(timezone.utc)
        .replace(microsecond=0)
        .isoformat()
        .replace("+00:00", "Z")
    )
    normalized = normalize_pune_lines(
        args.text.read_text(encoding="utf-8"),
        extracted_at,
    )
    output_dir = write_snapshot(args.pdf, args.text, normalized, extracted_at)
    print(
        json.dumps(
            {
                "output_dir": str(output_dir),
                "records": len(normalized["records"]),
                "quality_report": normalized["quality_report"],
            },
            indent=2,
            ensure_ascii=False,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
