# Real-data enrichment provenance and regeneration

The code-only replacement PR excludes all provisional derived BEE, VAHAN, and
OCM datasets (including CSV, JSON, and GeoJSON outputs) and all raw source files.
The source records below document provenance and restrictions; they do not imply
that those derived artifacts are present in or approved for redistribution with
this PR. No unverified dataset is enabled in real analytics.

This document covers the file-based Pune station enrichment and VAHAN RTO
registration snapshots. These derived files are not ingested by the analytics
application. They do not populate planning-zone EV counts, GAI inputs, or MCLP
weights. Preserve this separation unless a separately reviewed ingestion change
is approved.

## Required inputs and current availability

| Input | Expected path | Format | Snapshot/effective date | Current status |
|---|---|---|---|---|
| Pune OSM charging stations | `data/processed/pune_osm_stations_raw.geojson` | GeoJSON FeatureCollection | Source metadata records 2026-12-05 extraction; source registry retrieval is 2026-11-27 | Present; 38 source identities |
| BEE public charging station catalogue | `data/raw/pune_bee_pcs_raw.json` | JSON normalized from the source PDF; source PDF URL/hash are retained in derived metadata | Effective 2025-10-26; extraction timestamp retained in output metadata | Missing from this checkout; reuse licence and bulk redistribution terms unverified |
| OCM station candidates | `data/raw/pune_ocm_stations_raw.json` | JSON API response/normalized records | Extraction 2026-12-12; per-record effective dates retained | Missing from this checkout; preserve provider licence and attribution per record |
| VAHAN RTO exports | `data/raw/vahan/reportTable.xlsx`, `reportTable (1).xlsx`, `reportTable (2).xlsx` | VAHAN XLSX report exports | Existing derived files retain extraction timestamp 2026-12-12T13:27:09Z | Raw workbooks missing; committed numbers are pending reconciliation and completeness is unknown |

Do not fetch or commit raw files until reuse/redistribution terms and attribution
requirements have been verified. Do not create substitute production data.

## Reproduction commands

From the repository root, after all required source files have been lawfully
obtained and their provenance recorded:

```powershell
.\.venv\Scripts\python.exe -m services.etl.enrichment.station_enricher
.\.venv\Scripts\python.exe -m services.etl.ingestion.vahan_rto_parser
```

The station enrichment requires the OSM GeoJSON plus both normalized BEE and OCM
JSON inputs. The VAHAN parser reads XLSX files from `data/raw/vahan/` and writes
JSON and CSV to `data/processed/vahan/`. A missing or malformed count remains
null with a QA flag; negative or fractional counts are rejected. Incomplete
category totals are withheld while known subtotals are reported separately.
The CSV serializes nulls as empty cells and includes completeness/QA columns.

Do not run these commands with partial/placeholder raw data to regenerate the
committed production snapshots. The current raw VAHAN workbooks are unavailable;
the committed values and extraction dates have been preserved but are labelled
`pending_raw_source_reconciliation` and
`unknown_pending_raw_source_reconciliation`. Do not interpret zero-valued
committed cells as verified zero registrations until the original workbook is
reconciled.

## Provenance and interpretation rules

- OSM station identity and geometry remain primary. Keep its ODbL attribution
  (`&copy; OpenStreetMap contributors`) and do not add external-only locations to the
  38-station inventory. In the flat station CSV, `source_id` and `license` refer
  to this primary OSM record; `enrichment_source_ids` lists BEE/OCM matches.
  The JSON and GeoJSON outputs contain the full per-source enrichment licence,
  attribution, and date metadata.
- BEE records are a point-in-time installed charger catalogue. Installed
  counts, connector counts, and rated power are distinct fields. The BEE source
  does not establish current operational status. Reuse terms are unverified; no
  open licence is claimed.
- OCM is queried with `opendata=true`; preserve each record's provider licence,
  attribution, URL, and effective date. A reported operational status is not
  independent verification. Unmatched OCM records remain a separate candidate
  file.
- VAHAN records are RTO-jurisdiction aggregates only. The source ID is
  `SRC-VAHAN-03`, matching the source registry. Do not map RTO totals to the ten
  synthetic planning zones. Terms of reuse remain unverified.
- Preserve source IDs, source record IDs, original nulls, extraction timestamps,
  effective dates, and reported numeric values. Changes to measurements require
  reconciliation with source files and explicit review.
