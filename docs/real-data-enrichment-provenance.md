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
| Pune OSM charging stations | `data/processed/pune_osm_stations_raw.geojson` | GeoJSON FeatureCollection | Dataset `metadata.extraction_date`: 2026-03-15; feature-level `check_date` tags: 2026-03-11 and 2026-03-15 (not extraction or retrieval dates); source registry retrieval date: 2026-11-27 (no time recorded) | Present; 38 source identities |
| BEE public charging station catalogue | `data/raw/pune_bee_pcs_raw.json` | JSON normalized from the source PDF; source PDF URL/hash are retained in derived metadata | Effective 2025-10-26; extraction timestamp retained in output metadata | Missing from this checkout; reuse licence and bulk redistribution terms unverified |
| OCM station candidates | `data/raw/pune_ocm_stations_raw.json` | JSON API response/normalized records | Extraction 2026-12-12; per-record effective dates retained | Missing from this checkout; preserve provider licence and attribution per record |
| VAHAN RTO exports | `data/raw/vahan/reportTable.xlsx`, `reportTable (1).xlsx`, `reportTable (2).xlsx` | VAHAN XLSX report exports | Historical PR #67 derived files record extraction timestamp 2026-12-12T13:27:09Z | Provisional derived files are absent from current main; raw workbooks missing; historical figures remain unreconciled and completeness is unknown |

Do not fetch or commit raw files until reuse/redistribution terms and attribution
requirements have been verified. Do not create substitute production data.

## OSM snapshot and sample-count clarification

The committed GeoJSON records 38 OSM features. Its metadata gives the
`extraction_date` as 2026-03-15. Two feature-level `check_date` tags record
2026-03-11 and 2026-03-15; these describe source tags, not retrieval dates. The
source register separately records a 2026-11-27 retrieval date with no time.
The enrichment module's 2026-12-05 default is a code fallback for enrichment
inputs and is not evidence that this committed GeoJSON was extracted on that
date. Do not overwrite the recorded snapshot dates based on that fallback.

The GeoJSON metadata says the query targeted the Pune administrative boundary.
An earlier version of the source register described the set as an urban-core
subset. The repository does not contain the queried boundary geometry, so that
geographic description cannot be independently reconciled here. Keep the scope
qualified as a Pune extract and do not call the 38 records a complete district
inventory.

The five records in `data/sample/pune_stations_sample.json` form a separate
mixed sample/QA fixture. The current OSM integration test uses three record IDs
to assert that they are excluded from its 38-record baseline. A separate
guarded integration test inserts one synthetic sample record. The GeoJSON
metadata still records a historical 38 + 3 = 41 scenario, but the current tests
do not assert a combined total of 41 or treat the sample file as part of the
GeoJSON.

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

Do not run these commands with partial/placeholder raw data to regenerate
provisional snapshots. The historical VAHAN derived files and registration
values belong to closed, unmerged PR #67; they are absent from current main
and are not enabled in real analytics. The raw VAHAN workbooks are unavailable
for reconciliation. The historical values and extraction timestamps were
labelled `pending_raw_source_reconciliation` and
`unknown_pending_raw_source_reconciliation`. Do not interpret zero-valued
cells in those historical artifacts as verified zero registrations until the
original workbooks are reconciled.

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

See [data governance status](data-governance-status.md) for the documented
historical exposure and unresolved redistribution rights for provisional
datasets previously present on PR #67.
