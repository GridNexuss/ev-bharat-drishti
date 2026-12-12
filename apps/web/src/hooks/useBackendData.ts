import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchHealth,
  fetchStationsResult,
  fetchZonesResult,
  runOptimisationResult,
} from '../services/api';
import {
  AnalyticsSourceMode,
  ApiErrorInfo,
  GeoJSONFeatureCollection,
  HealthResponse,
  MCLPResult,
  PuneOptimisationRequest,
  StationFeature,
  StoredAnalyticsRunResponse,
  ZoneAnalyticsMetrics,
  ZoneFeature,
} from '../types/api';
import {
  AnalyticsRunProvenanceSummary,
  EffectiveDisplayModeMeta,
  evaluateAnalyticsRunProvenance,
  getEffectiveDisplayMode,
} from '../utils/analyticsDisplay';
import { AnalyticsRunState, useAnalyticsRun } from './useAnalyticsRun';

export interface OptimisationScenarioParams {
  budgetLakh: number;
  maxTravelMinutes: number;
  avgSpeedKmph: number;
}

export const DEFAULT_OPTIMISATION_SCENARIO: OptimisationScenarioParams = {
  budgetLakh: 250,
  maxTravelMinutes: 15,
  avgSpeedKmph: 25,
};

export interface OptimisationRequestContext {
  analyticsRunId?: string | null;
  includeSynthetic?: boolean;
}

export function toOptimisationRequest(
  scenario: OptimisationScenarioParams,
  context?: OptimisationRequestContext
): PuneOptimisationRequest {
  const request: PuneOptimisationRequest = {
    budget_inr: Math.max(0, Math.round(scenario.budgetLakh * 100000)),
    max_travel_minutes: Math.min(60, Math.max(1, scenario.maxTravelMinutes)),
    avg_speed_kmph: Math.min(80, Math.max(1, scenario.avgSpeedKmph)),
    include_synthetic: Boolean(context?.includeSynthetic),
  };
  const trimmedRunId = context?.analyticsRunId?.trim() || null;
  if (trimmedRunId) {
    request.analytics_run_id = trimmedRunId;
  }
  return request;
}

export function getScenarioKey(
  request: PuneOptimisationRequest,
  context?: { demoMode?: boolean; sourceMode?: AnalyticsSourceMode }
): string {
  return [
    request.budget_inr,
    request.max_travel_minutes,
    request.avg_speed_kmph,
    request.analytics_run_id?.trim().toLowerCase() ?? 'none',
    request.include_synthetic ? 'synthetic' : 'real',
    context?.demoMode ? 'demo' : 'live_ui',
    context?.sourceMode ?? 'live',
  ].join('|');
}

export type OptimisationGateReasonCode =
  | 'eligible'
  | 'demo_mode'
  | 'mock_analytics'
  | 'analytics_loading'
  | 'no_active_run'
  | 'run_not_complete'
  | 'unverifiable_provenance'
  | 'provenance_mismatch';

export interface OptimisationGateState {
  eligible: boolean;
  reasonCode: OptimisationGateReasonCode;
  message: string | null;
}

export interface OptimisationExportSupport {
  supported: boolean;
  reason: string | null;
}

/**
 * Validates that a backend MCLP response matches the requested analytics_run_id and
 * synthetic/real-data provenance policy (PR #65 contract). Blocks legacy synthetic
 * fallback responses from leaking into Real-Data Mode.
 */
export function validateOptimisationResponse(
  result: MCLPResult,
  request: PuneOptimisationRequest
): string | null {
  const requestedRunId = request.analytics_run_id?.trim().toLowerCase() || null;
  if (requestedRunId) {
    const returnedRunId = result.analytics_run_id?.trim().toLowerCase() || null;
    if (!returnedRunId || returnedRunId !== requestedRunId) {
      return 'Backend optimisation response did not confirm the active analytics_run_id (PR #65 backend integration required).';
    }
  }

  const expectedInputMode = request.include_synthetic ? 'illustrative_demo' : 'real_data';
  if (result.input_mode && result.input_mode !== expectedInputMode) {
    return `Backend optimisation input_mode (${result.input_mode}) does not match requested mode (${expectedInputMode}).`;
  }

  if (!request.include_synthetic) {
    if (result.input_mode !== 'real_data') {
      return 'Backend optimisation response lacked verified real_data input_mode metadata (legacy synthetic candidates are blocked in Real-Data Mode).';
    }
    if (result.candidate_dataset_is_synthetic === true || result.geography_is_synthetic === true) {
      return 'Backend optimisation returned synthetic candidate or geography datasets in Real-Data Mode.';
    }
    const hasSyntheticCandidate = (result.selected_candidates ?? []).some((c) =>
      String(c.data_status ?? '')
        .toLowerCase()
        .includes('synthetic')
    );
    if (hasSyntheticCandidate) {
      return 'Backend optimisation returned synthetic_demo candidate hubs in Real-Data Mode.';
    }
  }

  return null;
}

export interface StationSourceSummary {
  total: number;
  returnedCount: number;
  nonSyntheticCount: number;
  /** Alias for nonSyntheticCount kept for backward compatibility */
  actualCount: number;
  /** Non-synthetic OpenStreetMap records only (never double-counts synthetic records) */
  osmCount: number;
  syntheticCount: number;
  unknownPowerCount: number;
  unknownStatusCount: number;
  needsReviewCount: number;
  publicAccessCount: number;
}

export interface BackendDataState {
  loading: boolean;
  lastSyncedAt: string | null;
  health: HealthResponse | null;
  healthError: ApiErrorInfo | null;
  zones: GeoJSONFeatureCollection<ZoneFeature> | null;
  zonesError: ApiErrorInfo | null;
  stations: GeoJSONFeatureCollection<StationFeature> | null;
  stationsError: ApiErrorInfo | null;
  scenario: OptimisationScenarioParams;
  scenarioRequest: PuneOptimisationRequest;
  currentScenarioKey: string;
  updateScenario: (patch: Partial<OptimisationScenarioParams>) => void;
  resetScenario: () => void;
  /** Always null when optimisation is gated or stale/recalculating for newly changed scenario, run, or mode */
  activeOptimisation: MCLPResult | null;
  /** Scenario + analytics + mode fingerprint that produced activeOptimisation (matches currentScenarioKey when fresh) */
  optimisationScenarioKey: string | null;
  /** @deprecated Alias for activeOptimisation kept for backward compatibility */
  defaultOptimisation: MCLPResult | null;
  optimisationLoading: boolean;
  optimisationError: ApiErrorInfo | null;
  /** Explicit gating state for MCLP optimisation (requires a compatible complete persisted run) */
  optimisationGate: OptimisationGateState;
  /** Explicit backend export capability for CSV/GeoJSON optimisation endpoints under PR #65 */
  optimisationExportSupport: OptimisationExportSupport;
  rerunOptimisation: () => void;
  isApiReachable: boolean;
  isDbConnected: boolean;
  stationSummary: StationSourceSummary;
  /** Centralized persisted analytics run state shared across Overview, Demand, GAI, Reports & Maps */
  analytics: AnalyticsRunState;
  /** Verified synthetic/non-synthetic provenance summary for the current active analytics run */
  analyticsProvenance: AnalyticsRunProvenanceSummary;
  /** Truthful display mode resolving Real-Data vs Synthetic Analytics (Opt-In) vs Contract Mock vs Demo */
  displayMode: EffectiveDisplayModeMeta;
  /** Explicit persisted analytics run_id UUID; null until provided (synced with analytics.activeRunId) */
  analyticsRunId: string | null;
  setAnalyticsRunId: (runId: string | null) => void;
  analyticsRun: StoredAnalyticsRunResponse | null;
  /** Persisted zone analytics keyed strictly by canonical zone_code */
  zoneMetricsByCode: Record<string, ZoneAnalyticsMetrics>;
  analyticsLoading: boolean;
  analyticsError: ApiErrorInfo | null;
  refresh: () => void;
}

export interface UseBackendDataOptions {
  demoMode?: boolean;
}

export function useBackendData(options?: UseBackendDataOptions): BackendDataState {
  const demoMode = Boolean(options?.demoMode);
  const [coreLoading, setCoreLoading] = useState<boolean>(true);
  const [initialOptPending, setInitialOptPending] = useState<boolean>(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<ApiErrorInfo | null>(null);
  const [zones, setZones] = useState<GeoJSONFeatureCollection<ZoneFeature> | null>(null);
  const [zonesError, setZonesError] = useState<ApiErrorInfo | null>(null);
  const [stations, setStations] = useState<GeoJSONFeatureCollection<StationFeature> | null>(null);
  const [stationsError, setStationsError] = useState<ApiErrorInfo | null>(null);

  const [scenario, setScenario] = useState<OptimisationScenarioParams>(
    DEFAULT_OPTIMISATION_SCENARIO
  );
  const [rawOptimisation, setRawOptimisation] = useState<MCLPResult | null>(null);
  const [rawOptimisationKey, setRawOptimisationKey] = useState<string | null>(null);
  const [optimisationLoadingState, setOptimisationLoadingState] = useState<boolean>(false);
  const [optimisationError, setOptimisationError] = useState<ApiErrorInfo | null>(null);

  const [reloadToken, setReloadToken] = useState<number>(0);
  const [optimisationReloadToken, setOptimisationReloadToken] = useState<number>(0);
  const hasRunInitialOptimisationRef = useRef<boolean>(false);
  const optimisationRequestSeqRef = useRef<number>(0);

  const analytics = useAnalyticsRun();

  const setAnalyticsRunId = useCallback(
    (runId: string | null) => {
      const trimmed = runId?.trim() || null;
      if (!trimmed) {
        analytics.clearRun();
      } else {
        void analytics.loadRun(trimmed);
      }
    },
    [analytics.clearRun, analytics.loadRun]
  );

  // Render-time guard (PR #54): never expose analytics metadata or metrics unless they match activeRunId
  const isAnalyticsCurrentForRunId =
    analytics.activeRunId !== null &&
    analytics.activeRun !== null &&
    analytics.activeRun.run_id.trim().toLowerCase() ===
      analytics.activeRunId.trim().toLowerCase();

  const currentAnalyticsRun = isAnalyticsCurrentForRunId ? analytics.activeRun : null;
  const currentZoneMetrics = useMemo(
    () => (isAnalyticsCurrentForRunId ? analytics.zoneMetrics : []),
    [isAnalyticsCurrentForRunId, analytics.zoneMetrics]
  );
  const currentZoneMetricsByCode = useMemo(
    () => (isAnalyticsCurrentForRunId ? analytics.zoneMetricsByCode : {}),
    [isAnalyticsCurrentForRunId, analytics.zoneMetricsByCode]
  );

  const analyticsProvenance = useMemo<AnalyticsRunProvenanceSummary>(
    () =>
      evaluateAnalyticsRunProvenance(
        currentAnalyticsRun,
        currentZoneMetrics,
        analytics.sourceMode
      ),
    [currentAnalyticsRun, currentZoneMetrics, analytics.sourceMode]
  );

  const displayMode = useMemo<EffectiveDisplayModeMeta>(
    () =>
      getEffectiveDisplayMode({
        demoMode,
        analyticsSourceMode: analytics.sourceMode,
        isSyntheticRun: analyticsProvenance.isSyntheticRun,
      }),
    [demoMode, analytics.sourceMode, analyticsProvenance.isSyntheticRun]
  );

  const optimisationGate = useMemo<OptimisationGateState>(() => {
    if (demoMode) {
      return {
        eligible: false,
        reasonCode: 'demo_mode',
        message:
          'Illustrative Demo Mode uses local pilot site simulation rather than backend MCLP optimisation.',
      };
    }
    if (analytics.sourceMode === 'mock') {
      return {
        eligible: false,
        reasonCode: 'mock_analytics',
        message:
          'MCLP recommendations require a live persisted analytics run (disabled for Isolated Contract Mock runs).',
      };
    }
    if (analytics.loading) {
      return {
        eligible: false,
        reasonCode: 'analytics_loading',
        message: 'Waiting for the active persisted analytics run to finish loading…',
      };
    }
    if (!currentAnalyticsRun) {
      return {
        eligible: false,
        reasonCode: 'no_active_run',
        message:
          'MCLP recommendations require a compatible active analytics run. Run Analytics or load a complete persisted run_id above.',
      };
    }
    if (currentAnalyticsRun.calculation_status !== 'complete') {
      return {
        eligible: false,
        reasonCode: 'run_not_complete',
        message: `Active analytics run has status "${currentAnalyticsRun.calculation_status}"; MCLP optimisation requires a complete analytics run.`,
      };
    }
    if (
      analyticsProvenance.hasConflictingProvenance ||
      analyticsProvenance.effectiveIncludeSynthetic === null
    ) {
      return {
        eligible: false,
        reasonCode: 'unverifiable_provenance',
        message:
          'Active analytics run does not record verifiable synthetic-input provenance required for MCLP optimisation.',
      };
    }
    if (
      analyticsProvenance.effectiveIncludeSynthetic === false &&
      analyticsProvenance.hasSyntheticZoneMetrics
    ) {
      return {
        eligible: false,
        reasonCode: 'provenance_mismatch',
        message:
          'Active analytics run contains synthetic zone records incompatible with non-synthetic Real-Data Mode.',
      };
    }
    return {
      eligible: true,
      reasonCode: 'eligible',
      message: null,
    };
  }, [
    demoMode,
    analytics.sourceMode,
    analytics.loading,
    currentAnalyticsRun,
    analyticsProvenance,
  ]);

  const optimisationExportSupport = useMemo<OptimisationExportSupport>(() => {
    if (demoMode) {
      return { supported: true, reason: null };
    }
    if (analytics.sourceMode === 'mock') {
      return {
        supported: false,
        reason:
          'Backend CSV/GeoJSON optimisation exports are disabled in Isolated Contract Mock mode.',
      };
    }
    if (currentAnalyticsRun) {
      return {
        supported: false,
        reason:
          'Backend CSV/GeoJSON optimisation exports do not yet support analytics-run-backed optimisation (disabled until backend export integration is available).',
      };
    }
    return {
      supported: false,
      reason:
        'Backend CSV/GeoJSON optimisation exports are disabled in Real-Data Mode until real-data analytics export integration is available.',
    };
  }, [demoMode, analytics.sourceMode, currentAnalyticsRun]);

  const scenarioRequest = useMemo<PuneOptimisationRequest>(() => {
    if (demoMode) {
      return toOptimisationRequest(scenario, {
        analyticsRunId: null,
        includeSynthetic: true,
      });
    }
    if (analytics.sourceMode === 'live' && currentAnalyticsRun) {
      return toOptimisationRequest(scenario, {
        analyticsRunId: currentAnalyticsRun.run_id,
        includeSynthetic: analyticsProvenance.isSyntheticRun,
      });
    }
    return toOptimisationRequest(scenario, {
      analyticsRunId: null,
      includeSynthetic: false,
    });
  }, [
    demoMode,
    scenario,
    analytics.sourceMode,
    currentAnalyticsRun,
    analyticsProvenance.isSyntheticRun,
  ]);

  const currentScenarioKey = useMemo<string>(
    () =>
      getScenarioKey(scenarioRequest, {
        demoMode,
        sourceMode: analytics.sourceMode,
      }),
    [scenarioRequest, demoMode, analytics.sourceMode]
  );

  const updateScenario = useCallback((patch: Partial<OptimisationScenarioParams>) => {
    setScenario((prev) => {
      const nextBudget =
        patch.budgetLakh !== undefined && Number.isFinite(patch.budgetLakh)
          ? Math.max(0, Math.min(1000, patch.budgetLakh))
          : prev.budgetLakh;
      const nextTravel =
        patch.maxTravelMinutes !== undefined && Number.isFinite(patch.maxTravelMinutes)
          ? Math.max(1, Math.min(60, patch.maxTravelMinutes))
          : prev.maxTravelMinutes;
      const nextSpeed =
        patch.avgSpeedKmph !== undefined && Number.isFinite(patch.avgSpeedKmph)
          ? Math.max(1, Math.min(80, patch.avgSpeedKmph))
          : prev.avgSpeedKmph;
      if (
        nextBudget === prev.budgetLakh &&
        nextTravel === prev.maxTravelMinutes &&
        nextSpeed === prev.avgSpeedKmph
      ) {
        return prev;
      }
      return {
        budgetLakh: nextBudget,
        maxTravelMinutes: nextTravel,
        avgSpeedKmph: nextSpeed,
      };
    });
  }, []);

  const resetScenario = useCallback(() => {
    setScenario(DEFAULT_OPTIMISATION_SCENARIO);
  }, []);

  const refresh = useCallback(() => {
    setReloadToken((n) => n + 1);
    analytics.refreshRun();
  }, [analytics.refreshRun]);

  const rerunOptimisation = useCallback(() => {
    setOptimisationReloadToken((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    setCoreLoading(true);

    Promise.all([
      fetchHealth(),
      fetchZonesResult({ limit: 100 }),
      fetchStationsResult({ limit: 500 }),
    ])
      .then(([healthRes, zonesRes, stationsRes]) => {
        if (!active) return;

        if (healthRes.ok) {
          setHealth(healthRes.data);
          setHealthError(null);
        } else {
          setHealth(null);
          setHealthError(healthRes.error);
        }

        if (zonesRes.ok) {
          setZones(zonesRes.data);
          setZonesError(null);
        } else {
          setZones(null);
          setZonesError(zonesRes.error);
        }

        if (stationsRes.ok) {
          setStations(stationsRes.data);
          setStationsError(null);
        } else {
          setStations(null);
          setStationsError(stationsRes.error);
        }

        setLastSyncedAt(new Date().toLocaleTimeString());
      })
      .finally(() => {
        if (active) setCoreLoading(false);
      });

    return () => {
      active = false;
    };
  }, [reloadToken]);

  useEffect(() => {
    let active = true;
    const requestSeq = ++optimisationRequestSeqRef.current;
    const requestKey = currentScenarioKey;

    // Immediately invalidate previous optimisation result whenever scenario, active run,
    // source mode, or Real/Demo mode changes so stale hubs/coverage are never displayed.
    setRawOptimisation(null);
    setRawOptimisationKey(null);
    setOptimisationError(null);

    if (!optimisationGate.eligible) {
      setOptimisationLoadingState(false);
      setInitialOptPending(false);
      return () => {
        active = false;
      };
    }

    const delayMs = hasRunInitialOptimisationRef.current ? 180 : 0;
    hasRunInitialOptimisationRef.current = true;
    setOptimisationLoadingState(true);
    setInitialOptPending(true);

    const execute = () => {
      if (!active || requestSeq !== optimisationRequestSeqRef.current) return;

      runOptimisationResult(scenarioRequest)
        .then((optRes) => {
          if (!active || requestSeq !== optimisationRequestSeqRef.current) return;
          if (optRes.ok) {
            const validationError = validateOptimisationResponse(optRes.data, scenarioRequest);
            if (validationError) {
              setRawOptimisation(null);
              setRawOptimisationKey(null);
              setOptimisationError({
                status: optRes.status,
                kind: 'unavailable',
                message: validationError,
              });
            } else {
              setRawOptimisation(optRes.data);
              setRawOptimisationKey(requestKey);
              setOptimisationError(null);
            }
          } else {
            setRawOptimisation(null);
            setRawOptimisationKey(null);
            setOptimisationError(optRes.error);
          }
          setLastSyncedAt(new Date().toLocaleTimeString());
        })
        .finally(() => {
          if (active && requestSeq === optimisationRequestSeqRef.current) {
            setOptimisationLoadingState(false);
            setInitialOptPending(false);
          }
        });
    };

    if (delayMs === 0) {
      execute();
      return () => {
        active = false;
      };
    }

    const timer = window.setTimeout(execute, delayMs);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [
    optimisationGate.eligible,
    scenarioRequest,
    currentScenarioKey,
    optimisationReloadToken,
    reloadToken,
  ]);

  // Only expose optimisation output when gated-in and its scenario+run+mode fingerprint matches
  const isOptimisationCurrent =
    optimisationGate.eligible &&
    rawOptimisation !== null &&
    rawOptimisationKey === currentScenarioKey;
  const activeOptimisation = isOptimisationCurrent ? rawOptimisation : null;
  const optimisationScenarioKey = isOptimisationCurrent ? rawOptimisationKey : null;
  const optimisationLoading =
    optimisationGate.eligible &&
    (optimisationLoadingState || (!isOptimisationCurrent && optimisationError === null));

  const loading = coreLoading || (optimisationGate.eligible && initialOptPending);

  const isApiReachable = Boolean(
    health ||
      zones ||
      stations ||
      rawOptimisation ||
      (healthError && healthError.status !== null) ||
      (zonesError && zonesError.status !== null) ||
      (stationsError && stationsError.status !== null) ||
      (optimisationError && optimisationError.status !== null)
  );

  const isDbConnected = Boolean(
    health?.database === 'connected' || zones !== null || stations !== null
  );

  const stationSummary = useMemo<StationSourceSummary>(() => {
    const features = stations?.features ?? [];
    let nonSyntheticCount = 0;
    let osmCount = 0;
    let syntheticCount = 0;
    let unknownPowerCount = 0;
    let unknownStatusCount = 0;
    let needsReviewCount = 0;
    let publicAccessCount = 0;

    for (const f of features) {
      const p = f.properties;
      const isSynthetic = Boolean(p.is_synthetic);
      if (isSynthetic) {
        syntheticCount += 1;
      } else {
        nonSyntheticCount += 1;
        const sourceName = (p.source_name ?? '').toLowerCase();
        if (p.source_id === 'SRC-OSM-01' || sourceName.includes('openstreetmap')) {
          osmCount += 1;
        }
      }
      if (p.total_power_kw === null || p.total_power_kw === undefined) {
        unknownPowerCount += 1;
      }
      if (!p.reported_status || p.reported_status.toLowerCase() === 'unknown') {
        unknownStatusCount += 1;
      }
      if (p.qa_status === 'needs_review' || p.qa_status === 'rejected') {
        needsReviewCount += 1;
      }
      if (p.station_accessibility === 'yes') {
        publicAccessCount += 1;
      }
    }

    const returnedCount = features.length;
    const total = stations?.pagination?.total ?? returnedCount;

    return {
      total,
      returnedCount,
      nonSyntheticCount,
      actualCount: nonSyntheticCount,
      osmCount,
      syntheticCount,
      unknownPowerCount,
      unknownStatusCount,
      needsReviewCount,
      publicAccessCount,
    };
  }, [stations]);

  return {
    loading,
    lastSyncedAt,
    health,
    healthError,
    zones,
    zonesError,
    stations,
    stationsError,
    scenario,
    scenarioRequest,
    currentScenarioKey,
    updateScenario,
    resetScenario,
    activeOptimisation,
    optimisationScenarioKey,
    defaultOptimisation: activeOptimisation,
    optimisationLoading,
    optimisationError,
    optimisationGate,
    optimisationExportSupport,
    rerunOptimisation,
    isApiReachable,
    isDbConnected,
    stationSummary,
    analytics,
    analyticsProvenance,
    displayMode,
    analyticsRunId: analytics.activeRunId,
    setAnalyticsRunId,
    analyticsRun: currentAnalyticsRun,
    zoneMetricsByCode: currentZoneMetricsByCode,
    analyticsLoading: analytics.loading,
    analyticsError: analytics.error,
    refresh,
  };
}
