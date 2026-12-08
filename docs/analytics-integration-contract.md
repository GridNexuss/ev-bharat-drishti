# Analytics API Integration Contract

**Status:** persistence and read APIs are implemented; POST run orchestration remains pending.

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

### Proposed decisions in this document

The synchronous POST response, `Location` header, scenario parameters, and
recommended synthetic-data default below remain proposals. The implemented GET
contracts above are backed by schemas and tests.

### Unresolved dependencies

The scenario parameter schema, zone-to-engine identifier mapping, data/source
aggregation rules, synthetic inclusion policy, GAI definitions and calibration,
zero-charger policy, run lifecycle/retention, and engine failure semantics are
not finalized. Do not implement or advertise them as settled behavior.

## Current backend state

- `main.py` registers the analytics router before the zone router so the literal
  `/zones/metrics` route cannot be captured by `/zones/{zone_code}`.
- `AnalyticsRunRequest`, `AnalyticsRunResponse`,
  `PaginatedZoneAnalyticsMetricsResponse`, and `ZoneAnalyticsMetrics` exist.
  They validate shape, finite values, provenance fields, and GAI completeness;
  they do not calculate analytics.
- Unit route tests and an opt-in disposable PostGIS integration test cover stored
  run reads, pagination, filtering, snapshots, nulls, provenance and errors.
- Analytics persistence models and repository functions are implemented. The
  repository stores validated results but does not calculate them.
- `services/etl/loading/postgis_loader.py` maps the zone input's `zone_id` (or
  `zone_code`) to the public `zones.zone_code`. No shared analytics zone adapter
  or demand/supply/GAI engine interface is currently present.

## Proposed service boundaries

Keep calculations in Dhruv's engine and zone/data mapping in Tanveer's adapter.
FastAPI should validate requests, call those interfaces, validate returned
records with the existing Pydantic schemas, persist the immutable result, and
serialize it. It must not implement a second copy of demand, supply, or GAI
formulas.

### Tanveer's zone adapter

Agree a typed adapter contract that:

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

Tanveer must confirm the stable mapping from public `zone_code` to the
engine's identifier, the available source fields, and the provenance policy
for combining fields from multiple sources.

### Dhruv's demand, supply, and GAI engine

Agree one callable interface that receives the adapter's normalized zone
inputs plus an explicit, validated scenario and returns exactly one typed
result per input `zone_code`. The result must include the raw demand, supply,
deficit, EV/charger counts and ratio when available; source-defined traffic and
grid-risk values with their units/metric names and sources; normalized GAI
component scores; final score only when complete; `missing_components`,
`calculation_status`, `model_version`, and provenance.

The API validates and stores this result; it does not normalize inputs, derive
missing values, calculate ratios or scores, or re-rank zones. The engine must
define scenario parameter names, units, defaults, range validation, model
versioning, and error/status signalling before the API request schema is
finalized. The current schema's proposed weights (0.35, 0.25, 0.25, 0.15) are
provisional and fixed by validation; they are not an approved calculation
policy.

## Route contracts

The two GET routes below are implemented. Run creation remains a proposal and
must be agreed with the integration owners before implementation.

### Pending: `POST /api/v1/analytics/runs`

Use the existing `AnalyticsRunRequest` filters: optional `zone_codes` and
`include_synthetic`. `zone_codes` are trimmed, nonblank, and unique. Extend the
request only after Dhruv and the product owner agree on a versioned scenario
object and its fields. Persist the effective scenario (including resolved
defaults), not just the caller's partial input. Until the synthetic inclusion
policy is agreed, do not silently interpret `null` as an undocumented choice.

Proposed validation: an unknown requested `zone_code` returns 422; a known zone
with missing input remains in the result as incomplete or unavailable.
Recommended synthetic policy for owner review: default to excluding synthetic
inputs and require an explicit opt-in. The existing nullable schema does not
implement that policy yet.

Proposed behavior: calculate synchronously, persist a successful or
partially available run atomically, return `201 Created` with
`AnalyticsRunResponse`, and set `Location` to
`/api/v1/analytics/runs/{run_id}`. The response contains `run_id`, aggregate
`calculation_status`, `model_version`, and one `ZoneAnalyticsMetrics` entry per
selected canonical zone. Whether the run should be synchronous or queued remains
an implementation decision if engine latency requires it.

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

## Persistence proposal

Persistence is required if `GET /analytics/runs/{run_id}` is to be reliable.
After schema and retention agreement, add a migration (not part of this
preparation task) for:

- An `analytics_runs` parent row keyed by `run_id`, storing the normalized
  request, effective scenario parameters, requested zone codes, synthetic-data
  policy, model version, aggregate calculation status, execution status,
  creation/completion timestamps, and provenance/version snapshot.
- An `analytics_run_zone_metrics` child row keyed by `(run_id, zone_code)`,
  storing the validated `ZoneAnalyticsMetrics` result as JSONB or equivalent
  typed columns. Preserve the public canonical `zone_code` and snapshot the
  provenance needed to interpret the result later.

Keep operational execution state (for example, pending/succeeded/failed)
separate from `calculation_status` (`complete`/`incomplete`/`unavailable`),
which describes GAI completeness only. Persist the scenario and zone results
atomically after validation. Decide whether failed operational runs are stored
before adding an execution-state column. Define retention and idempotency before
choosing uniqueness rules. Do not add a migration until owners approve these
decisions.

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

## Error handling proposal

The implemented read routes use the existing `{"detail": ...}` envelope:
invalid UUIDs and query parameters return 422, unknown run IDs return 404, and
unexpected errors return a sanitized 500 or database-connectivity 503. POST
orchestration still needs an agreed mapping for invalid requested zones and
adapter/engine failures. Missing component data for an individual known zone
must remain a successful incomplete/unavailable result with nulls, not a
fabricated value or a failed whole-run response. Keep sensitive exception text
out of responses.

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

## Dependencies to resolve before implementation

1. **Tanveer:** canonical zone mapping, available zone input fields, source
   coverage, and mixed-provenance aggregation.
2. **Dhruv:** typed engine interface, scenario parameters/defaults, units,
   normalization/calibration, GAI weight approval, zero-charger behavior,
   model versioning, and per-zone unavailable/error signalling.
3. **Frontend/product:** synthetic-data default/opt-in, synchronous versus
   queued runs, required filters, retrieval/pagination behavior, and display of
   incomplete results.
4. **Backend/data:** run ID and retention policy, execution lifecycle, storage
   format, migration ownership, and request-level error mapping.

## Acceptance tests required before release

1. Implemented read routes are registered in OpenAPI; route-order tests ensure
   `/api/v1/zones/metrics` is not captured by the dynamic zone detail route.
   POST registration remains pending.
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
6. The opt-in persistence integration test uses a uniquely named disposable
   PostGIS database and verifies atomic creation, scenario/provenance snapshots,
   stable GET retrieval, unknown-run 404, and paginated per-run metrics. Never
   run it against the development database.
7. Read-route tests verify stable `zone_code` results, pagination totals,
   422/404/sanitized error envelopes, CORS origins, and explicit
   synthetic/unavailable fields. POST-specific frontend tests remain pending.

The read endpoints are available for stored runs. The POST route remains
unimplemented until the unresolved adapter, engine, scenario and policy
dependencies are agreed. Do not describe POST orchestration as available.
