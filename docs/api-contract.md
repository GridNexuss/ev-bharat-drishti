# EV-Bharat Drishti API Contract

**Status:** Draft v0.1.0 - 30 November 2026

**Scope:** Pune District pilot

**Owners:** Backend (Apurva) with frontend review (Ayesha) and ETL alignment (Tanveer)

> This document distinguishes implemented station, zone, optimisation and export routes from planned analytics interfaces. Confirm pending product and frontend decisions before treating proposals as final.

> **Integration requirement:** Reconcile PR #32's analytics contract documentation with the implemented optimisation and export route statuses before merging it. Analytics endpoints remain planned; optimisation and export endpoints are implemented.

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
| `POST` | `/api/v1/optimisation/run` | Implemented | Runs budget-constrained charger-placement optimisation. |
| `POST` | `/api/v1/exports/optimisation/geojson` | Implemented | Runs optimisation and downloads selected sites as GeoJSON. |
| `POST` | `/api/v1/exports/optimisation/csv` | Implemented | Runs optimisation and downloads selected sites as CSV. |

Station, zone, optimisation and export routers are registered under `/api/v1`. Analytics routes remain planned and are not currently registered.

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

Station, zone, optimisation and export routes below are implemented in the current backend branch. Analytics routes remain planned.

| Method | Path | Purpose | Status / dependency |
|---|---|---|---|
| `GET` | `/api/v1/stations` | List station features with filters and pagination. | Implemented. |
| `GET` | `/api/v1/stations/{station_id}` | Retrieve one station and its GeoJSON Point. | Implemented; returns 404 when missing. |
| `GET` | `/api/v1/zones` | List analysis-zone features with filters and pagination. | Implemented. |
| `GET` | `/api/v1/zones/{zone_code}` | Retrieve one zone and its GeoJSON geometry. | Implemented; returns 404 when missing. |
| `GET` | `/api/v1/analytics/summary` | Return agreed district/zone summary metrics. | Not designed; depends on agreed analytics definitions/data. |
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

The implemented route is `POST /api/v1/optimisation/run`. It accepts the validated service request below and returns an `MCLPResult` JSON response.

Request (`POST /api/v1/optimisation/run`):

```json
{
  "budget_inr": 25000000,
  "max_travel_minutes": 15,
  "avg_speed_kmph": 25
}
```

- `budget_inr`: required number, greater than or equal to zero, INR.
- `max_travel_minutes`: optional number, greater than zero and at most 60; proposed default 15.
- `avg_speed_kmph`: optional number, greater than zero and at most 80; proposed default 25 km/h.

All three numeric request fields reject booleans, NaN and infinity. A zero budget is valid, and no maximum budget is imposed.

The response includes `solver_status`, `budget_inr`, `total_cost_inr`, `remaining_budget_inr`, `objective_value`, `total_possible_weight`, `coverage_percentage`, `selected_candidate_ids`, `selected_candidates`, `covered_zone_ids` and `model_note`. Each selected candidate preserves `data_status`, `cost_basis` and `grid_feasibility`; these are important caveats, especially for synthetic pilot inputs.

The optimisation is deterministic operations research using a budget-constrained MCLP / SciPy HiGHS solver; do not describe it as a trained machine-learning prediction.

### 5.1 Implemented optimisation exports

Both export routes accept the same request body and validation rules as `POST /api/v1/optimisation/run`. Each request runs the optimisation and produces a fresh download; the routes do not serve stale pre-generated artifacts.

| Method and path | Response media type | Download filename |
|---|---|---|
| `POST /api/v1/exports/optimisation/geojson` | `application/geo+json` | `pune-optimisation.geojson` |
| `POST /api/v1/exports/optimisation/csv` | `text/csv` | `pune-optimisation.csv` |

The GeoJSON output uses WGS 84 (`EPSG:4326`) with `[longitude, latitude]` coordinates. Export metadata and CSV rows include the routing method actually used (Valhalla road network or Haversine fallback), along with the candidate data-quality and cost/grid-feasibility labels.

## 6. Error handling

Confirmed behaviour:

- `GET /health` returns HTTP 503 with `{"detail":"Database unavailable"}` when its database check fails.
- Missing station and zone detail records return HTTP 404.
- Invalid request bodies, query parameters, bounding boxes and power ranges return HTTP 422.
- Connectivity failures and connection-pool timeouts return HTTP 503. Unexpected database/programming errors return HTTP 500.
- Missing, malformed or invalid required optimisation datasets return HTTP 503 for optimisation and export requests.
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

## 8. Change control

Update this document when the team agrees on a contract change. The implementation, OpenAPI schema (`/docs`) and this document should describe the same behaviour. Station, zone, optimisation and export routes marked implemented describe the current branch. Analytics endpoints and the proposed separate error envelope are not implemented.
