import {
  CHARGING_STATIONS,
  ChargingStation,
  DATASET_METADATA,
  DatasetMetadata,
  PUNE_ZONES,
  ROAD_CORRIDORS,
  SITE_RECOMMENDATIONS,
  CorridorPath,
  SiteRecommendation,
  ZoneData,
} from '../data/puneData';

export interface PilotDatasetResponse {
  metadata: DatasetMetadata;
  zones: ZoneData[];
  stations: ChargingStation[];
  proposedSites: SiteRecommendation[];
  corridors: CorridorPath[];
  sourceMode: 'api' | 'pilot-fallback';
}

export interface GaiWeights {
  deficit: number;
  ratio: number;
  traffic: number;
  grid: number;
}

/**
 * Backend integration boundary for EV-Bharat Drishti.
 * Set VITE_API_BASE_URL in .env to connect to the backend service
 * (e.g. FastAPI / PostGIS / OSRM); falls back to local pilot data when unset.
 */
const API_BASE_URL = (import.meta as unknown as { env?: Record<string, string> }).env
  ?.VITE_API_BASE_URL?.replace(/\/$/, '') ?? '';

export const EV_API_ENDPOINTS = {
  dataset: `${API_BASE_URL}/api/v1/pune/dataset`,
  zones: `${API_BASE_URL}/api/v1/pune/zones`,
  stations: `${API_BASE_URL}/api/v1/pune/stations`,
  proposedSites: `${API_BASE_URL}/api/v1/pune/sites/proposed`,
  gaiScore: `${API_BASE_URL}/api/v1/pune/gai`,
} as const;

async function fetchJsonWithFallback<T>(url: string, fallback: T): Promise<{ data: T; fromApi: boolean }> {
  if (!API_BASE_URL) {
    return { data: fallback, fromApi: false };
  }
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) {
      throw new Error(`API ${res.status}`);
    }
    const data = (await res.json()) as T;
    return { data, fromApi: true };
  } catch {
    return { data: fallback, fromApi: false };
  }
}

export async function fetchPilotDataset(): Promise<PilotDatasetResponse> {
  const localPayload: PilotDatasetResponse = {
    metadata: DATASET_METADATA,
    zones: PUNE_ZONES,
    stations: CHARGING_STATIONS,
    proposedSites: SITE_RECOMMENDATIONS,
    corridors: ROAD_CORRIDORS,
    sourceMode: 'pilot-fallback',
  };

  const { data, fromApi } = await fetchJsonWithFallback<PilotDatasetResponse>(
    EV_API_ENDPOINTS.dataset,
    localPayload
  );

  return {
    ...data,
    sourceMode: fromApi ? 'api' : 'pilot-fallback',
  };
}
