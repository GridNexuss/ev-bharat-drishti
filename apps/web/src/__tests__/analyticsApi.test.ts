import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ISOLATED_MOCK_RUN_IDS,
  PROVISIONAL_GAI_WEIGHTS,
  resetAnalyticsMockStore,
} from '../mocks/analyticsMocks';
import {
  createAnalyticsRunResult,
  fetchAllZoneAnalyticsMetricsResult,
  fetchAnalyticsRunResult,
  fetchZoneAnalyticsMetricsResult,
} from '../services/analyticsApi';
import { API_ROUTES } from '../services/api';
import {
  PaginatedZoneAnalyticsMetricsResponse,
  StoredAnalyticsRunResponse,
  ZoneAnalyticsMetrics,
} from '../types/analytics';

const SAMPLE_RUN_ID = '550e8400-e29b-41d4-a716-446655440000';

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Analytics API Service (live HTTP contract)', () => {
  const fetchSpy = vi.fn<typeof fetch>();

  beforeEach(() => {
    resetAnalyticsMockStore();
    vi.stubGlobal('fetch', fetchSpy);
    fetchSpy.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('POST /api/v1/analytics/runs sends payload and returns 201 AnalyticsRunResponse', async () => {
    fetchSpy.mockResolvedValueOnce(
      makeJsonResponse(
        {
          run_id: SAMPLE_RUN_ID,
          calculation_status: 'incomplete',
          model_version: 'engine-v1.0.0',
          zones: [],
        },
        201
      )
    );

    const res = await createAnalyticsRunResult({
      zone_codes: ['PNQ-PAZ-01'],
      include_synthetic: false,
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.status).toBe(201);
    expect(res.data.run_id).toBe(SAMPLE_RUN_ID);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe(API_ROUTES.analyticsRuns);
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('omit');
    expect(JSON.parse(String(init?.body))).toEqual({
      zone_codes: ['PNQ-PAZ-01'],
      include_synthetic: false,
    });
  });

  it('POST /api/v1/analytics/runs handles pending backend 405 without falling back to mocks', async () => {
    fetchSpy.mockResolvedValueOnce(makeJsonResponse({ detail: 'Method Not Allowed' }, 405));

    const res = await createAnalyticsRunResult({ include_synthetic: false });

    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.status).toBe(405);
    expect(res.error.kind).toBe('unavailable');
    expect(res.error.message).toContain('POST /api/v1/analytics/runs');
  });

  it('POST /api/v1/analytics/runs handles PR #56 HTTP 503, 422 policy conflict, and sanitized 500 without falling back to mocks', async () => {
    fetchSpy.mockResolvedValueOnce(
      makeJsonResponse({ detail: 'Analytics engine or required configuration is unavailable.' }, 503)
    );
    const engineUnavail = await createAnalyticsRunResult({ include_synthetic: false });
    expect(engineUnavail.ok).toBe(false);
    if (!engineUnavail.ok) {
      expect(engineUnavail.error.status).toBe(503);
      expect(engineUnavail.error.kind).toBe('unavailable');
      expect(engineUnavail.error.message).toBe(
        'Analytics engine or required configuration is unavailable.'
      );
    }

    fetchSpy.mockResolvedValueOnce(
      makeJsonResponse({ detail: 'Configured analytics inputs are unavailable or invalid.' }, 503)
    );
    const inputsUnavail = await createAnalyticsRunResult({ include_synthetic: false });
    expect(inputsUnavail.ok).toBe(false);
    if (!inputsUnavail.ok) {
      expect(inputsUnavail.error.status).toBe(503);
      expect(inputsUnavail.error.kind).toBe('unavailable');
      expect(inputsUnavail.error.message).toBe(
        'Configured analytics inputs are unavailable or invalid.'
      );
    }

    fetchSpy.mockResolvedValueOnce(new Response('', { status: 503 }));
    const emptyUnavail = await createAnalyticsRunResult({ include_synthetic: false });
    expect(emptyUnavail.ok).toBe(false);
    if (!emptyUnavail.ok) {
      expect(emptyUnavail.error.status).toBe(503);
      expect(emptyUnavail.error.kind).toBe('unavailable');
      expect(emptyUnavail.error.message).toContain('Analytics engine');
    }

    fetchSpy.mockResolvedValueOnce(
      makeJsonResponse({ detail: 'Request conflicts with the resolved analytics policy.' }, 422)
    );
    const policyConflict = await createAnalyticsRunResult({ include_synthetic: true });
    expect(policyConflict.ok).toBe(false);
    if (!policyConflict.ok) {
      expect(policyConflict.error.status).toBe(422);
      expect(policyConflict.error.kind).toBe('validation');
      expect(policyConflict.error.message).toContain(
        'Request conflicts with the resolved analytics policy.'
      );
    }

    fetchSpy.mockResolvedValueOnce(new Response('internal-stacktrace-secret', { status: 500 }));
    const serverErr = await createAnalyticsRunResult({ include_synthetic: false });
    expect(serverErr.ok).toBe(false);
    if (!serverErr.ok) {
      expect(serverErr.error.status).toBe(500);
      expect(serverErr.error.kind).toBe('error');
      expect(serverErr.error.message).not.toContain('internal-stacktrace-secret');
    }
  });

  it('GET /api/v1/analytics/runs/{run_id} preserves stored nulls and provenance verbatim', async () => {
    const stored: StoredAnalyticsRunResponse = {
      run_id: SAMPLE_RUN_ID,
      calculation_status: 'unavailable',
      model_version: 'persisted-v1',
      request_snapshot: { zone_codes: ['PNQ-PAZ-01'], include_synthetic: null },
      scenario_snapshot: { budget_inr: null },
      provenance_snapshot: { source: 'postgis_snapshot' },
      created_at: '2026-12-10T00:00:00Z',
      completed_at: '2026-12-10T00:00:01Z',
      zones: [
        {
          zone_code: 'PNQ-PAZ-01',
          data_status: 'unknown',
          demand_kwh_day: null,
          supply_kwh_day: null,
          deficit_kwh_day: null,
          ev_count: null,
          charger_count: null,
          ev_to_charger_ratio: null,
          traffic_throughput: null,
          traffic_metric: null,
          traffic_source: null,
          grid_risk: null,
          grid_risk_metric: null,
          grid_risk_source: null,
          gai_components: {
            energy_deficit_score: null,
            ev_to_charger_ratio_score: null,
            traffic_throughput_score: null,
            grid_risk_score: null,
            weights: { ...PROVISIONAL_GAI_WEIGHTS },
          },
          gai_score: null,
          missing_components: [
            'energy_deficit',
            'ev_to_charger_ratio',
            'traffic_throughput',
            'grid_risk',
          ],
          calculation_status: 'unavailable',
          model_version: 'persisted-v1',
          source_ids: null,
          source_names: null,
          is_synthetic: null,
          qa_flags: null,
        },
      ],
    };

    fetchSpy.mockResolvedValueOnce(makeJsonResponse(stored, 200));

    const res = await fetchAnalyticsRunResult(SAMPLE_RUN_ID);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.zones[0].demand_kwh_day).toBeNull();
    expect(res.data.zones[0].source_ids).toBeNull();
    expect(res.data.zones[0].is_synthetic).toBeNull();
    expect(res.data.request_snapshot.include_synthetic).toBeNull();
  });

  it('GET /api/v1/analytics/runs/{run_id} classifies 404, 422, 503, and sanitized 500 errors', async () => {
    fetchSpy.mockResolvedValueOnce(makeJsonResponse({ detail: 'Analytics run not found' }, 404));
    const notFound = await fetchAnalyticsRunResult(SAMPLE_RUN_ID);
    expect(notFound.ok).toBe(false);
    if (!notFound.ok) {
      expect(notFound.error.status).toBe(404);
      expect(notFound.error.kind).toBe('not_found');
    }

    fetchSpy.mockResolvedValueOnce(
      makeJsonResponse({ detail: [{ loc: ['path', 'run_id'], msg: 'Input should be a valid UUID' }] }, 422)
    );
    const invalid = await fetchAnalyticsRunResult('not-a-uuid');
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.error.status).toBe(422);
      expect(invalid.error.kind).toBe('validation');
      expect(invalid.error.message).toContain('run_id');
    }

    fetchSpy.mockResolvedValueOnce(
      makeJsonResponse({ detail: 'Database temporarily unavailable' }, 503)
    );
    const unavail = await fetchAnalyticsRunResult(SAMPLE_RUN_ID);
    expect(unavail.ok).toBe(false);
    if (!unavail.ok) {
      expect(unavail.error.status).toBe(503);
      expect(unavail.error.kind).toBe('unavailable');
      expect(unavail.error.message).toBe('Database temporarily unavailable');
    }

    fetchSpy.mockResolvedValueOnce(new Response('secret-db-dsn-text', { status: 500 }));
    const serverErr = await fetchAnalyticsRunResult(SAMPLE_RUN_ID);
    expect(serverErr.ok).toBe(false);
    if (!serverErr.ok) {
      expect(serverErr.error.status).toBe(500);
      expect(serverErr.error.message).not.toContain('secret-db-dsn-text');
    }
  });

  it('GET /api/v1/zones/metrics supports run_id, zone_code, pagination, and multi-page aggregation', async () => {
    const page1: PaginatedZoneAnalyticsMetricsResponse = {
      zones: [
        {
          zone_code: 'PNQ-PAZ-01',
          data_status: 'provisional',
          demand_kwh_day: 12000,
          supply_kwh_day: 4000,
          deficit_kwh_day: 8000,
          ev_count: 9000,
          charger_count: 0,
          ev_to_charger_ratio: null,
          traffic_throughput: null,
          traffic_metric: null,
          traffic_source: null,
          grid_risk: null,
          grid_risk_metric: null,
          grid_risk_source: null,
          gai_components: {
            energy_deficit_score: 0.8,
            ev_to_charger_ratio_score: null,
            traffic_throughput_score: null,
            grid_risk_score: null,
            weights: { ...PROVISIONAL_GAI_WEIGHTS },
          },
          gai_score: null,
          missing_components: ['ev_to_charger_ratio', 'traffic_throughput', 'grid_risk'],
          calculation_status: 'incomplete',
          model_version: 'persisted-v1',
          source_ids: ['SRC-OSM-01'],
          source_names: ['OpenStreetMap'],
          is_synthetic: false,
          qa_flags: ['zero_chargers_ratio_null'],
        },
      ],
      pagination: { limit: 1, offset: 0, returned: 1, total: 2 },
    };

    const page2: PaginatedZoneAnalyticsMetricsResponse = {
      zones: [
        {
          ...page1.zones[0],
          zone_code: 'PNQ-PAZ-02',
        },
      ],
      pagination: { limit: 1, offset: 1, returned: 1, total: 2 },
    };

    fetchSpy
      .mockResolvedValueOnce(makeJsonResponse(page1, 200))
      .mockResolvedValueOnce(makeJsonResponse(page2, 200));

    const allRes = await fetchAllZoneAnalyticsMetricsResult(SAMPLE_RUN_ID, { pageSize: 1 });
    expect(allRes.ok).toBe(true);
    if (!allRes.ok) return;
    expect(allRes.data.zones.map((z) => z.zone_code)).toEqual(['PNQ-PAZ-01', 'PNQ-PAZ-02']);
    expect(allRes.data.pagination.total).toBe(2);
    expect(allRes.data.pagination.returned).toBe(2);
    expect(String(fetchSpy.mock.calls[0][0])).toContain(
      `/api/v1/zones/metrics?run_id=${SAMPLE_RUN_ID}&limit=1&offset=0`
    );
    expect(String(fetchSpy.mock.calls[1][0])).toContain(
      `/api/v1/zones/metrics?run_id=${SAMPLE_RUN_ID}&limit=1&offset=1`
    );
  });
});

describe('Isolated Analytics Contract Mocks (schema & invariant verification)', () => {
  beforeEach(() => {
    resetAnalyticsMockStore();
  });

  function assertZoneContractInvariants(zone: ZoneAnalyticsMetrics) {
    // Provisional weights retained
    expect(zone.gai_components.weights).toEqual(PROVISIONAL_GAI_WEIGHTS);

    // Zero charger requires null ratio
    if (zone.charger_count === 0) {
      expect(zone.ev_to_charger_ratio).toBeNull();
    }

    // Source-specific traffic and grid risk metadata required whenever measurement present
    if (zone.traffic_throughput !== null) {
      expect(zone.traffic_metric?.trim().length).toBeGreaterThan(0);
      expect(zone.traffic_source?.trim().length).toBeGreaterThan(0);
    }
    if (zone.grid_risk !== null) {
      expect(zone.grid_risk_metric?.trim().length).toBeGreaterThan(0);
      expect(zone.grid_risk_source?.trim().length).toBeGreaterThan(0);
    }

    // missing_components matches null component scores exactly
    const nullComponents = (
      [
        ['energy_deficit', zone.gai_components.energy_deficit_score],
        ['ev_to_charger_ratio', zone.gai_components.ev_to_charger_ratio_score],
        ['traffic_throughput', zone.gai_components.traffic_throughput_score],
        ['grid_risk', zone.gai_components.grid_risk_score],
      ] as const
    )
      .filter(([, score]) => score === null)
      .map(([name]) => name)
      .sort();

    expect([...zone.missing_components].sort()).toEqual(nullComponents);

    if (zone.calculation_status === 'complete') {
      expect(nullComponents).toHaveLength(0);
      expect(zone.gai_score).not.toBeNull();
      expect(zone.gai_score).toBeGreaterThanOrEqual(0);
      expect(zone.gai_score).toBeLessThanOrEqual(100);
    } else if (zone.calculation_status === 'incomplete') {
      expect(nullComponents.length).toBeGreaterThan(0);
      expect(nullComponents.length).toBeLessThan(4);
      expect(zone.gai_score).toBeNull();
    } else {
      expect(nullComponents).toHaveLength(4);
      expect(zone.gai_score).toBeNull();
    }
  }

  it('all seeded mock runs satisfy Pydantic analytics schema invariants', async () => {
    for (const runId of Object.values(ISOLATED_MOCK_RUN_IDS)) {
      const runRes = await fetchAnalyticsRunResult(runId, { sourceMode: 'mock' });
      expect(runRes.ok).toBe(true);
      if (!runRes.ok) continue;

      expect(runRes.data.provenance_snapshot?.is_mock_fixture).toBe(true);
      for (const zone of runRes.data.zones) {
        assertZoneContractInvariants(zone);
      }

      const metricsRes = await fetchZoneAnalyticsMetricsResult(
        { run_id: runId, limit: 100, offset: 0 },
        { sourceMode: 'mock' }
      );
      expect(metricsRes.ok).toBe(true);
      if (!metricsRes.ok) continue;
      expect(metricsRes.data.pagination.returned).toBe(metricsRes.data.zones.length);
      expect(metricsRes.data.pagination.total).toBe(runRes.data.zones.length);
    }
  });

  it('POST mock run persists immutable snapshot, validates filters, and respects include_synthetic=false without dropping zones', async () => {
    const invalidRes = await createAnalyticsRunResult(
      { zone_codes: ['UNKNOWN-ZONE'] },
      { sourceMode: 'mock' }
    );
    expect(invalidRes.ok).toBe(false);
    if (!invalidRes.ok) expect(invalidRes.error.status).toBe(422);

    const createdRes = await createAnalyticsRunResult(
      { zone_codes: ['PNQ-PAZ-01', 'PNQ-PAZ-07', 'PNQ-PAZ-08'], include_synthetic: false },
      { sourceMode: 'mock', mockPreset: 'mixed_pune_run' }
    );
    expect(createdRes.ok).toBe(true);
    if (!createdRes.ok) return;

    expect(createdRes.status).toBe(201);
    expect(createdRes.data.zones.map((z) => z.zone_code)).toEqual([
      'PNQ-PAZ-01',
      'PNQ-PAZ-07',
      'PNQ-PAZ-08',
    ]);

    // PNQ-PAZ-07 had synthetic inputs, so include_synthetic=false marks it unavailable rather than dropping it
    const synthZone = createdRes.data.zones.find((z) => z.zone_code === 'PNQ-PAZ-07');
    expect(synthZone?.calculation_status).toBe('unavailable');
    expect(synthZone?.demand_kwh_day).toBeNull();
    expect(synthZone?.is_synthetic).toBe(false);

    // PNQ-PAZ-08 preserves zero-charger null ratio
    const zeroChargerZone = createdRes.data.zones.find((z) => z.zone_code === 'PNQ-PAZ-08');
    expect(zeroChargerZone?.charger_count).toBe(0);
    expect(zeroChargerZone?.ev_to_charger_ratio).toBeNull();

    // Persisted snapshot is retrievable by run_id and paginated metrics
    const storedRes = await fetchAnalyticsRunResult(createdRes.data.run_id, { sourceMode: 'mock' });
    expect(storedRes.ok).toBe(true);

    const pageRes = await fetchZoneAnalyticsMetricsResult(
      { run_id: createdRes.data.run_id, zone_code: 'PNQ-PAZ-08', limit: 10, offset: 0 },
      { sourceMode: 'mock' }
    );
    expect(pageRes.ok).toBe(true);
    if (!pageRes.ok) return;
    expect(pageRes.data.zones).toHaveLength(1);
    expect(pageRes.data.zones[0].zone_code).toBe('PNQ-PAZ-08');
    expect(pageRes.data.pagination.total).toBe(1);
  });
});
