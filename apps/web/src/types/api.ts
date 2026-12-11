export interface PaginationMeta {
  limit: number;
  offset: number;
  returned: number;
  total: number;
}

export interface HealthResponse {
  status: 'healthy' | 'unhealthy' | string;
  database: 'connected' | 'disconnected' | string;
  service: string;
}

export interface ApiErrorInfo {
  status: number | null;
  kind: 'validation' | 'not_found' | 'unavailable' | 'network' | 'error';
  message: string;
}

export type ApiResult<T> =
  | { ok: true; data: T; status: number }
  | { ok: false; error: ApiErrorInfo };

export interface GeoJSONFeatureCollection<TFeature> {
  type: 'FeatureCollection';
  features: TFeature[];
  pagination?: PaginationMeta;
  metadata?: Record<string, unknown>;
}

export interface ZoneFeatureProperties {
  zone_code: string;
  zone_name: string;
  zone_type: string;
  source_id?: string | null;
  source_name: string;
  is_synthetic: boolean;
  properties: Record<string, unknown>;
}

export interface ZoneFeature {
  type: 'Feature';
  id: string;
  geometry: {
    type: 'Polygon' | 'MultiPolygon';
    coordinates: number[][][] | number[][][][];
  };
  properties: ZoneFeatureProperties;
}

export interface ZoneRead {
  zone_code: string;
  zone_name: string;
  zone_type: string;
  source_id?: string | null;
  source_name: string;
  is_synthetic: boolean;
  properties: Record<string, unknown>;
  geometry: {
    type: 'Polygon' | 'MultiPolygon';
    coordinates: number[][][] | number[][][][];
  };
  created_at: string;
  updated_at: string;
}

export interface StationFeatureProperties {
  station_name: string;
  operator?: string | null;
  connectors: unknown[];
  total_power_kw?: number | null;
  reported_status: string;
  qa_status: 'passed' | 'needs_review' | 'rejected' | string;
  qa_flags: string[];
  source_id?: string | null;
  source_name: string;
  source_record_id: string;
  source_url?: string | null;
  access_classification?: 'OPEN' | 'RESTRICTED' | 'UNVERIFIED' | string | null;
  station_accessibility: 'yes' | 'customers' | 'private' | 'unknown' | string;
  access?: 'yes' | 'customers' | 'customers_only' | 'private' | 'unknown' | string;
  fetched_at?: string | null;
  effective_date?: string | null;
  data_status?: string | null;
  is_synthetic: boolean;
}

export interface StationFeature {
  type: 'Feature';
  id: number;
  geometry: {
    type: 'Point';
    coordinates: [number, number];
  };
  properties: StationFeatureProperties;
}

export interface StationRead {
  id: number;
  source_id?: string | null;
  source_name: string;
  source_record_id: string;
  source_url?: string | null;
  access_classification?: 'OPEN' | 'RESTRICTED' | 'UNVERIFIED' | string | null;
  station_accessibility: 'yes' | 'customers' | 'private' | 'unknown' | string;
  fetched_at?: string | null;
  effective_date?: string | null;
  data_status?: string | null;
  station_name: string;
  operator?: string | null;
  connectors: unknown[];
  total_power_kw?: number | null;
  reported_status: string;
  qa_status: 'passed' | 'needs_review' | 'rejected' | string;
  qa_flags: string[];
  is_synthetic: boolean;
  geometry: {
    type: 'Point';
    coordinates: [number, number];
  };
  created_at: string;
  updated_at: string;
}

export interface StationQueryParams {
  bbox?: string;
  reported_status?: string;
  operator?: string;
  connector?: string;
  min_power_kw?: number;
  max_power_kw?: number;
  qa_status?: 'passed' | 'needs_review' | 'rejected';
  include_synthetic?: boolean;
  limit?: number;
  offset?: number;
}

export interface ZoneQueryParams {
  zone_type?: string;
  include_synthetic?: boolean;
  limit?: number;
  offset?: number;
}

export interface PuneOptimisationRequest {
  budget_inr: number;
  max_travel_minutes: number;
  avg_speed_kmph: number;
}

export interface SelectedCandidate {
  candidate_id: string;
  candidate_name: string;
  zone_id: string;
  site_type: string;
  latitude: number;
  longitude: number;
  capex_inr: number;
  capacity_kw: number;
  charger_count: number;
  data_status: 'observed' | 'estimated' | 'synthetic_demo' | string;
  cost_basis: 'assumption_pm_edrive_fast_hub_benchmark' | string;
  grid_feasibility: 'verified' | 'unknown' | string;
  is_selected?: boolean;
}

export interface MCLPResult {
  solver_status: 'optimal' | 'infeasible' | 'suboptimal' | 'error' | string;
  budget_inr?: number;
  total_cost_inr: number;
  remaining_budget_inr: number;
  objective_value?: number;
  total_possible_weight?: number;
  coverage_percentage: number;
  selected_candidate_ids?: string[];
  selected_candidates: SelectedCandidate[];
  covered_zone_ids: string[];
  routing_method?: 'valhalla_road_network' | 'haversine_circuity_estimate' | string;
  max_travel_minutes?: number;
  avg_speed_kmph?: number;
  model_note?: string;
}

export interface RecommendedHubFeature {
  type: 'Feature';
  id: string;
  geometry: {
    type: 'Point';
    coordinates: [number, number];
  };
  properties: SelectedCandidate;
}

export interface RecommendedHubsCollection
  extends GeoJSONFeatureCollection<RecommendedHubFeature> {
  metadata?: {
    pilot_geography?: string;
    crs?: string;
    solver_status?: string;
    budget_inr?: number;
    total_cost_inr?: number;
    remaining_budget_inr?: number;
    coverage_percentage?: number;
    covered_zone_ids?: string[];
    routing_method?: 'valhalla_road_network' | 'haversine_circuity_estimate' | string;
    max_travel_minutes?: number;
    avg_speed_kmph?: number;
    data_provenance_note?: string;
  };
}

export type AnalyticsCalculationStatus = 'complete' | 'incomplete' | 'unavailable';

export type AnalyticsDataStatus =
  | 'verified'
  | 'provisional'
  | 'curated_seed'
  | 'synthetic'
  | 'unknown';

export type GAIComponentName =
  | 'energy_deficit'
  | 'ev_to_charger_ratio'
  | 'traffic_throughput'
  | 'grid_risk';

export interface GAIComponentScores {
  energy_deficit_score: number | null;
  ev_to_charger_ratio_score: number | null;
  traffic_throughput_score: number | null;
  grid_risk_score: number | null;
  weights: {
    energy_deficit: number;
    ev_to_charger_ratio: number;
    traffic_throughput: number;
    grid_risk: number;
  };
}

export interface ZoneAnalyticsMetrics {
  zone_code: string;
  data_status: AnalyticsDataStatus;
  demand_kwh_day: number | null;
  supply_kwh_day: number | null;
  deficit_kwh_day: number | null;
  ev_count: number | null;
  charger_count: number | null;
  ev_to_charger_ratio: number | null;
  traffic_throughput: number | null;
  traffic_metric: string | null;
  traffic_source: string | null;
  grid_risk: number | null;
  grid_risk_metric: string | null;
  grid_risk_source: string | null;
  gai_components: GAIComponentScores;
  gai_score: number | null;
  missing_components: GAIComponentName[];
  calculation_status: AnalyticsCalculationStatus;
  model_version: string;
  source_ids: string[] | null;
  source_names: string[] | null;
  is_synthetic: boolean | null;
  qa_flags: string[] | null;
}

export interface StoredAnalyticsRunResponse {
  run_id: string;
  calculation_status: AnalyticsCalculationStatus;
  model_version: string;
  zones: ZoneAnalyticsMetrics[];
  request_snapshot: {
    zone_codes: string[] | null;
    include_synthetic: boolean | null;
  };
  scenario_snapshot: Record<string, unknown> | null;
  provenance_snapshot: Record<string, unknown> | null;
  created_at: string;
  completed_at: string;
}

export interface PaginatedZoneAnalyticsMetricsResponse {
  zones: ZoneAnalyticsMetrics[];
  pagination: {
    limit: number;
    offset: number;
    returned: number;
    total: number;
  };
}
