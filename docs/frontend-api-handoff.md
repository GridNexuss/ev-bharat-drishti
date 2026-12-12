# Frontend API Handoff

**Verified against:** local API and `evbharat` on 2026-12-08, `main` at
`199b2cf`. Counts below are a verified local snapshot, not a production
guarantee. The API is served at `http://127.0.0.1:8000` in the documented
host-run setup.

## Browser access

Allowed origins are `http://localhost:5173` and `http://127.0.0.1:5173`.
Preflight was verified for GET and POST from both origins. The API permits
`GET, POST`, headers including `Authorization` and `Content-Type`, and does not
enable credentials. Do not send cookies as an authentication mechanism.

`GET /` returns `{name, version, docs}`. `GET /health` returns status,
database connectivity, and service name; the live response was HTTP 200 with
`status="healthy"` and `database="connected"`.

## Stations

### List

`GET /api/v1/stations` returns a GeoJSON `FeatureCollection`:

```json
{
  "type": "FeatureCollection",
  "features": [],
  "pagination": {"limit": 100, "offset": 0, "returned": 0, "total": 0}
}
```

The `features` above are structural only; an empty list is not an expected
data result. `pagination.total` counts matches before pagination.

Supported query parameters:

| Parameter | Behavior |
|---|---|
| `bbox` | `west,south,east,north` WGS 84 bounds |
| `reported_status` | Exact match after trimming/lowercasing |
| `operator` | Case-insensitive partial match |
| `connector` | Case-insensitive normalized connector match |
| `min_power_kw`, `max_power_kw` | Inclusive positive power bounds; minimum cannot exceed maximum |
| `qa_status` | `passed`, `needs_review`, or `rejected` |
| `include_synthetic` | Boolean; `false` excludes synthetic records; omission includes them |
| `limit`, `offset` | Default 100/0; limit 1-500; offset non-negative |

Each feature has numeric database `id`, Point `geometry` with
`[longitude, latitude]` coordinates in EPSG:4326, and `properties`. Properties
include `station_name`, `operator`, `connectors`, `total_power_kw`,
`reported_status`, `qa_status`, `qa_flags`, `source_id`, `source_name`,
`source_record_id`, `source_url`, `access_classification`,
`station_accessibility`, `fetched_at`, `effective_date`, `data_status`, and
`is_synthetic`. Unknown values are JSON `null`; `raw_payload` is not returned.

The current local snapshot returned 39 stations, including 38 records with
`source_id="SRC-OSM-01"`. OSM source record IDs were unique. Those 38 records
were `OPEN`, had effective date `2026-03-15`, unknown reported status, null
power and `fetched_at`, and `is_synthetic=false`. Accessibility values were
`yes: 16`, `customers: 4`, `private: 1`, and `unknown: 17`. One existing
synthetic sample was also returned with `is_synthetic=true` and
`data_status=null`; keep the explicit synthetic flag visible. There is no
server-side `source_id` list filter, so filter by the returned property if the
UI needs an OSM-only view.

### Detail

`GET /api/v1/stations/{station_id}` returns the station fields above plus
`id`, `geometry`, `created_at`, and `updated_at`, without `raw_payload`.
It is a flat `StationRead` object rather than a GeoJSON Feature wrapper.
Unknown station IDs return 404; non-integer IDs return 422.

## Zones

`GET /api/v1/zones` returns a paginated GeoJSON `FeatureCollection` using the
same top-level `pagination` fields. Supported parameters are `zone_type`
(trimmed exact match), `include_synthetic`, `limit`, and `offset`. A feature has
Polygon or MultiPolygon geometry and properties including `zone_code`,
`zone_name`, `zone_type`, `source_id`, `source_name`, `is_synthetic`, and
`properties`.

`GET /api/v1/zones/{zone_code}` returns one zone with those fields plus
`created_at` and `updated_at` as a flat `ZoneRead` object; a missing zone
returns 404. The verified local
snapshot contained ten canonical zones: `PNQ-PAZ-01` through `PNQ-PAZ-10`.
All ten detail requests returned 200.

## Optimization

`POST /api/v1/optimisation/run` accepts JSON. `budget_inr` is required and
non-negative; `max_travel_minutes` defaults to 15 and must be greater than 0
and at most 60; `avg_speed_kmph` defaults to 25 and must be greater than 0 and
at most 80. Booleans, NaN, and infinity are invalid.

```json
{
  "budget_inr": 25000000,
  "max_travel_minutes": 15,
  "avg_speed_kmph": 25
}
```

The JSON response includes `solver_status`, `budget_inr`, `total_cost_inr`,
`remaining_budget_inr`, `objective_value`, `total_possible_weight`,
`coverage_percentage`,
`selected_candidate_ids`, `selected_candidates`, `covered_zone_ids`,
`model_note`, and `routing_method`. Candidate entries retain `data_status`,
`cost_basis`, and `grid_feasibility`. The live request returned 200, solver
status `optimal`, three selected candidates, nine covered zones, and
`routing_method="valhalla_road_network"`. The candidates were labelled
`synthetic_demo` with grid feasibility `unknown`; these are illustrative
inputs, not verified siting recommendations. The other routing value is
`haversine_circuity_estimate`, which is an estimate rather than road routing.

## Exports

Both routes accept the same JSON body and validation rules as optimization:

- `POST /api/v1/exports/optimisation/geojson` returns
  `application/geo+json`, attachment filename `pune-optimisation.geojson`,
  and a GeoJSON FeatureCollection with routing and provenance metadata.
- `POST /api/v1/exports/optimisation/csv` returns `text/csv`, attachment
  filename `pune-optimisation.csv`, with candidate, quality, cost, grid, and
  routing columns.

Verified CSV headers were `candidate_id`, `candidate_name`, `zone_id`,
`site_type`, `latitude`, `longitude`, `capex_inr`, `capacity_kw`,
`charger_count`, `data_status`, `cost_basis`, `grid_feasibility`,
`routing_method`, `run_budget_inr`, and `run_coverage_percentage`. Verified
GeoJSON metadata includes budget/cost/coverage fields, pilot geography,
provenance note, CRS, and `routing_method`.

Each export reruns optimization; it is not a stale cached artifact. Both live
requests returned 200 and contained three selected candidate records with the
same `valhalla_road_network` method as the optimization response.

## Errors and frontend handling

- 422: invalid query parameters, bounding boxes, or request bodies. Render a
  validation state; do not surface raw exception data.
- 404: station or zone detail does not exist.
- 503: database health check or required optimization inputs are unavailable.
- Preserve nulls as unavailable values; do not show them as zero. Keep
  `reported_status` separate from `qa_status`, and keep `is_synthetic`,
  `data_status`, source identifiers, and `qa_flags` visible in detail views.

Persisted analytics reads and registered POST execution are implemented:

- `GET /api/v1/analytics/runs/{run_id}` accepts a UUID and returns the stored
  run status/model version, request/scenario/provenance snapshots, timestamps,
  and stored zone metrics. Unknown runs return 404; malformed UUIDs return 422.
- `GET /api/v1/zones/metrics` requires `run_id`; optional parameters are exact
  `zone_code`, `limit` (default 100, range 1–500), and non-negative `offset`.
  Results sort by `zone_code` and include top-level pagination totals. Unknown
  runs return 404; invalid parameters return 422.
- Stored nulls and provenance are preserved. These endpoints do not recalculate
  analytics.
- `POST /api/v1/analytics/runs` accepts `AnalyticsRunRequest`. It returns 201 and
  a `Location` header only after persistence succeeds. Invalid zones return 422;
  unavailable engine/configuration returns 503; internal failures return a
  sanitized 500. The registered production adapter uses the request-scoped
  canonical provider. Missing/invalid input configuration returns 503; current
  real-data gaps return persisted null/unavailable metrics. Do not use mocked
  test results as production analytics.
- `include_synthetic` must be a boolean or null. Omitted/null resolves to false;
  explicit true opts in. A conflict with configured policy returns 422. This is
  the request policy selected by the canonical provider and validated again by
  the registered engine adapter.
- The registered engine provider returns the complete envelope containing
  `response`, `excluded_stations`, `scenario_provenance`, and
  `input_provenance`. The API validates the response schema and stores engine
  metadata separately from caller and orchestration provenance.
- Synthetic planning-boundary provenance is kept separate from metric-input
  provenance; synthetic boundaries remain canonical zones. The adapter passes
  all ten canonical zones for normalization and uses requested zones only to
  filter the returned metrics.
- Assigned station exclusions feed the existing ETL supply completeness policy.
  Partial eligible supply may be shown as an auditable subtotal but is withheld
  from deficit/GAI scoring; the score remains null and the result is incomplete.
  Candidate identity reconciliation is not a claim of complete supply evidence.
- Analytics zone results expose `is_synthetic` as a strict boolean or `null`.
  Integer and string boolean substitutes are rejected before persistence for
  either list- or tuple-valued engine zone collections. The API preserves
  `null`; in strict Real-Data Mode, calculated metrics require resolved
  non-synthetic provenance, while genuinely unavailable zones may keep null
  provenance when their measurements and component scores are unavailable.
- Synthetic analytical results must consistently report
  `is_synthetic=true`, `data_status="synthetic"`, and a nonblank explanatory
  `qa_flags` entry. The standalone adapter adds an explanatory flag when the
  engine omits one and preserves provider source and exclusion provenance. The
  registered path has passed isolated PostGIS acceptance; synthetic metrics
  remain illustrative and must not be presented as verified real measurements.

See `analytics-integration-contract.md` for the implemented read contract and
the remaining POST dependencies.
