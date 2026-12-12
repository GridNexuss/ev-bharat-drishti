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
  analytics_run_id?: string | null;
  include_synthetic?: boolean;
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
  /** PR #65 integrated analytics & provenance fields */
  analytics_run_id?: string | null;
  analytics_engine_model_version?: string | null;
  gai_model_version?: string | null;
  input_mode?: 'real_data' | 'illustrative_demo' | string;
  candidate_dataset_version?: string;
  candidate_dataset_data_status?: 'observed' | 'estimated' | 'synthetic_demo' | string;
  candidate_dataset_is_synthetic?: boolean;
  candidate_pilot_geography?: string;
  candidate_crs?: string;
  geography_source_ids?: string[];
  geography_source_names?: string[];
  geography_data_status?: string;
  geography_is_synthetic?: boolean;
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

export * from './analytics';
