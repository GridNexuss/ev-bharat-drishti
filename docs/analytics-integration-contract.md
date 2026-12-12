# Analytics API Integration Contract

**Status:** persistence, read APIs, the analytics engine, canonical input
provider, and registered provider-to-engine adapter are implemented. The
registered FastAPI path passed isolated PostGIS acceptance. Real mode currently
persists unavailable/null measurements because the verified demand, traffic,
grid-risk, and eligible-supply inputs are absent; synthetic mode is explicitly
labelled illustrative output.

**Scope:** zone analytics runs, persisted results, and frontend retrieval. This
document complements the provisional schemas in
`services/api/app/schemas/analytics.py`. The implemented read routes return stored
snapshots only and do not perform analytics calculations.

## Contract status

Keep the following categories distinct during implementation:

### Finalized in current code

- The analytics Pydantic field names, enum values, numeric bounds, nullable
  fields, and validation invariants in `app/schemas/analytics.py` are the
  current schema contract. `AnalyticsRunRequest` currently has only optional
  `zone_codes` and nullable `include_synthetic`; it has no scenario parameters.
- The schema requires `data_status`, `gai_components`, `calculation_status`,
  and `model_version` on each zone metric. It validates that missing component
  names match null component scores and that a final GAI score is null unless
  all component scores are available.
- Existing API conventions are implemented: JSON `{"detail": ...}` errors,
  HTTP 422 for validation, HTTP 404 for missing station/zone details, and
  top-level pagination metadata for list responses.

These are shape and framework conventions, not approval of analytics formulas,
data quality, or synthetic policy. The schema's fixed GAI weights are still
marked provisional in code and must not be treated as final product calibration.

### Implemented persistence and read behavior

- `analytics_runs` and `analytics_run_zone_metrics` persist validated immutable
  snapshots atomically; persistence does not calculate metrics.
- `GET /api/v1/analytics/runs/{run_id}` returns the stored request, scenario and
  provenance snapshots, timestamps, and ordered zone metrics. UUIDs are required;
  malformed IDs return 422 and unknown runs return 404.
- `GET /api/v1/zones/metrics` requires `run_id` and supports exact `zone_code`,
  `limit` (default 100, 1–500), and non-negative `offset`. Results are ordered by
  `zone_code`; `pagination.total` is counted before pagination. Invalid parameters
  return 422 and unknown runs return 404.
- These retrieval endpoints preserve stored nulls and provenance and never
  recalculate results. Unexpected server errors use sanitized error responses.

### Implemented POST endpoint foundation

- `POST /api/v1/analytics/runs` accepts the existing `AnalyticsRunRequest` and
  returns `AnalyticsRunResponse` with HTTP 201 and `Location` only after the
  injected orchestrator reports successful persistence.
- Invalid requested zones return 422. An unavailable engine or unresolved
  required configuration returns 503. Internal engine, output-validation, and
  persistence failures return a sanitized 500.
- FastAPI's overrideable `get_analytics_engine` dependency returns
  `production_analytics_engine`, which bridges orchestration context to
  `services.analytics.engine.run_analytics`. It passes the validated
  full-pilot snapshot and keeps selected zones as the engine's output filter.
- The API resolves omitted or `null` `include_synthetic` to `false`; explicit
  `true` opts in. Non-boolean values are rejected, and a request conflicting
  with an explicitly configured policy returns 422. The input provider selects
  the real dataset and PostGIS station source for `false`, or the isolated demo
  dataset for `true`. The adapter validates this mode agreement before invoking
  the engine.
- `ZoneAnalyticsMetrics.is_synthetic` accepts only a strict boolean or `null`.
  Integer and string boolean substitutes are rejected before persistence for
  both list-valued and tuple-valued engine zone collections.
- The engine boundary is a structural `AnalyticsEngineResult` envelope with
  `response`, tuple-valued `excluded_stations`, `scenario_provenance`, and
  `input_provenance`. The API validates `response` against
  `AnalyticsRunResponse`; production dependency wiring requires the full
  envelope. Direct responses remain supported only by orchestration unit tests.
- Effective engine scenario provenance is persisted beside the requested
  scenario snapshot. Caller metadata, orchestration metadata, engine input
  provenance, and excluded stations have separate keys. Envelope metadata is
  copied, checked as finite JSON, and cannot replace orchestration fields.
- Request, scenario, and provenance inputs are copied before they are passed to
  the engine. All ten canonical zones and their analytical inputs remain in
  the request-scoped snapshot even when `zone_codes` requests one output zone.
  The persisted provenance snapshot records selected output `zone_code`
  values, the full analytical scope, the explicit synthetic-input policy, and
  each planning boundary's separate source and synthetic provenance.
- Preconfigured input snapshots are checked against a freshly resolved
  mode-specific snapshot. A mismatched synthetic policy, dataset mode, zone
  selection, or incomplete canonical zone scope is rejected before engine
  execution.
- Real station inputs are spatially assigned through Tanveer's ETL adapter.
  The full configured-source candidate population is retained separately from
  eligible station inputs and exclusion audit records. Eligible stations alone
  count as supply inputs; assigned exclusions remain visible for completeness
  accounting. The production adapter gives the complete candidate population to
  the existing ETL supply adapter, which re-evaluates eligibility and returns
  per-zone `complete`/`partial`/`unknown` supply completeness. Partial eligible
  supply may be reported as an auditable subtotal, but is withheld from deficit
  and GAI calculation; the energy-deficit component and final GAI score remain
  null and `partial_supply_evidence` is set. The adapter's
  `candidate_supply_accounting_complete` field means identity reconciliation
  only; it is not analytical supply completeness. Excluded records retain their station/source identities, original
  `zone_assignment_status`, `candidate_zone_ids`, and ETL-derived exclusion
  reason codes. Outside, ambiguous, synthetic, unverified/unknown-provenance,
  and nonconfigured-source cases remain distinguishable. A station is not
  excluded solely because its zone is absent from requested output zones.
- PostGIS UUIDs are serialized as strings and dates/timestamps as ISO-8601
  strings in station snapshots. Numeric values remain JSON numbers; booleans,
  nulls, and nested metadata retain their types. Strict finite JSON validation
  remains enabled at orchestration and persistence boundaries.
- `services/api/app/services/analytics_engine_adapter.py` passes the provider's
  validated `demand_scenario` directly to `run_analytics()` and preserves
  nullable zone, traffic, and grid-risk inputs for the engine's missing-record
  handling. It does not derive scenario parameters or duplicate formulas.
- Adapter provenance keeps engine input provenance, source catalog, planning
  boundary provenance, station candidate/eligible/excluded counts, identities,
  and exclusion reasons distinct. Only eligible stations reach supply
  calculation; exclusions remain in the result envelope and audit snapshot.
- The adapter normalizes per-zone `model_version` to the run model version
  required by the public response schema. The engine's GAI model version is
  retained in scenario provenance. Synthetic results receive the explanatory
  `synthetic_demo_inputs_included` QA flag required at the orchestration
  boundary.
- The persisted provenance object nests the caller's original metadata under
  `source_provenance` (retaining the established snapshot key); its
  `orchestration` object contains `selected_zone_codes`,
  `effective_include_synthetic_inputs`, and ordered
  `planning_boundary_provenance` entries (`zone_code`, source ID/name,
  boundary `is_synthetic`, and boundary properties). The separate
  `engine_provenance` object contains `input_provenance` and `excluded_stations`.
  Existing stored runs using `source_provenance` remain compatible.

### Decisions still open

Real scenario inputs remain unavailable in the committed canonical real dataset;
the API preserves that state rather than supplying numeric defaults. Whether
runs should be asynchronous remains unresolved. GAI weights remain provisional.

### Unresolved dependencies

Run lifecycle/retention, product calibration of GAI weights, and whether
production runs should be synchronous or queued remain open. The current
adapter uses canonical `zone_code` identifiers, the provider's validated
scenario mapping, explicit mode filtering, and engine-owned calculations.

## Current backend state

- `main.py` registers the analytics router before the zone router so the literal
  `/zones/metrics` route cannot be captured by `/zones/{zone_code}`.
- The POST route and production adapter are registered and dependency-overridable.
  Isolated PostGIS acceptance covers default/explicit real mode, explicit demo
  mode, persistence/retrieval, provenance, output filtering, and failed-run
  atomicity. An unavailable or invalid input configuration still returns 503.
- `AnalyticsRunRequest`, `AnalyticsRunResponse`,
  `PaginatedZoneAnalyticsMetricsResponse`, and `ZoneAnalyticsMetrics` exist.
  They validate shape, finite values, provenance fields, and GAI completeness;
  they do not calculate analytics.
- Unit route tests and an opt-in disposable PostGIS integration test cover stored
  run reads, pagination, filtering, snapshots, nulls, provenance and errors.
- Analytics persistence models and repository functions are implemented. The
  repository stores validated results but does not calculate them.
- `AnalyticsInputProvider` selects the canonical real or demo dataset per
  request, and the API passes that same validated snapshot through the
  orchestration context. Real stations are retrieved through
  `assign_station_zones_postgis`; demo stations remain isolated in the demo
  fixture.
- `services/etl/loading/postgis_loader.py` maps the zone input's `zone_id` (or
  `zone_code`) to public `zones.zone_code`. The analytics adapter passes
  canonical `zone_code` values directly to the engine and reuses Tanveer's
  spatial assignment and supply eligibility functions.

## Analytics input file configuration

`Settings` defaults to the committed
`data/model_inputs/pune_real_model_inputs.json` and
`data/model_inputs/pune_synthetic_demo_inputs.json` files. `ANALYTICS_REAL_INPUT_FILE`
and `ANALYTICS_DEMO_INPUT_FILE` can independently override those paths. Absolute
paths are used as supplied; relative paths resolve from the repository root,
independent of the process working directory. A blank override disables that
input kind. The paths are independent: requesting `real_data` never falls back
to the illustrative-demo file, or vice versa.

`AnalyticsInputProvider.load("real_data")` and
`AnalyticsInputProvider.load("illustrative_demo")` explicitly select and
validate a file using Tanveer PR #57's canonical structure. The supported root
`dataset_kind` values are `real_analytical_inputs` and `synthetic_demo_only`;
the provider does not define a competing `schema_version`/scalar-metric format.
Both datasets preserve canonical `zone_inputs` and `demand_rows`; applicable
datasets also contain `traffic_inputs`, `grid_risk_inputs`, `stations`, and
`scenario_assumptions`. Zone-series mappings must cover the canonical zones.
Null real values remain null, and the real dataset's `unavailable_real_datasets`
describes unavailable series without substituting zero.

Real analytical input files carry source catalog metadata and synthetic pilot
boundary provenance separately. They do not carry station records: real
stations remain sourced from PostGIS. Illustrative demo station records are
accepted only from the separately configured `synthetic_demo_only` file and
must retain their `synthetic_demo` labels. Planning-boundary provenance remains
synthetic in either mode and does not make analytical inputs synthetic by
itself. Root, row, and station provenance is checked against the selected mode;
the two files cannot act as fallback for one another.

The provider rejects duplicate JSON keys, conflicting `zone_code`, `zone_id`,
or `id` values, duplicate canonical `(zone_code, vehicle_type)` demand rows,
non-finite or out-of-range values, and duplicate station identities. It reuses
Tanveer's `resolve_canonical_zone_id`, `validate_unique_demand_rows`,
`quarantine_zone_metric_inputs`, and `prepare_zone_supply_inputs` validation.
Demand rows retain their inline `vehicle_count`, `vmt_km_day`, `energy_kwh_km`,
and `public_share` fields. For synthetic demo input, the sum of vehicle counts
by zone must match the zone's `ev_count`; station count and power must also
match the zone's `charger_count` and `installed_power_kw`. The provider creates
the engine's `demand_scenario` structure from validated demand rows, checks
parameter consistency across each vehicle category, and marks `public_share`
as the single selected factor. The adapter passes that structure through
unchanged; demand calculation remains in the engine.

The provider now resolves one request-scoped input snapshot from the selected
mode while retaining the full ten-zone analytical dataset. Requested
`zone_codes` are stored separately for output filtering and do not truncate
demand, traffic, grid-risk, zone, or station inputs before engine processing.
Real station rows are read and spatially assigned by Tanveer's existing
PostGIS zone adapter. The full configured-source candidate population,
eligible analytical station inputs, and exclusions are held separately.
Only eligible station inputs count as supply; assigned exclusions remain
available for completeness accounting. Excluded and nonconfigured-source
records remain available in an audit list with their identities, original
assignment status, candidate zone IDs, and reason codes. Output zone selection
does not make a station ineligible. UUID and temporal provenance values are
explicitly serialized while numeric and nested JSON metadata retain their
types. Demo station rows remain in the demo fixture and never come from
PostGIS. The API derives scenario and provenance snapshots from this validated
dataset. The standalone engine adapter maps that snapshot to the existing
`run_analytics()` call signature.

PR #53, PR #58, PR #60, and PR #62 are merged. The adapter reuses the provider's
validated `demand_scenario` and engine's `run_analytics()` implementation; it
does not duplicate scenario derivation or analytical formulas. When real-mode
scenario assumptions are not configured, the API passes an explicit
unavailable/missing snapshot with no numerical defaults. With the current real
fixture, demand, supply, traffic, and grid-risk measurements remain unavailable,
so the engine returns null metrics and unavailable GAI rather than fabricated
scores. The synthetic demo is explicitly labelled and matches the independent
ten-zone reference baseline. FastAPI registration and isolated PostGIS
acceptance are complete; browser-level frontend POST-to-retrieval acceptance
and additional real-world measurement datasets remain outstanding.

## Service boundaries

Keep calculations in Dhruv's engine and zone/data mapping in Tanveer's adapter.
FastAPI should validate requests, call those interfaces, validate returned
records with the existing Pydantic schemas, persist the immutable result, and
serialize it. It must not implement a second copy of demand, supply, or GAI
formulas.

### Tanveer's zone adapter

The merged input provider and `analytics_engine_adapter.py` implement this
boundary:

1. Accepts requested public `zone_code` values, or resolves all canonical zones
   when the request omits them.
2. Returns one input envelope per requested canonical zone with `zone_code`,
   any internal engine zone identifier, zone metadata, and the available
   demand/supply/traffic/grid inputs.
3. Carries field-level provenance: `data_status`, `source_ids`, `source_names`,
   `is_synthetic`, and `qa_flags`. Keep the public `zone_code` alongside any
   engine-only identifier; never expose an engine identifier as the public key.
4. Reports missing or unmapped zones explicitly. Do not silently drop a zone,
   substitute zero, or infer an identifier mapping. An unknown requested
   `zone_code` should be rejected as a request error; a known zone with missing
   inputs should still be representable as unavailable or incomplete.

Canonical `zone_code` values are passed directly to the engine. Planning
boundary provenance stays separate from analytical provenance; the full input
scope remains all ten canonical zones before output filtering.

### Dhruv's demand, supply, and GAI engine

The implemented `run_analytics()` callable receives canonical provider inputs
plus an explicit scenario and returns one result per selected output zone after
full-pilot normalization. The result includes raw demand, supply,
deficit, EV/charger counts and ratio when available; source-defined traffic and
grid-risk values with their units/metric names and sources; normalized GAI
component scores; final score only when complete; `missing_components`,
`calculation_status`, `model_version`, and provenance.

The registered adapter invokes this engine; the API validates and stores its
result without duplicating ratios or scores. Missing inputs remain null. The current schema's proposed weights
(0.35, 0.25, 0.25, 0.15) remain provisional and are not approved product
calibration. Candidate populations with assigned exclusions are classified by
the existing ETL completeness policy; a partial population cannot produce a
complete deficit or GAI score.

## Route contracts

### `POST /api/v1/analytics/runs`

Use the existing `AnalyticsRunRequest` filters: optional `zone_codes` and
nullable `include_synthetic`. `zone_codes` are trimmed, nonblank, and unique;
`include_synthetic` accepts only a boolean or null. Extend the
request only after Dhruv and the product owner agree on a versioned scenario
object and its fields. Persist the effective scenario (including resolved
defaults), not just the caller's partial input.

An unknown requested `zone_code` returns 422; a known zone with missing input
remains in the result as incomplete or unavailable. At the API boundary,
omitted or null `include_synthetic` resolves to false, and explicit true opts
in; conflict with an explicit configuration policy returns 422. The adapter
enforces the selected real/demo dataset, preserves full-pilot normalization,
and carries provider exclusions and provenance into the result envelope.
Synthetic planning boundaries remain canonical zones and their provenance is
recorded separately from metric input provenance; boundary synthetic status
alone does not exclude a zone.

On success, return `201 Created` with `AnalyticsRunResponse` and set `Location`
to `/api/v1/analytics/runs/{run_id}` only after atomic persistence succeeds.
Return 422 for invalid requested zones, 503 when the engine or required run
configuration is unavailable, and a sanitized 500 for internal execution,
validation, or persistence errors. Missing/invalid provider configuration still
returns 503; real-mode unavailable measurements are persisted as null results.
Whether live runs should be synchronous or queued remains open.

### `GET /api/v1/analytics/runs/{run_id}`

Return the persisted run snapshot using `StoredAnalyticsRunResponse`, which
extends `AnalyticsRunResponse` with request/scenario/provenance snapshots and
persisted timestamps. `run_id` is a UUID. Return 404 for an unknown ID and 422
for a malformed UUID. Retrieval does not recalculate results from newer source
data.

### `GET /api/v1/zones/metrics`

Require `run_id` so results are tied to a reproducible run rather than an
implicit `latest` calculation. Support an optional exact `zone_code` filter,
`limit` (recommend default 100, range 1-500), and non-negative `offset`, aligned
with existing list routes. Order results by `zone_code`; calculate `total`
before pagination. Return `PaginatedZoneAnalyticsMetricsResponse` with `zones`
and the existing top-level `pagination` object (`limit`, `offset`, `returned`,
`total`). Unknown `run_id` returns 404; invalid filters return 422.

`/api/v1/zones/metrics` shares a prefix with `/api/v1/zones/{zone_code}`. Register
the literal `metrics` route before the dynamic `{zone_code}` route, or put it in
a router included before the zone detail route. Add an acceptance test proving
`metrics` is never interpreted as a zone code.

## Persistence behavior

Persistence tables and their Alembic migration already exist. The repository
validates result snapshots and writes the parent and child rows atomically:

- An `analytics_runs` parent row keyed by `run_id`, storing the normalized
  request, effective scenario parameters, requested zone codes, synthetic-data
  policy, model version, aggregate calculation status, execution status,
  creation/completion timestamps, and provenance/version snapshot.
- An `analytics_run_zone_metrics` child row keyed by `(run_id, zone_code)`,
  storing the validated `ZoneAnalyticsMetrics` result as JSONB or equivalent
  typed columns. Preserve the public canonical `zone_code` and snapshot the
  provenance needed to interpret the result later.

`calculation_status` (`complete`/`incomplete`/`unavailable`) describes metric
completeness; asynchronous execution lifecycle, failed-run persistence,
retention, and idempotency remain unresolved. Do not add a lifecycle or retention
migration until owners approve those decisions.

## Data quality, provenance, and frontend behavior

- Unknown measurements and provenance stay JSON `null`; never turn missing
  demand, supply, counts, traffic, grid risk, or ratios into zero.
- The required `data_status` is a classification; use its `unknown` enum value
  when that classification is unknown. Keep unknown measurement and provenance
  fields themselves null.
- `data_status` (`verified`, `provisional`, `curated_seed`, `synthetic`, or
  `unknown`) is distinct from nullable `is_synthetic`. Do not infer verification
  from `is_synthetic=false`. If synthetic inputs are included, label the result
  with `data_status="synthetic"`, `is_synthetic=true`, and an explanatory
  `qa_flags` entry. Agree how mixed-source or mixed-status inputs are summarized.
- At the implemented API validation boundary, `is_synthetic` accepts only
  `true`, `false`, or `null`; integer and string substitutes are rejected
  before persistence regardless of whether `zones` arrives as a list or tuple.
  This strict field validation complements the registered adapter's source
  provenance.
- In strict Real-Data Mode (`include_synthetic_inputs=false`), non-null
  analytical measurements or component scores require resolved real-data
  provenance (`is_synthetic=false`). Unknown synthetic provenance (`null`) must
  not accompany calculated metrics. A genuinely unavailable zone may retain
  `is_synthetic=null` when all analytical measurements and component scores are
  null. The API preserves that unknown value; it never coerces it to `false`.
- A synthetic analytical result must use the consistent combination
  `is_synthetic=true`, `data_status="synthetic"`, and a nonblank explanatory
  `qa_flags` entry. Conflicting labels or missing explanation are rejected
  before persistence. Synthetic planning-boundary provenance remains separate
  from analytical input provenance and does not by itself exclude a canonical
  zone.
- `traffic_throughput` requires `traffic_metric` and `traffic_source`; `grid_risk`
  requires `grid_risk_metric` and `grid_risk_source`. Preserve all known source
  IDs/names rather than inventing one aggregate source.
- A zero charger count requires `ev_to_charger_ratio=null`. Do not substitute an
  infinite or sentinel ratio.
- `missing_components` must exactly identify null GAI component scores. A
  `complete` zone requires all four component scores and a `gai_score`;
  `incomplete` requires some available and some missing scores with
  `gai_score=null`; `unavailable` requires all component scores and `gai_score`
  to be null. The existing schemas enforce these shape rules.
- Frontends should display unavailable metrics as “Unavailable” or equivalent,
  not zero. They may rank only zones with a non-null `gai_score` and
  `calculation_status="complete"`; incomplete and unavailable zones remain
  visible but unranked. Keep `data_status`, `is_synthetic`, source fields, and
  `qa_flags` available in details/tooltips.

## Error handling

The read routes use the existing `{"detail": ...}` envelope: invalid UUIDs and
query parameters return 422, unknown run IDs return 404, and unexpected errors
return a sanitized 500 or database-connectivity 503. POST returns 422 for invalid
zones or a request/policy conflict, 503 when the engine or required configuration
is unavailable, and a sanitized 500 for internal engine, validation, or
persistence failures. Missing component data for an individual known zone must
remain a successful incomplete/unavailable result with nulls, not a fabricated
value or a failed whole-run response. Keep sensitive exception text out of
responses.

## Portable local database connection

`.env.example` now uses `127.0.0.1` for host-run PostgreSQL connectivity,
matching `infra/docker-compose.yml`'s host publish address. In the tested
Windows environment, `localhost` resolved to `::1` before `127.0.0.1`; the
IPv4-only Compose binding caused a delay for database-backed API routes. The
local `.env` was aligned to `127.0.0.1`, after which documented startup worked
without a process override.

For a host-run API, the portable example host should match the Compose host
binding (`127.0.0.1`). For an API container connecting over the Compose network,
use the service DNS name `db:5432`; loopback inside that container refers to the
API container itself. Keep separate URLs for host-run and container-run
processes. Production connectivity must use the deployment's configured service
name and must not inherit the development loopback address blindly.

## Remaining rollout dependencies

1. **Data:** real demand, traffic, grid-risk, and eligible charging supply
   sources remain incomplete; unknown values continue to produce null metrics.
2. **Product:** GAI weights and calibration remain provisional; synchronous
   versus queued runs and retention policy remain open.
3. **Frontend:** POST run creation and handoff to the implemented GET routes
   still need browser-level integration and acceptance.

## Acceptance tests required before release

1. POST and read routes are registered in OpenAPI; route-order tests ensure
   `/api/v1/zones/metrics` is not captured by the dynamic zone detail route.
2. Request validation covers blank/duplicate/unknown `zone_codes`, scenario
   bounds, booleans, NaN/infinity, and the agreed synthetic policy.
3. Adapter tests prove every requested canonical `zone_code` maps explicitly
   and unmapped zones are not dropped or converted to zero.
4. Engine contract tests cover complete, partial, and unavailable results,
   missing provenance, zero chargers, model version, and no duplicate API-side
   arithmetic.
5. Schema/API tests prove null preservation, exact `missing_components`, null
   `gai_score` for incomplete/unavailable zones, and that only complete scores
   can be ranked.
6. The isolated PostGIS acceptance test uses a uniquely named disposable
   database and verifies actual registered real/demo POST execution, atomic
   creation, scenario/provenance snapshots, GET retrieval, and paginated metrics.
   Never run it against the development database.
7. Read and POST route tests verify stable `zone_code` results, pagination
   totals, 422/404/500/503 error envelopes, CORS origins, and explicit
   synthetic/unavailable fields.

The read and POST endpoints use the registered production adapter and
request-scoped input snapshots. Isolated PostGIS acceptance passed for real and
illustrative demo execution. This does not make demo results verified real-world
measurements; keep their synthetic labels visible. Do not represent mocked test
responses as production analytics.
