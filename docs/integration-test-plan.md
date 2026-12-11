# End-to-End Integration Test Plan (Proposed)

**Status:** Proposed full-system acceptance plan. The historical audit snapshot
below is retained for context; backend analytics registration and isolated
PostGIS acceptance were verified on 2026-12-11. A complete browser-to-API MVP
acceptance has not yet been run.

**Audit snapshot:** `origin/main` at `67f7174f3ce554d23fa93b22fa54099291342840` (2026-12-07).

## Readiness assessment

The current backend implements station and zone ETL/API paths, a PostGIS schema,
deterministic MCLP optimisation over supplied zone weights, optional Valhalla
routing with a Haversine estimate fallback, and GeoJSON/CSV optimisation
exports. Existing unit and TestClient tests cover many of these components, but
there is not yet a complete ETL-to-PostGIS-to-analytics-to-optimisation
integration test.

The analytics engine, canonical input provider, registered production adapter,
and persistence/read APIs are implemented. The registered path passed isolated
PostGIS real/demo API acceptance and matches the synthetic numerical baseline.
Current real inputs still lack demand, traffic, grid-risk, and eligible-supply
measurements, so real mode returns null/unavailable metrics. The React/Vite/
MapLibre frontend is runnable, while browser POST-to-retrieval acceptance
remains pending. Optimization exposes routing provenance; fallback distance
remains an estimate.

### Current implementation status (refreshed 2026-12-11)

- The Pune OSM ingestion and routing-provenance work is integrated. A
  disposable-PostGIS ingestion test and deterministic routing tests are
  present. The Step 87 analytics acceptance ran separately against its own
  disposable PostGIS database.
- Analytics run persistence, GET retrieval, and registered POST execution are
  implemented. Synthetic demo runs produce explicitly labelled illustrative
  results; real runs preserve unavailable measurements as null.
- The React/Vite/MapLibre frontend is runnable and has station/zone,
  optimization/export, and stored-analytics read integrations. Browser POST
  creation/handoff and full end-to-end acceptance remain pending.
- The committed real input file has no VAHAN demand rows, populated traffic or
  grid-risk series, or zone-level EV/charger/power totals. Synthetic demo
  outputs are illustrative and are not verified measurements.

## Priority definitions and execution safeguards

- **P0:** Essential for the functional hackathon MVP; all P0 acceptance scenarios
  must pass before final MVP acceptance.
- **P1:** Important follow-on validation that does not block the functional
  hackathon MVP.
- **P2:** Optional post-MVP integration.

Run database-write scenarios only against a uniquely identified disposable
PostGIS database. Verify `SELECT current_database()` before migrations or writes;
never target `evbharat`. Keep `RUN_POSTGIS_DETAIL_VERIFICATION` unset for normal
regression runs. Deterministic routing tests should mock the Valhalla client;
live Valhalla checks are a separate optional run and must not modify database
contents.

“Existing” below means an executable test is present in the reviewed repository.
It does not mean this documentation review ran that test or that an end-to-end
acceptance criterion is already covered.

## Test scenario matrix

| ID / priority | Dependencies and input conditions | Expected output and acceptance criteria | Existing coverage / current status | Owner |
|---|---|---|---|---|
| **ETL-01 / P0** Ingest, normalize, and QA | Station CSV and GeoJSON fixtures with valid, out-of-bounds, incomplete, duplicate-candidate, and synthetic records; include source URL and retrieval metadata. | Every input is accounted for; normalized fields and raw payload are preserved; QA status/flags and duplicate candidates are deterministic; review/rejected records are not silently promoted to passed. | **Existing unit tests:** [test_ingestion_and_zones.py](../tests/unit/test_etl/test_ingestion_and_zones.py), [test_qa_and_postgis_loader.py](../tests/unit/test_etl/test_qa_and_postgis_loader.py). These do not persist a batch to PostGIS. | Tanveer |
| **ETL-02 / P0** Idempotent persistence and duplicate prevention | Migrated isolated PostGIS database, registered source FK, and the same valid batch loaded twice. Include repeated `(source_name, source_record_id)` keys and changed source fields. | Second load does not add duplicate station rows; conflict updates preserve the unique identity; source FK remains valid; default loading skips `needs_review` rows. Record the row count before and after each load. | **Executable with isolated PostGIS:** [test_pune_osm_ingestion.py](../tests/integration/test_pune_osm_ingestion.py) verifies the opt-in ingestion/API scenario. It requires a uniquely named disposable database; this plan did not run it. | Tanveer |
| **DB-01 / P0** PostGIS schema and geometry integrity | Disposable database after Alembic upgrade; registered and unregistered source IDs; Point, Polygon, MultiPolygon, wrong geometry type, and wrong SRID inputs. | Migration enables PostGIS; station geometries are Point and zones Polygon/MultiPolygon at SRID 4326; required constraints and source FKs reject invalid rows; rollback/cleanup leaves no test records. | **Partial existing coverage:** [test_detail_endpoints_against_postgis](../tests/integration/test_api.py) is opt-in and exercises API detail reads with temporary records. Loader SQL shape is unit-tested; full loader/schema integrity remains proposed. | Apurva / Tanveer |
| **API-01 / P0** Implemented API contract, validation, and errors | TestClient with isolated DB stubs; valid/invalid filters and optimisation payloads; missing DB/datasets; allowed and disallowed CORS origins. | Registered routes and OpenAPI match current documented contracts; valid responses match schemas; invalid input is 422 without echoing sensitive values; unavailable configuration returns sanitized 503; execution/persistence failures return sanitized 500; CORS headers match configured origins. | **Existing executable tests:** [test_api.py](../tests/integration/test_api.py), [test_optimisation_api.py](../tests/integration/test_optimisation_api.py), [test_exports_api.py](../tests/integration/test_exports_api.py), [test_analytics_read_api.py](../tests/unit/test_analytics_read_api.py), and [test_analytics_post_api.py](../tests/unit/test_analytics_post_api.py). Registered production analytics passed isolated PostGIS acceptance. | Apurva |
| **OPT-01 / P0** MCLP budget and candidate selection | Deterministic zone weights, candidate costs, coverage matrix, and zero/insufficient/sufficient budgets; include unmapped and policy-excluded zones. | Solver returns the expected optimum for fixed fixtures; selected candidate IDs are unique; total selected cost is within budget; zero budget selects none; coverage percentage is in 0..100; covered zones/objective equal the supplied matrix and weights; unmapped or excluded zones are explicitly reported, never silently dropped. | **Existing executable tests:** [test_optimisation.py](../tests/unit/test_optimisation.py), [test_routing.py](../tests/unit/test_routing.py), [test_pune_pilot_pipeline.py](../tests/unit/test_pune_pilot_pipeline.py). MCLP consumes supplied `priority_weight`; it does not calculate GAI. Explicit unmapped/excluded-zone reporting is proposed. | Apurva |
| **ROUTE-01 / P0** Deterministic routing and fallback | Deterministic zone/candidate coordinates; mock successful Valhalla response, timeout/error, and fallback-disabled case. No live service required. | Matrix shape matches zones x candidates; threshold is applied consistently; routing label matches the path used; Haversine fallback produces the expected matrix; disabled fallback propagates the routing failure. | **Existing unit tests:** [test_valhalla_routing.py](../tests/unit/test_valhalla_routing.py) and [test_routing.py](../tests/unit/test_routing.py) cover deterministic client/fallback behavior. Live Valhalla is separate. | Apurva |
| **ROUTE-02 / P1** Live Valhalla integration | Optional Valhalla service healthy at `/status`; fixed Pune-region source/target coordinates and `auto` costing. Keep this separate from ordinary pytest. | Real matrix has expected dimensions and finite, non-negative durations/distances; selected coverage uses the requested threshold; response/export provenance is `valhalla_road_network`. Do not claim this test passed without a live run. | **Partial existing coverage:** client behavior is unit-tested with mocked HTTP responses; no live Valhalla integration test is part of ordinary pytest. Routing provenance is exposed when that path is used. | Apurva |
| **EXP-01 / P0** Optimisation, GeoJSON, and CSV consistency | Same deterministic inputs and request sent to the optimisation route and both export routes. | Selected candidate IDs agree across formats; GeoJSON uses EPSG:4326 `[longitude, latitude]`; CSV rows and GeoJSON properties preserve candidate QA/cost/grid labels; routing provenance agrees wherever exposed. | **Existing executable tests:** [test_exports_api.py](../tests/integration/test_exports_api.py) and [test_exports_and_scenarios.py](../tests/unit/test_exports_and_scenarios.py) cover exports and scenario metadata. Live source-data validity remains outside these fixture tests. | Apurva |
| **DATA-01 / P0** Synthetic status and source provenance | Synthetic fixtures and imported OSM/curated records; include source IDs, names, URLs, access classes, raw payloads, QA flags, and `is_synthetic`. | Source lineage is retained internally through load and ETL; public responses/exports expose only contracted fields; synthetic and verified/provisional classifications remain distinct; no source is described as verified solely because it loaded. | **Existing coverage:** ETL row-preparation, candidate-label, and export tests cover selected fields; the isolated OSM ingestion test checks source registration and API counts when explicitly enabled. Do not infer current records on another database from fixture counts. | Tanveer |
| **GEO-01 / P0** Spatial station-to-zone assignment | Agreed zone polygons with canonical public `zone_code`; station points inside, outside, on boundaries, and in overlapping polygons. Boundary and overlap policy must be decided before implementation. | Each assigned point maps to the agreed public zone code; boundary/overlap behavior is explicit; outside/unmatched points remain unassigned with a reason; no silent drop or invented zone ID. | **Adapter implemented:** the zone adapter performs canonical PostGIS assignment and supply-eligibility classification with exclusion audit fields. Unit coverage exists; isolated PostGIS acceptance remains required for the live spatial path. | Tanveer / Apurva |
| **AN-01 / P0** Demand and supply estimation | Approved demand parameters by vehicle class and documented assumptions; station fields aligned to `reported_status`, `access_classification`, `total_power_kw`, QA, and access eligibility. Test valid, missing, unknown, and invalid inputs. | Demand/supply outputs include documented units and provenance; unknown parameters remain missing/incomplete rather than silently becoming zero; invalid assumptions are rejected or flagged per the agreed model. | **Calculation path implemented:** illustrative demand/supply is covered by engine/adapter tests. Real inputs currently lack VAHAN demand, traffic, grid risk, and established eligible charging supply, so real metrics remain unavailable. | Dhruv / Tanveer |
| **GAI-01 / P0** Component normalization, score, and missing data | Approved component definitions, source units, normalization bounds, and zero-charger policy; use complete, partial, all-missing, zero-charger, unknown-parameter, and outlier records. | Each normalized component is within 0..1; a final GAI score is within 0..100 and follows the approved formula; `missing_components` exactly matches unavailable values; incomplete inputs produce no fabricated scores or rankings; zero chargers and unknown parameters follow explicit agreed rules and are not converted to zero. | **Engine implemented; calibration remains provisional:** tests cover synthetic baseline and null/incomplete behavior. Real inputs remain unavailable, and incomplete supply evidence is withheld from deficit/GAI scoring. Product approval of calibration remains open. | Dhruv |
| **GAI-02 / P0** GAI-to-MCLP integration | Completed analytics engine, explicit mapping from public `zone_code` to engine/MCLP zone IDs, approved synthetic inclusion policy, and documented priority-weight semantics. | Every included zone maps one-to-one; MCLP priorities come from the agreed GAI result; incomplete inputs produce no fabricated GAI score, ranking, or candidate priority; missing/unmapped/excluded zones are explicitly reported; synthetic inclusion matches the approved request policy. | **Not implemented.** Current MCLP accepts supplied `priority_weight`; no production GAI-to-MCLP adapter exists. Mapping and priority semantics still require agreement; PR #53 is merged. | Dhruv / Apurva |
| **AN-API-01 / P0** Analytics API and persistence contract | Approved schemas, registered engine adapter, route/error behavior, run ID and persistence policy; complete/incomplete/unavailable fixtures. | OpenAPI registers only agreed routes; request/response and pagination match schemas; run status reflects zone statuses; incomplete inputs do not return fabricated metrics or rankings; retrieval/error behavior is deterministic; provenance and synthetic policy are respected. | **Backend acceptance passed:** persistence, read APIs, and registered real/demo POST execution are covered by unit and isolated PostGIS tests. Complete real-world measurements and browser POST-to-retrieval acceptance remain outstanding. | Apurva / Dhruv |
| **UI-01 / P0** Frontend-to-backend connectivity | Runnable MapLibre frontend, agreed API client/contracts and CORS origin, healthy backend, and labelled synthetic fixtures. | MapLibre renders implemented station/zone data and optimization layers; loading, empty, and error states work; unknown values are not displayed as zero; routing and synthetic provenance remain visible; optimization and exports work. | **Frontend implemented; browser acceptance pending.** API helpers cover health, station/zone reads, optimization, exports, and persisted analytics retrieval. Browser POST creation and handing off run IDs remain unverified. | Ayesha / Apurva |
| **E2E-01 / P0** Full functional MVP acceptance | Reviewed, source-registered ETL records; isolated PostGIS; agreed spatial assignment and analytics contracts; working demand/supply/GAI engine; MCLP; registered API; runnable MapLibre frontend. Use a disposable database and labelled synthetic fixtures where verified source inputs are unavailable. | Trace reviewed inputs through QA/provenance, PostGIS, zone assignment, analytics, MCLP, API, and rendered UI. No silent record/zone drops or fabricated missing metrics/rankings; candidates are unique and within budget; coverage is 0..100; excluded/unmapped zones and unknowns are explicit; UI values, routing method, synthetic labels, and exports agree with backend responses. Pass only with live backend/frontend integration; mocked contracts alone are insufficient. | **Not accepted yet.** Registered backend real/demo run and persistence acceptance passed; end-to-end completion remains blocked by complete reviewed real measurements and browser-to-API integration acceptance. | Dhruv (analytics/spatial lead) / Tanveer / Apurva / Ayesha |

## Recommended integration sequence

1. **Run the current backend baseline:** run unit/API tests and keep live
   Valhalla checks separate from ordinary regression tests.
2. **Verify ingestion and spatial mapping against isolated PostGIS:** exercise
   source registration, repeat-load behavior, constraints, provenance,
   zone assignment, eligibility and API reads only on a uniquely named
   disposable database.
3. **Complete real-data coverage:** source VAHAN demand, traffic, grid-risk, and
   eligible charging supply inputs with meaningful provenance. Keep missing
   values null until those sources are verified.
4. **Verify analytics and MCLP incrementally:** registered engine and provider
   execution is covered by tests; continue validating approved scenario inputs,
   missing-data behavior, and the zone-code adapter into MCLP. Keep MCLP solver
   tests independent of analytics calculations.
5. **Verify public contracts and exports:** OpenAPI, validation/errors, routing
   provenance, and parity among optimisation, GeoJSON, and CSV outputs.
6. **Complete browser integration acceptance:** test the runnable frontend
   against the live backend for reads, optimization, exports, error states,
   analytics POST creation, and stored-run retrieval.
7. **Run final MVP acceptance:** execute E2E-01 with reviewed inputs, isolated
   PostGIS, the live backend, and the runnable MapLibre frontend. All P0
   scenarios, including live frontend/backend integration, must pass.

**Step 87 backend verification:** the registered analytics API path passed its
isolated disposable-PostGIS acceptance test; the full suite passed with 544
passed and 5 skipped, Ruff passed, and `git diff --check` passed. The disposable
database was removed. This does not complete browser-level or full MVP release
acceptance.
