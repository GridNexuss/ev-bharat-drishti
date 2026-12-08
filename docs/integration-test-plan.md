# End-to-End Integration Test Plan (Proposed)

**Status:** Proposed; no tests in this plan were run or implemented during this audit.

**Audit snapshot:** `origin/main` at `67f7174f3ce554d23fa93b22fa54099291342840` (2026-12-07).

## Readiness assessment

The current backend implements station and zone ETL/API paths, a PostGIS schema,
deterministic MCLP optimisation over supplied zone weights, optional Valhalla
routing with a Haversine estimate fallback, and GeoJSON/CSV optimisation
exports. Existing unit and TestClient tests cover many of these components, but
there is not yet a complete ETL-to-PostGIS-to-analytics-to-optimisation
integration test.

The analytics API schemas are provisional. The main branch has no demand,
supply, or GAI calculation engine, no analytics routes, no stable
station-to-zone assignment, and no runnable frontend. Schema tests validate
payload shape and status consistency; they do not prove analytics calculations.
The current optimisation route returns `MCLPResult` without `routing_method`.

### Pending pull requests reviewed (not merged)

| PR | Current state and integration relevance |
|---|---|
| [#26](https://github.com/GridNexuss/ev-bharat-drishti/pull/26) | Open. Proposes demand, supply, and GAI engines. Review comments still call out duplicate engine implementations, unresolved formulas/normalization and assumptions, input validation, and missing comprehensive tests. Treat those calculations as unavailable until resolved and merged. |
| [#33](https://github.com/GridNexuss/ev-bharat-drishti/pull/33) | Open. Proposes loading 38 OSM station features separately from 3 curated records, source registration, and idempotent ingestion. Its author reports the isolated PostGIS/API integration test was added but not run. Do not treat the records as loaded or the 41-row result as verified. |
| [#38](https://github.com/GridNexuss/ev-bharat-drishti/pull/38) | Open. Proposes an API `routing_method` field and deterministic routing isolation. Until merged, the current fallback unit test contacts an unavailable loopback port and the API response does not expose routing provenance. |
| [#39](https://github.com/GridNexuss/ev-bharat-drishti/pull/39) | Open. Documentation/dependency-only change. Its description lists follow-ups for Bash root/health examples and routing-isolation guidance keyed to the checked-out revision. It does not add backend functionality. |

The recorded base revisions for PRs #26, #33, and #38 predate the audited
`origin/main`; resynchronize and re-review conflicts and checks before integrating
them.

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

“Existing” below means an executable test is present on the audited main
revision. It does not mean this audit ran that test or that an end-to-end
acceptance criterion is already covered.

## Test scenario matrix

| ID / priority | Dependencies and input conditions | Expected output and acceptance criteria | Existing coverage / current status | Owner |
|---|---|---|---|---|
| **ETL-01 / P0** Ingest, normalize, and QA | Station CSV and GeoJSON fixtures with valid, out-of-bounds, incomplete, duplicate-candidate, and synthetic records; include source URL and retrieval metadata. | Every input is accounted for; normalized fields and raw payload are preserved; QA status/flags and duplicate candidates are deterministic; review/rejected records are not silently promoted to passed. | **Existing unit tests:** [test_ingestion_and_zones.py](../tests/unit/test_etl/test_ingestion_and_zones.py), [test_qa_and_postgis_loader.py](../tests/unit/test_etl/test_qa_and_postgis_loader.py). These do not persist a batch to PostGIS. | Tanveer |
| **ETL-02 / P0** Idempotent persistence and duplicate prevention | Migrated isolated PostGIS database, registered source FK, and the same valid batch loaded twice. Include repeated `(source_name, source_record_id)` keys and changed source fields. | Second load does not add duplicate station rows; conflict updates preserve the unique identity; source FK remains valid; default loading skips `needs_review` rows. Record the row count before and after each load. | **Partial existing coverage:** loader SQL tests assert `ON CONFLICT`; no executed database round-trip verifies repeat-load behavior. PR #33 proposes an isolated ingestion test but reports it was not run. | Tanveer |
| **DB-01 / P0** PostGIS schema and geometry integrity | Disposable database after Alembic upgrade; registered and unregistered source IDs; Point, Polygon, MultiPolygon, wrong geometry type, and wrong SRID inputs. | Migration enables PostGIS; station geometries are Point and zones Polygon/MultiPolygon at SRID 4326; required constraints and source FKs reject invalid rows; rollback/cleanup leaves no test records. | **Partial existing coverage:** [test_detail_endpoints_against_postgis](../tests/integration/test_api.py) is opt-in and exercises API detail reads with temporary records. Loader SQL shape is unit-tested; full loader/schema integrity remains proposed. | Apurva / Tanveer |
| **API-01 / P0** Implemented API contract, validation, and errors | TestClient with isolated DB stubs; valid/invalid filters and optimisation payloads; missing DB/datasets; allowed and disallowed CORS origins. | Registered routes and OpenAPI match [api-contract.md](api-contract.md); valid responses match schemas; invalid input is 422 without echoing sensitive values; missing DB/datasets use documented 503 behavior; CORS headers match configured origins. | **Existing executable tests:** [test_api.py](../tests/integration/test_api.py), [test_optimisation_api.py](../tests/integration/test_optimisation_api.py), [test_exports_api.py](../tests/integration/test_exports_api.py). Routing provenance in `/optimisation/run` remains pending PR #38. | Apurva |
| **OPT-01 / P0** MCLP budget and candidate selection | Deterministic zone weights, candidate costs, coverage matrix, and zero/insufficient/sufficient budgets; include unmapped and policy-excluded zones. | Solver returns the expected optimum for fixed fixtures; selected candidate IDs are unique; total selected cost is within budget; zero budget selects none; coverage percentage is in 0..100; covered zones/objective equal the supplied matrix and weights; unmapped or excluded zones are explicitly reported, never silently dropped. | **Existing executable tests:** [test_optimisation.py](../tests/unit/test_optimisation.py), [test_routing.py](../tests/unit/test_routing.py), [test_pune_pilot_pipeline.py](../tests/unit/test_pune_pilot_pipeline.py). MCLP consumes supplied `priority_weight`; it does not calculate GAI. Explicit unmapped/excluded-zone reporting is proposed. | Apurva |
| **ROUTE-01 / P0** Deterministic routing and fallback | Deterministic zone/candidate coordinates; mock successful Valhalla response, timeout/error, and fallback-disabled case. No live service required. | Matrix shape matches zones x candidates; threshold is applied consistently; routing label matches the path used; Haversine fallback produces the expected matrix; disabled fallback propagates the routing failure. | **Existing unit tests:** [test_valhalla_routing.py](../tests/unit/test_valhalla_routing.py) and [test_routing.py](../tests/unit/test_routing.py). The current offline test contacts `127.0.0.1:59999`; deterministic failure mocking is proposed in PR #38. | Apurva |
| **ROUTE-02 / P1** Live Valhalla integration | Optional Valhalla service healthy at `/status`; fixed Pune-region source/target coordinates and `auto` costing. Keep this separate from ordinary pytest. | Real matrix has expected dimensions and finite, non-negative durations/distances; selected coverage uses the requested threshold; response/export provenance is `valhalla_road_network`. Do not claim this test passed without a live run. | **Partial existing coverage:** client behavior is unit-tested with a mocked HTTP response; no live external-service integration test is part of the ordinary suite. API routing provenance depends on PR #38. | Apurva |
| **EXP-01 / P0** Optimisation, GeoJSON, and CSV consistency | Same deterministic inputs and request sent to the optimisation route and both export routes. | Selected candidate IDs agree across formats; GeoJSON uses EPSG:4326 `[longitude, latitude]`; CSV rows and GeoJSON properties preserve candidate QA/cost/grid labels; routing provenance agrees wherever exposed. | **Existing executable tests:** [test_exports_api.py](../tests/integration/test_exports_api.py) and [test_exports_and_scenarios.py](../tests/unit/test_exports_and_scenarios.py) check each export. A direct cross-response parity assertion is proposed. API routing provenance depends on PR #38. | Apurva |
| **DATA-01 / P0** Synthetic status and source provenance | Synthetic fixtures and, after PR #33 integration, its OSM/curated records; include source IDs, names, URLs, access classes, raw payloads, QA flags, and `is_synthetic`. | Source lineage is retained internally through load and ETL; public responses/exports expose only contracted fields; synthetic and verified/provisional classifications remain distinct; no source is described as verified solely because it loaded. | **Partial existing coverage:** ETL row-preparation, candidate-label, and export tests cover selected fields. PR #33 proposes OSM provenance and a database/API count check; not merged or verified. | Tanveer |
| **GEO-01 / P0** Spatial station-to-zone assignment | Agreed zone polygons with canonical public `zone_code`; station points inside, outside, on boundaries, and in overlapping polygons. Boundary and overlap policy must be decided before implementation. | Each assigned point maps to the agreed public zone code; boundary/overlap behavior is explicit; outside/unmatched points remain unassigned with a reason; no silent drop or invented zone ID. | **Not implemented.** Existing zone ETL maps source `zone_id` to `zone_code`; it does not assign stations to polygons. Proposed after a spatial mapping contract is approved. | **Dhruv (primary)** / Tanveer / Apurva |
| **AN-01 / P0** Demand and supply estimation | Approved demand parameters by vehicle class and documented assumptions; station fields aligned to `reported_status`, `access_classification`, `total_power_kw`, QA, and access eligibility. Test valid, missing, unknown, and invalid inputs. | Demand/supply outputs include documented units and provenance; unknown parameters remain missing/incomplete rather than silently becoming zero; invalid utilization, hours, or energy assumptions are rejected or flagged per the agreed model. | **Not implemented on main.** `tests/unit/test_demand.py` is empty; no analytics demand/supply modules are present. PR #26 is open and review comments identify unresolved formula, schema-alignment, and validation work. | Dhruv / Tanveer |
| **GAI-01 / P0** Component normalization, score, and missing data | Approved component definitions, source units, normalization bounds, and zero-charger policy; use complete, partial, all-missing, zero-charger, unknown-parameter, and outlier records. | Each normalized component is within 0..1; a final GAI score is within 0..100 and follows the approved formula; `missing_components` exactly matches unavailable values; incomplete inputs produce no fabricated scores or rankings; zero chargers and unknown parameters follow explicit agreed rules and are not converted to zero. | **Schema-only existing tests:** [test_analytics_schemas.py](../tests/unit/test_analytics_schemas.py) validates proposed fixed weights and null/status consistency. No GAI arithmetic or normalization engine exists on main; `tests/unit/test_gai.py` is empty. | Dhruv |
| **GAI-02 / P0** GAI-to-MCLP integration | Completed analytics engine, explicit mapping from public `zone_code` to engine/MCLP zone IDs, approved synthetic inclusion policy, and documented priority-weight semantics. | Every included zone maps one-to-one; MCLP priorities come from the agreed GAI result; incomplete inputs produce no fabricated GAI score, ranking, or candidate priority; missing/unmapped/excluded zones are explicitly reported; synthetic inclusion matches the approved request policy. | **Not implemented.** Current MCLP accepts precomputed `priority_weight`; no GAI-to-MCLP adapter exists. Blocked by PR #26 and API/data mapping decisions. | Dhruv / Apurva |
| **AN-API-01 / P0** Analytics API and persistence contract | Approved schemas, engine interface, route/error behavior, run ID and persistence policy; complete/incomplete/unavailable fixtures. | OpenAPI registers only agreed routes; request/response and pagination match schemas; run status reflects zone statuses; incomplete inputs do not return fabricated metrics or rankings; retrieval/error behavior is deterministic; provenance and synthetic policy are respected. | **Schemas only:** schema validation tests exist, but analytics endpoints in [api-contract.md](api-contract.md) are explicitly planned and unregistered. Do not write route tests against provisional interfaces. | Apurva / Dhruv |
| **UI-01 / P0** Frontend-to-backend connectivity | Runnable MapLibre frontend, agreed API client/contracts and CORS origin, healthy backend, and labelled synthetic fixtures. Frontend development may use agreed contracts and fixtures before backend completion. | MapLibre renders station markers, zone polygons, and selected candidate sites; loading, empty, and error states work; demand, supply, and GAI metrics match backend responses; unknown values are not displayed as zero; routing and synthetic-data provenance remain visible; budget-scenario controls and exports work. Final acceptance requires the live frontend integrated with the backend, not mocks alone. | **Not implemented.** `apps/web/package.json`, `App.tsx`, `main.tsx`, and the API client are empty placeholders. Contract-driven parallel frontend development is possible; live integration remains a P0 acceptance dependency. | Ayesha / Apurva |
| **E2E-01 / P0** Full functional MVP acceptance | Reviewed, source-registered ETL records; isolated PostGIS; agreed spatial assignment and analytics contracts; working demand/supply/GAI engine; MCLP; registered API; runnable MapLibre frontend. Use a disposable database and labelled synthetic fixtures where verified source inputs are unavailable. | Trace reviewed inputs through QA/provenance, PostGIS, zone assignment, analytics, MCLP, API, and rendered UI. No silent record/zone drops or fabricated missing metrics/rankings; candidates are unique and within budget; coverage is 0..100; excluded/unmapped zones and unknowns are explicit; UI values, routing method, synthetic labels, and exports agree with backend responses. Pass only with live backend/frontend integration; mocked contracts alone are insufficient. | **Not implemented.** This is the final acceptance scenario and is blocked by spatial assignment, analytics execution/API, and the frontend. Existing unit and TestClient tests cover pieces only. | Dhruv (analytics/spatial lead) / Tanveer / Apurva / Ayesha |

## Recommended integration sequence

1. **Stabilize the test baseline:** review and integrate PR #38 only after its API
   schema and deterministic-routing tests are accepted; keep live Valhalla checks
   separate from normal regression tests.
2. **Verify ingestion against isolated PostGIS:** resolve PR #33 review, confirm
   source registration and eligibility rules, then run repeat-load, constraints,
   provenance, and API-read scenarios against a disposable database.
3. **Agree analytics inputs and policy:** settle source fields, demand formulas,
   assumptions, GAI component normalization, missing/zero-charger behavior,
   synthetic inclusion, and canonical zone mapping before accepting PR #26
   calculations.
4. **Integrate analytics incrementally:** test demand/supply, then GAI and
   missing-data behavior, then the explicit zone-code adapter into MCLP. Keep
   MCLP solver tests independent of the analytics engine.
5. **Verify public contracts and exports:** OpenAPI, validation/errors, routing
   provenance, and parity among optimisation, GeoJSON, and CSV outputs.
6. **Develop the frontend in parallel:** Ayesha may build against agreed API
   schemas, CORS, data-status, and error contracts using labelled fixtures while
   backend work proceeds. See the verified implemented routes in
   [frontend-api-handoff.md](frontend-api-handoff.md). Do not treat fixture-only
   or mocked integration as final acceptance. Update documentation follow-ups
   from PR #39 after synchronizing its target revision.
7. **Run final MVP acceptance:** execute E2E-01 with reviewed inputs, isolated
   PostGIS, the live backend, and the runnable MapLibre frontend. All P0
   scenarios, including live frontend/backend integration, must pass.

No application code changes, database writes, test runs, commits, pushes, or
merges were performed to prepare this plan.
