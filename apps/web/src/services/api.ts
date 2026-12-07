import {
  GeoJSONFeatureCollection,
  MCLPResult,
  PuneOptimisationRequest,
  RecommendedHubsCollection,
  StationFeature,
  ZoneFeature,
} from '../types/api';

const DEFAULT_BASE_URL = 'http://localhost:8000';

export const API_BASE_URL = (
  (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE_URL ||
  DEFAULT_BASE_URL
).replace(/\/$/, '');

export const API_ROUTES = {
  zones: `${API_BASE_URL}/api/v1/zones`,
  stations: `${API_BASE_URL}/api/v1/stations`,
  optimisationRun: `${API_BASE_URL}/api/v1/optimisation/run`,
  exportOptimisationGeoJson: `${API_BASE_URL}/api/v1/exports/optimisation/geojson`,
  exportOptimisationCsv: `${API_BASE_URL}/api/v1/exports/optimisation/csv`,
} as const;

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 3500
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchZonesGeoJson(): Promise<GeoJSONFeatureCollection<ZoneFeature> | null> {
  try {
    const res = await fetchWithTimeout(API_ROUTES.zones, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    return (await res.json()) as GeoJSONFeatureCollection<ZoneFeature>;
  } catch {
    return null;
  }
}

export async function fetchStationsGeoJson(): Promise<GeoJSONFeatureCollection<StationFeature> | null> {
  try {
    const res = await fetchWithTimeout(`${API_ROUTES.stations}?limit=500`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    return (await res.json()) as GeoJSONFeatureCollection<StationFeature>;
  } catch {
    return null;
  }
}

export async function runOptimisation(
  payload: PuneOptimisationRequest
): Promise<MCLPResult | null> {
  try {
    const res = await fetchWithTimeout(API_ROUTES.optimisationRun, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return null;
    return (await res.json()) as MCLPResult;
  } catch {
    return null;
  }
}

export async function fetchRecommendedHubsGeoJson(
  payload: PuneOptimisationRequest
): Promise<RecommendedHubsCollection | null> {
  try {
    const res = await fetchWithTimeout(API_ROUTES.exportOptimisationGeoJson, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/geo+json, application/json',
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return null;
    return (await res.json()) as RecommendedHubsCollection;
  } catch {
    return null;
  }
}

export async function downloadOptimisationCsv(
  payload: PuneOptimisationRequest
): Promise<boolean> {
  try {
    const res = await fetchWithTimeout(API_ROUTES.exportOptimisationCsv, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/csv',
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return false;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'pune-optimisation.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    return true;
  } catch {
    return false;
  }
}
