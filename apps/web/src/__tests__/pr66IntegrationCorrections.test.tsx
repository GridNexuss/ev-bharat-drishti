import React from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DemandView } from '../components/DemandView';
import { GaiView } from '../components/GaiView';
import { MapsView } from '../components/MapsView';
import { OverviewView } from '../components/OverviewView';
import { ReportsView } from '../components/ReportsView';
import { SitesView } from '../components/SitesView';
import { getGapTier } from '../data/puneData';
import { AnalyticsRunState } from '../hooks/useAnalyticsRun';
import {
  BackendDataState,
  DEFAULT_OPTIMISATION_SCENARIO,
  useBackendData,
  validateOptimisationResponse,
} from '../hooks/useBackendData';
import {
  ISOLATED_MOCK_RUN_IDS,
  mockGetAnalyticsRun,
  mockGetZoneAnalyticsMetrics,
  resetAnalyticsMockStore,
} from '../mocks/analyticsMocks';
import {
  GeoJSONFeatureCollection,
  MCLPResult,
  StoredAnalyticsRunResponse,
  ZoneAnalyticsMetrics,
  ZoneFeature,
} from '../types/api';
import {
  GAI_CLASSIFICATION_THRESHOLDS,
  classifyGaiTier,
  evaluateAnalyticsRunProvenance,
  getEffectiveDisplayMode,
  getPersistedGaiTier,
  isHighGapGaiScore,
} from '../utils/analyticsDisplay';

// Mock maplibre-gl so MapsView can render and test all UI/metrics/provenance logic in jsdom
vi.mock('maplibre-gl', () => {
  class MockMap {
    on = vi.fn();
    remove = vi.fn();
    getContainer = vi.fn(() => document.createElement('div'));
    getCanvas = vi.fn(() => ({ style: {} }));
    getSource = vi.fn(() => undefined);
    addSource = vi.fn();
    getLayer = vi.fn(() => undefined);
    addLayer = vi.fn();
    setLayoutProperty = vi.fn();
    flyTo = vi.fn();
    easeTo = vi.fn();
    getZoom = vi.fn(() => 10);
  }
  class MockMarker {
    setLngLat = vi.fn(() => this);
    setPopup = vi.fn(() => this);
    addTo = vi.fn(() => this);
    remove = vi.fn();
  }
  class MockPopup {
    setLngLat = vi.fn(() => this);
    setDOMContent = vi.fn(() => this);
    addTo = vi.fn(() => this);
    remove = vi.fn();
  }
  return {
    setWorkerUrl: vi.fn(),
    Map: MockMap,
    Marker: MockMarker,
    Popup: MockPopup,
  };
});

const LIVE_REAL_RUN_ID = '22222222-2222-4222-8222-222222222201';
const LIVE_SYNTHETIC_RUN_ID = '22222222-2222-4222-8222-222222222202';
const LIVE_INCOMPLETE_RUN_ID = '22222222-2222-4222-8222-222222222203';

function makeZonesGeoJson(): GeoJSONFeatureCollection<ZoneFeature> {
  return {
    type: 'FeatureCollection',
    pagination: { limit: 100, offset: 0, returned: 3, total: 3 },
    features: [
      {
        type: 'Feature',
        id: 'PNQ-PAZ-01',
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [73.71, 18.57],
              [73.76, 18.57],
              [73.76, 18.61],
              [73.71, 18.61],
              [73.71, 18.57],
            ],
          ],
        },
        properties: {
          zone_code: 'PNQ-PAZ-01',
          zone_name: 'Hinjewadi IT Corridor',
          zone_type: 'pilot_analysis_zone',
          source_id: 'SRC-ZONES',
          source_name: 'Canonical Pune Zones',
          is_synthetic: false,
          properties: { area_km2: 28.4, population: 420000 },
        },
      },
      {
        type: 'Feature',
        id: 'PNQ-PAZ-02',
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [73.76, 18.57],
              [73.81, 18.57],
              [73.81, 18.61],
              [73.76, 18.61],
              [73.76, 18.57],
            ],
          ],
        },
        properties: {
          zone_code: 'PNQ-PAZ-02',
          zone_name: 'Wakad - Baner - Balewadi',
          zone_type: 'pilot_analysis_zone',
          source_id: 'SRC-ZONES',
          source_name: 'Canonical Pune Zones',
          is_synthetic: false,
          properties: {},
        },
      },
      {
        type: 'Feature',
        id: 'PNQ-PAZ-08',
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [73.84, 18.45],
              [73.89, 18.45],
              [73.89, 18.49],
              [73.84, 18.49],
              [73.84, 18.45],
            ],
          ],
        },
        properties: {
          zone_code: 'PNQ-PAZ-08',
          zone_name: 'Swargate - Katraj South Corridor',
          zone_type: 'pilot_analysis_zone',
          source_id: 'SRC-ZONES',
          source_name: 'Canonical Pune Zones',
          is_synthetic: false,
          properties: {},
        },
      },
    ],
  };
}

function makeZoneMetric(
  overrides: Partial<ZoneAnalyticsMetrics> & { zone_code: string }
): ZoneAnalyticsMetrics {
  return {
    data_status: 'provisional',
    demand_kwh_day: 12400,
    supply_kwh_day: 4200,
    deficit_kwh_day: 8200,
    ev_count: 6850,
    charger_count: 14,
    ev_to_charger_ratio: 489.29,
    traffic_throughput: 18500,
    traffic_metric: 'avg_daily_pcu',
    traffic_source: 'Pune Corridor Survey',
    grid_risk: 0.42,
    grid_risk_metric: 'feeder_utilization',
    grid_risk_source: 'MSEDCL Provisional',
    gai_components: {
      energy_deficit_score: 0.85,
      ev_to_charger_ratio_score: 0.72,
      traffic_throughput_score: 0.65,
      grid_risk_score: 0.42,
      weights: {
        energy_deficit: 0.35,
        ev_to_charger_ratio: 0.25,
        traffic_throughput: 0.25,
        grid_risk: 0.15,
      },
    },
    gai_score: 76.4,
    missing_components: [],
    calculation_status: 'complete',
    model_version: 'engine-v1.0.0',
    source_ids: ['SRC-REAL-01'],
    source_names: ['Real Pune Telemetry'],
    is_synthetic: false,
    qa_flags: [],
    ...overrides,
  };
}

function makeStoredRun(params: {
  runId: string;
  calculationStatus: 'complete' | 'incomplete' | 'unavailable';
  includeSynthetic: boolean;
  zones: ZoneAnalyticsMetrics[];
}): StoredAnalyticsRunResponse {
  return {
    run_id: params.runId,
    calculation_status: params.calculationStatus,
    model_version: 'engine-v1.0.0',
    zones: params.zones,
    request_snapshot: {
      zone_codes: null,
      include_synthetic: params.includeSynthetic,
    },
    scenario_snapshot: {
      effective_provenance: {
        include_synthetic_inputs: params.includeSynthetic,
        gai: { model_version: 'gai-v1.0.0' },
      },
      requested: {
        include_synthetic: params.includeSynthetic,
      },
    },
    provenance_snapshot: {
      orchestration: {
        effective_include_synthetic_inputs: params.includeSynthetic,
      },
    },
    created_at: '2026-12-12T08:00:00Z',
    completed_at: '2026-12-12T08:00:02Z',
  };
}

function makePr65OptimisationResponse(params: {
  runId: string;
  inputMode: 'real_data' | 'illustrative_demo';
  syntheticCandidates?: boolean;
}): MCLPResult {
  const isSynth = params.syntheticCandidates ?? params.inputMode === 'illustrative_demo';
  return {
    solver_status: 'optimal',
    budget_inr: 25000000,
    total_cost_inr: 15000000,
    remaining_budget_inr: 10000000,
    coverage_percentage: 72.5,
    covered_zone_ids: ['PNQ-PAZ-01', 'PNQ-PAZ-02'],
    selected_candidates: [
      {
        candidate_id: isSynth ? 'SYN-HUB-01' : 'REAL-HUB-01',
        candidate_name: isSynth ? 'Synthetic Hub Alpha' : 'Verified Hinjewadi Fast Hub',
        zone_id: 'PNQ-PAZ-01',
        site_type: 'fast_hub',
        latitude: 18.591,
        longitude: 73.738,
        capex_inr: 7500000,
        capacity_kw: 240,
        charger_count: 6,
        data_status: isSynth ? 'synthetic_demo' : 'observed',
        cost_basis: 'assumption_pm_edrive_fast_hub_benchmark',
        grid_feasibility: isSynth ? 'unknown' : 'verified',
      },
    ],
    routing_method: 'haversine_circuity_estimate',
    max_travel_minutes: 15,
    avg_speed_kmph: 25,
    analytics_run_id: params.runId,
    analytics_engine_model_version: 'engine-v1.0.0',
    gai_model_version: 'gai-v1.0.0',
    input_mode: params.inputMode,
    candidate_dataset_version: 'v1.0.0',
    candidate_dataset_data_status: isSynth ? 'synthetic_demo' : 'observed',
    candidate_dataset_is_synthetic: isSynth,
    candidate_pilot_geography: 'Pune District',
    candidate_crs: 'EPSG:4326',
    geography_source_ids: ['SRC-ZONES'],
    geography_source_names: ['Canonical Pune Zones'],
    geography_data_status: isSynth ? 'synthetic_pilot_boundary' : 'verified',
    geography_is_synthetic: isSynth,
  };
}

function makeBackendData(options?: {
  demoMode?: boolean;
  sourceMode?: 'live' | 'mock';
  run?: StoredAnalyticsRunResponse | null;
  zones?: ZoneAnalyticsMetrics[];
  activeOptimisation?: MCLPResult | null;
  optEligible?: boolean;
  optReasonCode?: BackendDataState['optimisationGate']['reasonCode'];
  optGateMessage?: string | null;
}): BackendDataState {
  const demoMode = options?.demoMode ?? false;
  const sourceMode = options?.sourceMode ?? 'live';
  const run = options?.run ?? null;
  const zoneMetrics = options?.zones ?? run?.zones ?? [];
  const zoneMetricsByCode = Object.fromEntries(zoneMetrics.map((z) => [z.zone_code, z]));
  const rankedCompleteZones = zoneMetrics
    .filter((z) => z.calculation_status === 'complete' && z.gai_score !== null)
    .sort((a, b) => (b.gai_score as number) - (a.gai_score as number));
  const unrankedZones = zoneMetrics.filter(
    (z) => z.calculation_status !== 'complete' || z.gai_score === null
  );

  const analytics: AnalyticsRunState = {
    sourceMode,
    mockPreset: 'mixed_pune_run',
    activeRunId: run?.run_id ?? null,
    activeRun: run,
    zoneMetrics,
    zoneMetricsByCode,
    zoneMetricsPagination: run
      ? { limit: 100, offset: 0, returned: zoneMetrics.length, total: zoneMetrics.length }
      : null,
    rankedCompleteZones,
    unrankedZones,
    statusCounts: {
      total: zoneMetrics.length,
      complete: zoneMetrics.filter((z) => z.calculation_status === 'complete').length,
      incomplete: zoneMetrics.filter((z) => z.calculation_status === 'incomplete').length,
      unavailable: zoneMetrics.filter((z) => z.calculation_status === 'unavailable').length,
      syntheticCount: zoneMetrics.filter(
        (z) => z.is_synthetic === true || z.data_status === 'synthetic'
      ).length,
    },
    calculationStatus: run?.calculation_status ?? null,
    status: run ? 'ready' : 'idle',
    loading: false,
    creatingRun: false,
    error: null,
    successNotice: null,
    dismissSuccessNotice: vi.fn(),
    includeSynthetic: run?.request_snapshot.include_synthetic ?? false,
    loadRun: vi.fn().mockResolvedValue(true),
    createAndLoadRun: vi.fn().mockResolvedValue(null),
    setSourceMode: vi.fn(),
    setMockPreset: vi.fn(),
    setIncludeSynthetic: vi.fn(),
    clearRun: vi.fn(),
    refreshRun: vi.fn(),
  };

  const analyticsProvenance = evaluateAnalyticsRunProvenance(run, zoneMetrics, sourceMode);
  const displayMode = getEffectiveDisplayMode({
    demoMode,
    analyticsSourceMode: sourceMode,
    isSyntheticRun: analyticsProvenance.isSyntheticRun,
  });

  const optEligible = options?.optEligible ?? false;
  const scenarioRequest = demoMode
    ? { budget_inr: 25000000, max_travel_minutes: 15, avg_speed_kmph: 25, include_synthetic: true }
    : {
        budget_inr: 25000000,
        max_travel_minutes: 15,
        avg_speed_kmph: 25,
        include_synthetic: analyticsProvenance.isSyntheticRun,
        ...(sourceMode === 'live' && run ? { analytics_run_id: run.run_id } : {}),
      };

  return {
    loading: false,
    lastSyncedAt: '12:00:00',
    health: { status: 'healthy', database: 'connected', service: 'ev-bharat-api' },
    healthError: null,
    zones: makeZonesGeoJson(),
    zonesError: null,
    stations: {
      type: 'FeatureCollection',
      features: [],
      pagination: { limit: 500, offset: 0, returned: 0, total: 0 },
    },
    stationsError: null,
    scenario: DEFAULT_OPTIMISATION_SCENARIO,
    scenarioRequest,
    currentScenarioKey: `${scenarioRequest.budget_inr}|15|25|${scenarioRequest.analytics_run_id ?? 'none'}|${scenarioRequest.include_synthetic ? 'synthetic' : 'real'}|${demoMode ? 'demo' : 'live_ui'}|${sourceMode}`,
    updateScenario: vi.fn(),
    resetScenario: vi.fn(),
    activeOptimisation: optEligible ? options?.activeOptimisation ?? null : null,
    optimisationScenarioKey: optEligible && options?.activeOptimisation ? 'fresh' : null,
    defaultOptimisation: optEligible ? options?.activeOptimisation ?? null : null,
    optimisationLoading: false,
    optimisationError: null,
    optimisationGate: {
      eligible: optEligible,
      reasonCode: options?.optReasonCode ?? (optEligible ? 'eligible' : 'no_active_run'),
      message:
        options?.optGateMessage ??
        (optEligible
          ? null
          : 'MCLP recommendations require a compatible active analytics run. Run Analytics or load a complete persisted run_id above.'),
    },
    optimisationExportSupport: demoMode
      ? { supported: true, reason: null }
      : {
          supported: false,
          reason:
            'Backend CSV/GeoJSON optimisation exports are disabled until backend analytics export integration is available.',
        },
    rerunOptimisation: vi.fn(),
    isApiReachable: true,
    isDbConnected: true,
    stationSummary: {
      total: 39,
      returnedCount: 39,
      nonSyntheticCount: 38,
      actualCount: 38,
      osmCount: 38,
      syntheticCount: 1,
      unknownPowerCount: 38,
      unknownStatusCount: 38,
      needsReviewCount: 0,
      publicAccessCount: 16,
    },
    analytics,
    analyticsProvenance,
    displayMode,
    analyticsRunId: run?.run_id ?? null,
    setAnalyticsRunId: vi.fn(),
    analyticsRun: run,
    zoneMetricsByCode,
    analyticsLoading: false,
    analyticsError: null,
    refresh: vi.fn(),
  };
}

describe('PR #66 Integration Corrections — Regression Suite', () => {
  beforeEach(() => {
    resetAnalyticsMockStore();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('1 & 2 & 4: gates MCLP when no run is active, propagates analytics_run_id & include_synthetic for compatible runs, and clears stale results on run/mode change', async () => {
    const completeRealZones = [
      makeZoneMetric({ zone_code: 'PNQ-PAZ-01', gai_score: 76.4, is_synthetic: false }),
      makeZoneMetric({ zone_code: 'PNQ-PAZ-02', gai_score: 65.0, is_synthetic: false }),
    ];
    const completeRealRun = makeStoredRun({
      runId: LIVE_REAL_RUN_ID,
      calculationStatus: 'complete',
      includeSynthetic: false,
      zones: completeRealZones,
    });
    const completeSyntheticZones = [
      makeZoneMetric({
        zone_code: 'PNQ-PAZ-01',
        gai_score: 82.1,
        is_synthetic: true,
        data_status: 'synthetic',
      }),
    ];
    const completeSyntheticRun = makeStoredRun({
      runId: LIVE_SYNTHETIC_RUN_ID,
      calculationStatus: 'complete',
      includeSynthetic: true,
      zones: completeSyntheticZones,
    });
    const incompleteRun = makeStoredRun({
      runId: LIVE_INCOMPLETE_RUN_ID,
      calculationStatus: 'incomplete',
      includeSynthetic: false,
      zones: [
        makeZoneMetric({
          zone_code: 'PNQ-PAZ-01',
          calculation_status: 'incomplete',
          gai_score: null,
          missing_components: ['grid_risk'],
        }),
      ],
    });

    const optimisationCalls: Record<string, unknown>[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/health')) {
        return new Response(
          JSON.stringify({ status: 'healthy', database: 'connected', service: 'api' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/zones/metrics')) {
        const parsed = new URL(url);
        const runId = parsed.searchParams.get('run_id');
        const zones =
          runId === LIVE_REAL_RUN_ID
            ? completeRealZones
            : runId === LIVE_SYNTHETIC_RUN_ID
            ? completeSyntheticZones
            : incompleteRun.zones;
        return new Response(
          JSON.stringify({
            zones,
            pagination: { limit: 100, offset: 0, returned: zones.length, total: zones.length },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/zones')) {
        return new Response(JSON.stringify(makeZonesGeoJson()), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/stations')) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [],
            pagination: { limit: 500, offset: 0, returned: 0, total: 0 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes(`/api/v1/analytics/runs/${LIVE_REAL_RUN_ID}`)) {
        return new Response(JSON.stringify(completeRealRun), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes(`/api/v1/analytics/runs/${LIVE_SYNTHETIC_RUN_ID}`)) {
        return new Response(JSON.stringify(completeSyntheticRun), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes(`/api/v1/analytics/runs/${LIVE_INCOMPLETE_RUN_ID}`)) {
        return new Response(JSON.stringify(incompleteRun), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/optimisation/run')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        optimisationCalls.push(body);
        const runId = String(body.analytics_run_id ?? '');
        const inputMode = body.include_synthetic ? 'illustrative_demo' : 'real_data';
        return new Response(
          JSON.stringify(makePr65OptimisationResponse({ runId, inputMode })),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ detail: 'Not found' }), { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const { result, rerender } = renderHook(
      ({ demoMode }: { demoMode: boolean }) => useBackendData({ demoMode }),
      { initialProps: { demoMode: false } }
    );

    await waitFor(() => expect(result.current.loading).toBe(false));

    // Item 1: No active analytics run -> MCLP gated, zero optimisation calls, no synthetic hubs
    expect(result.current.optimisationGate.eligible).toBe(false);
    expect(result.current.optimisationGate.reasonCode).toBe('no_active_run');
    expect(result.current.activeOptimisation).toBeNull();
    expect(optimisationCalls).toHaveLength(0);

    // Loading an INCOMPLETE run keeps MCLP gated
    await act(async () => {
      await result.current.analytics.loadRun(LIVE_INCOMPLETE_RUN_ID);
    });
    expect(result.current.optimisationGate.eligible).toBe(false);
    expect(result.current.optimisationGate.reasonCode).toBe('run_not_complete');
    expect(result.current.activeOptimisation).toBeNull();
    expect(optimisationCalls).toHaveLength(0);

    // Item 2: Loading a COMPLETE non-synthetic run triggers PR #65 request with analytics_run_id & include_synthetic=false
    await act(async () => {
      await result.current.analytics.loadRun(LIVE_REAL_RUN_ID);
    });
    await waitFor(() => expect(result.current.activeOptimisation).not.toBeNull());
    expect(optimisationCalls).toHaveLength(1);
    expect(optimisationCalls[0]).toMatchObject({
      budget_inr: 25000000,
      max_travel_minutes: 15,
      avg_speed_kmph: 25,
      analytics_run_id: LIVE_REAL_RUN_ID,
      include_synthetic: false,
    });
    expect(result.current.displayMode.id).toBe('real_data');
    expect(result.current.activeOptimisation?.analytics_run_id).toBe(LIVE_REAL_RUN_ID);

    // Item 4: Clearing the active run IMMEDIATELY clears stale optimisation results
    act(() => {
      result.current.analytics.clearRun();
    });
    expect(result.current.activeOptimisation).toBeNull();
    expect(result.current.optimisationGate.eligible).toBe(false);
    expect(result.current.optimisationGate.reasonCode).toBe('no_active_run');

    // Item 2 & 5: Loading a COMPLETE synthetic run propagates include_synthetic=true and switches display mode away from Real Data
    await act(async () => {
      await result.current.analytics.loadRun(LIVE_SYNTHETIC_RUN_ID);
    });
    await waitFor(() => expect(result.current.activeOptimisation?.analytics_run_id).toBe(LIVE_SYNTHETIC_RUN_ID));
    expect(optimisationCalls[1]).toMatchObject({
      analytics_run_id: LIVE_SYNTHETIC_RUN_ID,
      include_synthetic: true,
    });
    expect(result.current.displayMode.id).toBe('synthetic_analytics');
    expect(result.current.displayMode.isRealData).toBe(false);

    // Item 4: Switching to Demo Mode immediately clears active backend optimisation
    rerender({ demoMode: true });
    expect(result.current.activeOptimisation).toBeNull();
    expect(result.current.optimisationGate.reasonCode).toBe('demo_mode');
    expect(result.current.scenarioRequest.include_synthetic).toBe(true);
    expect(result.current.scenarioRequest.analytics_run_id).toBeUndefined();
    expect(result.current.optimisationExportSupport.supported).toBe(true);
  });

  it('1 & 2: blocks legacy pre-PR #65 synthetic optimisation responses in Real-Data Mode', () => {
    const legacyResponse: MCLPResult = {
      solver_status: 'optimal',
      total_cost_inr: 18500000,
      remaining_budget_inr: 6500000,
      coverage_percentage: 61.5,
      covered_zone_ids: ['PNQ-PAZ-01', 'PNQ-PAZ-02', 'PNQ-PAZ-03'],
      selected_candidates: [
        {
          candidate_id: 'CAND-01',
          candidate_name: 'Synthetic Hub 1',
          zone_id: 'PNQ-PAZ-01',
          site_type: 'fast_hub',
          latitude: 18.59,
          longitude: 73.73,
          capex_inr: 6000000,
          capacity_kw: 180,
          charger_count: 4,
          data_status: 'synthetic_demo',
          cost_basis: 'assumption_pm_edrive_fast_hub_benchmark',
          grid_feasibility: 'unknown',
        },
      ],
    };

    const err = validateOptimisationResponse(legacyResponse, {
      budget_inr: 25000000,
      max_travel_minutes: 15,
      avg_speed_kmph: 25,
      analytics_run_id: LIVE_REAL_RUN_ID,
      include_synthetic: false,
    });
    expect(err).not.toBeNull();
    expect(err).toMatch(/analytics_run_id|PR #65/i);
  });

  it('3: disables unsupported CSV/GeoJSON optimisation exports in Real-Data Mode and uses include_synthetic=true in Demo Mode', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const realDataStub = makeBackendData({ demoMode: false, optEligible: false });

    const { rerender } = render(
      <SitesView
        selectedVehicle="All"
        onLocateSiteOnMap={vi.fn()}
        backendData={realDataStub}
        demoMode={false}
        onToggleDemoMode={vi.fn()}
      />
    );

    const geoJsonBtn = screen.getByRole('button', { name: /GeoJSON/i });
    const csvBtn = screen.getByRole('button', { name: /CSV/i });
    expect(geoJsonBtn).toBeDisabled();
    expect(csvBtn).toBeDisabled();
    expect(screen.getByText(/MCLP Recommendations Gated on Compatible Analytics Run/i)).toBeInTheDocument();
    expect(screen.queryByText(/61\.5%/)).not.toBeInTheDocument();

    // ReportsView also disables both backend MCLP export cards when unsupported
    const { unmount } = render(
      <ReportsView
        weights={{ deficit: 35, ratio: 25, traffic: 25, grid: 15 }}
        backendData={realDataStub}
        demoMode={false}
        onToggleDemoMode={vi.fn()}
      />
    );
    const unavailableBtns = screen.getAllByRole('button', { name: /Export Unavailable/i });
    expect(unavailableBtns).toHaveLength(2);
    unavailableBtns.forEach((btn) => expect(btn).toBeDisabled());
    unmount();

    // In Demo Mode, exports are enabled and propagate include_synthetic=true without analytics_run_id
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/geo+json' },
      })
    );
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:demo-geojson');
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    try {
      const demoStub = makeBackendData({ demoMode: true });
      rerender(
        <SitesView
          selectedVehicle="All"
          onLocateSiteOnMap={vi.fn()}
          backendData={demoStub}
          demoMode={true}
          onToggleDemoMode={vi.fn()}
        />
      );
      expect(
        screen.getByText('Stage 3 · Illustrative Knapsack Estimate (Not MCLP)')
      ).toBeInTheDocument();
      expect(screen.getByText('local knapsack · not backend MCLP')).toBeInTheDocument();
      expect(screen.queryByText('Demo MCLP Scenario Parameters (Illustrative Synthetic Only)')).not.toBeInTheDocument();
      const enabledGeoBtn = screen.getByRole('button', { name: /GeoJSON/i });
      expect(enabledGeoBtn).not.toBeDisabled();
      fireEvent.click(enabledGeoBtn);

      await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
      const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
      const sentBody = JSON.parse(String(init.body)) as Record<string, unknown>;
      expect(sentBody.include_synthetic).toBe(true);
      expect(sentBody.analytics_run_id).toBeUndefined();
    } finally {
      clickSpy.mockRestore();
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
    }
  });

  it('5: never labels synthetic analytics or Contract Mock as Real-Data Mode, and keeps MapsView metrics aligned with DemandView and GaiView', async () => {
    const runId = ISOLATED_MOCK_RUN_IDS.mixed_pune_run;
    const runRes = await mockGetAnalyticsRun(runId);
    const metricsRes = await mockGetZoneAnalyticsMetrics({ run_id: runId, limit: 100, offset: 0 });
    if (!runRes.ok || !metricsRes.ok) throw new Error('Mock fixture setup failed');

    // A) Live synthetic opt-in run must NOT show misleading "Real-Data Mode" badge
    const synthRun = makeStoredRun({
      runId: LIVE_SYNTHETIC_RUN_ID,
      calculationStatus: 'complete',
      includeSynthetic: true,
      zones: [
        makeZoneMetric({
          zone_code: 'PNQ-PAZ-01',
          ev_count: 9120,
          demand_kwh_day: 14800,
          charger_count: 11,
          gai_score: 85.2,
          data_status: 'synthetic',
          is_synthetic: true,
        }),
        makeZoneMetric({
          zone_code: 'PNQ-PAZ-08',
          ev_count: 1400,
          demand_kwh_day: 2100,
          charger_count: 0,
          ev_to_charger_ratio: null,
          gai_score: null,
          calculation_status: 'incomplete',
          missing_components: ['ev_to_charger_ratio'],
          data_status: 'synthetic',
          is_synthetic: true,
        }),
      ],
    });
    const synthData = makeBackendData({ demoMode: false, sourceMode: 'live', run: synthRun });
    expect(synthData.displayMode.id).toBe('synthetic_analytics');
    expect(synthData.displayMode.label).toBe('Synthetic Analytics (Opt-In)');
    expect(synthData.displayMode.csvDataMode).toBe('synthetic_analytics_opt_in');

    // Render OverviewView, DemandView, GaiView, and MapsView with the same synthetic run
    const { unmount: u1 } = render(
      <OverviewView
        selectedVehicle="All"
        onNavigateTab={vi.fn()}
        onSelectZoneAndMap={vi.fn()}
        onSelectZoneAndGai={vi.fn()}
        weights={{ deficit: 35, ratio: 25, traffic: 25, grid: 15 }}
        backendData={synthData}
        demoMode={false}
        onToggleDemoMode={vi.fn()}
      />
    );
    expect(
      screen.getByText(
        /AI-generated conceptual illustrations; they do not depict verified or operating sites/i
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Canonical zone mapping · provenance & duplicate QA · PostGIS/)
    ).toBeInTheDocument();
    expect(screen.queryByText(/50m DBSCAN|H3|OSRM/i)).not.toBeInTheDocument();
    expect(screen.getByText('Synthetic Analytics (Opt-In)')).toBeInTheDocument();
    expect(screen.queryByText(/^Real-Data Mode$/)).not.toBeInTheDocument();
    u1();

    const { unmount: u2 } = render(
      <DemandView
        selectedVehicle="All"
        onSelectVehicle={vi.fn()}
        backendData={synthData}
        demoMode={false}
        onToggleDemoMode={vi.fn()}
      />
    );
    expect(screen.getByText(/Synthetic Analytics Active \(Opt-In\)/i)).toBeInTheDocument();
    expect(screen.getByText('9,120')).toBeInTheDocument();
    expect(screen.getByText(/N\/A \(0 chg\)/i)).toBeInTheDocument();
    const syntheticAssumptions = screen.getByRole('table', {
      name: 'Canonical synthetic backend demand assumptions',
    });
    expect(within(syntheticAssumptions).getByText('28')).toBeInTheDocument();
    expect(within(syntheticAssumptions).getByText('0.035')).toBeInTheDocument();
    expect(within(syntheticAssumptions).getByText('12%')).toBeInTheDocument();
    expect(within(syntheticAssumptions).getByText('0.1176')).toBeInTheDocument();
    expect(within(syntheticAssumptions).getByText('3.7400')).toBeInTheDocument();
    expect(within(syntheticAssumptions).getByText('3.6400')).toBeInTheDocument();
    expect(within(syntheticAssumptions).getByText('78.7500')).toBeInTheDocument();
    expect(
      screen.queryByText(/Legacy local illustrative fixture assumptions/)
    ).not.toBeInTheDocument();
    u2();

    const { unmount: u3 } = render(
      <GaiView
        selectedZoneId="PNQ-PAZ-01"
        onSelectZone={vi.fn()}
        onOpenOnMap={vi.fn()}
        weights={{ deficit: 35, ratio: 25, traffic: 25, grid: 15 }}
        onChangeWeights={vi.fn()}
        backendData={synthData}
        demoMode={false}
        onToggleDemoMode={vi.fn()}
      />
    );
    expect(screen.getByText(/Synthetic Analytics Active \(Opt-In\)/i)).toBeInTheDocument();
    expect(screen.getAllByText(/85\.2/).length).toBeGreaterThan(0);
    u3();

    // MapsView MUST match DemandView (9,120 EVs, 14,800 kWh, 11 chargers) and GaiView (85.2/100)
    // AND must NOT hide synthetic opt-in run metrics or label them "Real-Data Mode"
    const { rerender: rerenderMap, unmount: u4 } = render(
      <MapsView
        selectedVehicle="All"
        selectedZoneId="PNQ-PAZ-01"
        onSelectZone={vi.fn()}
        onNavigateTab={vi.fn()}
        focusSiteId={null}
        onClearFocusSite={vi.fn()}
        weights={{ deficit: 35, ratio: 25, traffic: 25, grid: 15 }}
        backendData={synthData}
        activeOptimisation={null}
        demoMode={false}
        onToggleDemoMode={vi.fn()}
      />
    );
    expect(screen.getAllByText(/Synthetic Analytics \(Opt-In\)/i).length).toBeGreaterThan(0);
    expect(screen.getByText('9,120')).toBeInTheDocument();
    expect(screen.getByText(/14,800/)).toBeInTheDocument();
    expect(screen.getByText(/Weighted GAI 85\.2\/100/i)).toBeInTheDocument();
    expect(screen.getByText(/Gated \(Complete Run Required\)/i)).toBeInTheDocument();

    // Zero-charger zone on MapsView matches DemandView (N/A (0 chg) ratio, Unranked GAI)
    rerenderMap(
      <MapsView
        selectedVehicle="All"
        selectedZoneId="PNQ-PAZ-08"
        onSelectZone={vi.fn()}
        onNavigateTab={vi.fn()}
        focusSiteId={null}
        onClearFocusSite={vi.fn()}
        weights={{ deficit: 35, ratio: 25, traffic: 25, grid: 15 }}
        backendData={synthData}
        activeOptimisation={null}
        demoMode={false}
        onToggleDemoMode={vi.fn()}
      />
    );
    expect(screen.getByText(/Weighted GAI: Unranked \(N\/A\)/i)).toBeInTheDocument();
    expect(screen.getByText(/N\/A \(0 chg\)/i)).toBeInTheDocument();
    u4();

    // B) Contract Mock must NEVER say "Real-Data Mode" in ReportsView
    const mockData = makeBackendData({
      demoMode: false,
      sourceMode: 'mock',
      run: runRes.data,
      zones: metricsRes.data.zones,
    });
    expect(mockData.displayMode.id).toBe('contract_mock');
    render(
      <ReportsView
        weights={{ deficit: 35, ratio: 25, traffic: 25, grid: 15 }}
        backendData={mockData}
        demoMode={false}
        onToggleDemoMode={vi.fn()}
      />
    );
    expect(screen.queryByText(/Real-Data Mode \(Isolated Contract Mock/i)).not.toBeInTheDocument();
    expect(
      screen.getByText(/Isolated Contract Mock \(Not Live Backend Analytics\)/i)
    ).toBeInTheDocument();
  });

  it('6: standardizes GAI classification thresholds (>=70 High, 50-69 Moderate, <50 Low) across all dashboards', () => {
    expect(GAI_CLASSIFICATION_THRESHOLDS).toEqual({ HIGH_MIN: 70, MODERATE_MIN: 50 });

    // Boundary checks on shared classifiers
    expect(classifyGaiTier(70).label).toBe('High Gap');
    expect(classifyGaiTier(69.9).label).toBe('Moderate Gap');
    expect(classifyGaiTier(65).label).toBe('Moderate Gap');
    expect(classifyGaiTier(50).label).toBe('Moderate Gap');
    expect(classifyGaiTier(49.9).label).toBe('Low Gap');
    expect(getGapTier(65).label).toBe('Moderate Gap');
    expect(getPersistedGaiTier(65, 'complete')?.label).toBe('Moderate Gap');
    expect(isHighGapGaiScore(65, 'complete')).toBe(false);
    expect(isHighGapGaiScore(70, 'complete')).toBe(true);
    expect(isHighGapGaiScore(80, 'incomplete')).toBe(false);

    // Run with 1 High Gap (76.4), 1 Moderate Gap (65.0 — previously miscounted as High Gap in Overview!), 1 Low Gap (42.0)
    const thresholdRun = makeStoredRun({
      runId: LIVE_REAL_RUN_ID,
      calculationStatus: 'complete',
      includeSynthetic: false,
      zones: [
        makeZoneMetric({ zone_code: 'PNQ-PAZ-01', gai_score: 76.4 }),
        makeZoneMetric({ zone_code: 'PNQ-PAZ-02', gai_score: 65.0 }),
        makeZoneMetric({ zone_code: 'PNQ-PAZ-08', gai_score: 42.0 }),
      ],
    });
    const stub = makeBackendData({ demoMode: false, sourceMode: 'live', run: thresholdRun });

    // OverviewView: label must say GAI >= 70 and count MUST be 1 / 3 ranked (NOT 2)
    const { unmount: unmountOverview } = render(
      <OverviewView
        selectedVehicle="All"
        onNavigateTab={vi.fn()}
        onSelectZoneAndMap={vi.fn()}
        onSelectZoneAndGai={vi.fn()}
        weights={{ deficit: 35, ratio: 25, traffic: 25, grid: 15 }}
        backendData={stub}
        demoMode={false}
        onToggleDemoMode={vi.fn()}
      />
    );
    expect(screen.getByText(/High-Gap Zones \(GAI ≥ 70\)/i)).toBeInTheDocument();
    expect(screen.queryByText(/GAI ≥ 60/i)).not.toBeInTheDocument();
    const highGapCard = screen.getByText(/High-Gap Zones \(GAI ≥ 70\)/i).parentElement;
    expect(highGapCard?.textContent).toContain('1 / 3 ranked');
    unmountOverview();

    // GaiView: 1 High (>=70), 1 Moderate (50-69), 1 Low (<50)
    const { unmount: unmountGai } = render(
      <GaiView
        selectedZoneId="PNQ-PAZ-01"
        onSelectZone={vi.fn()}
        onOpenOnMap={vi.fn()}
        weights={{ deficit: 35, ratio: 25, traffic: 25, grid: 15 }}
        onChangeWeights={vi.fn()}
        backendData={stub}
        demoMode={false}
        onToggleDemoMode={vi.fn()}
      />
    );
    expect(screen.getByText(/High Gap \(GAI ≥ 70\)/i)).toBeInTheDocument();
    expect(screen.getAllByText('1 zones')).toHaveLength(3);
    unmountGai();

    // ReportsView: matches 1 High Gap (GAI >= 70)
    render(
      <ReportsView
        weights={{ deficit: 35, ratio: 25, traffic: 25, grid: 15 }}
        backendData={stub}
        demoMode={false}
        onToggleDemoMode={vi.fn()}
      />
    );
    expect(screen.getByText(/High Gap \(GAI ≥ 70\)/i)).toBeInTheDocument();
    const reportHighGapCard = screen.getByText(/High Gap \(GAI ≥ 70\)/i).parentElement;
    expect(reportHighGapCard?.textContent).toContain('1');
  });
});
