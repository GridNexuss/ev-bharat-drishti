import {
  ApiErrorInfo,
  ApiResult,
  GeoJSONFeatureCollection,
  HealthResponse,
  MCLPResult,
  PuneOptimisationRequest,
  RecommendedHubsCollection,
  StationFeature,
  StationQueryParams,
  PaginatedZoneAnalyticsMetricsResponse,
  StationRead,
  StoredAnalyticsRunResponse,
  ZoneFeature,
  ZoneQueryParams,
  ZoneRead,
} from '../types/api';

const DEFAULT_BASE_URL = 'http://127.0.0.1:8000';

export const API_BASE_URL = (
  (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE_URL ||
  DEFAULT_BASE_URL
).replace(/\/$/, '');

export const API_ROUTES = {
  health: `${API_BASE_URL}/health`,
  zones: `${API_BASE_URL}/api/v1/zones`,
  stations: `${API_BASE_URL}/api/v1/stations`,
  optimisationRun: `${API_BASE_URL}/api/v1/optimisation/run`,
  exportOptimisationGeoJson: `${API_BASE_URL}/api/v1/exports/optimisation/geojson`,
  exportOptimisationCsv: `${API_BASE_URL}/api/v1/exports/optimisation/csv`,
  analyticsRun: (runId: string) =>
    `${API_BASE_URL}/api/v1/analytics/runs/${encodeURIComponent(runId)}`,
  zoneMetrics: `${API_BASE_URL}/api/v1/zones/metrics`,
} as const;

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 8000
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      credentials: 'omit',
      signal: controller.signal,
    });
  } finally {
    window.clearTimeout(timer);
  }
}

function buildQueryString(params?: Record<string, string | number | boolean | undefined>): string {
  if (!params) return '';
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== '') {
      search.set(key, String(value));
    }
  });
  const encoded = search.toString();
  return encoded ? `?${encoded}` : '';
}

async function classifyHttpError(res: Response, resourceLabel: string): Promise<ApiErrorInfo> {
  let detailText = '';
  try {
    const body = (await res.json()) as { detail?: unknown };
    if (typeof body?.detail === 'string') {
      detailText = body.detail;
    } else if (Array.isArray(body?.detail) && body.detail.length > 0) {
      const first = body.detail[0] as { msg?: string; loc?: unknown[] };
      if (typeof first?.msg === 'string') {
        const field = Array.isArray(first.loc) ? String(first.loc[first.loc.length - 1] ?? '') : '';
        detailText = field ? `${field}: ${first.msg}` : first.msg;
      }
    }
  } catch {
    // Do not surface raw unparsed response bodies
  }

  if (res.status === 422) {
    return {
      status: 422,
      kind: 'validation',
      message: detailText
        ? `Invalid parameters for ${resourceLabel} (${detailText}).`
        : `Invalid request parameters for ${resourceLabel}. Please check input bounds.`,
    };
  }
  if (res.status === 404) {
    return {
      status: 404,
      kind: 'not_found',
      message: detailText || `${resourceLabel} record was not found.`,
    };
  }
  if (res.status === 503) {
    return {
      status: 503,
      kind: 'unavailable',
      message:
        detailText ||
        `${resourceLabel} is temporarily unavailable (database or required dataset offline).`,
    };
  }
  return {
    status: res.status,
    kind: 'error',
    message: `Backend returned HTTP ${res.status} for ${resourceLabel}.`,
  };
}

function classifyNetworkError(err: unknown, resourceLabel: string): ApiErrorInfo {
  const isAbort = err instanceof DOMException && err.name === 'AbortError';
  return {
    status: null,
    kind: 'network',
    message: isAbort
      ? `Request timed out while contacting ${API_BASE_URL} for ${resourceLabel}.`
      : `Backend API unreachable at ${API_BASE_URL} for ${resourceLabel}.`,
  };
}

export async function fetchHealth(): Promise<ApiResult<HealthResponse>> {
  try {
    const res = await fetchWithTimeout(
      API_ROUTES.health,
      { headers: { Accept: 'application/json' } },
      4500
    );
    if (!res.ok) {
      return { ok: false, error: await classifyHttpError(res, 'backend health') };
    }
    const data = (await res.json()) as HealthResponse;
    return { ok: true, data, status: res.status };
  } catch (err) {
    return { ok: false, error: classifyNetworkError(err, 'backend health') };
  }
}

export async function fetchZonesResult(
  params?: ZoneQueryParams
): Promise<ApiResult<GeoJSONFeatureCollection<ZoneFeature>>> {
  const qs = buildQueryString({
    limit: params?.limit ?? 100,
    offset: params?.offset,
    zone_type: params?.zone_type,
    include_synthetic: params?.include_synthetic,
  });
  try {
    const res = await fetchWithTimeout(`${API_ROUTES.zones}${qs}`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return { ok: false, error: await classifyHttpError(res, 'planning zones') };
    }
    const data = (await res.json()) as GeoJSONFeatureCollection<ZoneFeature>;
    return { ok: true, data, status: res.status };
  } catch (err) {
    return { ok: false, error: classifyNetworkError(err, 'planning zones') };
  }
}

export async function fetchZoneDetail(zoneCode: string): Promise<ApiResult<ZoneRead>> {
  try {
    const res = await fetchWithTimeout(
      `${API_ROUTES.zones}/${encodeURIComponent(zoneCode)}`,
      { headers: { Accept: 'application/json' } }
    );
    if (!res.ok) {
      return { ok: false, error: await classifyHttpError(res, `zone ${zoneCode}`) };
    }
    const data = (await res.json()) as ZoneRead;
    return { ok: true, data, status: res.status };
  } catch (err) {
    return { ok: false, error: classifyNetworkError(err, `zone ${zoneCode}`) };
  }
}

export async function fetchStationsResult(
  params?: StationQueryParams
): Promise<ApiResult<GeoJSONFeatureCollection<StationFeature>>> {
  const qs = buildQueryString({
    limit: params?.limit ?? 500,
    offset: params?.offset,
    bbox: params?.bbox,
    reported_status: params?.reported_status,
    operator: params?.operator,
    connector: params?.connector,
    min_power_kw: params?.min_power_kw,
    max_power_kw: params?.max_power_kw,
    qa_status: params?.qa_status,
    include_synthetic: params?.include_synthetic,
  });
  try {
    const res = await fetchWithTimeout(`${API_ROUTES.stations}${qs}`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return { ok: false, error: await classifyHttpError(res, 'charging stations') };
    }
    const data = (await res.json()) as GeoJSONFeatureCollection<StationFeature>;
    return { ok: true, data, status: res.status };
  } catch (err) {
    return { ok: false, error: classifyNetworkError(err, 'charging stations') };
  }
}

export async function fetchStationDetail(stationId: number): Promise<ApiResult<StationRead>> {
  try {
    const res = await fetchWithTimeout(`${API_ROUTES.stations}/${stationId}`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return { ok: false, error: await classifyHttpError(res, `station #${stationId}`) };
    }
    const data = (await res.json()) as StationRead;
    return { ok: true, data, status: res.status };
  } catch (err) {
    return { ok: false, error: classifyNetworkError(err, `station #${stationId}`) };
  }
}

export async function runOptimisationResult(
  payload: PuneOptimisationRequest
): Promise<ApiResult<MCLPResult>> {
  try {
    const res = await fetchWithTimeout(
      API_ROUTES.optimisationRun,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(payload),
      },
      10000
    );
    if (!res.ok) {
      return { ok: false, error: await classifyHttpError(res, 'MCLP optimisation') };
    }
    const data = (await res.json()) as MCLPResult;
    return { ok: true, data, status: res.status };
  } catch (err) {
    return { ok: false, error: classifyNetworkError(err, 'MCLP optimisation') };
  }
}

export async function exportOptimisationGeoJsonResult(
  payload: PuneOptimisationRequest
): Promise<ApiResult<RecommendedHubsCollection>> {
  try {
    const res = await fetchWithTimeout(
      API_ROUTES.exportOptimisationGeoJson,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/geo+json, application/json',
        },
        body: JSON.stringify(payload),
      },
      10000
    );
    if (!res.ok) {
      return { ok: false, error: await classifyHttpError(res, 'GeoJSON optimisation export') };
    }
    const data = (await res.json()) as RecommendedHubsCollection;
    return { ok: true, data, status: res.status };
  } catch (err) {
    return { ok: false, error: classifyNetworkError(err, 'GeoJSON optimisation export') };
  }
}

export async function downloadOptimisationCsvResult(
  payload: PuneOptimisationRequest
): Promise<ApiResult<{ filename: string; bytes: number }>> {
  try {
    const res = await fetchWithTimeout(
      API_ROUTES.exportOptimisationCsv,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/csv',
        },
        body: JSON.stringify(payload),
      },
      10000
    );
    if (!res.ok) {
      return { ok: false, error: await classifyHttpError(res, 'CSV optimisation export') };
    }
    const blob = await res.blob();
    const filename = 'pune-optimisation.csv';
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    return { ok: true, data: { filename, bytes: blob.size }, status: res.status };
  } catch (err) {
    return { ok: false, error: classifyNetworkError(err, 'CSV optimisation export') };
  }
}

// Backward-compatible nullable helpers
export async function fetchZonesGeoJson(): Promise<GeoJSONFeatureCollection<ZoneFeature> | null> {
  const result = await fetchZonesResult();
  return result.ok ? result.data : null;
}

export async function fetchStationsGeoJson(): Promise<GeoJSONFeatureCollection<StationFeature> | null> {
  const result = await fetchStationsResult({ limit: 500 });
  return result.ok ? result.data : null;
}

export async function runOptimisation(
  payload: PuneOptimisationRequest
): Promise<MCLPResult | null> {
  const result = await runOptimisationResult(payload);
  return result.ok ? result.data : null;
}

export async function fetchRecommendedHubsGeoJson(
  payload: PuneOptimisationRequest
): Promise<RecommendedHubsCollection | null> {
  const result = await exportOptimisationGeoJsonResult(payload);
  return result.ok ? result.data : null;
}

export async function downloadOptimisationCsv(
  payload: PuneOptimisationRequest
): Promise<boolean> {
  const result = await downloadOptimisationCsvResult(payload);
  return result.ok;
}

export async function fetchAnalyticsRunResult(
  runId: string
): Promise<ApiResult<StoredAnalyticsRunResponse>> {
  const trimmed = runId.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: {
        kind: 'validation',
        status: 422,
        message: 'A valid analytics run_id UUID is required.',
      },
    };
  }
  try {
    const res = await fetchWithTimeout(
      API_ROUTES.analyticsRun(trimmed),
      { headers: { Accept: 'application/json' } },
      8000
    );
    if (!res.ok) {
      return { ok: false, error: await classifyHttpError(res, 'Analytics run') };
    }
    const data = (await res.json()) as StoredAnalyticsRunResponse;
    return { ok: true, data, status: res.status };
  } catch (err) {
    return { ok: false, error: classifyNetworkError(err, 'Analytics run') };
  }
}

export async function fetchZoneMetricsResult(params: {
  runId: string;
  zoneCode?: string;
  limit?: number;
  offset?: number;
}): Promise<ApiResult<PaginatedZoneAnalyticsMetricsResponse>> {
  const trimmedRunId = params.runId.trim();
  if (!trimmedRunId) {
    return {
      ok: false,
      error: {
        kind: 'validation',
        status: 422,
        message: 'run_id is required to query persisted zone metrics.',
      },
    };
  }
  const qs = buildQueryString({
    run_id: trimmedRunId,
    zone_code: params.zoneCode?.trim() || undefined,
    limit: params.limit ?? 100,
    offset: params.offset ?? 0,
  });
  try {
    const res = await fetchWithTimeout(
      `${API_ROUTES.zoneMetrics}${qs}`,
      { headers: { Accept: 'application/json' } },
      8000
    );
    if (!res.ok) {
      return { ok: false, error: await classifyHttpError(res, 'Zone analytics metrics') };
    }
    const data = (await res.json()) as PaginatedZoneAnalyticsMetricsResponse;
    return { ok: true, data, status: res.status };
  } catch (err) {
    return { ok: false, error: classifyNetworkError(err, 'Zone analytics metrics') };
  }
}
