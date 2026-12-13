# EV-Bharat Drishti — Permitted Data Sources & Provenance Register

**Owner:** Tanveer (Data Engineering & ETL)  
**Pilot Geography:** Pune District, Maharashtra, India  
**Status:** Draft for `GDX-003` (Prototype MVP — unverified and restricted sources explicitly flagged)

## 1. Data Integrity Rules for ETL
- **No fabricated data:** Never invent station records, vehicle registration counts, candidate site costs, or grid headroom.
- **Separate reported vs. verified status:** A charger listed as operational by an external source is `unverified` until independently checked.
- **No silent zero-filling:** Missing or restricted grid/capacity evidence remains `unknown` or `null` (never converted to `0`).
- **Preserve provenance:** Every record keeps `source_name`, `source_url`, `access_classification`, `licence_or_access_basis`, `fetched_at`, `effective_date`, and `source_record_id`.

## 2. Access Classification Definitions
- **OPEN:** Publicly available under open/published terms (e.g., OpenStreetMap under ODbL, permitted OGD datasets, published MHI/MoP/BEE/ICAT/ARAI documents).
- **CONDITIONAL:** Public portal/directory where bulk-download, API, or terms of use must be checked before automated or large-scale collection (e.g., VAHAN 4 dashboard, BEE EV-Yatra).
- **RESTRICTED:** Requires explicit permission, partnership, or formal agreement/MoU (e.g., private operator feeds, MSEDCL/DISCOM feeder headroom data).
- **UNVERIFIED:** Access route, exact dataset, or current figures not yet confirmed (e.g., PMPML current e-bus figures, PM Gati Shakti external access).

## 3. Source Register Summary

| Source ID | Source Name | Access | Licence / Access Basis | Coverage | Retrieval Date | Key Limitation |
|---|---|---|---|---|---|---|
| `SRC-OSM-01` | OpenStreetMap | `OPEN` | ODbL (attribution + share-alike) | Pune city extract (urban-core subset; not full district) | 2026-11-27 | Community data; verify accuracy and duplicates |
| `SRC-OGD-02` | OGD Platform India | `OPEN` | Per-dataset licence (e.g., GODL-India) | India / State / District | 2026-11-27 | Check dataset-level licence and coverage date |
| `SRC-VAHAN-03` | VAHAN 4 Dashboard | `CONDITIONAL` | Permitted aggregate export basis only; reuse terms unverified | Pune RTOs / India | 2026-11-27 | Raw XLSX unavailable; committed values pending reconciliation, not verified complete totals; no zone mapping |
| `SRC-BEE-PCS-01` | BEE point-in-time public charger catalogue | `CONDITIONAL` | Attribution retained; reuse licence and bulk redistribution terms unverified | India / Maharashtra / Pune | 2026-12-12 | Effective 2025-10-26; installed catalogue is not live operational status |
| `SRC-OCM-01` | Open Charge Map v3 POI API | `OPEN` | `opendata=true`; preserve per-record provider licence and attribution | Pune District query extent | 2026-12-12 | Source-reported status is not independently verified; retain unmatched records separately |
| `SRC-EVYATRA-04` | BEE EV-Yatra | `CONDITIONAL` | Confirm bulk/reuse terms | India / Pune | 2026-11-27 | Reported status unverified; check duplicates |
| `SRC-CPO-05` | CPO Feeds | `RESTRICTED` | Permission / partnership / OCPI feed | Operator networks | 2026-11-27 | Restricted access; not assumed open |
| `SRC-MSEDCL-06` | MSEDCL / DISCOM Grid | `RESTRICTED` | MoU / formal request | Pune / Maharashtra | 2026-11-27 | Restricted feeder data; keep missing as unknown |
| `SRC-PMPML-07` | PMPML Fleet & Depots | `UNVERIFIED` | Confirm directly with PMPML | Pune / PCMC | 2026-11-27 | Conflicting public counts; needs confirmation |
| `SRC-POLICY-08` | MHI/MoP/BEE/ICAT/ARAI | `OPEN` | Published public guidelines & reports | National / MH | 2026-11-27 | Check benchmark applicability before use |
| `SRC-GATISHAKTI-09` | PM Gati Shakti | `UNVERIFIED` | External access unverified | National | 2026-11-27 | External layer access not yet verified |

## 4. Handoff Notes for Teammates
- **Apurva:** Align `data_sources` schema and provenance fields with `services/etl/sources/source_register.yaml`.
- **Ayesha:** Use `SRC-VAHAN-03`, `SRC-PMPML-07`, and `SRC-POLICY-08` access/calibration notes for demand and GAI inputs.
- **Anas:** Use `SRC-OSM-01` and `SRC-MSEDCL-06` notes for candidate locations and grid-constraint caveats.
- **Dhruv:** Keep source provenance and access/verification status visible in the UI.

## Pune OSM Stations (PR #33)
- **Extraction / Effective Snapshot Date:** 2026-03-15, as recorded in the dataset's `metadata.extraction_date`. This is not a retrieval timestamp.
- **Retrieval Date:** 2026-11-27, as recorded in the source register. The dataset has no retrieval time.
- **Geographic Scope:** Pune city administrative-boundary extract described by the dataset metadata; an urban-core subset, not full Pune District. The 38 feature coordinates span `73.734433–73.999057°E`, `18.457177–18.634795°N` (SRID 4326). This coordinate extent is not a boundary polygon.
- **Dataset Breakdown:** 38 OSM charging-station records (`SRC-OSM-01`, source licence `OPEN` under ODbL; physical station accessibility: 16 `access=yes`, 4 `access=customers`, 1 `access=private`, 17 missing access tags) + 3 separate unverified sample seeds = 41 total in the controlled scenario. Keep source licensing (`OPEN` / ODbL) separate from physical station accessibility. `access=yes` is not evidence of operational status; the records have no independently verified operational status.
- **Overpass Query:** `[out:json][timeout:60]; area["name"="Pune"]["boundary"="administrative"]->.searchArea; (node["amenity"="charging_station"](area.searchArea); way["amenity"="charging_station"](area.searchArea); relation["amenity"="charging_station"](area.searchArea);); out center tags;`
- **Ingestion:** Run `python -m scripts.ingest_pune_osm_stations` after configuring `DATABASE_URL` for the intended database and applying the Alembic schema. The command registers `SRC-OSM-01`, imports the GeoJSON through `ingest_stations_geojson()`, applies `run_station_qa_pipeline()`, and loads `qa_result["records"]` (including records needing review).
- **Counts:** The OSM import contains 38 source records. The three unverified sample seeds are separate and are not included in or relabelled as OSM records; an environment containing those three records should report 41 stations overall through `/api/v1/stations`.
- **Isolated verification:** Point both variables at an empty, isolated PostGIS test database before migrating and running the focused test:

  Use a uniquely named database matching `evbharat_pune_osm_test_<12 lowercase hex characters>` (for example, `evbharat_pune_osm_test_0123456789ab`). The database name in `PUNE_OSM_TEST_DATABASE_URL` must match this pattern; the test rejects the development database, system databases, and other names.

  ```powershell
  $env:PUNE_OSM_TEST_DATABASE_URL = "<isolated PostGIS URL>"
  $env:DATABASE_URL = $env:PUNE_OSM_TEST_DATABASE_URL
  python -m alembic upgrade head
  python -m pytest -q tests/integration/test_pune_osm_ingestion.py
  ```

  The test adds three clearly tagged unverified sample seeds, runs the idempotent OSM import, checks source registration and the 41-record API total, and removes its records.
