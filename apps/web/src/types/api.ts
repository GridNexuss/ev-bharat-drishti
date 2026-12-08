export interface PaginationMeta {
  limit: number;
  offset: number;
  returned: number;
  total: number;
}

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
  source_name?: string | null;
  is_synthetic?: boolean;
  properties?: Record<string, unknown>;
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

export interface StationFeatureProperties {
  station_name: string;
  operator?: string | null;
  connectors: unknown[];
  total_power_kw?: number | null;
  reported_status?: string | null;
  station_accessibility?: 'yes' | 'customers' | 'private' | 'unknown' | string;
  access_classification?: 'OPEN' | 'RESTRICTED' | 'UNVERIFIED' | string;
  access?: 'yes' | 'customers' | 'customers_only' | 'private' | 'unknown' | string;
  qa_status?: 'passed' | 'needs_review' | 'rejected' | string;
  qa_flags?: string[];
  source_id?: string | null;
  source_name?: string | null;
  source_record_id?: string | null;
  source_url?: string | null;
  fetched_at?: string | null;
  effective_date?: string | null;
  data_status?: string | null;
  is_synthetic?: boolean;
}

export interface StationFeature {
  type: 'Feature';
  id: number | string;
  geometry: {
    type: 'Point';
    coordinates: [number, number];
  };
  properties: StationFeatureProperties;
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
  data_status: 'synthetic_demo' | string;
  cost_basis: 'assumption_pm_edrive_fast_hub_benchmark' | string;
  grid_feasibility: 'unknown' | string;
  is_selected?: boolean;
}

export interface MCLPResult {
  solver_status: string;
  selected_candidates: SelectedCandidate[];
  covered_zone_ids: string[];
  coverage_percentage: number;
  total_cost_inr: number;
  remaining_budget_inr: number;
  routing_method?: 'valhalla_road_network' | 'haversine_circuity_estimate' | string;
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
    data_provenance_note?: string;
  };
}
