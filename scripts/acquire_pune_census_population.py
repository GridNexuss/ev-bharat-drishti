"""Extract the official Census 2011 Pune subdistrict population rows locally."""

from __future__ import annotations

import hashlib
import json
import re
import xml.etree.ElementTree as ET
from argparse import ArgumentParser
from pathlib import Path
from typing import Any, Iterable
from urllib.request import Request, urlopen
from zipfile import ZipFile

from scripts.assign_bee_pune_planning_zones import BOUNDARY_ROOT

ROOT = Path(__file__).resolve().parents[1]
SOURCE_PATH = ROOT / "data" / "raw" / "census" / (
    "2011-IndiaStateDistSbDistTwn-0000.xlsx"
)
OUTPUT_ROOT = ROOT / "data" / "raw" / "census" / "derived"
SOURCE_ID = "SRC-CENSUS-PUNE-PCA-01"
SOURCE_URL = "https://censusindia.gov.in/nada/index.php/catalog/42559"
OGD_CATALOG_URL = (
    "https://www.data.gov.in/catalog/"
    "villagetown-wise-primary-census-abstract-2011-maharashtra"
)
DOWNLOAD_URL = (
    "https://censusindia.gov.in/nada/index.php/catalog/42559/download/46185/"
    "2011-IndiaStateDistSbDistTwn-0000.xlsx"
)
NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def _sha256(path: Path) -> str:
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    return digest


def download_source(path: Path = SOURCE_PATH) -> Path:
    """Download the public ORGI PCA workbook into ignored local raw storage."""
    path.parent.mkdir(parents=True, exist_ok=True)
    request = Request(
        DOWNLOAD_URL,
        headers={"User-Agent": "EV-Bharat-Drishti local Census PCA acquisition/1.0"},
    )
    with urlopen(request, timeout=60) as response:
        if response.status != 200:
            raise OSError(f"Census download returned HTTP {response.status}.")
        payload = response.read()
    if not payload.startswith(b"PK"):
        raise ValueError("Census download is not an XLSX ZIP container.")
    path.write_bytes(payload)
    return path


def _column(cell_reference: str) -> str:
    return re.sub(r"\d", "", cell_reference)


def _shared_strings(archive: ZipFile) -> list[str]:
    root = ET.fromstring(archive.read("xl/sharedStrings.xml"))
    return ["".join(item.itertext()) for item in root]


def read_pca_rows(path: Path) -> list[dict[str, str]]:
    """Read only the fields needed from the XLSX without another dependency."""
    with ZipFile(path) as archive:
        shared = _shared_strings(archive)
        rows: list[dict[str, str]] = []
        with archive.open("xl/worksheets/sheet1.xml") as sheet:
            for _, element in ET.iterparse(sheet, events=("end",)):
                if element.tag != f"{{{NS['m']}}}row":
                    continue
                values: dict[str, str] = {}
                for cell in element.findall("m:c", NS):
                    value = cell.find("m:v", NS)
                    if value is None or value.text is None:
                        continue
                    raw = value.text
                    if cell.attrib.get("t") == "s":
                        raw = shared[int(raw)]
                    values[_column(cell.attrib["r"])] = raw
                if values.get("A") == "27" and values.get("B") == "521":
                    rows.append(values)
                element.clear()
    return rows


def population_rows(rows: Iterable[dict[str, str]]) -> list[dict[str, Any]]:
    selected: dict[str, dict[str, Any]] = {}
    for row in rows:
        if row.get("G") != "SUB-DISTRICT":
            continue
        if row.get("I") not in {"Total", "Rural", "Urban"}:
            continue
        code = row.get("C")
        name = row.get("H")
        if not code or not name:
            raise ValueError("PCA subdistrict row is missing its Census code or name.")
        result = selected.setdefault(
            code,
            {
                "census_subdistrict_code_2011": code,
                "census_subdistrict_name_2011": name,
                "population_reference_year": 2011,
                "population_total_persons": None,
                "population_rural_persons": None,
                "population_urban_persons": None,
                "households_total": None,
            },
        )
        if result["census_subdistrict_name_2011"] != name:
            raise ValueError(f"Conflicting names for Census code {code}.")
        residence = row["I"].casefold()
        result[f"population_{residence}_persons"] = int(row["K"])
        if residence == "total":
            result["households_total"] = int(row["J"])

    result_rows = list(selected.values())
    for record in result_rows:
        for key in (
            "population_total_persons",
            "population_rural_persons",
            "population_urban_persons",
            "households_total",
        ):
            if record[key] is None:
                raise ValueError(
                    f"Incomplete Census rows for {record['census_subdistrict_name_2011']}."
                )
    return sorted(result_rows, key=lambda item: item["census_subdistrict_code_2011"])


def _name_key(name: str) -> str:
    return re.sub(r"\s+subdistrict$", "", name.strip(), flags=re.IGNORECASE).casefold()


def match_provisional_zones(
    population: list[dict[str, Any]], boundaries: dict[str, Any]
) -> list[dict[str, Any]]:
    zones = [
        feature["properties"]
        for feature in boundaries["features"]
        if feature["properties"].get("boundary_type") == "subdistrict"
    ]
    census_by_name = {_name_key(row["census_subdistrict_name_2011"]): row for row in population}
    zone_by_name = {_name_key(zone["name"]): zone for zone in zones}
    if len(census_by_name) != len(population) or len(zone_by_name) != len(zones):
        raise ValueError("Duplicate Census or OSM subdistrict names prevent matching.")
    if set(census_by_name) != set(zone_by_name):
        missing_census = sorted(set(zone_by_name) - set(census_by_name))
        missing_zone = sorted(set(census_by_name) - set(zone_by_name))
        raise ValueError(
            f"Subdistrict mismatch; no Census rows for {missing_census}; "
            f"no OSM zones for {missing_zone}."
        )

    matches = []
    for name_key, census in sorted(census_by_name.items()):
        zone = zone_by_name[name_key]
        matches.append(
            {
                **census,
                "planning_zone_source_record_id": zone.get("source_record_id"),
                "planning_zone_name": zone.get("name"),
                "geographic_compatibility": (
                    "subdistrict name matched; 2011 Census code is not LGD; "
                    "boundary geometry/version equivalence not verified"
                ),
            }
        )
    return matches


def acquire_local_population(
    source_path: Path = SOURCE_PATH, boundary_root: Path = BOUNDARY_ROOT
) -> Path:
    rows = population_rows(read_pca_rows(source_path))
    boundary_dirs = sorted(path for path in boundary_root.iterdir() if path.is_dir())
    if not boundary_dirs:
        raise FileNotFoundError(f"No Pune boundary snapshot under {boundary_root}.")
    boundary_path = boundary_dirs[-1] / "pune-admin-boundaries.geojson"
    boundaries = json.loads(boundary_path.read_text(encoding="utf-8"))
    matches = match_provisional_zones(rows, boundaries)

    OUTPUT_ROOT.mkdir(parents=True, exist_ok=True)
    output_path = OUTPUT_ROOT / "pune-subdistrict-population-2011.json"
    output = {
        "source_id": SOURCE_ID,
        "source_title": (
            "Basic Population Figures of India/State/District/Sub-District/Village - 2011"
        ),
        "reference_year": 2011,
        "census_state_code": "27",
        "census_district_code": "521",
        "source_url": SOURCE_URL,
        "ogd_catalog_url": OGD_CATALOG_URL,
        "download_url": DOWNLOAD_URL,
        "licence": "Government Open Data License - India (GODL-India), as listed by OGD",
        "attribution": "Office of the Registrar General & Census Commissioner, India",
        "records": matches,
    }
    output_path.write_text(
        json.dumps(output, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    manifest = {
        "raw_source_file": str(source_path.relative_to(ROOT)),
        "raw_source_sha256": _sha256(source_path),
        "boundary_source_file": str(boundary_path.relative_to(ROOT)),
        "boundary_source_sha256": _sha256(boundary_path),
        "local_extract_file": str(output_path.relative_to(ROOT)),
        "local_extract_sha256": _sha256(output_path),
        "reference_year": 2011,
        "census_subdistrict_count": len(rows),
        "name_matched_provisional_zone_count": len(matches),
        "geographic_compatibility_limit": (
            "Names align for all 14; Census codes are not LGD codes and exact "
            "historical/current geometry equivalence is unverified."
        ),
        "reuse_terms": (
            "OGD catalogue marks the PCA resource as NDSAP; OGD site states published "
            "datasets are licensed under GODL-India. Retain attribution."
        ),
    }
    (OUTPUT_ROOT / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    return output_path


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument(
        "--download",
        action="store_true",
        help="Download the official Census PCA workbook to ignored local storage first.",
    )
    args = parser.parse_args()
    if args.download:
        download_source()
    print(acquire_local_population())
