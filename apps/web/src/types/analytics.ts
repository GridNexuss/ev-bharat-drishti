import { PaginationMeta } from './api';

/**
 * GAI completeness classification only; not an independent data-verification status.
 * Mirrors `AnalyticsCalculationStatus` in `services/api/app/schemas/analytics.py`.
 */
export type AnalyticsCalculationStatus = 'complete' | 'incomplete' | 'unavailable';

/**
 * Measurement provenance classification; distinct from `is_synthetic` and `calculation_status`.
 * Mirrors `AnalyticsDataStatus` in `services/api/app/schemas/analytics.py`.
 */
export type AnalyticsDataStatus =
  | 'verified'
  | 'provisional'
  | 'curated_seed'
  | 'synthetic'
  | 'unknown';

/**
 * Canonical GAI component identifiers matching `GAIComponentName`.
 */
export type GAIComponentName =
  | 'energy_deficit'
  | 'ev_to_charger_ratio'
  | 'traffic_throughput'
  | 'grid_risk';

/**
 * Request body for `POST /api/v1/analytics/runs`.
 * Mirrors `AnalyticsRunRequest` in `services/api/app/schemas/analytics.py`.
 */
export interface AnalyticsRunRequest {
  zone_codes?: string[] | null;
  include_synthetic?: boolean | null;
}

/**
 * Provisional GAI component weights returned by the analytics contract.
 * Fixed to proposed values (0.35 / 0.25 / 0.25 / 0.15) until product calibration is finalized.
 */
export interface GAIComponentWeights {
  energy_deficit: number;
  ev_to_charger_ratio: number;
  traffic_throughput: number;
  grid_risk: number;
}

/**
 * Normalized GAI component scores (0..1) or null when unavailable.
 */
export interface GAIComponentScores {
  energy_deficit_score: number | null;
  ev_to_charger_ratio_score: number | null;
  traffic_throughput_score: number | null;
  grid_risk_score: number | null;
  weights: GAIComponentWeights;
}

/**
 * Per-zone persisted analytics metrics keyed by public canonical `zone_code`.
 * Mirrors `ZoneAnalyticsMetrics` in `services/api/app/schemas/analytics.py`.
 */
export interface ZoneAnalyticsMetrics {
  zone_code: string;
  data_status: AnalyticsDataStatus;
  demand_kwh_day: number | null;
  supply_kwh_day: number | null;
  deficit_kwh_day: number | null;
  ev_count: number | null;
  charger_count: number | null;
  /** Must remain null when `charger_count === 0` or either count is null. */
  ev_to_charger_ratio: number | null;
  /** Raw throughput value; definition and units are source-specific. */
  traffic_throughput: number | null;
  traffic_metric: string | null;
  traffic_source: string | null;
  /** Raw grid-risk value; no unit or range is assumed. */
  grid_risk: number | null;
  grid_risk_metric: string | null;
  grid_risk_source: string | null;
  gai_components: GAIComponentScores;
  /** Final 0..100 GAI score; strictly null unless `calculation_status === 'complete'`. */
  gai_score: number | null;
  /** Exact list of component names whose score in `gai_components` is null. */
  missing_components: GAIComponentName[];
  calculation_status: AnalyticsCalculationStatus;
  model_version: string;
  source_ids: string[] | null;
  source_names: string[] | null;
  is_synthetic: boolean | null;
  qa_flags: string[] | null;
}

/**
 * Response for `POST /api/v1/analytics/runs`.
 * Mirrors `AnalyticsRunResponse` in `services/api/app/schemas/analytics.py`.
 */
export interface AnalyticsRunResponse {
  run_id: string;
  calculation_status: AnalyticsCalculationStatus;
  model_version: string;
  zones: ZoneAnalyticsMetrics[];
}

/**
 * Response for `GET /api/v1/analytics/runs/{run_id}`.
 * Mirrors `StoredAnalyticsRunResponse` in `services/api/app/schemas/analytics.py`.
 */
export interface StoredAnalyticsRunResponse extends AnalyticsRunResponse {
  request_snapshot: AnalyticsRunRequest;
  scenario_snapshot: Record<string, unknown> | null;
  provenance_snapshot: Record<string, unknown> | null;
  created_at: string;
  completed_at: string;
}

/**
 * Query parameters for `GET /api/v1/zones/metrics`.
 */
export interface ZoneAnalyticsMetricsQueryParams {
  run_id: string;
  zone_code?: string;
  limit?: number;
  offset?: number;
}

/**
 * Response for `GET /api/v1/zones/metrics?run_id=...`.
 * Mirrors `PaginatedZoneAnalyticsMetricsResponse` in `services/api/app/schemas/analytics.py`.
 */
export interface PaginatedZoneAnalyticsMetricsResponse {
  zones: ZoneAnalyticsMetrics[];
  pagination: PaginationMeta;
}

/**
 * Explicit source mode separating live FastAPI persisted analytics from isolated contract mocks.
 */
export type AnalyticsSourceMode = 'live' | 'mock';

/**
 * Isolated mock fixture presets covering complete, mixed/incomplete, and unavailable contract states.
 */
export type AnalyticsMockPresetId =
  | 'mixed_pune_run'
  | 'complete_pune_run'
  | 'unavailable_pune_run';
