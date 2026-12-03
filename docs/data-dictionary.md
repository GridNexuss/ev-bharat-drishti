# EV-Bharat Drishti - Data Dictionary

**Status:** Draft v0.1.0 - 30 November 2026

**Pilot scope:** Pune District, Maharashtra, India

**Primary storage:** PostgreSQL + PostGIS

**Coordinate reference:** WGS 84 (EPSG:4326)

> This dictionary documents the database model currently prepared on the backend development branch and the ETL rules present in the repository. The model/migration work is not yet merged into `main`; the ETL alignment changes are under review in PR #20. Treat this as a working contract until those changes are merged and validated.

## 1. Conventions and data rules

| Convention | Definition |
|---|---|
| Missing values | Use `NULL` / JSON `null` when a value is unknown or unavailable. Do not replace unknown measurements with zero. |
| Geographic coordinates | Store source point/polygon geometries in WGS 84, EPSG:4326. GeoJSON coordinate positions are `[longitude, latitude]`. |
| Projected coordinates | The ETL coordinate validator derives EPSG:32643 (WGS 84 / UTM zone 43N) easting/northing values for metre-based spatial checks. These are validation outputs, not the stored station geometry. |
| Status terminology | `reported_status` is a status reported by a source; it is not independent operational verification. `qa_status` records the ETL data-quality decision. |
| Synthetic data | `is_synthetic=true` means a record is illustrative, sample, mock, demo or test data. It must not be presented as a verified real-world asset. |
| Provenance | Preserve `source_name` and `source_record_id`; `source_id` links a record to the registered source when a matching registry ID is supplied. |
| Coordinate handling | Suspected latitude/longitude swaps are flagged, not silently corrected. The Pune bounding box is a screening check, not an authoritative district polygon. |

### Pune coordinate screening extent

The current ETL validator uses the following approximate bounding-box limits:

- Latitude: 17.85 to 19.45 degrees north.
- Longitude: 73.30 to 75.15 degrees east.

A coordinate outside this extent receives `outside_pune_district_bbox`. This check is a coarse screening rule and must not be described as a legally authoritative Pune District boundary.

## 2. Data source registry (`data_sources`)

One row describes a source/provider and the basis on which its data may be used. Registry IDs are string identifiers such as `SRC-OSM-01` and `SRC-OGD-02`.

| Field | Storage type | Required | Meaning / rules |
|---|---|---:|---|
| `source_id` | `VARCHAR(32)` | Yes | Stable registry identifier; primary key. Example: `SRC-OSM-01`. |
| `source_name` | `VARCHAR(255)` | Yes | Human-readable source/provider name. |
| `official_url` | `TEXT` | No | Official source or portal URL. |
| `access_classification` | `VARCHAR(20)` | Yes | One of `OPEN`, `CONDITIONAL`, `RESTRICTED`, `UNVERIFIED`. |
| `licence_or_access_basis` | `TEXT` | No | Licence, permission, partnership or reuse basis. |
| `geographic_coverage` | `VARCHAR(255)` | No | Published or expected geographic coverage. |
| `update_frequency` | `VARCHAR(255)` | No | Source update cadence, if known. |
| `retrieval_date` | `DATE` | No | Date associated with the registry's retrieval/inspection record. |
| `data_used_for` | `TEXT` | No | Intended analytical use of the source. |
| `limitations` | `TEXT` | No | Known coverage, quality, licence or access limitations. |
| `created_at` | `TIMESTAMPTZ` | Yes | Database creation timestamp; defaults to current time. |
| `updated_at` | `TIMESTAMPTZ` | Yes | Database update timestamp; defaults to current time and is refreshed by ORM updates. |

**Allowed `access_classification` values**

| Value | Meaning |
|---|---|
| `OPEN` | Publicly accessible subject to the stated licence/attribution terms. |
| `CONDITIONAL` | Access or reuse is subject to portal terms, permitted exports or other conditions. |
| `RESTRICTED` | Requires permission, partnership or an agreed data-sharing arrangement. |
| `UNVERIFIED` | Access, reuse terms or source suitability have not yet been verified. |

The source register explicitly cautions against assuming bulk APIs or permission for conditional/restricted sources. Keep these classifications visible in downstream provenance and UI where relevant.

## 3. Charging stations (`stations`)

One row represents a station record attributed to a source. The database uniqueness rule is the pair `(source_name, source_record_id)`, allowing distinct source records to refer to the same possible physical station. Duplicate detection produces candidates for review; it does not automatically merge records.

| Field | Storage type | Required | Meaning / rules |
|---|---|---:|---|
| `id` | `INTEGER` | Yes | Database-generated primary key. |
| `source_id` | `VARCHAR(32)` | No | Foreign key to `data_sources.source_id`; `ON DELETE SET NULL`. |
| `source_name` | `VARCHAR(255)` | Yes | Name of the source that supplied this record. |
| `source_record_id` | `VARCHAR(255)` | Yes | Record identifier assigned by the source. |
| `source_url` | `TEXT` | No | URL for the source record or dataset. |
| `access_classification` | `VARCHAR(20)` | No | Source access class; when present, one of the four allowed access values above. |
| `fetched_at` | `TIMESTAMPTZ` | No | Timestamp when the record was retrieved. |
| `effective_date` | `DATE` | No | Date on which the source record/data is considered effective, if supplied. |
| `station_name` | `VARCHAR(255)` | Yes | Normalized human-readable station name. |
| `operator` | `VARCHAR(255)` | No | Charging-point operator/provider name, if supplied. |
| `connectors` | `JSONB` array | Yes | Connector labels or connector objects, depending on ingestion path. Defaults to an empty array. |
| `total_power_kw` | `NUMERIC(10,2)` | No | Reported/recorded total charging power in kilowatts. If present, must be greater than zero. |
| `reported_status` | `VARCHAR(32)` | Yes | Status reported by the source. Defaults to `unknown`; not independently verified. |
| `qa_status` | `VARCHAR(20)` | Yes | ETL quality decision: `passed`, `needs_review` or `rejected`. Defaults to `needs_review` in the database model. |
| `qa_flags` | `JSONB` array | Yes | Machine-readable validation/quality flags. Defaults to an empty array. |
| `raw_payload` | `JSONB` object | No | Original source payload retained for audit/debugging when available. Loader persistence is being aligned in PR #20. |
| `is_synthetic` | `BOOLEAN` | Yes | Marks illustrative/test/demo data. Defaults to `false` in the database model. |
| `geom` | `geometry(POINT,4326)` | Yes | Station location as a WGS 84 point. |
| `created_at` | `TIMESTAMPTZ` | Yes | Database creation timestamp. |
| `updated_at` | `TIMESTAMPTZ` | Yes | Database update timestamp. |

**Station constraints and indexes**

- Unique key: `(source_name, source_record_id)`.
- `qa_status` must be `passed`, `needs_review` or `rejected`.
- `total_power_kw` must be `NULL` or greater than zero.
- `access_classification` must be `NULL` or one of `OPEN`, `CONDITIONAL`, `RESTRICTED`, `UNVERIFIED`.
- Spatial index: GiST index on `geom`.
- Additional indexes: `source_id`, `qa_status`, `reported_status`.

### 3.1 Connector normalization

The normalizer maps common spellings to canonical labels:

| Input variants | Normalized value |
|---|---|
| `ccs2`, `ccs-2`, `ccs 2` | `CCS2` |
| `type2`, `type-2`, `type 2` | `TYPE2` |
| `levdc`, `lev-dc`, `lev dc` | `LEVDC` |
| `chademo` | `CHADEMO` |

Other non-empty connector labels are retained in uppercase. The station normalizer emits a list of strings, while some ingestion paths preserve object entries such as `{"connector_type":"CCS2"}`. The API connector filter currently accepts either shape.

### 3.2 Reported station status normalization

| Input values | Normalized `reported_status` |
|---|---|
| `operational`, `active`, `online` | `operational` |
| `offline`, `inactive` | `offline` |
| `maintenance`, `under_maintenance` | `maintenance` |
| Missing or blank | `unknown` |
| Other values | Trimmed, lowercase source value |

These are source-reported categories, not a live CPO heartbeat or independent verification state.

### 3.3 QA status and flags

`qa_status` and `qa_flags` serve different purposes:

- `passed`: coordinates are valid within the current Pune screening extent and none of the configured blocking coordinate/power flags are present. A record may still carry non-blocking flags such as `unknown_reported_status` or `missing_connectors`.
- `needs_review`: the record is not rejected but has a condition requiring manual review, such as a suspected coordinate swap or being outside the Pune screening extent.
- `rejected`: a blocking issue is present, including invalid coordinates or missing station name/source name/source record ID.

Current flags emitted by the QA pipeline include:

- `missing_or_invalid_coordinate`
- `out_of_wgs84_bounds`
- `swapped_lat_lon_suspected`
- `outside_pune_district_bbox`
- `missing_station_name`
- `missing_source_name`
- `missing_source_record_id`
- `unrecognized_access_classification`
- `missing_connectors`
- `unknown_reported_status`
- `non_positive_total_power_kw`
- `invalid_total_power_kw`

The exact flag set can evolve as validation rules are extended. Missing or blank `qa_status` must not be silently interpreted as `passed`; the loader behavior for this is covered by PR #20 and is pending final merge/integration verification.

## 4. Analysis zones (`zones`)

One row represents a pilot analysis zone boundary. The geometry is restricted by a database check to Polygon or MultiPolygon, with SRID 4326.

| Field | Storage type | Required | Meaning / rules |
|---|---|---:|---|
| `zone_code` | `VARCHAR(64)` | Yes | Primary key. Loader maps GeoJSON `zone_id` to this field, preserving the source identifier. |
| `zone_name` | `VARCHAR(255)` | Yes | Human-readable zone name. |
| `zone_type` | `VARCHAR(64)` | Yes | Zone category/type, e.g. `pilot_analysis_zone`. |
| `source_id` | `VARCHAR(32)` | No | Foreign key to `data_sources.source_id`; `ON DELETE SET NULL`. |
| `source_name` | `VARCHAR(255)` | Yes | Name of the provider/fixture that supplied the boundary. |
| `is_synthetic` | `BOOLEAN` | Yes | Marks an illustrative boundary; defaults to `false` in the database model. |
| `properties` | `JSONB` object | Yes | Other GeoJSON feature properties retained for provenance/context. Defaults to an empty object. |
| `geom` | `geometry(GEOMETRY,4326)` | Yes | Stored geometry; database check restricts it to Polygon or MultiPolygon. |
| `created_at` | `TIMESTAMPTZ` | Yes | Database creation timestamp. |
| `updated_at` | `TIMESTAMPTZ` | Yes | Database update timestamp. |

**Zone constraints and indexes**

- Primary key: `zone_code`.
- Geometry check: `ST_GeometryType(geom)` must be `ST_Polygon` or `ST_MultiPolygon`.
- Spatial index: GiST index on `geom`.
- Additional indexes: `source_id`, `zone_type`.
- GeoJSON polygon coordinates use `[longitude, latitude]` positions in EPSG:4326.

**Important identifier distinction:** the pilot polygon fixture uses identifiers such as `PNQ-PAZ-01`; Anas's separate optimisation demo dataset uses `ZONE_01` through `ZONE_10`. These are separate sample datasets and must not be assumed to refer to the same zone records without an explicit mapping.

The current polygon fixture labels its boundaries with `data_status: synthetic_pilot_boundary`. Those polygons are illustrative pilot fixtures, not authoritative administrative boundaries.

## 5. ETL QA output fields (intermediate, not separate database tables)

The ETL QA pipeline adds fields used during validation. Not all are persisted as columns in `stations`.

| Field | Meaning |
|---|---|
| `coord_status` | Coordinate validation outcome, currently `valid_pune`, `flagged` or `invalid`. |
| `coord_flags` | Coordinate-specific validation flags before they are combined into `qa_flags`. |
| `crs` | Geographic CRS label; currently `EPSG:4326`. |
| `projected_crs` | Projected CRS used for local metric checks; currently `EPSG:32643`. |
| `x_32643`, `y_32643` | Projected easting/northing in metres, when coordinates can be transformed. |
| `station_name_key` | Normalized lowercase station-name key used for matching/deduplication; not a column in the current `stations` table. |
| `duplicate_candidates` | Pairwise candidate matches returned by duplicate detection; flagged for review, not automatically merged. |

The sample station file contains five illustrative records, including a possible Hinjewadi duplicate pair, a swapped-coordinate test record and an out-of-extent record. It is a QA fixture, not an authoritative station inventory.

## 6. Optimisation demo input/output fields (not current database tables)

The optimisation module introduced on Anas's feature branch defines Pydantic/data-file contracts separate from the three database tables above. Treat these as analytics inputs/outputs, not persisted `stations` or `zones` fields.

### Candidate site

| Field | Meaning |
|---|---|
| `candidate_id` | Unique candidate identifier, e.g. `CAND_001`. |
| `candidate_name` | Human-readable candidate location name. |
| `zone_id` | Identifier of the demand zone associated with the candidate. |
| `site_type` | One of `toll_plaza`, `bus_depot`, `it_park`, `industrial_midc`, `fuel_outlet`, `mall_commercial`, `park_and_ride`, `substation_yard`. |
| `latitude`, `longitude` | WGS 84 coordinates in decimal degrees. |
| `capex_inr` | Assumed capital expenditure in Indian rupees; must be greater than zero. |
| `capacity_kw` | Proposed aggregate charger capacity in kW; must be greater than zero. |
| `charger_count` | Proposed number of charging points; at least one. |
| `data_status` | `observed`, `estimated` or `synthetic_demo`; sample candidate records currently use `synthetic_demo`. |
| `cost_basis` | Text explaining the basis for the capex assumption. |
| `grid_feasibility` | `verified` or `unknown`; defaults to `unknown` when grid evidence is unavailable. |

### Demand-zone weight

| Field | Meaning |
|---|---|
| `zone_id` | Demand-zone identifier. |
| `zone_name` | Human-readable demand-zone name. |
| `priority_weight` | Non-negative weight used by the optimisation objective; it is a model input, not a count of vehicles or chargers. |
| `latitude`, `longitude` | Centroid coordinates used by the pilot pipeline to calculate coverage; supplied in the sample demand-zone JSON. |

### MCLP result

| Field | Meaning |
|---|---|
| `solver_status` | `optimal`, `infeasible`, `suboptimal` or `error`. |
| `budget_inr` | Maximum capex budget in INR. |
| `total_cost_inr` | Sum of selected candidate capex assumptions. |
| `remaining_budget_inr` | Budget less selected candidate cost. |
| `objective_value` | Sum of priority weights for zones marked covered. |
| `total_possible_weight` | Sum of all demand-zone priority weights in the input. |
| `coverage_percentage` | `objective_value / total_possible_weight * 100`, or zero when total weight is zero. |
| `selected_candidate_ids` | IDs of selected candidate sites. |
| `selected_candidates` | Full records for selected candidate sites. |
| `covered_zone_ids` | IDs of zones covered under the configured threshold. |
| `model_note` | Explains that the method is deterministic SciPy/HiGHS MILP optimisation, not a trained ML model. |

### Routing/coverage assumptions

The current pilot coverage helper uses Haversine great-circle distance (Earth radius 6,371 km), multiplies the straight-line distance by a circuity factor (default 1.3), then estimates travel time using an assumed average speed (default 25 km/h). The default coverage threshold is 15 minutes. This is a deterministic travel-time approximation, not turn-by-turn routing or a live traffic estimate.

## 7. Data interpretation rules for API and UI

1. Keep `reported_status` separate from `qa_status`; do not display QA `passed` as proof that a charger is currently online.
2. Expose `is_synthetic` and the relevant provenance/access fields in suitable API responses so users can distinguish demo data from observed records.
3. Keep `total_power_kw` nullable; do not convert unknown power to `0`.
4. Do not present `grid_feasibility: unknown` as available or unavailable capacity. Unknown grid evidence remains unknown.
5. Keep access classifications visible and respect the source's licence/permission limitations.
6. Label optimisation results as model outputs driven by the supplied weights, candidate costs and travel-time assumptions. Do not present the result as a construction recommendation without validating inputs, land access, grid capacity and costs.
7. Do not merge candidate duplicate station records automatically; route them to review.

## 8. Open alignment items

- **ETL loader (PR #20):** `source_id`, `qa_flags`, `raw_payload`, `zone_id` mapping and missing-QA handling are implemented on the PR branch but still require review, branch synchronization and live PostGIS verification before merge.
- **API implementation:** root, health, station list/detail and zone list/detail routes are implemented on this backend branch. Analytics, optimisation and export endpoints remain planned; verify the current route inventory in `docs/api-contract.md`.
- **Frontend alignment:** response envelope, filters, pagination and GeoJSON feature/property layout remain subject to Ayesha's feedback on Issue #15.
- **Optimisation integration:** Anas's optimisation pipeline and its separate `ZONE_01`-`ZONE_10` demo identifiers require review/merge and an explicit mapping decision before being joined to the `PNQ-PAZ-*` polygon fixture.

---

**Source files used:** `services/api/app/database/models.py` (backend development branch); `services/etl/sources/source_register.yaml`; `services/etl/cleaning/station_normalizer.py`; `services/etl/validation/coordinate_validator.py`; `services/etl/validation/qa_checks.py`; `data/sample/pune_stations_sample.json`; `data/sample/pune_pilot_zones.geojson`; Anas's `feature/anas-optimisation` files (`schemas.py`, `mclp.py`, `coverage.py`, and sample candidate/demand-zone JSON). This document records the current implementation state inspected on 30 November 2026; branch-specific features are identified as such above.
