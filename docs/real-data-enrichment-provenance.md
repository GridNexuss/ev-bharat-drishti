# Real-data enrichment provenance and regeneration

The BEE and VAHAN source files and normalized snapshots described below are
present in ignored local storage. They are not approved for redistribution and
are not enabled in real analytics. OCM data is unavailable in this checkout.

This document covers the file-based Pune station enrichment and VAHAN RTO
registration snapshots. These derived files are not ingested by the analytics
application. They do not populate planning-zone EV counts, GAI inputs, or MCLP
weights. Preserve this separation unless a separately reviewed ingestion change
is approved.

## Required inputs and current availability

| Input | Expected path | Format | Snapshot/effective date | Current status |
|---|---|---|---|---|
| Pune OSM charging stations | `data/processed/pune_osm_stations_raw.geojson` | GeoJSON FeatureCollection | Dataset `metadata.extraction_date`: 2026-03-15; feature-level `check_date` tags: 2026-03-11 and 2026-03-15 (not extraction or retrieval dates); source registry retrieval date: 2026-11-27 (no time recorded) | Present; 38 source identities |
| BEE public charging station catalogue | `data/raw/bee/EV_PCS_Data_29277.pdf` and `data/raw/bee/pune-bee-pcs-catalogue.json` | Official BEE PDF plus normalized JSON/GeoJSON derived locally; SHA-256 hashes and source metadata are retained | Effective 2025-10-26; extracted 2026-12-21 | Present locally and ignored by Git; 2,314 Pune-labelled source lines yield 1,983 coordinate rows (331 excluded by coordinate parsing/window), 1,732 distinct composite catalogue keys, and 1,671 coordinate pairs; reuse licence and bulk redistribution terms unverified |
| OCM station candidates | `data/raw/pune_ocm_stations_raw.json` | JSON API response/normalized records | Extraction 2026-12-12; per-record effective dates retained | Missing from this checkout; preserve provider licence and attribution per record |
| VAHAN RTO exports | `data/raw/vahan/reportTable.xlsx`, `reportTable (1).xlsx`, `reportTable (2).xlsx` | VAHAN XLSX report exports | Retrieved 2026-12-21; registration period 2025-2026 | Present locally and ignored by Git. Raw files contain MH-12, MH-14, and MH-42; `manifest.json` records SHA-256 hashes and reuse caveats. Three complete RTO exports pass the existing parser and aggregate to E-2W 109806, E-3W 2021, E-4W 21783, E-BUS 434, and OTHER 1838. Totals remain RTO-level only and reuse terms are unverified |

Do not fetch or commit raw files until reuse/redistribution terms and attribution
requirements have been verified. Do not create substitute production data.

## BEE and VAHAN validation findings

The BEE normalizer reads the retained UTF-8 text companion; it does not extract
text from the PDF. Reproduce normalized outputs from the local inputs with the
fixed extraction timestamp recorded in `data/raw/bee/manifest.json`:

```powershell
python -m scripts.acquire_bee_pune_charging_stations `
  --pdf data/raw/bee/EV_PCS_Data_29277.pdf `
  --text data/raw/bee/EV_PCS_Data_29277.txt `
  --extracted-at 2026-12-21T17:35:59Z
```

The command writes JSON, GeoJSON, quality report, and manifest under ignored
`data/raw/bee/`. The fixed timestamp makes output metadata reproducible for the
same input text; PDF-to-text extraction provenance/tooling is not recorded, so
reproducing that earlier text conversion is not yet guaranteed. Both BEE
acquisition and OSM acquisition use Python standard-library modules. Pytest and
Ruff are provided by the existing `dev` extra; no new runtime dependency is
required.

The local BEE text extraction contains 2,314 lines labelled Maharashtra/Pune.
The current coordinate pattern and broad bounding window retain 1,983 rows and
exclude 331 lines: 319 have no coordinate pair accepted by the pattern, and 12
matched pairs fall outside the configured latitude/longitude window. A broader
numeric-pair audit finds 58 lines without a decimal coordinate pair, 270 pairs
outside that window, and three in-window pairs beginning at latitude 17.x that
the current 18.x/19.x pattern misses. These are parser/window exclusions, not
proof that every excluded line is an invalid source record. The 1,983 retained
rows have charger type, charger rating, connector rating, and connector count
filled (1,973 rows report one connector and 10 report two; sum 1,993). The
operator is missing on 168 rows; station name and operational status are absent
on all rows. Eight charger types and 14 charger/connector rating pairs occur.
These values are source-reported and have not been independently checked against
equipment labels or site visits.

The retained rows produce 1,732 distinct composite keys (251 rows beyond that
count) and 1,671 distinct exact coordinate pairs (312 coordinate repetitions
across 221 multi-row coordinate groups; maximum group size nine). Neither key
count is a verified site count: the source has no stable site identifier, and
multiple chargers can share a site coordinate. Conversely, identical or nearby
coordinates can also reflect rounded or erroneous source locations. Coordinate
range and duplicate checks are QA only; no authoritative district polygon or
independent geocoding reference was used to verify point-in-district accuracy.
Treat each BEE row as a catalogue equipment entry, its `connector_count` as a
reported connector count, and unique physical charging locations as unknown.
Do not sum charger ratings into site capacity without resolving the source
semantics and overlapping equipment records.

The three local VAHAN workbooks all identify registration period `2025-2026`
and RTOs MH-12, MH-14, and MH-42. The parser locates the fuel header in each
workbook, parses all reported vehicle-class rows, and returns no QA flags or
incomplete categories. Their combined totals are E-2W 109,806; E-3W 2,021;
E-4W 21,783; E-BUS 434; OTHER 1,838; core classes 134,044; and all classes
135,882. These are registrations reported in the three RTO jurisdictions for
the workbook period, not a verified Pune-district resident fleet or current
vehicle stock. No MH-61 coverage, historical period comparison, or planning-zone
allocation is established. Workbook hashes and access caveats are in the local
VAHAN manifest; source portal output and reuse terms remain unverified.

For modelling, the BEE snapshot can inform a provisional, incomplete supply
baseline after review of its spatial errors and operational status; it cannot
support verified live capacity or unique-site counts. VAHAN can provide
RTO-level registration context for demand calibration, but not zone-level
demand weights or a direct estimate of active EV stock. The local OSM district
acquisition script has no successful snapshot recorded yet, and the historical
38-feature OSM extract is not a full district inventory.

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
