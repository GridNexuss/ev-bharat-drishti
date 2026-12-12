import React from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AnalyticsRunBar } from '../components/AnalyticsRunBar';
import { DemandView } from '../components/DemandView';
import { GaiView } from '../components/GaiView';
import { OverviewView } from '../components/OverviewView';
import { ReportsView } from '../components/ReportsView';
import { AnalyticsRunState, useAnalyticsRun } from '../hooks/useAnalyticsRun';
import { BackendDataState, DEFAULT_OPTIMISATION_SCENARIO } from '../hooks/useBackendData';
import {
  ISOLATED_MOCK_RUN_IDS,
  mockGetAnalyticsRun,
  mockGetZoneAnalyticsMetrics,
  resetAnalyticsMockStore,
} from '../mocks/analyticsMocks';
import { GeoJSONFeatureCollection, ZoneFeature } from '../types/api';
import {
  evaluateAnalyticsRunProvenance,
  getEffectiveDisplayMode,
  getZoneAnalyticsForMap,
} from '../utils/analyticsDisplay';

function makeCanonicalZonesCollection(): GeoJSONFeatureCollection<ZoneFeature> {
  const names: Record<string, string> = {
    'PNQ-PAZ-01': 'Hinjewadi IT Corridor',
    'PNQ-PAZ-02': 'Wakad - Baner - Balewadi',
    'PNQ-PAZ-03': 'Pimpri - Chinchwad Industrial Belt',
    'PNQ-PAZ-04': 'Shivajinagar - Deccan Central',
    'PNQ-PAZ-05': 'Kothrud - Karve Nagar',
    'PNQ-PAZ-06': 'Koregaon Park - Kalyani Nagar - Viman Nagar',
    'PNQ-PAZ-07': 'Hadapsar - Magarpatta - Kharadi',
    'PNQ-PAZ-08': 'Swargate - Katraj South Corridor',
    'PNQ-PAZ-09': 'Chakan - Talegaon Highway Belt',
    'PNQ-PAZ-10': 'Lonavala - Mumbai-Pune Expressway Gateway',
  };
  return {
    type: 'FeatureCollection',
    pagination: { limit: 100, offset: 0, returned: 10, total: 10 },
    features: Object.entries(names).map(([code, name]) => ({
      type: 'Feature',
      id: code,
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
        zone_code: code,
        zone_name: name,
        zone_type: 'pilot_analysis_zone',
        source_id: 'SRC-PILOT-ZONES',
        source_name: 'GridNexus Pilot Zone Fixture (WGS84)',
        is_synthetic: true,
        properties: {},
      },
    })),
  };
}

function makeBackendDataStub(analyticsOverrides: Partial<AnalyticsRunState>): BackendDataState {
  const baseAnalytics: AnalyticsRunState = {
    sourceMode: 'live',
    mockPreset: 'mixed_pune_run',
    activeRunId: null,
    activeRun: null,
    zoneMetrics: [],
    zoneMetricsByCode: {},
    zoneMetricsPagination: null,
    rankedCompleteZones: [],
    unrankedZones: [],
    statusCounts: { total: 0, complete: 0, incomplete: 0, unavailable: 0, syntheticCount: 0 },
    calculationStatus: null,
    status: 'idle',
    loading: false,
    creatingRun: false,
    error: null,
    successNotice: null,
    dismissSuccessNotice: vi.fn(),
    includeSynthetic: false,
    loadRun: vi.fn().mockResolvedValue(true),
    createAndLoadRun: vi.fn().mockResolvedValue(null),
    setSourceMode: vi.fn(),
    setMockPreset: vi.fn(),
    setIncludeSynthetic: vi.fn(),
    clearRun: vi.fn(),
    refreshRun: vi.fn(),
    ...analyticsOverrides,
  };

  const analyticsProvenance = evaluateAnalyticsRunProvenance(
    baseAnalytics.activeRun,
    baseAnalytics.zoneMetrics,
    baseAnalytics.sourceMode
  );
  const displayMode = getEffectiveDisplayMode({
    demoMode: false,
    analyticsSourceMode: baseAnalytics.sourceMode,
    isSyntheticRun: analyticsProvenance.isSyntheticRun,
  });

  return {
    loading: false,
    lastSyncedAt: '12:00:00',
    health: { status: 'healthy', database: 'connected', service: 'ev-bharat-api' },
    healthError: null,
    zones: makeCanonicalZonesCollection(),
    zonesError: null,
    stations: {
      type: 'FeatureCollection',
      features: [],
      pagination: { limit: 500, offset: 0, returned: 0, total: 0 },
    },
    stationsError: null,
    scenario: DEFAULT_OPTIMISATION_SCENARIO,
    scenarioRequest: {
      budget_inr: 25000000,
      max_travel_minutes: 15,
      avg_speed_kmph: 25,
      include_synthetic: analyticsProvenance.isSyntheticRun,
      ...(baseAnalytics.sourceMode === 'live' && baseAnalytics.activeRun
        ? { analytics_run_id: baseAnalytics.activeRun.run_id }
        : {}),
    },
    currentScenarioKey: '25000000|15|25|none|real|live_ui|live',
    updateScenario: vi.fn(),
    resetScenario: vi.fn(),
    activeOptimisation: null,
    optimisationScenarioKey: null,
    defaultOptimisation: null,
    optimisationLoading: false,
    optimisationError: null,
    optimisationGate: {
      eligible: false,
      reasonCode: baseAnalytics.sourceMode === 'mock' ? 'mock_analytics' : 'no_active_run',
      message:
        baseAnalytics.sourceMode === 'mock'
          ? 'MCLP recommendations require a live persisted analytics run (disabled for Isolated Contract Mock runs).'
          : 'MCLP recommendations require a compatible active analytics run. Run Analytics or load a complete persisted run_id above.',
    },
    optimisationExportSupport: {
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
    analytics: baseAnalytics,
    analyticsProvenance,
    displayMode,
    analyticsRunId: baseAnalytics.activeRunId,
    setAnalyticsRunId: vi.fn(),
    analyticsRun: baseAnalytics.activeRun,
    zoneMetricsByCode: baseAnalytics.zoneMetricsByCode,
    analyticsLoading: baseAnalytics.loading,
    analyticsError: baseAnalytics.error,
    refresh: vi.fn(),
  };
}

async function buildLoadedAnalyticsState(
  preset: 'mixed_pune_run' | 'complete_pune_run' | 'unavailable_pune_run',
  sourceMode: 'live' | 'mock' = 'mock'
): Promise<Partial<AnalyticsRunState>> {
  const runId = ISOLATED_MOCK_RUN_IDS[preset];
  const runRes = await mockGetAnalyticsRun(runId);
  const metricsRes = await mockGetZoneAnalyticsMetrics({ run_id: runId, limit: 100, offset: 0 });
  if (!runRes.ok || !metricsRes.ok) {
    throw new Error('Failed to build mock run fixture');
  }
  const zones = metricsRes.data.zones;
  const zoneMetricsByCode = Object.fromEntries(zones.map((z) => [z.zone_code, z]));
  const rankedCompleteZones = zones
    .filter((z) => z.calculation_status === 'complete' && z.gai_score !== null)
    .sort((a, b) => (b.gai_score as number) - (a.gai_score as number));
  const unrankedZones = zones.filter(
    (z) => z.calculation_status !== 'complete' || z.gai_score === null
  );

  return {
    sourceMode,
    mockPreset: preset,
    activeRunId: runId,
    activeRun: runRes.data,
    zoneMetrics: zones,
    zoneMetricsByCode,
    zoneMetricsPagination: metricsRes.data.pagination,
    rankedCompleteZones,
    unrankedZones,
    statusCounts: {
      total: zones.length,
      complete: zones.filter((z) => z.calculation_status === 'complete').length,
      incomplete: zones.filter((z) => z.calculation_status === 'incomplete').length,
      unavailable: zones.filter((z) => z.calculation_status === 'unavailable').length,
      syntheticCount: zones.filter((z) => z.is_synthetic === true || z.data_status === 'synthetic')
        .length,
    },
    calculationStatus: runRes.data.calculation_status,
    status: 'ready',
    loading: false,
    error: null,
  };
}

describe('Centralized useAnalyticsRun hook integration', () => {
  beforeEach(() => {
    resetAnalyticsMockStore();
  });

  it('starts idle in live mode without silently loading mock data', () => {
    const { result } = renderHook(() => useAnalyticsRun({ initialSourceMode: 'live', initialRunId: null }));
    expect(result.current.sourceMode).toBe('live');
    expect(result.current.status).toBe('idle');
    expect(result.current.activeRun).toBeNull();
    expect(result.current.zoneMetrics).toHaveLength(0);
  });

  it('loads isolated contract mock run when explicitly switched to mock mode and ranks only complete zones', async () => {
    const { result } = renderHook(() => useAnalyticsRun({ initialSourceMode: 'live', initialRunId: null }));

    act(() => {
      result.current.setSourceMode('mock');
    });

    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });

    expect(result.current.sourceMode).toBe('mock');
    expect(result.current.activeRunId).toBe(ISOLATED_MOCK_RUN_IDS.mixed_pune_run);
    expect(result.current.calculationStatus).toBe('incomplete');
    expect(result.current.rankedCompleteZones).toHaveLength(6);
    expect(result.current.unrankedZones).toHaveLength(4);
    // Highest complete GAI zone ranked first
    expect(result.current.rankedCompleteZones[0].zone_code).toBe('PNQ-PAZ-01');
    // Unranked zones include incomplete and unavailable zones with null gai_score
    expect(result.current.unrankedZones.every((z) => z.gai_score === null)).toBe(true);

    // MapsView coordination helper check
    const mapComplete = getZoneAnalyticsForMap(
      'PNQ-PAZ-01',
      result.current.zoneMetricsByCode,
      result.current.rankedCompleteZones
    );
    expect(mapComplete.isRankable).toBe(true);
    expect(mapComplete.rank).toBe(1);
    expect(mapComplete.gaiScore).toBe(85.2);

    const mapIncomplete = getZoneAnalyticsForMap(
      'PNQ-PAZ-05',
      result.current.zoneMetricsByCode,
      result.current.rankedCompleteZones
    );
    expect(mapIncomplete.isRankable).toBe(false);
    expect(mapIncomplete.rank).toBeNull();
    expect(mapIncomplete.gaiScore).toBeNull();
    expect(mapIncomplete.missingComponents).toEqual(['grid_risk']);
  });

  it('switches cleanly between mock presets and clears state when returning to live mode', async () => {
    const { result } = renderHook(() => useAnalyticsRun({ initialSourceMode: 'mock' }));

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.calculationStatus).toBe('incomplete');

    act(() => {
      result.current.setMockPreset('unavailable_pune_run');
    });

    await waitFor(() => expect(result.current.calculationStatus).toBe('unavailable'));
    expect(result.current.rankedCompleteZones).toHaveLength(0);
    expect(result.current.unrankedZones).toHaveLength(10);

    act(() => {
      result.current.setSourceMode('live');
    });

    expect(result.current.status).toBe('idle');
    expect(result.current.activeRun).toBeNull();
    expect(result.current.zoneMetrics).toHaveLength(0);
  });

  it('clears stale activeRunId and surfaces PR #56 HTTP 503 error when live POST /api/v1/analytics/runs fails', async () => {
    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({ detail: 'Analytics engine or required configuration is unavailable.' }),
        { status: 503, headers: { 'Content-Type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetchSpy);

    try {
      const { result } = renderHook(() =>
        useAnalyticsRun({ initialSourceMode: 'live', initialRunId: null })
      );

      let createdId: string | null = 'sentinel';
      await act(async () => {
        createdId = await result.current.createAndLoadRun({ include_synthetic: false });
      });

      expect(createdId).toBeNull();
      expect(result.current.status).toBe('error');
      expect(result.current.sourceMode).toBe('live');
      expect(result.current.activeRunId).toBeNull();
      expect(result.current.activeRun).toBeNull();
      expect(result.current.zoneMetrics).toHaveLength(0);
      expect(result.current.error).toEqual({
        status: 503,
        kind: 'unavailable',
        message: 'Analytics engine or required configuration is unavailable.',
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('Frontend Views — Persisted Analytics Integration', () => {
  const defaultWeights = { deficit: 35, ratio: 25, traffic: 25, grid: 15 };

  beforeEach(() => {
    resetAnalyticsMockStore();
  });

  it('OverviewView renders loading, error, unavailable, and mixed persisted analytics states cleanly', async () => {
    // 1. Loading state
    const loadingData = makeBackendDataStub({ status: 'loading', loading: true });
    const { rerender } = render(
      <OverviewView
        selectedVehicle="All"
        onNavigateTab={vi.fn()}
        onSelectZoneAndMap={vi.fn()}
        onSelectZoneAndGai={vi.fn()}
        weights={defaultWeights}
        backendData={loadingData}
        demoMode={false}
        onToggleDemoMode={vi.fn()}
      />
    );
    expect(screen.getByText(/Loading persisted Weighted GAI zone metrics/i)).toBeInTheDocument();

    // 2. Error state
    const errorData = makeBackendDataStub({
      status: 'error',
      error: { status: 404, kind: 'not_found', message: 'Analytics run not found' },
    });
    rerender(
      <OverviewView
        selectedVehicle="All"
        onNavigateTab={vi.fn()}
        onSelectZoneAndMap={vi.fn()}
        onSelectZoneAndGai={vi.fn()}
        weights={defaultWeights}
        backendData={errorData}
        demoMode={false}
        onToggleDemoMode={vi.fn()}
      />
    );
    expect(screen.getByText(/Analytics run not found/i)).toBeInTheDocument();

    // 3. Mixed persisted run (complete + incomplete + unavailable + synthetic)
    const mixedAnalytics = await buildLoadedAnalyticsState('mixed_pune_run', 'mock');
    rerender(
      <OverviewView
        selectedVehicle="All"
        onNavigateTab={vi.fn()}
        onSelectZoneAndMap={vi.fn()}
        onSelectZoneAndGai={vi.fn()}
        weights={defaultWeights}
        backendData={makeBackendDataStub(mixedAnalytics)}
        demoMode={false}
        onToggleDemoMode={vi.fn()}
      />
    );

    expect(screen.getByText(/85\.2 \/ 100/)).toBeInTheDocument();
    expect(screen.getByText(/4 zone\(s\) unranked/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Isolated Contract Mock/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Partial: 8\/10 zones reported/i)).toBeInTheDocument();

    // 4. All-unavailable run preserves Unavailable (never 0)
    const unavailAnalytics = await buildLoadedAnalyticsState('unavailable_pune_run', 'mock');
    rerender(
      <OverviewView
        selectedVehicle="All"
        onNavigateTab={vi.fn()}
        onSelectZoneAndMap={vi.fn()}
        onSelectZoneAndGai={vi.fn()}
        weights={defaultWeights}
        backendData={makeBackendDataStub(unavailAnalytics)}
        demoMode={false}
        onToggleDemoMode={vi.fn()}
      />
    );
    expect(screen.getByText(/0 complete zone GAI scores/i)).toBeInTheDocument();
  });

  it('DemandView preserves null metrics, zero-charger null ratios, source provenance, and synthetic labels', async () => {
    const mixedAnalytics = await buildLoadedAnalyticsState('mixed_pune_run', 'mock');
    render(
      <DemandView
        selectedVehicle="All"
        onSelectVehicle={vi.fn()}
        backendData={makeBackendDataStub(mixedAnalytics)}
        demoMode={false}
        onToggleDemoMode={vi.fn()}
      />
    );

    // Partial / Incomplete run banner visible
    expect(screen.getByText(/Partial \/ Incomplete Run:/i)).toBeInTheDocument();
    // Zero-charger edge case (PNQ-PAZ-08): 0 chargers preserved, ratio explicitly N/A (0 chg)
    expect(screen.getByText(/N\/A \(0 chg\)/i)).toBeInTheDocument();
    // Source provenance and QA flags visible
    expect(screen.getAllByText(/OpenStreetMap Pune Charging Snapshot/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/zero_chargers_ratio_null/i)).toBeInTheDocument();
    // Synthetic label preserved distinctly
    expect(screen.getByText(/synthetic_inputs_included/i)).toBeInTheDocument();
  });

  it('GaiView ranks ONLY complete zones, shows unranked incomplete/unavailable zones with missing_components, and does not recalculate scores', async () => {
    const mixedAnalytics = await buildLoadedAnalyticsState('mixed_pune_run', 'mock');
    const onSelectZone = vi.fn();

    const { rerender } = render(
      <GaiView
        selectedZoneId="PNQ-PAZ-01"
        onSelectZone={onSelectZone}
        onOpenOnMap={vi.fn()}
        weights={{ deficit: 60, ratio: 10, traffic: 10, grid: 20 }}
        onChangeWeights={vi.fn()}
        backendData={makeBackendDataStub(mixedAnalytics)}
        demoMode={false}
        onToggleDemoMode={vi.fn()}
      />
    );

    // Persisted provisional weights are displayed read-only (35/25/25/15), NOT demo slider weights (60/10/10/20)
    expect(screen.getByText(/Persisted Provisional GAI Weights/i)).toBeInTheDocument();
    expect(screen.getByText('35%')).toBeInTheDocument();
    expect(screen.getByText('15%')).toBeInTheDocument();

    // Persisted complete score 85.2 rendered without recalculation
    expect(screen.getAllByText(/85\.2/).length).toBeGreaterThan(0);

    // Ranked complete vs unranked counts
    expect(screen.getByText(/Ranked Complete Zones \(6\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Unranked Zones — Incomplete or Unavailable \(4\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Missing components: Grid Risk/i)).toBeInTheDocument();

    // Selecting an incomplete zone (PNQ-PAZ-05) inspects missing grid_risk component & raw provenance
    rerender(
      <GaiView
        selectedZoneId="PNQ-PAZ-05"
        onSelectZone={onSelectZone}
        onOpenOnMap={vi.fn()}
        weights={defaultWeights}
        onChangeWeights={vi.fn()}
        backendData={makeBackendDataStub(mixedAnalytics)}
        demoMode={false}
        onToggleDemoMode={vi.fn()}
      />
    );
    expect(screen.getByText(/Unranked \(null\)/i)).toBeInTheDocument();
    expect(screen.getByText(/N\/A \(Missing\)/i)).toBeInTheDocument();
    expect(screen.getByText(/avg_daily_pcu_corridor/i)).toBeInTheDocument();
  });

  it('ReportsView reflects persisted run metadata, provenance disclosure, and exports CSV preserving nulls as N/A and run_id', async () => {
    const mixedAnalytics = await buildLoadedAnalyticsState('mixed_pune_run', 'mock');

    let capturedCsv = '';
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((blob: Blob) => {
      const reader = new FileReader();
      reader.onload = () => {
        capturedCsv = String(reader.result ?? '');
      };
      reader.readAsText(blob);
      return 'blob:mock-url';
    });
    URL.revokeObjectURL = vi.fn();
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    try {
      render(
        <ReportsView
          weights={defaultWeights}
          backendData={makeBackendDataStub(mixedAnalytics)}
          demoMode={false}
          onToggleDemoMode={vi.fn()}
        />
      );

      // Run ID and Isolated Contract Mock disclosure visible in Printable Audit Brief
      expect(screen.getAllByText(new RegExp(ISOLATED_MOCK_RUN_IDS.mixed_pune_run)).length).toBeGreaterThan(0);
      expect(
        screen.getByText(/Isolated Contract Mock analytics fixtures \(NOT live backend analytics\)/i)
      ).toBeInTheDocument();

      // Export Zones CSV button produces contract-compliant CSV with nulls preserved as N/A
      fireEvent.click(screen.getByRole('button', { name: /Export Zones CSV/i }));

      await waitFor(() => {
        expect(capturedCsv).toContain('analytics_run_id');
      });

      expect(capturedCsv).toContain(ISOLATED_MOCK_RUN_IDS.mixed_pune_run);
      expect(capturedCsv).toContain('isolated_contract_mock');
      // Incomplete zone PNQ-PAZ-05 is Unranked with N/A GAI score
      expect(capturedCsv).toContain('PNQ-PAZ-05');
      expect(capturedCsv).toContain('Unranked');
      expect(capturedCsv).toContain('N/A');
      // Zero-charger zone PNQ-PAZ-08 preserves 0 chargers and N/A ratio
      expect(capturedCsv).toContain('zero_chargers_ratio_null');
    } finally {
      anchorClickSpy.mockRestore();
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
    }
  });

  it('AnalyticsRunBar coordinates Run Analytics, explicit synthetic opt-in, loading, success, and error states', async () => {
    const loadRun = vi.fn().mockResolvedValue(true);
    const createAndLoadRun = vi.fn().mockResolvedValue(ISOLATED_MOCK_RUN_IDS.mixed_pune_run);
    const setSourceMode = vi.fn();
    const setIncludeSynthetic = vi.fn();
    const dismissSuccessNotice = vi.fn();

    const { rerender } = render(
      <AnalyticsRunBar
        analytics={
          makeBackendDataStub({
            sourceMode: 'live',
            includeSynthetic: false,
            loadRun,
            createAndLoadRun,
            setSourceMode,
            setIncludeSynthetic,
            dismissSuccessNotice,
          }).analytics
        }
      />
    );

    // Enter a persisted run_id and click Load Run
    const input = screen.getByLabelText(/Persisted analytics run ID/i);
    fireEvent.change(input, { target: { value: ISOLATED_MOCK_RUN_IDS.complete_pune_run } });
    fireEvent.click(screen.getByRole('button', { name: /Load Run/i }));
    expect(loadRun).toHaveBeenCalledWith(ISOLATED_MOCK_RUN_IDS.complete_pune_run);

    // Toggle explicit synthetic-data opt-in checkbox
    fireEvent.click(screen.getByLabelText(/Include synthetic data opt-in/i));
    expect(setIncludeSynthetic).toHaveBeenCalledWith(true);

    // Trigger Run Analytics
    fireEvent.click(screen.getByRole('button', { name: /Run Analytics/i }));
    expect(createAndLoadRun).toHaveBeenCalledTimes(1);

    // Switch explicitly to Contract Mock
    fireEvent.click(screen.getByRole('button', { name: /Contract Mock/i }));
    expect(setSourceMode).toHaveBeenCalledWith('mock');

    // Synthetic opt-in active warning + explicit Success banner rendered
    rerender(
      <AnalyticsRunBar
        analytics={
          makeBackendDataStub({
            sourceMode: 'live',
            includeSynthetic: true,
            status: 'ready',
            successNotice: {
              action: 'created',
              runId: ISOLATED_MOCK_RUN_IDS.complete_pune_run,
              calculationStatus: 'complete',
              modelVersion: 'engine-v1.0.0',
              zoneCount: 10,
              sourceMode: 'live',
              includeSyntheticRequested: true,
            },
            dismissSuccessNotice,
          }).analytics
        }
      />
    );
    expect(screen.getByText(/Synthetic Data Opt-In Enabled/i)).toBeInTheDocument();
    expect(screen.getByText(/Run Analytics succeeded/i)).toBeInTheDocument();

    // Error state banner with Retry button
    rerender(
      <AnalyticsRunBar
        analytics={
          makeBackendDataStub({
            sourceMode: 'live',
            status: 'error',
            error: {
              status: 503,
              kind: 'unavailable',
              message: 'Analytics engine or required configuration is unavailable.',
            },
            createAndLoadRun,
          }).analytics
        }
      />
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/Analytics API Error \(503\)/i);
    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));
    expect(createAndLoadRun).toHaveBeenCalledTimes(2);
  });
});
