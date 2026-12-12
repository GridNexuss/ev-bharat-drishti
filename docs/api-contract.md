# EV-Bharat Drishti API Contract

**Status:** Draft v0.1.0 - 30 November 2026

**Scope:** Pune District pilot

**Owners:** Backend (Apurva) with frontend review (Ayesha) and ETL alignment (Tanveer)

> Historical draft. Station, zone, optimisation and export contracts remain useful references, but analytics route status and schemas have since changed. See [analytics-integration-contract.md](analytics-integration-contract.md) and [frontend-api-handoff.md](frontend-api-handoff.md) for the current analytics and frontend contracts.

## 1. API status

The FastAPI application currently exposes these routes:

| Method | Path | Status | Behaviour |
|---|---|---|---|
| `GET` | `/` | Implemented | Returns service name, version and docs path. |
| `GET` | `/health` | Implemented | Executes `SELECT 1`; returns HTTP 503 if the database is unavailable. |
| `GET` | `/api/v1/stations` | Implemented | Filtered, paginated station GeoJSON FeatureCollection. |
| `GET` | `/api/v1/stations/{station_id}` | Implemented | One public station record with GeoJSON Point geometry. |
| `GET` | `/api/v1/zones` | Implemented | Filtered, paginated zone GeoJSON FeatureCollection. |
| `GET` | `/api/v1/zones/{zone_code}` | Implemented | One public zone record with Polygon or MultiPolygon geometry. |
| `POST` | `/api/v1/analytics/runs` | Registered production adapter | Runs use request-scoped real or explicitly opted-in illustrative inputs; missing configuration returns 503, current unavailable real measurements persist as null. |
| `GET` | `/api/v1/analytics/runs/{run_id}` | Implemented | Retrieves a persisted analytics run snapshot. |
| `GET` | `/api/v1/zones/metrics` | Implemented | Retrieves persisted zone metrics for a required run ID. |
| `POST` | `/api/v1/optimisation/run` | Implemented | Runs budget-constrained charger-placement optimisation. |
| `POST` | `/api/v1/exports/optimisation/geojson` | Implemented | Runs optimisation and downloads selected sites as GeoJSON. |
| `POST` | `/api/v1/exports/optimisation/csv` | Implemented | Runs optimisation and downloads selected sites as CSV. |

Station, zone, optimisation, export and analytics routers are registered under
`/api/v1`. Analytics GET endpoints return stored snapshots. The POST route uses
the registered production adapter; missing real measurements remain null and
produce unavailable/incomplete results instead of fabricated values.

### 1.1 Root response - implemented

```json
{
  "name": "EV-Bharat Drishti",
  "version": "0.1.0",
  "docs": "/docs"
}
```

### 1.2 Health response - implemented

Success (`200 OK`):

```json
{
  "status": "healthy",
  "database": "connected",
  "service": "ev-bharat-drishti-api"
}
```

Database unavailable (`503 Service Unavailable`):

```json
{
  "detail": "Database unavailable"
}
```

## 2. v1 endpoint conventions

These conventions describe the implemented station and zone endpoints where applicable; pending decisions are identified below.

- **Base path:** `/api/v1`
- **Media type:** `application/json`; map endpoints return GeoJSON-compatible JSON.
- **Coordinate reference system:** WGS 84 / EPSG:4326.
- **Coordinate order:** GeoJSON positions are `[longitude, latitude]`.
- **Coordinate bounds:** longitude is in `[-180, 180]`, latitude is in `[-90, 90]`; coordinates must be finite numeric values, not booleans.
- **Dates and timestamps:** ISO 8601 strings. Timestamp values must include a timezone offset.
- **Power:** `total_power_kw` is in kilowatts (`kW`).
- **Money:** optimisation budgets and capital costs are in Indian rupees (`INR`).
- **Unknown values:** use JSON `null`; do not convert unknown values to `0`, empty text or a fabricated value.
- **Synthetic records:** always expose `is_synthetic`. Synthetic/sample records must not be presented as verified real infrastructure.
- **Reported state vs QA:** `reported_status` is what the source reports; `qa_status` is the ETL quality decision. They are not interchangeable.
- **Raw source payload:** `raw_payload` is for internal audit/debugging and is not part of normal public station responses.

### 2.1 CORS

Allowed browser origins are configured with the `CORS_ALLOWED_ORIGINS` environment variable as a JSON string array. The defaults are `http://localhost:5173` and `http://127.0.0.1:5173`. Wildcard origins are rejected. The API allows `GET` and `POST` methods and explicitly configures the `Authorization` and `Content-Type` request headers. Credentials are not enabled. CORS preflight requests are handled by the middleware for the configured methods and headers.

## 3. Resource models

The fields below reflect the current SQLAlchemy models. Station and zone detail responses use the corresponding public read schemas; `raw_payload` is not returned.

### 3.1 Station

| Field | JSON type | Nullable | Meaning |
|---|---|---:|---|
| `id` | integer | No | Database identifier. |
| `source_id` | string | Yes | Foreign key to `data_sources.source_id`. |
| `source_name` | string | No | Name of the source that supplied the record. |
| `source_record_id` | string | No | Record identifier assigned by the source. |
| `source_url` | string | Yes | Source record/page URL, when available. |
| `access_classification` | string | Yes | `OPEN`, `CONDITIONAL`, `RESTRICTED` or `UNVERIFIED`. |
| `fetched_at` | date-time | Yes | When the record was retrieved. |
| `effective_date` | date | Yes | Date for which the source record is applicable, when known. |
| `station_name` | string | No | Charging station name. |
| `operator` | string | Yes | Charging point operator / operator name. |
| `connectors` | array | No | JSON array. Exact element structure is pending ETL/frontend agreement. |
| `total_power_kw` | number | Yes | Total reported power in kW; when present it must be greater than zero. |
| `reported_status` | string | No | Normalized source-reported status; current ETL vocabulary includes `operational`, `offline`, `maintenance` and `unknown`. |
| `qa_status` | string | No | `passed`, `needs_review` or `rejected`. |
| `qa_flags` | array of strings | No | Data-quality flags, for example `swapped_lat_lon_suspected` or `outside_pune_district_bbox`. |
| `is_synthetic` | boolean | No | Indicates illustrative/sample data. |
| `geometry` | GeoJSON Point | No | API representation of the database `geom` column. |
| `created_at` | date-time | No | Database creation timestamp. |
| `updated_at` | date-time | No | Last database update timestamp. |
| `raw_payload` | object | Yes | Internal audit field; exclude from normal public responses. |

The database enforces uniqueness on `(source_name, source_record_id)`. `qa_status` is constrained to `passed`, `needs_review` or `rejected`. `total_power_kw`, when present, must be positive.

### 3.2 Zone

| Field | JSON type | Nullable | Meaning |
|---|---|---:|---|
| `zone_code` | string | No | Primary key; ETL should map GeoJSON `zone_id` to this field. |
| `zone_name` | string | No | Display name. |
| `zone_type` | string | No | Zone category/type. |
| `source_id` | string | Yes | Foreign key to `data_sources.source_id`. |
| `source_name` | string | No | Source name. |
| `is_synthetic` | boolean | No | Indicates illustrative/sample zone data. |
| `properties` | object | No | Additional zone attributes. |
| `geometry` | GeoJSON Polygon or MultiPolygon | No | API representation of the database `geom` column. |
| `created_at` | date-time | No | Database creation timestamp. |
| `updated_at` | date-time | No | Last database update timestamp. |

The database accepts Polygon or MultiPolygon geometry in SRID 4326. The current pilot GeoJSON uses `zone_id`; preserve that identifier when loading it as `zone_code`.

### 3.3 DataSource

| Field | JSON type | Nullable | Meaning |
|---|---|---:|---|
| `source_id` | string | No | Primary key. |
| `source_name` | string | No | Data provider/source name. |
| `official_url` | string | Yes | Official source URL. |
| `access_classification` | string | No | `OPEN`, `CONDITIONAL`, `RESTRICTED` or `UNVERIFIED`. |
| `licence_or_access_basis` | string | Yes | Licence/access basis. |
| `geographic_coverage` | string | Yes | Coverage description. |
| `update_frequency` | string | Yes | Published or estimated refresh frequency. |
| `retrieval_date` | date | Yes | Date source data was retrieved. |
| `data_used_for` | string | Yes | Intended project use. |
| `limitations` | string | Yes | Known source limitations. |
| `created_at` / `updated_at` | date-time | No | Database timestamps. |

No DataSource HTTP endpoint is implemented or currently proposed for the first frontend integration unless the team identifies a UI requirement for one.

## 4. Endpoint catalogue

Station, zone, optimisation, export and analytics route status is summarized
below. This historical draft's detailed analytics proposals are superseded by
the current [analytics integration contract](analytics-integration-contract.md).

| Method | Path | Purpose | Status / dependency |
|---|---|---|---|
| `GET` | `/api/v1/stations` | List station features with filters and pagination. | Implemented. |
| `GET` | `/api/v1/stations/{station_id}` | Retrieve one station and its GeoJSON Point. | Implemented; returns 404 when missing. |
| `GET` | `/api/v1/zones` | List analysis-zone features with filters and pagination. | Implemented. |
| `GET` | `/api/v1/zones/{zone_code}` | Retrieve one zone and its GeoJSON geometry. | Implemented; returns 404 when missing. |
| `GET` | `/api/v1/analytics/summary` | Return agreed district/zone summary metrics. | Not designed; depends on agreed analytics definitions/data. |
| `POST` | `/api/v1/analytics/runs` | Request a zone-level analytics run. | Registered adapter; 201 only after atomic persistence, 422 for invalid policy/zones, 503 for unavailable configuration, sanitized 500 for execution or persistence failures. |
| `GET` | `/api/v1/analytics/runs/{run_id}` | Retrieve a prior analytics run. | Implemented; returns persisted snapshots and 404 for unknown IDs. |
| `GET` | `/api/v1/zones/metrics` | Retrieve paginated zone-level analytics metrics. | Implemented; requires `run_id`; see the current analytics integration contract. |
| `POST` | `/api/v1/optimisation/run` | Run budget-constrained charger-placement optimisation. | Implemented; see Section 5. |
| `POST` | `/api/v1/exports/optimisation/geojson` | Download selected candidate sites as GeoJSON. | Implemented; see Section 5.1. |
| `POST` | `/api/v1/exports/optimisation/csv` | Download selected candidate sites as CSV. | Implemented; see Section 5.1. |
| `GET` | `/api/v1/exports/stations` | Export station data, e.g. GeoJSON or CSV. | Proposed; format and limits pending team agreement. |

### 4.1 Station and zone filters and pagination

Implemented query parameters for `GET /api/v1/stations`:

| Parameter | Type | Behaviour |
|---|---|---|
| `bbox` | string | `west,south,east,north` in WGS 84. Values must be numeric, in coordinate bounds and ordered west-to-east/south-to-north; invalid boxes return 422. |
| `reported_status` | string | Exact match after trimming and lowercasing the query value. |
| `operator` | string | Case-insensitive partial match. |
| `connector` | string | Trimmed and uppercased, then matched against string values or object entries with a matching `connector_type`. |
| `min_power_kw` | number | Inclusive minimum power in kW; must be greater than zero. |
| `max_power_kw` | number | Inclusive maximum power in kW; must be greater than zero. |
| `qa_status` | string | Exact match; `passed`, `needs_review` or `rejected`. |
| `include_synthetic` | boolean | `false` excludes synthetic records; `true` or omitted includes them. |
| `limit` | integer | Page size; default 100, range 1–500. |
| `offset` | integer | Zero-based offset; default 0, must be non-negative. |

`min_power_kw` cannot exceed `max_power_kw`. The station list total counts all records matching the filters before pagination; `returned` is the number in the current page.

Implemented query parameters for `GET /api/v1/zones` are `zone_type` (trimmed exact match), `include_synthetic` (same behaviour as stations), `limit` (default 100, range 1–500) and `offset` (default 0, non-negative). Its total is also calculated before pagination.

### 4.2 GeoJSON list response shape

Station and zone list responses are GeoJSON FeatureCollections with `pagination` as a top-level foreign member. GeoJSON positions use `[longitude, latitude]` in EPSG:4326. The station example is illustrative:

```json
{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "id": 101,
      "geometry": {
        "type": "Point",
        "coordinates": [73.8567, 18.5204]
      },
      "properties": {
        "station_name": "Illustrative station",
        "operator": null,
        "connectors": ["CCS2"],
        "total_power_kw": 60.0,
        "reported_status": "unknown",
        "qa_status": "passed",
        "qa_flags": [],
        "source_id": null,
        "source_name": "Illustrative source",
        "source_record_id": "EXAMPLE-001",
        "is_synthetic": true
      }
    }
  ],
  "pagination": {
    "limit": 100,
    "offset": 0,
    "returned": 1,
    "total": 1
  }
}
```

The station name, source and coordinates above are illustrative only and must not be loaded as verified project data. Zone features use Polygon/MultiPolygon geometry and zone properties.

### 4.3 Detail response shapes

`GET /api/v1/stations/{station_id}` returns the public `StationRead` fields: `id`, source identifiers and provenance, access classification, retrieval/effective dates, station/operator details, connectors, power and status, QA fields, `is_synthetic`, GeoJSON Point `geometry`, and creation/update timestamps. It never returns `raw_payload`.

`GET /api/v1/zones/{zone_code}` returns the `ZoneRead` fields: zone identifiers and names, source identifiers, `is_synthetic`, `properties`, GeoJSON Polygon/MultiPolygon `geometry`, and creation/update timestamps. Both detail routes return 404 when the requested record does not exist.

## 5. Implemented optimisation request/response

The implemented route is `POST /api/v1/optimisation/run`. It accepts the validated service request below and returns an `OptimisationResponse` JSON response. This includes all `MCLPResult` fields plus `routing_method`.

Request (`POST /api/v1/optimisation/run`):

```json
{
  "budget_inr": 25000000,
  "max_travel_minutes": 15,
  "avg_speed_kmph": 25
}
```

- `budget_inr`: required number, greater than or equal to zero, INR.
- `max_travel_minutes`: optional number, greater than zero and at most 60; default 15.
- `avg_speed_kmph`: optional number, greater than zero and at most 80; default 25 km/h.

All numeric request fields reject booleans, NaN and infinity. A zero budget is valid, and no maximum budget is imposed.

The response includes `solver_status`, `budget_inr`, `total_cost_inr`, `remaining_budget_inr`, `objective_value`, `total_possible_weight`, `coverage_percentage`, `selected_candidate_ids`, `selected_candidates`, `covered_zone_ids`, `model_note` and `routing_method`. The routing value is `valhalla_road_network` when a Valhalla road matrix was used, or `haversine_circuity_estimate` when the Haversine fallback was used. Each selected candidate preserves `data_status`, `cost_basis` and `grid_feasibility`; these are important caveats, especially for synthetic pilot inputs.

The optimisation is deterministic operations research using a budget-constrained MCLP / SciPy HiGHS solver; do not describe it as a trained machine-learning prediction.

Representative response (the candidate records shown are synthetic pilot data):

```json
{
  "solver_status": "optimal",
  "budget_inr": 25000000.0,
  "total_cost_inr": 21000000.0,
  "remaining_budget_inr": 4000000.0,
  "objective_value": 791.5,
  "total_possible_weight": 870.5,
  "coverage_percentage": 90.92,
  "selected_candidate_ids": ["CAND_001", "CAND_008", "CAND_009"],
  "selected_candidates": [
    {
      "candidate_id": "CAND_001",
      "candidate_name": "Hinjawadi Phase 1 Park-and-Ride Plaza",
      "zone_id": "PNQ-PAZ-01",
      "site_type": "it_park",
      "latitude": 18.5913,
      "longitude": 73.7389,
      "capex_inr": 7500000.0,
      "capacity_kw": 300.0,
      "charger_count": 5,
      "data_status": "synthetic_demo",
      "cost_basis": "assumption_pm_edrive_fast_hub_benchmark",
      "grid_feasibility": "unknown"
    },
    {
      "candidate_id": "CAND_008",
      "candidate_name": "Swargate Multimodal Transit Hub",
      "zone_id": "PNQ-PAZ-08",
      "site_type": "bus_depot",
      "latitude": 18.5018,
      "longitude": 73.8636,
      "capex_inr": 6500000.0,
      "capacity_kw": 240.0,
      "charger_count": 4,
      "data_status": "synthetic_demo",
      "cost_basis": "assumption_pm_edrive_fast_hub_benchmark",
      "grid_feasibility": "unknown"
    },
    {
      "candidate_id": "CAND_009",
      "candidate_name": "Chakan MIDC Phase 2 Logistics Yard",
      "zone_id": "PNQ-PAZ-09",
      "site_type": "industrial_midc",
      "latitude": 18.7582,
      "longitude": 73.8543,
      "capex_inr": 7000000.0,
      "capacity_kw": 240.0,
      "charger_count": 4,
      "data_status": "synthetic_demo",
      "cost_basis": "assumption_pm_edrive_fast_hub_benchmark",
      "grid_feasibility": "unknown"
    }
  ],
  "covered_zone_ids": [
    "PNQ-PAZ-01",
    "PNQ-PAZ-02",
    "PNQ-PAZ-03",
    "PNQ-PAZ-04",
    "PNQ-PAZ-05",
    "PNQ-PAZ-06",
    "PNQ-PAZ-07",
    "PNQ-PAZ-08",
    "PNQ-PAZ-09"
  ],
  "model_note": "Deterministic operations-research optimisation (SciPy HiGHS MILP), not a trained machine-learning model.",
  "routing_method": "valhalla_road_network"
}
```

### 5.1 Implemented optimisation exports

Both export routes accept the same request body and validation rules as `POST /api/v1/optimisation/run`. Each request runs the optimisation and produces a fresh download; the routes do not serve stale pre-generated artifacts.

| Method and path | Response media type | Download filename |
|---|---|---|
| `POST /api/v1/exports/optimisation/geojson` | `application/geo+json` | `pune-optimisation.geojson` |
| `POST /api/v1/exports/optimisation/csv` | `text/csv` | `pune-optimisation.csv` |

Each request runs the optimisation and produces a fresh download. The routes do not serve stale pre-generated artifacts. GeoJSON uses WGS 84 (`EPSG:4326`) and `[longitude, latitude]` coordinates. Export metadata and CSV rows include the routing method actually used (Valhalla road network or Haversine fallback), along with candidate data-quality, cost and grid-feasibility labels.

### 5.2 Deterministic tests and live routing verification

The ordinary pytest suite injects deterministic Haversine coverage at the
optimisation-pipeline boundary, so unit and API tests do not require a running
Valhalla service. Routing unit tests separately exercise a successful Valhalla
response and the Haversine fallback using mocked network behavior. Keep
`RUN_POSTGIS_DETAIL_VERIFICATION` unset during ordinary regression tests.

Live routing verification is separate from the deterministic suite. With
Valhalla healthy at `/status`, send a real request to
`POST /api/v1/optimisation/run` and verify `routing_method` is
`valhalla_road_network`; verify the GeoJSON metadata and CSV rows report the
same method. Do not stop shared services or modify the development database to
run ordinary tests.

## 6. Error handling

Confirmed behaviour:

- `GET /health` returns HTTP 503 with `{"detail":"Database unavailable"}` when its database check fails.
- Missing station and zone detail records return HTTP 404.
- Invalid request bodies, query parameters, bounding boxes and power ranges return HTTP 422.
- Connectivity failures and connection-pool timeouts return HTTP 503. Unexpected database/programming errors return HTTP 500.
- Missing, malformed or invalid required optimisation datasets return HTTP 503 for optimisation and export requests.
- Invalid optimisation and export request bodies return HTTP 422.
- Missing required optimisation input files return HTTP 503 for optimisation and export requests.
- Missing or invalid geometry in station/zone responses returns HTTP 500 with a `detail` message.
- Unexpected application errors return HTTP 500 with `{"detail":"Internal server error"}`; internal exception details are not included in the response.

Validation responses preserve FastAPI's `{"detail":[...]}` array shape and contain each error's `loc`, `msg` and `type`. Echoed input values and exception context are omitted. For example:

```json
{
  "detail": [
    {
      "loc": ["body", "budget_inr"],
      "msg": "Input should be greater than or equal to 0",
      "type": "greater_than_equal"
    }
  ]
}
```

Current status-code behavior:

| HTTP status | Use |
|---|---|
| `404` | Requested station or zone does not exist. |
| `422` | Request body or query validation failed; response details are sanitized as described above. |
| `500` | Invalid stored geometry or unexpected database/application error; unexpected errors use a generic detail. |
| `503` | Database connectivity/pool failure or unavailable/invalid required optimisation datasets. |

The endpoints use FastAPI's `{"detail": ...}` format; a separate error envelope is not implemented.

## 7. Pending decisions before this contract is final

### Frontend - Ayesha

- Review the implemented FeatureCollection format, pagination metadata and filter behaviour against map requirements.
- Confirm which station properties must be available in map popups and detail panels.
- Decide whether a common error envelope is needed for a later API version.

### ETL - Tanveer

- Confirm and standardize the connector array element format across ingestion paths; the API currently matches normalized strings and object entries with `connector_type`.
- Confirm how `source_id` will be resolved for station and zone records.
- Confirm population of `qa_flags` and `raw_payload` and the final behaviour for records with missing QA status.
- Confirm GeoJSON `zone_id` mapping to `zone_code`.

### Optimisation

- Coordinate future solver or response-contract changes with the implemented service schema, optimisation route and export consumers.

### Backend - Apurva

- Review the current station/zone implementation and run the opt-in PostGIS verification test before release.
- Decide whether to standardize error handling across endpoints.

## 8. Historical analytics contract examples

The endpoint descriptions and schemas proposed in this historical section have
been superseded by the current [analytics integration contract](analytics-integration-contract.md).
Every numeric result shown below is a synthetic illustrative example only. It
is not a result returned from measured Pune data, must not be presented as a
verified real-world measurement, and must not be used for planning decisions.

### 8.1 Planned endpoints

| Method and path | Request | Proposed response |
|---|---|---|
| `POST /api/v1/analytics/runs` | `AnalyticsRunRequest` JSON body. | `AnalyticsRunResponse` JSON. |
| `GET /api/v1/analytics/runs/{run_id}` | Required nonblank `run_id` path value. | `AnalyticsRunResponse` JSON if retrieval is supported. |
| `GET /api/v1/zones/metrics` | Query parameters are not yet defined by the schema. | `PaginatedZoneAnalyticsMetricsResponse` JSON. |

These are planned interfaces, not live API guarantees. In particular, the run-creation response, retrieval behaviour, query filters and pagination query defaults still require implementation and team agreement.

Because `/api/v1/zones/metrics` shares a prefix with the existing `/api/v1/zones/{zone_code}` route, route registration must ensure the fixed `metrics` path is matched as the metrics endpoint, not as a zone code.

### 8.2 Run request

`AnalyticsRunRequest` has no required fields:

| Field | Type | Required | Nullable | Validation / meaning |
|---|---|---:|---:|---|
| `zone_codes` | array of strings | No | Yes | Optional public zone filter. When supplied, it must contain at least one nonblank, unique identifier; values are trimmed. |
| `include_synthetic` | boolean | No | Yes | Optional inclusion preference. `null` or omission leaves the choice unspecified; the policy is unresolved. |

Synthetic illustrative request:

```json
{
  "zone_codes": ["PNQ-PAZ-01", "PNQ-PAZ-02"],
  "include_synthetic": true
}
```

### 8.3 Run response and status semantics

`AnalyticsRunResponse` requires `run_id`, `calculation_status`, `model_version` and `zones`. `run_id` and `model_version` must be nonblank after trimming. The schema does not define ID generation, uniqueness scope, persistence, or retention. The same `model_version` field is present on each zone result; the schema does not enforce equality between the run and zone values.

Calculation status describes GAI completeness only. It does not certify the underlying data or independently verify its quality.

| Status | Zone-level meaning | Run-level meaning |
|---|---|---|
| `complete` | All four normalized component scores and the final GAI score are available. | Every returned zone is `complete`. |
| `incomplete` | At least one component score is available and at least one is missing; final `gai_score` is `null`. | Results are mixed, or at least one zone is incomplete and not all zones are unavailable. |
| `unavailable` | All four component scores and final `gai_score` are `null`. | Every returned zone is unavailable, or the run has no zones. An empty run must use this status. |

`missing_components` must exactly name the component scores that are `null`. The schema validates consistency; it does not calculate the component scores or final GAI.

### 8.4 Zone metrics and nullability

Each `zones` entry and each item in a paginated metrics response uses `ZoneAnalyticsMetrics`. Required fields are `zone_code`, `data_status`, `gai_components`, `calculation_status` and `model_version`. All other fields below are nullable and default to `null` unless noted. Required does not imply non-null for fields listed as nullable.

| Field | Type | Nullable | Units / contract |
|---|---|---:|---|
| `zone_code` | string | No | Nonblank public API zone identifier. |
| `data_status` | string enum | No | One of `verified`, `provisional`, `curated_seed`, `synthetic`, `unknown`. This is a data classification, separate from GAI calculation status. |
| `demand_kwh_day` | number | Yes | Non-negative daily energy demand in kWh/day. |
| `supply_kwh_day` | number | Yes | Non-negative daily energy supply in kWh/day. |
| `deficit_kwh_day` | number | Yes | Non-negative daily energy deficit in kWh/day. |
| `ev_count` | integer | Yes | Non-negative vehicle count; fractional values and booleans are rejected. |
| `charger_count` | integer | Yes | Non-negative charger count; fractional values and booleans are rejected. |
| `ev_to_charger_ratio` | number | Yes | Non-negative EVs-per-charger ratio. Requires known counts. If `charger_count` is zero, the ratio must be `null`; no substitute value is invented. |
| `traffic_throughput` | number | Yes | Non-negative raw value; units and definition are source-specific and not yet calibrated. |
| `traffic_metric` | string | Yes | Source-specific traffic metric definition and units; required with a non-null `traffic_throughput`. |
| `traffic_source` | string | Yes | Provenance; required with a non-null `traffic_throughput`. |
| `grid_risk` | number | Yes | Finite raw value; no unit, scale or range is assumed. |
| `grid_risk_metric` | string | Yes | Source-specific grid-risk definition and units; required with a non-null `grid_risk`. |
| `grid_risk_source` | string | Yes | Provenance; required with a non-null `grid_risk`. |
| `gai_components` | object | No | Required component-score object, described below. |
| `gai_score` | number | Yes | Final GAI on a 0–100 scale. |
| `missing_components` | array of strings | No | Defaults to `[]`; allowed names are `energy_deficit`, `ev_to_charger_ratio`, `traffic_throughput`, `grid_risk`. Must match the null component scores exactly. |
| `calculation_status` | string enum | No | `complete`, `incomplete` or `unavailable`, with semantics above. |
| `model_version` | string | No | Nonblank version label. |
| `source_ids` | array of strings | Yes | Source identifiers, when known. |
| `source_names` | array of strings | Yes | Source names, when known. |
| `is_synthetic` | boolean | Yes | Synthetic/sample indicator when known; nullable and independent of `data_status`. |
| `qa_flags` | array of strings | Yes | Data-quality flags, when known. |

Unknown metrics and provenance remain `null`; they must not be represented as zero or fabricated. Numeric metrics reject booleans, NaN and infinity. Counts reject negative, fractional and boolean values.

### 8.5 GAI components and proposed weights

`gai_components` is required. Its four normalized scores are individually nullable numbers in the inclusive range 0–1. Its `weights` object defaults to the following proposed weights and currently rejects alternatives:

| Component | Score field | Proposed weight |
|---|---|---:|
| Energy deficit | `energy_deficit_score` | 0.35 |
| EV-to-charger ratio | `ev_to_charger_ratio_score` | 0.25 |
| Traffic throughput | `traffic_throughput_score` | 0.25 |
| Grid risk | `grid_risk_score` | 0.15 |

These weights and calibration are provisional. The Pydantic schemas validate ranges and completeness, but do not perform normalization or GAI arithmetic. The scoring policy when there are zero chargers is unresolved; the current contract requires a null ratio and does not invent a numeric score.

### 8.6 Data quality and provenance

`data_status` is required and classifies data as `verified`, `provisional`, `curated_seed`, `synthetic` or `unknown`. It is not derived from `is_synthetic`: in particular, `is_synthetic: false` does not mean data is verified. `is_synthetic`, source identifiers/names and QA flags can each be null when unknown.

When raw traffic throughput or grid risk is present, the corresponding source and metric description are required so consumers can interpret its provenance and source-specific units. The synthetic examples below set `data_status` to `synthetic`, `is_synthetic` to `true`, and include an illustrative QA flag. Their source labels are placeholders, not actual source records. Whether run requests should include synthetic data by default remains undecided.

### 8.7 Zone identifiers and engine mapping

Requests and responses use the public `zone_code` identifier. The existing zone contract maps source GeoJSON `zone_id` to public `zone_code`; the analytics engine may use a different identifier. An integration adapter must map public zone codes to the engine's identifiers using an agreed, stable mapping and map results back to `zone_code`. Do not assume the identifiers are equal, expose engine-only identifiers as public codes, silently drop unmapped zones, or treat missing zone data as zero. Tanveer must confirm the mapping and available inputs.

### 8.8 Paginated zone metrics

`PaginatedZoneAnalyticsMetricsResponse` contains required `zones` and `pagination` fields. `pagination` reuses the existing top-level `PaginationMeta` convention: `limit` is an integer of at least 1; `offset`, `returned` and `total` are non-negative integers; `returned` must equal the number of entries in `zones`. The schema does not set a maximum limit or define the analytics endpoint's query parameter defaults. Existing list routes use `limit` and `offset`, with a default limit of 100 and maximum 500; whether analytics metrics should use the same query rules remains to be confirmed.

Synthetic illustrative paginated response (the zone entry uses schema defaults for omitted nullable metrics and default GAI weights):

```json
{
  "zones": [
    {
      "zone_code": "PNQ-PAZ-01",
      "data_status": "synthetic",
      "gai_components": {
        "energy_deficit_score": 0.8,
        "ev_to_charger_ratio_score": 0.6,
        "traffic_throughput_score": 0.4,
        "grid_risk_score": 0.2
      },
      "gai_score": 56.0,
      "missing_components": [],
      "calculation_status": "complete",
      "model_version": "synthetic-example-0.1",
      "is_synthetic": true,
      "qa_flags": ["synthetic_example"]
    }
  ],
  "pagination": {
    "limit": 10,
    "offset": 0,
    "returned": 1,
    "total": 1
  }
}
```

### 8.9 Synthetic analytics result examples

The following complete, incomplete and unavailable run responses all use synthetic illustrative values and are shaped to `AnalyticsRunResponse`.

Synthetic complete result:

```json
{
  "run_id": "synthetic-run-001",
  "calculation_status": "complete",
  "model_version": "synthetic-example-0.1",
  "zones": [
    {
      "zone_code": "PNQ-PAZ-01",
      "data_status": "synthetic",
      "demand_kwh_day": 120.5,
      "supply_kwh_day": 80.0,
      "deficit_kwh_day": 40.5,
      "ev_count": 1200,
      "charger_count": 12,
      "ev_to_charger_ratio": 100.0,
      "traffic_throughput": 2400.0,
      "traffic_metric": "synthetic vehicles per day",
      "traffic_source": "synthetic-traffic-fixture",
      "grid_risk": 0.25,
      "grid_risk_metric": "synthetic feeder-risk index",
      "grid_risk_source": "synthetic-grid-fixture",
      "gai_components": {
        "energy_deficit_score": 0.8,
        "ev_to_charger_ratio_score": 0.6,
        "traffic_throughput_score": 0.4,
        "grid_risk_score": 0.2,
        "weights": {
          "energy_deficit": 0.35,
          "ev_to_charger_ratio": 0.25,
          "traffic_throughput": 0.25,
          "grid_risk": 0.15
        }
      },
      "gai_score": 56.0,
      "missing_components": [],
      "calculation_status": "complete",
      "model_version": "synthetic-example-0.1",
      "source_ids": ["SYNTHETIC-DEMAND", "SYNTHETIC-SUPPLY"],
      "source_names": ["Synthetic demand", "Synthetic supply"],
      "is_synthetic": true,
      "qa_flags": ["synthetic_example"]
    }
  ]
}
```

Synthetic incomplete result:

```json
{
  "run_id": "synthetic-run-002",
  "calculation_status": "incomplete",
  "model_version": "synthetic-example-0.1",
  "zones": [
    {
      "zone_code": "PNQ-PAZ-01",
      "data_status": "synthetic",
      "demand_kwh_day": 120.5,
      "supply_kwh_day": 80.0,
      "deficit_kwh_day": 40.5,
      "ev_count": 1200,
      "charger_count": 12,
      "ev_to_charger_ratio": 100.0,
      "traffic_throughput": 2400.0,
      "traffic_metric": "synthetic vehicles per day",
      "traffic_source": "synthetic-traffic-fixture",
      "gai_components": {
        "energy_deficit_score": 0.8,
        "ev_to_charger_ratio_score": 0.6,
        "traffic_throughput_score": 0.4,
        "grid_risk_score": null
      },
      "gai_score": null,
      "missing_components": ["grid_risk"],
      "calculation_status": "incomplete",
      "model_version": "synthetic-example-0.1",
      "is_synthetic": true,
      "qa_flags": ["synthetic_example", "grid_risk_missing"]
    }
  ]
}
```

Synthetic unavailable result:

```json
{
  "run_id": "synthetic-run-003",
  "calculation_status": "unavailable",
  "model_version": "synthetic-example-0.1",
  "zones": [
    {
      "zone_code": "PNQ-PAZ-01",
      "data_status": "synthetic",
      "gai_components": {
        "energy_deficit_score": null,
        "ev_to_charger_ratio_score": null,
        "traffic_throughput_score": null,
        "grid_risk_score": null
      },
      "gai_score": null,
      "missing_components": [
        "energy_deficit",
        "ev_to_charger_ratio",
        "traffic_throughput",
        "grid_risk"
      ],
      "calculation_status": "unavailable",
      "model_version": "synthetic-example-0.1",
      "is_synthetic": true,
      "qa_flags": ["synthetic_example", "analytics_inputs_unavailable"]
    }
  ]
}
```

### 8.10 Current analytics errors and remaining dependencies

The registered API uses FastAPI's `{"detail": ...}` error format. Request
validation returns 422; unknown persisted run IDs return 404; production run
creation returns a sanitized 503 while the engine or required production input
provider is unavailable. GET endpoints read persisted snapshots and do not
recalculate metrics. Consult the current analytics integration contract for
query parameters, pagination, provenance, and error behavior.

Production analytics still depends on integration of PR #53's engine and PR
#58's input provider, plus real inputs with meaningful provenance and coverage.
The committed real dataset currently lacks VAHAN demand rows, populated traffic
and grid-risk series, and established eligible charging supply. Missing inputs
must remain unavailable; synthetic examples below are not substitutes.

## 9. Change control

Update this document when the team agrees on a contract change. The current
implementation, OpenAPI schema (`/docs`), analytics integration contract and
frontend handoff should describe the same behavior. This document's historical
analytics examples are not live analytics results or current endpoint schemas.
