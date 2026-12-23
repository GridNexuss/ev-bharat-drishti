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
| `SRC-OSM-01` | OpenStreetMap | `OPEN` | ODbL (attribution + share-alike) | Query targets administrative area named Pune; queried boundary is unavailable for verification | 2026-11-27 | 38-record extract; not a verified full-district inventory |
| `SRC-OSM-PUNE-ADMIN-BOUNDARIES-01` | OpenStreetMap administrative boundaries | `OPEN` | ODbL 1.0; attribution and share-alike obligations apply to publicly distributed adapted databases | Pune District relation `1986140` plus 14 OSM `admin_level=6` subdistrict relations | 2026-12-22 | Geometry snapshot is local under ignored `data/raw/`; district polygon and 14-child union validate, but the District Pune Tahsils list names two additional units and OSM IDs are not LGD codes; not production zoning |
| `SRC-CENSUS-PUNE-PCA-01` | ORGI Primary Census Abstract 2011 | `OPEN` | OGD catalogue marks NDSAP release; OGD platform states published datasets use GODL-India; retain ORGI attribution | Maharashtra, Pune District, subdistrict/village/town | 2026-12-22 | 2011 reference year; local extract only; Census codes are not LGD codes and name matches do not prove OSM geometry/version equivalence |
| `SRC-OSM-PUNE-DISTRICT-01` | OpenStreetMap Overpass | `OPEN` | ODbL 1.0; retain OpenStreetMap contributor attribution and share-alike obligations for publicly distributed adapted databases | Pune District OSM administrative relation `1986140` (`admin_level=5`) | Per-snapshot extraction timestamp; no successful new acquisition recorded yet | Community boundary and charger tags are not legal boundary or independent status/access verification; stored separately from the 38-record baseline |
| `SRC-OGD-02` | OGD Platform India | `CONDITIONAL` | Verify the individual dataset's licence and any third-party rights (e.g., GODL-India where stated) | India / State / District | 2026-11-27 | A platform listing does not establish reuse terms; check dataset-level licence and coverage date |
| `SRC-VAHAN-03` | VAHAN 4 Dashboard | `CONDITIONAL` | Permitted aggregate export basis only; reuse terms unverified | Pune RTOs / India | 2026-12-21 | Raw XLSX files for MH-12, MH-14, and MH-42 are stored locally under ignored `data/raw/vahan/` with SHA-256 provenance; 2025-2026 exports parse as complete; RTO totals remain not zone-mapped and reuse terms are unverified |
| `SRC-BEE-PCS-01` | BEE point-in-time public charger catalogue | `CONDITIONAL` | Attribution retained; reuse licence and bulk redistribution terms unverified | India / Maharashtra / Pune | 2026-12-21 | Official PDF acquired locally under ignored `data/raw/bee/`; effective 2025-10-26; 2,314 Pune-labelled lines yield 1,983 coordinate rows, 1,732 composite keys, and 1,671 exact coordinate pairs; coordinates and installed status are not independently verified, and rows do not establish unique sites |
| `SRC-OCM-01` | Open Charge Map v3 POI API | `CONDITIONAL` | Verify each record's provider licence and attribution; `opendata=true` is not a blanket licence | Pune District query extent | 2026-12-12 | Source-reported status is not independently verified; retain unmatched records separately |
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
- **Extraction / Effective Snapshot Date:** 2026-03-15, as recorded in the dataset's `metadata.extraction_date`. Two feature-level OSM `check_date` tags record 2026-03-11 and 2026-03-15; these are tag dates, not a dataset retrieval timestamp.
- **Retrieval Date:** 2026-11-27, as recorded in the source register. The dataset has no retrieval time; do not infer one.
- **Geographic Scope:** The recorded Overpass query selects the administrative area named Pune. Dataset metadata describes a Pune administrative boundary; an earlier source-register description called the committed set an urban-core subset. The repository does not include the queried boundary geometry to independently settle that distinction. Treat this as a 38-record Pune extract, not a verified full Pune District inventory. Its feature coordinates span `73.734433–73.999057°E`, `18.457177–18.634795°N` (SRID 4326); this coordinate extent is not a boundary polygon.
- **Dataset Breakdown:** The GeoJSON contains 38 OSM charging-station records (`SRC-OSM-01`, source licence `OPEN` under ODbL; physical station accessibility: 16 `access=yes`, 4 `access=customers`, 1 `access=private`, 17 missing access tags). Its metadata retains a historical 38 + 3 = 41 reported scenario. The five-record `data/sample/pune_stations_sample.json` is a separate mixed QA/loader fixture. Current integration tests use three fixture IDs to assert exclusion from the OSM baseline; a separate guarded integration test loads one synthetic sample record. Keep source licensing (`OPEN` / ODbL) separate from physical station accessibility. `access=yes` is not evidence of operational status; the OSM records have no independently verified operational status.
- **Overpass Query:** `[out:json][timeout:60]; area["name"="Pune"]["boundary"="administrative"]->.searchArea; (node["amenity"="charging_station"](area.searchArea); way["amenity"="charging_station"](area.searchArea); relation["amenity"="charging_station"](area.searchArea);); out center tags;`
- **Ingestion:** Run `python -m scripts.ingest_pune_osm_stations` after configuring `DATABASE_URL` for the intended database and applying the Alembic schema. The command registers `SRC-OSM-01`, imports the GeoJSON through `ingest_stations_geojson()`, applies `run_station_qa_pipeline()`, and loads `qa_result["records"]` (including records needing review).
- **Counts:** The current OSM baseline test imports 38 source records and asserts those three fixture IDs are absent. A separate guarded test inserts one synthetic sample record into its own empty database. The current tests do not assert a combined total of 41.
- **Isolated verification:** Point both variables at an empty, isolated PostGIS test database before migrating and running the focused test:

  Use a uniquely named database matching `evbharat_pune_osm_test_<12 lowercase hex characters>` (for example, `evbharat_pune_osm_test_0123456789ab`). The database name in `PUNE_OSM_TEST_DATABASE_URL` must match this pattern; the test rejects the development database, system databases, and other names.

  ```powershell
  $env:PUNE_OSM_TEST_DATABASE_URL = "<isolated PostGIS URL>"
  $env:DATABASE_URL = $env:PUNE_OSM_TEST_DATABASE_URL
  python -m alembic upgrade head
  python -m pytest -q tests/integration/test_pune_osm_ingestion.py
  ```

  The OSM baseline test runs the idempotent 38-record import, checks source registration and the 38-record API total, and removes its records. A separate guarded test exercises synthetic sample provenance and correction safeguards.
