# EV-Bharat Drishti End-to-End Acceptance Plan

**Scope:** Pune District MVP across FastAPI, PostGIS, analytics, optimization,
and the React/MapLibre client.

**Status:** Proposed acceptance plan. The scenarios below have not been run as a
single end-to-end release test. Run them against the exact release candidate;
do not infer full-pilot acceptance from unit tests or mocked API responses.

**Dependency snapshot:** PRs #53 (analytics engine), #58 (canonical input
provider), #60 (independent numerical baseline), and #62 (provider-engine
contract fixes) are merged. The production adapter is registered in FastAPI
and passed isolated PostGIS real/demo acceptance. Browser-level analytics
POST-to-retrieval and availability of complete real measurements remain pending.

## Acceptance status key

- **Executable now:** an existing automated test or a manual check can be run
  against the current implementation. Passing a component test alone does not
  imply full end-to-end acceptance.
- **Executable with isolated PostGIS:** use a uniquely named disposable test
  database and the repository's strict identity guard. Never run write tests
  against `evbharat` or delete a volume.
- **Blocked:** the scenario requires unavailable reviewed real inputs or
  remaining frontend integration before its acceptance criteria can pass.

Use only reviewed real inputs and clearly labelled synthetic/demo fixtures.
Preserve unknown values as null/unavailable; do not treat null as zero. Do not
rank incomplete GAI results or represent test fixtures as live analytics.
The committed real-input file has no VAHAN demand rows or populated traffic or
grid-risk series; all ten zone EV counts, charger counts and installed-power
values are null. The station source catalog does not prove eligible charging
supply. Synthetic examples and optimization results are illustrative only,
not verified real-world measurements.

## Environment and startup

Run backend commands from the repository root with the project Python 3.13
environment. Host-run API connectivity uses `127.0.0.1:5432`; a containerized
API must use the Compose service hostname. Keep `.env` local and never include
its contents in test logs or reports.

Because `infra/docker-compose.yml` is below the repository root, Compose may
otherwise resolve `.env` relative to `infra/` and report `POSTGRES_PASSWORD`
missing even while the existing PostGIS container is reachable. Use the
explicit `--project-directory . --env-file .env` options in these commands.
Agent sandboxes may deny access to Docker's named pipe; verify from a permitted
host terminal when an agent-side Docker query is denied.

```powershell
docker compose --project-directory . --env-file .env -f infra/docker-compose.yml up -d db
docker compose --project-directory . --env-file .env -f infra/docker-compose.yml ps
docker exec evbharat-postgis pg_isready -U evbharat -d evbharat
python -m alembic current
python -m uvicorn app.main:app --app-dir services/api --reload --reload-dir services/api
```

For optional live Valhalla routing, set
`$env:VALHALLA_URL = "http://127.0.0.1:8002"` in PowerShell before starting
the API. Routing reads this process environment setting at module import; the
`.env` file alone does not set it.

Start the web client in a second terminal:

```powershell
Set-Location apps/web
npm ci
npm run typecheck
npm run build
npm run dev -- --host 127.0.0.1
```

The client defaults to `http://127.0.0.1:8000`; override with
`VITE_API_BASE_URL` only when the API is intentionally served elsewhere. The
repository has no browser E2E test runner/script today. Manual browser checks
are identified below; `npm run typecheck` and `npm run build` are executable
client checks, not substitutes for browser acceptance.

## Test scenarios

### E2E-ENV-01 — Application startup and database connectivity

- **Status:** Executable now; database setup/migration checks are operational
  prerequisites.
- **Prerequisites:** Local `.env` exists and points to the intended local
  database; PostGIS container is healthy; schema is at Alembic head.
- **Steps:** Start PostGIS as documented, verify `pg_isready`, run
  `python -m alembic current`, start FastAPI, then request `GET /`,
  `GET /health`, and `GET /openapi.json`.
- **Expected:** Root returns service metadata; health returns 200 with connected
  database status; OpenAPI contains the registered station, zone, optimization,
  export, and analytics routes for this release branch.
- **Acceptance:** All checks target the intended database and return expected
  schemas. If database identity, health, or migration state is wrong, stop; do
  not run migrations or write tests against the development database.
- **Existing coverage:** [API integration tests](../tests/integration/test_api.py)
  and [development guide](development-guide.md).

### E2E-ENV-02 — Browser CORS and API reachability

- **Status:** Automated API checks and a manual browser smoke check are
  executable now.
- **Prerequisites:** API and web client running on their documented local
  addresses; browser origin is `localhost:5173` or `127.0.0.1:5173`.
- **Steps:** Check the existing CORS preflight tests; open the app and inspect
  browser network requests to `/health`, `/api/v1/zones`, and
  `/api/v1/stations`.
- **Expected:** Both configured origins can issue allowed GET/POST requests;
  the UI differentiates API/network failure from database connectivity failure
  and does not expose raw exception bodies.
- **Acceptance:** No CORS console errors; visible status and loaded records
  match actual HTTP responses.
- **Existing coverage:** CORS cases in
  [API integration tests](../tests/integration/test_api.py). No browser
  automation is currently configured.

### E2E-DATA-01 — Real-data station and zone workflow

- **Status:** Backend API and read-only data verification are executable now;
  registered analytics runs preserve unavailable values because required real
  measurements are missing.
- **Prerequisites:** Reviewed real source data loaded and registered; station
  and zone tables are available; synthetic inclusion is off.
- **Steps:** Request paginated station and zone FeatureCollections, then detail
  records. Inspect provenance, QA, access, status, dates, geometry and nulls.
  Confirm canonical zone codes and EPSG:4326 coordinate order.
- **Expected:** API fields follow the schemas; source IDs and synthetic labels
  are preserved; unknown power/status/access values remain unknown/null; no
  raw payload is leaked in public station responses.
- **Acceptance:** Record counts and source-record uniqueness match the reviewed
  database snapshot. API values are not presented as verified beyond their
  recorded provenance.
- **Existing coverage:** [API tests](../tests/integration/test_api.py),
  [PostGIS ingestion tests](../tests/integration/test_pune_osm_ingestion.py),
  and the opt-in data checks documented in
  [frontend handoff](frontend-api-handoff.md). Run writes only against the
  isolated database required by those tests.

### E2E-DATA-02 — Synthetic illustrative demo isolation

- **Status:** Provider, engine, adapter, and isolated PostGIS POST API demo
  calculations are executable; browser run creation/handoff remains pending
  frontend integration.
- **Prerequisites:** Committed demo fixture is available; real mode is the
  default; demo mode is explicitly selected.
- **Steps:** Run provider tests, switch the UI to Illustrative Demo Mode, inspect
  map, zone, demand and candidate views, then switch back to Real-Data Mode.
- **Expected:** Demo analytical inputs and station fixtures come only from the
  demo dataset and carry synthetic provenance. Real mode uses backend records
  and does not fall back to demo data. Synthetic planning boundaries remain
  distinguished from synthetic analytical inputs.
- **Acceptance:** Mode switch clears stale values; no synthetic analytical
  metric is shown as real, and real-mode missing fields are displayed as
  unavailable rather than replaced by demo numbers.
- **Existing coverage:**
  [input-provider tests](../tests/unit/test_analytics_input_provider.py),
  [POST boundary tests](../tests/unit/test_analytics_post_api.py), and manual
  browser verification. No browser test harness currently exists.

### E2E-AN-01 — Demand, supply, and deficit calculation

- **Status:** Engine/adapter checks and registered API execution on isolated
  PostGIS are executable. Additional approved real scenario data is still
  needed to verify non-null real demand and supply calculations.
- **Prerequisites:** Merged engine and input-provider contracts; reviewed
  scenario parameters and units; all ten canonical zones; source-aligned demand
  rows; eligible station supply inputs and exclusion audit records.
- **Steps:** Run real-data and explicitly labelled demo scenarios through the
  registered analytics request. The current real dataset should return null
  measurements; demo runs should use only the illustrative fixture.
  Compare per-zone outputs with independently reviewed golden fixtures for
  demand, eligible supply, completeness, and deficit.
- **Expected:** Demand factors are applied once; only eligible stations count
  as supply; assigned exclusions remain available to completeness logic;
  missing values stay null/incomplete; output retains source and synthetic
  provenance.
- **Acceptance:** Each selected output zone is returned once, while the
  calculation uses the full ten-zone analytical scope. Values, units, status,
  and provenance match the approved reference calculation. No fixture is
  presented as live data.
- **Existing coverage:** ETL and provider validation are covered by
  [ETL tests](../tests/unit/test_etl/) and
  [provider tests](../tests/unit/test_analytics_input_provider.py) and
  [engine adapter tests](../services/api/tests/unit/test_analytics_engine_adapter.py).

### E2E-AN-02 — GAI normalization, missing data, and ranking

- **Status:** Engine, adapter, and registered API tests are executable.
  Product approval of GAI calibration remains a release dependency.
- **Prerequisites:** Approved component formulas, units, normalization bounds,
  weights, outlier rules, zero-charger behavior, and incomplete-data policy.
- **Steps:** Exercise complete, partially missing, all-missing, zero-charger,
  and synthetic-provenance scenarios across the ten zones. Compare normalized
  components and final scores to approved reference cases.
- **Expected:** Component values obey approved bounds; null components are
  listed in `missing_components`; incomplete/unavailable zones have null GAI
  scores and are not ranked; strict real-data mode rejects calculated metrics
  derived from unresolved synthetic provenance.
- **Acceptance:** Independent reference results match exactly within the
  approved numeric tolerance. No score, weight, or rank is inferred from
  unavailable inputs.
- **Existing coverage:** [GAI schema tests](../tests/unit/test_analytics_schemas.py)
  and [schema unit tests](../tests/unit/test_analytics_schemas.py) cover shape
  and null/status invariants only. `tests/unit/test_gai.py` has no calculation
  coverage today.

### E2E-AN-03 — Full-pilot normalization consistency

- **Status:** Engine and adapter checks, including isolated PostGIS full-pilot
  comparisons, are executable; browser-level baseline display remains pending.
- **Prerequisites:** Canonical data for all ten zones and a request selecting a
  single output zone; agreed engine normalization contract.
- **Steps:** Verify the request snapshot retains all zone, demand, traffic,
  grid-risk and station candidate inputs. Run the same scenario once for all
  output zones and once with one output zone selected. Compare the selected
  zone's normalized components and recorded input scope.
- **Expected:** Selection filters returned zones only; it does not truncate
  analytical inputs before normalization/GAI. Canonical `zone_code` values are
  consistent through request, engine, response, persistence, and UI.
- **Acceptance:** The selected zone's score and input provenance are identical
  between requests when scenario and full-pilot data are identical. The
  synthetic baseline matches all ten documented values; unknown real values
  remain unknown.
- **Existing coverage:** [provider tests](../tests/unit/test_analytics_input_provider.py),
  [orchestration tests](../tests/unit/test_analytics_orchestration.py),
  [adapter tests](../services/api/tests/unit/test_analytics_engine_adapter.py),
  and isolated PostGIS API acceptance.

### E2E-AN-04 — Analytics persistence and retrieval

- **Status:** Read API and persistence tests, including production POST creation
  through the registered adapter on isolated PostGIS, are executable and passed.
- **Prerequisites:** Migrations at head; isolated disposable PostGIS for any
  write test; an actual engine result for release acceptance.
- **Steps:** Run persistence and read API tests; use the strict uniquely named
  disposable PostGIS database test to create registered real/demo runs, retrieve
  by UUID, and page/filter zone metrics.
- **Expected:** Parent and child rows are atomic; exactly one result per zone;
  stable `zone_code` ordering; snapshots, nulls and provenance are preserved;
  unknown run is 404 and invalid UUID/query is 422. Read routes do not
  recalculate.
- **Acceptance:** Persisted API values equal the successful engine response;
  totals are correct across pages; test cleanup affects only its disposable
  database.
- **Existing coverage:**
  [persistence tests](../tests/unit/test_analytics_run_persistence.py),
  [read API tests](../tests/unit/test_analytics_read_api.py),
  [POST tests](../tests/unit/test_analytics_post_api.py), and opt-in
  [PostGIS persistence test](../tests/integration/test_analytics_persistence_postgis.py).

### E2E-GIS-01 — Map rendering, zone selection, and layer controls

- **Status:** Manual UI acceptance is executable with the current client; real
  analytics layers require available real measurements. Registered analytics
  runs currently preserve missing real metrics as null/unavailable.
  No browser E2E suite exists.
- **Prerequisites:** API and UI running; canonical zone/station data available;
  choose Real-Data or explicitly labelled Demo Mode.
- **Steps:** In Maps, inspect basemap, canonical zone polygons, station points,
  selected-zone details and layer toggles (zones/gap, demand, catchments,
  corridors, stations, proposed hubs). Toggle each layer, change selected zone,
  and inspect a station/zone detail. In real mode with no stored demand metric,
  check that the demand layer is disabled/unavailable rather than fabricated.
- **Expected:** Geometry stays aligned in WGS84; identifiers and detail values
  match the API; toggles visibly affect only their layers; mode, source, QA,
  synthetic and unavailable labels remain clear.
- **Acceptance:** No stale selection, dropped zone, mislabeled synthetic
  record, or zero substituted for missing metric. This scenario checks UI
  consumption only; it does not repeat polygon assignment/parity tests.
- **Existing GIS test to reuse (do not duplicate):**
  [PostGIS zone mapping/parity test](../tests/integration/test_zone_mapping_postgis.py)
  covers spatial assignment and GeoJSON parity against inside/outside/boundary
  fixtures using a disposable database. API geometry validation is in
  [API tests](../tests/integration/test_api.py).

### E2E-OPT-01 — MCLP request, budget, and selected sites

- **Status:** Executable now through unit and TestClient/integration fixtures.
- **Prerequisites:** Valid optimization candidate and zone-weight fixtures;
  request has `budget_inr`; scenario uses supported travel and speed bounds.
- **Steps:** Run optimization API tests and a manual UI scenario. Exercise zero,
  insufficient, and sufficient budgets; change max travel time and average
  speed; compare selected candidate IDs and total cost.
- **Expected:** Solver output identifies status, selected sites, cost, remaining
  budget, coverage and routing method. Candidate provenance/assumption labels
  are retained; this workflow consumes supplied zone weights and does not
  calculate GAI.
- **Acceptance:** Selected candidates are unique; spend is within budget;
  coverage is within 0–100%; scenario parameters shown in the UI match request
  and response; synthetic demo candidates are labelled illustrative.
- **Existing coverage:** [optimization tests](../tests/unit/test_optimisation.py),
  [pipeline tests](../tests/unit/test_pune_pilot_pipeline.py), and
  [optimization API tests](../tests/integration/test_optimisation_api.py).

### E2E-ROUTE-01 — Valhalla road routing and Haversine fallback

- **Status:** Deterministic unit/API checks are executable now; live Valhalla
  check is optional and manual.
- **Prerequisites:** Fixed Pune fixture coordinates; for live path, routing
  profile started and `/status` healthy. For offline fallback, clear
  `VALHALLA_URL` or simulate timeout/failure as in unit tests.
- **Steps:** Run mocked success, failure/fallback and fallback-disabled unit
  cases. Optionally run a fixed live request to Valhalla. Call optimization and
  export routes under both available and fallback paths.
- **Expected:** Routing method is `valhalla_road_network` for live success and
  `haversine_circuity_estimate` for fallback. Fallback is labelled an estimate,
  not road-network distance/time. Matrix dimensions and thresholds are
  consistent.
- **Acceptance:** Response, GeoJSON and CSV identify the method actually used;
  deterministic tests do not depend on a port-probing workaround. Live checks
  are reported separately from ordinary pytest.
- **Existing coverage:** [Valhalla tests](../tests/unit/test_valhalla_routing.py),
  [routing tests](../tests/unit/test_routing.py), and optimization/export API
  tests. Do not repeat zone-to-polygon acceptance cases here.

### E2E-FE-01 — Frontend API integration and analytics run handoff

- **Status:** Partial. Station/zone, optimization, export, and analytics GET
  clients exist. The API can create and persist runs; browser POST creation and
  handoff to analytics GET clients remain pending frontend integration.
- **Prerequisites:** `apps/web` dependencies installed; API healthy; browser
  console/network panel open; use a valid persisted run UUID for read tests.
- **Steps:** Run `npm run typecheck` and `npm run build`. In browser, confirm
  health/zones/stations load, optimization responds to scenario changes, and
  analytics run ID retrieval calls `GET /api/v1/analytics/runs/{run_id}` and
  `GET /api/v1/zones/metrics`. Once the frontend POST client is integrated,
  submit a run and pass its `Location`/run ID into these reads.
- **Expected:** Loading, validation, not-found, unavailable, and network states
  are distinct; stale data from a prior run is not shown as current; metrics
  retain null/provenance semantics; API errors are sanitized for display.
- **Acceptance:** UI state and API payloads agree, including pagination,
  canonical zone codes and active run identity. No mock result is shown as
  production analytics.
- **Existing implementation:** `apps/web/src/services/api.ts` and
  `apps/web/src/hooks/useBackendData.ts` contain API helpers and read wiring.
  There is no UI test runner; manual browser verification is required. The
  frontend is implemented and runnable; its production analytics creation
  flow and end-to-end integration acceptance remain pending.

### E2E-EXP-01 — Backend optimization CSV and GeoJSON parity

- **Status:** Executable now with deterministic fixtures.
- **Prerequisites:** Same fixture and scenario parameters for optimization,
  CSV, and GeoJSON calls.
- **Steps:** Call `POST /api/v1/optimisation/run`,
  `/api/v1/exports/optimisation/csv`, and
  `/api/v1/exports/optimisation/geojson`. Compare candidate IDs, budget,
  travel-time and speed parameters, provenance and routing method.
- **Expected:** CSV and GeoJSON contain the selected optimization output in
  their contracted formats; GeoJSON coordinates use `[longitude, latitude]`
  and EPSG:4326; scenario and provenance fields match the optimization result.
- **Acceptance:** No candidate, parameter or routing provenance drift across
  representations; missing data is not filled with invented values.
- **Existing coverage:** [export API tests](../tests/integration/test_exports_api.py),
  including scenario metadata consistency, and
  [export unit tests](../tests/unit/test_exports_and_scenarios.py).

### E2E-EXP-02 — Frontend CSV and printable PDF report

- **Status:** Manual browser acceptance is executable now; analytics-rich
  report content remains unavailable until real inputs are supplied and the
  production API is enabled.
- **Prerequisites:** Web client running; real API records for real-mode CSVs or
  explicitly labelled demo fixtures for demo reports; browser print-to-PDF.
- **Steps:** Export station and zone CSVs, backend optimization CSV, and report
  CSV; open report preview and use browser Print / Save as PDF in both modes.
- **Expected:** Real-mode exports contain live backend records only; demo rows
  are labelled; unknown analytics remain unavailable; print layout omits UI
  controls and retains title, mode, provenance, source date and caveats.
- **Acceptance:** CSV contents and PDF preview agree with visible UI state and
  selected mode. A PDF is a browser-generated report; the API does not provide
  a PDF endpoint.
- **Existing implementation:** `apps/web/src/components/ReportsView.tsx`
  contains client exports/print flow; backend export tests are linked in
  E2E-EXP-01. No browser E2E test currently verifies downloads or print output.

### E2E-ERR-01 — Errors, nulls, and unavailable data

- **Status:** API, engine, and adapter tests are executable; end-to-end POST
  registered-engine API, persistence, and adapter scenarios are executable;
  browser-level analytics workflow verification remains pending.
- **Prerequisites:** TestClient/API and UI; controlled fixtures for invalid
  parameters, missing resources, unavailable database/datasets, null metrics,
  and malformed analytics IDs.
- **Steps:** Exercise invalid query/body (422), missing station/zone/run (404),
  unavailable DB/dataset/engine (503), and sanitized internal failure (500).
  In UI, inspect null metrics and refresh after a failed request.
- **Expected:** Errors use the documented detail envelope; no credentials,
  filesystem paths, or raw SQL are returned. Unknown metrics remain unavailable
  and are never converted to zero. Incomplete GAI is not ranked.
- **Acceptance:** Failed requests do not create persisted runs; the UI removes
  stale metrics and labels the failure/unavailable state accurately.
- **Existing coverage:** [API error tests](../tests/integration/test_api.py),
  [analytics POST/read tests](../tests/unit/test_analytics_post_api.py),
  and [analytics schema tests](../tests/unit/test_analytics_schemas.py).

### E2E-DEMO-01 — Offline demonstration readiness

- **Status:** Static client/demo fixture checks are executable; a full offline
  demonstration must be manually verified.
- **Prerequisites:** Install and build client dependencies before the event;
  launch local Vite app. Select the app's offline coordinate-grid basemap and
  Illustrative Demo Mode. No external tiles or production API results may be
  assumed available.
- **Steps:** Disconnect external network access while retaining local app
  assets; open Maps, navigate demo zones/layers and report views, toggle modes,
  and attempt API-backed features to observe graceful unavailable states.
- **Expected:** Offline basemap and explicitly labelled in-repository demo
  content remain visible; real mode does not silently substitute demo data;
  API-dependent workflows identify their unavailable dependency.
- **Acceptance:** Core visual walkthrough works without external tile/API
  access and does not display invented real analytics. Record which backend,
  PostGIS, or Valhalla-dependent views are disabled. Do not call live endpoints
  “offline”.
- **Existing implementation:** MapLibre offline grid and demo content exist in
  `apps/web/src/components/MapsView.tsx` and `apps/web/src/data/puneData.ts`;
  manual test only, because no browser E2E suite exists.

## Release acceptance gate

1. All executable backend and frontend build checks pass on the release
   candidate; opt-in PostGIS write tests pass only on a disposable database.
2. Backend E2E-AN-01 through E2E-AN-04 pass through the registered adapter on
   isolated PostGIS, including real-data unavailable/null results and a
   separately labelled synthetic demo run. Complete real-world measurements
   remain a data dependency, not an acceptance-test substitute.
3. E2E-GIS-01, E2E-FE-01, E2E-EXP-02, and E2E-DEMO-01 pass in the target
   browser; mocked API responses alone are insufficient.
4. Routing method, scenario parameters, canonical zone IDs, metrics,
   provenance, and exports agree across API and UI. No fabricated metrics,
   synthetic data leakage, out-of-budget candidates, or stale run results.
5. Update this plan's status from Proposed with date, release commit, exact
   executed test commands, test report, skipped-test reasons, and any accepted
   limitations. Do not mark blocked scenarios passed.

## Existing GIS acceptance coverage

This plan deliberately does not restate GIS point-in-polygon/parity test cases.
Reuse [test_zone_mapping_postgis.py](../tests/integration/test_zone_mapping_postgis.py)
for disposable-PostGIS zone mapping verification and
[test_detail_endpoints_against_postgis](../tests/integration/test_api.py) for
opt-in database-backed detail reads. E2E-GIS-01 is limited to frontend map
rendering, interaction, data-layer visibility, and API/UI consistency.
