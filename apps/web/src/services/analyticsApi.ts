import {
  mockCreateAnalyticsRun,
  mockGetAnalyticsRun,
  mockGetZoneAnalyticsMetrics,
} from '../mocks/analyticsMocks';
import {
  AnalyticsMockPresetId,
  AnalyticsRunRequest,
  AnalyticsRunResponse,
  AnalyticsSourceMode,
  PaginatedZoneAnalyticsMetricsResponse,
  StoredAnalyticsRunResponse,
  ZoneAnalyticsMetrics,
  ZoneAnalyticsMetricsQueryParams,
} from '../types/analytics';
import { ApiErrorInfo, ApiResult } from '../types/api';
import { API_BASE_URL, API_ROUTES } from './api';

export interface AnalyticsApiOptions {
  sourceMode?: AnalyticsSourceMode;
  mockPreset?: AnalyticsMockPresetId;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 10000;

async function fetchAnalyticsWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      credentials: 'omit',
      signal: controller.signal,
    });
  } finally {
    globalThis.clearTimeout(timer);
  }
}

function buildAnalyticsQueryString(
  params: Record<string, string | number | boolean | undefined>
): string {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== '') {
      search.set(key, String(value));
    }
  });
  const encoded = search.toString();
  return encoded ? `?${encoded}` : '';
}

async function classifyAnalyticsHttpError(
  res: Response,
  resourceLabel: string,
  options?: { isPostRun?: boolean }
): Promise<ApiErrorInfo> {
  let detailText = '';
  try {
    const body = (await res.json()) as { detail?: unknown };
    if (typeof body?.detail === 'string') {
      detailText = body.detail;
    } else if (Array.isArray(body?.detail) && body.detail.length > 0) {
      const first = body.detail[0] as { msg?: string; loc?: unknown[] };
      if (typeof first?.msg === 'string') {
        const field = Array.isArray(first.loc)
          ? String(first.loc[first.loc.length - 1] ?? '')
          : '';
        detailText = field ? `${field}: ${first.msg}` : first.msg;
      }
    }
  } catch {
    // Never expose raw unparsed server error text
  }

  if (options?.isPostRun && (res.status === 404 || res.status === 405)) {
    return {
      status: res.status,
      kind: 'unavailable',
      message:
        'POST /api/v1/analytics/runs is not yet enabled on the backend engine. Load an existing persisted run_id via GET or switch explicitly to Isolated Contract Mock.',
    };
  }

  if (res.status === 422) {
    return {
      status: 422,
      kind: 'validation',
      message: detailText
        ? `Invalid parameters for ${resourceLabel} (${detailText}).`
        : `Invalid request parameters for ${resourceLabel}.`,
    };
  }
  if (res.status === 404) {
    return {
      status: 404,
      kind: 'not_found',
      message: detailText || `${resourceLabel} was not found.`,
    };
  }
  if (res.status === 503) {
    return {
      status: 503,
      kind: 'unavailable',
      message:
        detailText ||
        (options?.isPostRun
          ? 'Analytics engine, required configuration, or database is temporarily unavailable.'
          : `${resourceLabel} is temporarily unavailable (analytics persistence or database offline).`),
    };
  }
  return {
    status: res.status,
    kind: 'error',
    message: `Backend returned HTTP ${res.status} for ${resourceLabel}.`,
  };
}

function classifyAnalyticsNetworkError(err: unknown, resourceLabel: string): ApiErrorInfo {
  const isAbort =
    (typeof DOMException !== 'undefined' &&
      err instanceof DOMException &&
      err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError');
  return {
    status: null,
    kind: 'network',
    message: isAbort
      ? `Request timed out while contacting ${API_BASE_URL} for ${resourceLabel}.`
      : `Backend API unreachable at ${API_BASE_URL} for ${resourceLabel}.`,
  };
}

/**
 * POST /api/v1/analytics/runs
 *
 * Triggers a backend analytics run (or calls the isolated contract mock ONLY when
 * `options.sourceMode === 'mock'`). Never silently falls back to mock data on error.
 */
export async function createAnalyticsRunResult(
  payload: AnalyticsRunRequest = {},
  options?: AnalyticsApiOptions
): Promise<ApiResult<AnalyticsRunResponse>> {
  if (options?.sourceMode === 'mock') {
    return mockCreateAnalyticsRun(payload, options.mockPreset ?? 'mixed_pune_run');
  }

  const requestBody: AnalyticsRunRequest = {};
  if (payload.zone_codes !== undefined) {
    requestBody.zone_codes = payload.zone_codes;
  }
  if (payload.include_synthetic !== undefined) {
    requestBody.include_synthetic = payload.include_synthetic;
  }

  try {
    const res = await fetchAnalyticsWithTimeout(
      API_ROUTES.analyticsRuns,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(requestBody),
      },
      options?.timeoutMs ?? DEFAULT_TIMEOUT_MS
    );

    if (!res.ok) {
      return {
        ok: false,
        error: await classifyAnalyticsHttpError(res, 'analytics run creation', {
          isPostRun: true,
        }),
      };
    }

    const data = (await res.json()) as AnalyticsRunResponse;
    return { ok: true, data, status: res.status };
  } catch (err) {
    return {
      ok: false,
      error: classifyAnalyticsNetworkError(err, 'analytics run creation'),
    };
  }
}

/**
 * GET /api/v1/analytics/runs/{run_id}
 *
 * Retrieves a persisted analytics run snapshot without recalculating metrics.
 */
export async function fetchAnalyticsRunResult(
  runId: string,
  options?: AnalyticsApiOptions
): Promise<ApiResult<StoredAnalyticsRunResponse>> {
  const trimmed = runId.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: {
        status: 422,
        kind: 'validation',
        message: 'Invalid parameters for analytics run (run_id is required).',
      },
    };
  }

  if (options?.sourceMode === 'mock') {
    return mockGetAnalyticsRun(trimmed);
  }

  try {
    const res = await fetchAnalyticsWithTimeout(
      `${API_ROUTES.analyticsRuns}/${encodeURIComponent(trimmed)}`,
      { headers: { Accept: 'application/json' } },
      options?.timeoutMs ?? DEFAULT_TIMEOUT_MS
    );

    if (!res.ok) {
      return {
        ok: false,
        error: await classifyAnalyticsHttpError(res, `analytics run ${trimmed}`),
      };
    }

    const data = (await res.json()) as StoredAnalyticsRunResponse;
    return { ok: true, data, status: res.status };
  } catch (err) {
    return {
      ok: false,
      error: classifyAnalyticsNetworkError(err, `analytics run ${trimmed}`),
    };
  }
}

/**
 * GET /api/v1/zones/metrics?run_id=...
 *
 * Retrieves paginated stored zone analytics metrics for a specific persisted run_id.
 */
export async function fetchZoneAnalyticsMetricsResult(
  params: ZoneAnalyticsMetricsQueryParams,
  options?: AnalyticsApiOptions
): Promise<ApiResult<PaginatedZoneAnalyticsMetricsResponse>> {
  const trimmedRunId = params.run_id.trim();
  if (!trimmedRunId) {
    return {
      ok: false,
      error: {
        status: 422,
        kind: 'validation',
        message: 'Invalid parameters for zone analytics metrics (run_id is required).',
      },
    };
  }

  if (options?.sourceMode === 'mock') {
    return mockGetZoneAnalyticsMetrics({ ...params, run_id: trimmedRunId });
  }

  const qs = buildAnalyticsQueryString({
    run_id: trimmedRunId,
    zone_code: params.zone_code,
    limit: params.limit ?? 100,
    offset: params.offset ?? 0,
  });

  try {
    const res = await fetchAnalyticsWithTimeout(
      `${API_ROUTES.zoneMetrics}${qs}`,
      { headers: { Accept: 'application/json' } },
      options?.timeoutMs ?? DEFAULT_TIMEOUT_MS
    );

    if (!res.ok) {
      return {
        ok: false,
        error: await classifyAnalyticsHttpError(res, 'zone analytics metrics'),
      };
    }

    const data = (await res.json()) as PaginatedZoneAnalyticsMetricsResponse;
    return { ok: true, data, status: res.status };
  } catch (err) {
    return {
      ok: false,
      error: classifyAnalyticsNetworkError(err, 'zone analytics metrics'),
    };
  }
}

/**
 * Retrieves all paginated pages from `GET /api/v1/zones/metrics?run_id=...`
 * while preserving backend ordering, null values, and provenance verbatim.
 */
export async function fetchAllZoneAnalyticsMetricsResult(
  runId: string,
  options?: AnalyticsApiOptions & { zoneCode?: string; pageSize?: number }
): Promise<ApiResult<PaginatedZoneAnalyticsMetricsResponse>> {
  const pageSize = Math.min(500, Math.max(1, options?.pageSize ?? 100));
  const collected: ZoneAnalyticsMetrics[] = [];
  let offset = 0;
  let total = 0;
  let lastStatus = 200;
  const maxPages = 20;

  for (let page = 0; page < maxPages; page += 1) {
    const res = await fetchZoneAnalyticsMetricsResult(
      {
        run_id: runId,
        zone_code: options?.zoneCode,
        limit: pageSize,
        offset,
      },
      options
    );
    if (!res.ok) {
      return res;
    }

    lastStatus = res.status;
    total = res.data.pagination.total;
    collected.push(...res.data.zones);

    if (res.data.zones.length === 0 || collected.length >= total) {
      break;
    }
    offset += res.data.zones.length;
  }

  return {
    ok: true,
    status: lastStatus,
    data: {
      zones: collected,
      pagination: {
        limit: pageSize,
        offset: 0,
        returned: collected.length,
        total,
      },
    },
  };
}
