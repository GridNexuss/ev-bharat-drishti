# Pune Station Dataset Reconciliation and Disposable Ingestion Verification

**Status:** Reconciliation decision confirmed; disposable PostGIS execution pending.
**Canonical ingestion baseline:** 38 Overpass OSM features from `data/processed/pune_osm_stations_raw.geojson`.
**Safety boundary:** Do not reset, delete, truncate, migrate, or otherwise write to the development database for this exercise.

## 1. Reconciliation decision

The historical 41-record reported set is composed of 38 Overpass OSM records plus three curated sample seeds. Apurva's 39-record CSV and GeoJSON contained the same 38 OSM records plus one curated sample seed. These are historical composition counts; the current integration test keeps the 38-record OSM baseline separate.

| Set | OSM records | Curated sample seeds | Total |
|---|---:|---:|---:|
| Dhruv's historical reported set | 38 | 3 | 41 |
| Apurva's historical uploaded set | 38 | 1 | 39 |
| Canonical ingestion baseline | 38 | 0 | 38 |

The two sample records present in the 41-record set but absent from Apurva's 39-record set are:

- `OSM-NODE-1001` — Tata Power - Hinjewadi Phase 1 IT Park.
- `EVY-PUNE-2001` — Tata Power Charging Hub Hinjewadi Ph-1.

The shared sample seed is:

- `OSM-NODE-1002` — Statiq Fast Charger - Viman Nagar Phoenix.

All three are from `data/sample/pune_stations_sample.json` and carry `data_status="unverified_sample_seed"`. They are not part of the Overpass extract and are excluded from the canonical ingestion batch and strict analytics. Retain their existing provenance and `is_synthetic` classification as-is; do not convert missing classification to `false`, and do not infer a source ID.

In particular, `OSM-NODE-1002` has a blank `source_id` in Apurva's export. Keep it blank. A source-record identifier beginning with `OSM-` is not evidence that the record belongs to `SRC-OSM-01`.

## 2. Composite-key comparison results

Comparison key: `(source_id, source_record_id)`.

| Check | Result |
|---|---:|
| Repository Overpass features | 38 |
| Apurva CSV Overpass records | 38 |
| Apurva GeoJSON Overpass features | 38 |
| Distinct Overpass station codes | 38 |
| Missing Overpass keys | 0 |
| Extra Overpass keys | 0 |
| Duplicate Overpass composite keys | 0 |
| CSV/GeoJSON OSM key mismatches | 0 |
| CSV/GeoJSON OSM coordinate mismatches | 0 |

All 38 Overpass records match the repository extract under `source_id="SRC-OSM-01"`. The uploaded CSV and GeoJSON agree for all 38 OSM composite keys and coordinates.

The two curated records above explain the 41-versus-39 count difference. This is a dataset composition difference, not a missing OSM station problem.

## 3. Ingestion versus supply eligibility

The 38 records form the canonical source-ingestion baseline. They must not be pre-filtered by analytics eligibility during ingestion.

Station supply eligibility is a separate downstream decision. Apply the existing strict gates independently to each of the 38 ingested OSM records, including QA, zone assignment, operational status, public physical accessibility, and valid power. Do not treat OSM licensing or source attribution as proof of physical public access.

The current extract reports no independently verified operational-public-charger status, and does not provide normalized station power values for these records. Its access breakdown is:

| Physical access evidence in extract | Records |
|---|---:|
| `yes` | 16 |
| `customers` | 4 |
| `private` | 1 |
| `unknown` | 17 |
| **Total** | **38** |

Consequently, successful ingestion of 38 records must not be reported as 38 supply-eligible stations. Based on the currently supplied extract, none should be promoted into strict supply solely from the fact that it is present in the source dataset. Re-evaluate eligibility only when the required operational, access, zone, QA, and power evidence is available.

## 4. Code/test correction made

The disposable PostGIS integration test previously inserted all three curated seeds into the same test scenario as the OSM batch, expected 41 total station rows, and inferred `SRC-OSM-01` for sample IDs beginning with `OSM-`. That fixture contradicted the confirmed baseline and source-ID rule.

The current test implementation:

- Register the OSM source and ingest only the 38-feature Overpass GeoJSON.
- Run the same ingestion twice and expect 38 loaded/upserted rows on each run.
- Assert the final station count is 38, all rows have `source_id="SRC-OSM-01"`, and all 38 composite keys are unique.
- Assert no `unverified_sample_seed` records or any of the three curated sample IDs enter this baseline.
- Assert the station listing API exposes 38 records, not 41.
- Retain a separate isolated test that loads one synthetic sample record for provenance/correction safeguards; it keeps the sample source ID null and is not part of the OSM baseline test. Three fixture IDs are used only to assert exclusion from the baseline.

Relevant test: `tests/integration/test_pune_osm_ingestion.py`.

## 5. Disposable PostGIS execution procedure

The integration test requires a separately provisioned, uniquely named, empty PostGIS database. It does not create the database. Its guard accepts only names matching:

```text
evbharat_pune_osm_test_<12 lowercase hexadecimal characters>
```

It rejects `evbharat`, system databases, unrecognized names, missing application tables, missing Alembic revision, and non-empty application tables before writing.

PowerShell example (replace credentials and token; never use the development database name):

```powershell
$env:PUNE_OSM_TEST_DATABASE_URL = "postgresql+psycopg://<user>:<password>@127.0.0.1:5432/evbharat_pune_osm_test_a1b2c3d4e5f6"
$env:DATABASE_URL = $env:PUNE_OSM_TEST_DATABASE_URL

# Confirm the target before any migration or test write.
psql $env:PUNE_OSM_TEST_DATABASE_URL -c "SELECT current_database();"

# Apply the application schema to this disposable database only.
alembic upgrade head

# Run the isolated ingestion/idempotency and sample-provenance tests.
pytest -q tests/integration/test_pune_osm_ingestion.py
```

Do not run the migration or test if `SELECT current_database()` does not return the exact disposable database name. Keep the development DB URL out of this shell session. The test verifies that the target database is empty before each database-writing scenario and cleans up only the rows it owns. Retain or drop the disposable database only through an explicit, separately reviewed cleanup step after capturing results.

## 6. Verification status

| Verification | Status |
|---|---|
| Uploaded CSV/GeoJSON versus repository composite-key comparison | **Passed** — 38/38 OSM keys match |
| CSV versus GeoJSON OSM coordinate comparison | **Passed** — 38/38 agree |
| 41-versus-39 sample-seed difference | **Resolved** — two additional seeds identified |
| No source-ID inference for curated seeds | **Decision confirmed**; test fixture corrected |
| Integration test baseline changed from 41 to 38 | **Code updated** |
| Disposable PostGIS idempotency execution | **Pending** — requires provisioned disposable DB and `PUNE_OSM_TEST_DATABASE_URL` |
| Strict supply eligibility for all 38 records | **Not certified by ingestion test**; must be evaluated independently by analytics eligibility tests using actual normalized records |

No disposable PostGIS database was available to this repository review session, so no live database writes, migrations, or idempotency run are claimed here. No development database operation was performed.
