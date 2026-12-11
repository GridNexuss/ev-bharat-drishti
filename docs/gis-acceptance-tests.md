# GIS & Persisted Analytics Acceptance Test Matrix

**Scope:** MapLibre GL GIS view (`apps/web/src/components/MapsView.tsx`), analytics retrieval hook (`apps/web/src/hooks/useBackendData.ts`), provenance/mode-isolation rules (`apps/web/src/utils/analyticsProvenance.ts`), and backend read/routing endpoints (`GET /api/v1/zones`, `GET /api/v1/stations`, `GET /api/v1/analytics/runs/{run_id}`, `GET /api/v1/zones/metrics`, `POST /api/v1/optimisation/run`).

**Contract Reference:** `docs/analytics-integration-contract.md`

---

## Mode & Provenance Rules Under Test

1. **Real-Data Mode (`isDemoMode === false`, default):**
   - Renders canonical PostGIS planning zones (`PNQ-PAZ-01..10`) and stations (`38` OSM records from `SRC-OSM-01` + `3` unverified sample seeds = `41` total in the controlled PostGIS environment; `111` explicitly labelled `synthetic_demo` stations exist separately in `data/model_inputs/pune_synthetic_demo_inputs.json` for Demo Mode supply inputs).
   - Persisted analytics render **only** when:
     - `analyticsRunId` is set and matches `analyticsRun.run_id` at render time,
     - `analyticsRun.provenance_snapshot.orchestration.effective_include_synthetic_inputs === false` (missing, `null`, non-boolean, or `true` fails closed), and
     - Row-level `metric.is_synthetic === false` and `metric.data_status !== "synthetic"`.
2. **Illustrative Demo Mode (`isDemoMode === true`):**
   - Explicitly opt-in (`Demo` badged throughout).
   - Supports persisted synthetic analytics runs (`effective_include_synthetic_inputs === true` and `metric.is_synthetic === true || metric.data_status === "synthetic"`) when a synthetic `run_id` is active, and falls back to static pilot fixtures (`PUNE_ZONES`, `CHARGING_STATIONS`) when no synthetic `run_id` is loaded.
   - Toggling Demo Mode OFF immediately clears Demo state and restores strict Real-Data fail-closed isolation.

---

## Acceptance Test Cases

### TC-GIS-01: Default Real-Data Mode (No `run_id`)
- **Preconditions:** Application loaded at `/` without `?run_id=`; Illustrative Demo Mode OFF; FastAPI + PostGIS reachable.
- **Steps:**
  1. Inspect map polygon layers, zone pills, Quick Zone Jump bar, Layer Controls, and Zone Inspector.
- **Expected Result:**
  - `10` canonical Pune planning zones (`PNQ-PAZ-01..10`) and `41` PostGIS stations (`38` OSM + `3` sample seeds) render.
  - Zone pills and Quick Zone Jump display `GAI: N/A`; Zone Inspector displays `Weighted GAI: N/A` and `N/A` for missing persisted metrics.
  - `Demand Heat` layer toggle is disabled (`N/A`).
  - Zero static demo fixtures are substituted into Real-Data Mode.
- **Status:** Verified (Baseline `main`).

### TC-GIS-02: Verified Non-Synthetic Persisted Run in Real-Data Mode
- **Preconditions:** A persisted analytics run exists with `provenance_snapshot.orchestration.effective_include_synthetic_inputs === false` and zone rows having `is_synthetic === false`, `data_status !== "synthetic"`, `calculation_status === "complete"`, and finite `gai_score` / `demand_kwh_day`.
- **Steps:**
  1. Load `/?run_id=<verified_real_run_id>` with Illustrative Demo Mode OFF.
  2. Click across multiple zones on the map and in Quick Zone Jump; toggle `Demand Heat` layer ON.
- **Expected Result:**
  - Map zone pills, Quick Zone Jump chips, and Zone Inspector display canonical `gai_score` (`Weighted GAI <score>/100`) with **no** `(Demo)` label.
  - Zone Inspector displays the `Persisted Analytics Run: <run_id>` card with `calculation_status`, `data_status`, `is_synthetic: false`, and `model_version`.
  - `Demand Heat` layer enables and shades canonical zone polygons using `demand_kwh_day`.
- **Status:** Ready for production analytics engine execution.

### TC-GIS-03: Synthetic Run Isolation in Real-Data Mode (Fail-Closed)
- **Preconditions:** A persisted analytics run exists with `effective_include_synthetic_inputs === true` (or zone rows with `is_synthetic === true` / `data_status === "synthetic"`).
- **Steps:**
  1. Load `/?run_id=<synthetic_run_id>` while Illustrative Demo Mode is OFF.
- **Expected Result:**
  - Real-Data Mode strictly blocks all persisted synthetic zone metrics (`zoneMetricsByCode` resolves to `{}`).
  - Zone pills remain `GAI: N/A`, Zone Inspector shows `Weighted GAI: Unavailable`, and `Demand Heat` remains disabled.
  - Synthetic analytics are never blended with real station/zone data.
- **Status:** Verified (Contract & unit logic verified; live run check ready).

### TC-GIS-04: Run Metadata Failure or Missing Effective Provenance (Fail-Closed)
- **Preconditions:** `GET /api/v1/zones/metrics?run_id=<uuid>` returns `200`, while `GET /api/v1/analytics/runs/<uuid>` returns `404`/`500` **or** omits `provenance_snapshot.orchestration.effective_include_synthetic_inputs`.
- **Steps:**
  1. Load `/?run_id=<uuid>` in Real-Data Mode.
- **Expected Result:**
  - `filterZoneMetricsForMode` fails closed (`isRunEligible === false`) because `effective_include_synthetic_inputs` is not strictly boolean `false`.
  - Zero unverified metrics render in Real-Data Mode; `analyticsError` is surfaced cleanly without crashing the map.
- **Status:** Verified (Contract & unit logic verified; live run check ready).

### TC-GIS-05: Rapid `run_id` Switching & Stale-Data Prevention
- **Preconditions:** Two or more persisted runs (`Run A`, `Run B`, `Run C`) where `Run A` experiences simulated network latency.
- **Steps:**
  1. Trigger rapid `run_id` transitions `Run A -> Run B -> Run C`.
  2. Allow `Run A`'s HTTP response to resolve after `Run C` has already settled.
- **Expected Result:**
  - Changing `run_id` immediately clears `analyticsLoadedRunId`, `analyticsRun`, and `zoneMetricsByCode` so old metrics never flash.
  - Out-of-order response from `Run A` is discarded by `analyticsRequestSeqRef`.
  - Render-time `run_id` coupling (`isAnalyticsRunCurrent`) ensures only metadata and metrics matching the active `Run C` UUID are ever exposed or rendered.
- **Status:** Verified (Hook sequence + render-time guard verified; live run check ready).

### TC-GIS-06: Partial Metrics Preservation on Incomplete GAI
- **Preconditions:** Persisted non-synthetic run contains a zone with `calculation_status === "incomplete"`, `gai_score === null`, missing `grid_risk`, and non-null `ev_count`, `demand_kwh_day`, `charger_count`, `supply_kwh_day`, and `deficit_kwh_day`.
- **Steps:**
  1. Load `/?run_id=<partial_run_id>` in Real-Data Mode and select the incomplete zone.
- **Expected Result:**
  - GAI badge displays `Weighted GAI: Unavailable` (never `0` or fabricated score).
  - Non-null `supply_kwh_day`, `deficit_kwh_day`, `ev_to_charger_ratio`, `traffic_throughput`, and `missing_components` remain visible independently in the Zone Inspector.
- **Status:** Ready for production analytics engine execution.

### TC-GIS-07: Station Filters, Routing Method & Zero-Budget MCLP
- **Preconditions:** FastAPI backend active; test both Valhalla reachable (`VALHALLA_URL=http://localhost:8002`) and offline fallback.
- **Steps:**
  1. Toggle station filters (`All`, `access=yes`, `Fast ≥50kW`, `Unknowns`).
  2. Switch basemaps (`Street`, `Navy`, `Satellite`, `Offline Grid`) and simulate offline tile errors.
  3. Run MCLP optimization with default budget (`250L / 15m`) and zero budget (`0L`).
- **Expected Result:**
  - Station filter counts match PostGIS properties (`All`: `41` [`38` OSM + `3` sample seeds], `access=yes`: `16`, `Fast ≥50kW`: `0` among OSM records with `total_power_kw: null`, `Unknowns`: `41` preserved as `Unavailable`).
  - Routing badge reports `Valhalla Road Network` (`valhalla_road_network`) when Valhalla responds and `Haversine Circuity Estimate` (`haversine_circuity_estimate`) when offline.
  - `0L` budget returns `0` proposed hubs without falling back to demo sites.
  - `Offline Grid` renders embedded SVG tiles cleanly with zero network dependency.
- **Status:** Verified (`POST /api/v1/optimisation/run` + Valhalla/Haversine matrix pipeline verified).

### TC-GIS-08: Illustrative Demo Mode Isolation & Persisted Synthetic Demo Support
- **Preconditions:** Application loaded in Real-Data Mode; test both without `run_id` and with `?run_id=<synthetic_run_id>`.
- **Steps:**
  1. Toggle **Illustrative Demo Mode** ON.
  2. Inspect zone GAI pills, Quick Zone Jump, and Zone Inspector (with and without a persisted synthetic `run_id`).
  3. Toggle **Illustrative Demo Mode** OFF.
- **Expected Result:**
  - With Demo Mode ON and no synthetic `run_id`, static pilot fixtures (`10` zones mapped to `PNQ-PAZ-01..10`, `16` static pilot stations in `puneData.ts`, simulated hubs) render clearly badged `Demo`, kept strictly separate from persisted synthetic runs (`111` `synthetic_demo` stations in `pune_synthetic_demo_inputs.json`).
  - With Demo Mode ON and an active persisted synthetic `run_id` (`effective_include_synthetic_inputs === true`), persisted synthetic zone GAI scores and metrics render explicitly labeled `Persisted Synthetic Demo`.
  - Toggling Demo Mode OFF immediately clears Demo metrics and restores strict Real-Data Mode with zero bleed-through.
- **Status:** Verified (Mode isolation & synthetic Demo selector verified; live synthetic run check ready).
