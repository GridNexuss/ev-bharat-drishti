import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchAnalyticsRunResult,
  fetchHealth,
  fetchStationsResult,
  fetchZoneMetricsResult,
  fetchZonesResult,
  runOptimisationResult,
} from '../services/api';
import {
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

export function toOptimisationRequest(
  scenario: OptimisationScenarioParams
): PuneOptimisationRequest {
  return {
    budget_inr: Math.max(0, Math.round(scenario.budgetLakh * 100000)),
    max_travel_minutes: Math.min(60, Math.max(1, scenario.maxTravelMinutes)),
    avg_speed_kmph: Math.min(80, Math.max(1, scenario.avgSpeedKmph)),
  };
}

export function getScenarioKey(request: PuneOptimisationRequest): string {
  return `${request.budget_inr}|${request.max_travel_minutes}|${request.avg_speed_kmph}`;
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
  /** Always null when optimisation is stale/recalculating for newly changed scenario parameters */
  activeOptimisation: MCLPResult | null;
  /** Scenario key that produced activeOptimisation (matches currentScenarioKey when fresh) */
  optimisationScenarioKey: string | null;
  /** @deprecated Alias for activeOptimisation kept for backward compatibility */
  defaultOptimisation: MCLPResult | null;
  optimisationLoading: boolean;
  optimisationError: ApiErrorInfo | null;
  rerunOptimisation: () => void;
  isApiReachable: boolean;
  isDbConnected: boolean;
  stationSummary: StationSourceSummary;
  /** Explicit persisted analytics run_id UUID; null until provided (never inferred) */
  analyticsRunId: string | null;
  setAnalyticsRunId: (runId: string | null) => void;
  analyticsRun: StoredAnalyticsRunResponse | null;
  /** Persisted zone analytics keyed strictly by canonical zone_code */
  zoneMetricsByCode: Record<string, ZoneAnalyticsMetrics>;
  analyticsLoading: boolean;
  analyticsError: ApiErrorInfo | null;
  refresh: () => void;
}

export function useBackendData(): BackendDataState {
  const [coreLoading, setCoreLoading] = useState<boolean>(true);
  const [initialOptPending, setInitialOptPending] = useState<boolean>(true);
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
  const [optimisationLoadingState, setOptimisationLoadingState] = useState<boolean>(true);
  const [optimisationError, setOptimisationError] = useState<ApiErrorInfo | null>(null);

  const [analyticsRunId, setAnalyticsRunIdState] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const param = new URLSearchParams(window.location.search).get('run_id')?.trim();
    return param ? param : null;
  });
  const [analyticsLoadedRunId, setAnalyticsLoadedRunId] = useState<string | null>(null);
  const [analyticsRun, setAnalyticsRun] = useState<StoredAnalyticsRunResponse | null>(null);
  const [zoneMetricsByCode, setZoneMetricsByCode] = useState<Record<string, ZoneAnalyticsMetrics>>({});
  const [analyticsLoading, setAnalyticsLoading] = useState<boolean>(false);
  const [analyticsError, setAnalyticsError] = useState<ApiErrorInfo | null>(null);

  const setAnalyticsRunId = useCallback((runId: string | null) => {
    const trimmed = runId?.trim() || null;
    setAnalyticsRunIdState(trimmed);
  }, []);

  const [reloadToken, setReloadToken] = useState<number>(0);
  const [optimisationReloadToken, setOptimisationReloadToken] = useState<number>(0);
  const hasRunInitialOptimisationRef = useRef<boolean>(false);
  const optimisationRequestSeqRef = useRef<number>(0);
  const analyticsRequestSeqRef = useRef<number>(0);

  const scenarioRequest = useMemo<PuneOptimisationRequest>(
    () => toOptimisationRequest(scenario),
    [scenario]
  );

  const currentScenarioKey = useMemo<string>(
    () => getScenarioKey(scenarioRequest),
    [scenarioRequest]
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
  }, []);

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
    const delayMs = hasRunInitialOptimisationRef.current ? 180 : 0;
    hasRunInitialOptimisationRef.current = true;

    // Immediately invalidate previous scenario result so stale results are never shown
    // alongside newly changed scenario parameters (even during the debounce window).
    setRawOptimisation(null);
    setRawOptimisationKey(null);
    setOptimisationError(null);
    setOptimisationLoadingState(true);

    const execute = () => {
      if (!active || requestSeq !== optimisationRequestSeqRef.current) return;

      runOptimisationResult(scenarioRequest)
        .then((optRes) => {
          if (!active || requestSeq !== optimisationRequestSeqRef.current) return;
          if (optRes.ok) {
            setRawOptimisation(optRes.data);
            setRawOptimisationKey(requestKey);
            setOptimisationError(null);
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
  }, [scenarioRequest, currentScenarioKey, optimisationReloadToken, reloadToken]);

  // Only expose optimisation output when its scenario fingerprint matches the active scenario
  const isOptimisationCurrent =
    rawOptimisation !== null && rawOptimisationKey === currentScenarioKey;
  const activeOptimisation = isOptimisationCurrent ? rawOptimisation : null;
  const optimisationScenarioKey = isOptimisationCurrent ? rawOptimisationKey : null;
  const optimisationLoading =
    optimisationLoadingState || (!isOptimisationCurrent && optimisationError === null);

  const loading = coreLoading || initialOptPending;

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

  useEffect(() => {
    const requestSeq = ++analyticsRequestSeqRef.current;
    const targetRunId = analyticsRunId;

    if (!targetRunId) {
      setAnalyticsLoadedRunId(null);
      setAnalyticsRun(null);
      setZoneMetricsByCode({});
      setAnalyticsError(null);
      setAnalyticsLoading(false);
      return;
    }

    let active = true;
    // Clear stale analytics immediately when run_id changes so old run metrics never flash
    setAnalyticsLoadedRunId(null);
    setAnalyticsRun(null);
    setZoneMetricsByCode({});
    setAnalyticsLoading(true);
    setAnalyticsError(null);

    Promise.all([
      fetchAnalyticsRunResult(targetRunId),
      fetchZoneMetricsResult({ runId: targetRunId, limit: 500 }),
    ])
      .then(([runRes, metricsRes]) => {
        if (!active || requestSeq !== analyticsRequestSeqRef.current) return;

        const runMatchesTarget =
          runRes.ok && runRes.data.run_id.trim().toLowerCase() === targetRunId.toLowerCase();

        if (runMatchesTarget) {
          setAnalyticsRun(runRes.data);
        } else {
          setAnalyticsRun(null);
          setAnalyticsError(
            runRes.ok
              ? {
                  status: 500,
                  kind: 'error',
                  message: `Analytics run metadata mismatch (requested ${targetRunId}, received ${runRes.data.run_id}).`,
                }
              : runRes.error
          );
        }

        if (metricsRes.ok) {
          const map: Record<string, ZoneAnalyticsMetrics> = {};
          for (const item of metricsRes.data.zones) {
            map[item.zone_code] = item;
          }
          setZoneMetricsByCode(map);
          setAnalyticsLoadedRunId(targetRunId);
          if (runMatchesTarget) setAnalyticsError(null);
        } else {
          setZoneMetricsByCode({});
          setAnalyticsLoadedRunId(null);
          setAnalyticsError(metricsRes.error);
        }
      })
      .finally(() => {
        if (active && requestSeq === analyticsRequestSeqRef.current) {
          setAnalyticsLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [analyticsRunId, reloadToken]);

  // Render-time guard: never expose analytics metadata or metrics unless they belong to the active analyticsRunId
  const isAnalyticsCurrentForRunId =
    analyticsRunId !== null &&
    analyticsLoadedRunId !== null &&
    analyticsLoadedRunId.toLowerCase() === analyticsRunId.toLowerCase() &&
    (analyticsRun === null || analyticsRun.run_id.trim().toLowerCase() === analyticsRunId.toLowerCase());

  const currentAnalyticsRun = isAnalyticsCurrentForRunId ? analyticsRun : null;
  const currentZoneMetricsByCode = useMemo(
    () => (isAnalyticsCurrentForRunId ? zoneMetricsByCode : {}),
    [isAnalyticsCurrentForRunId, zoneMetricsByCode]
  );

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
    rerunOptimisation,
    isApiReachable,
    isDbConnected,
    stationSummary,
    analyticsRunId,
    setAnalyticsRunId,
    analyticsRun: currentAnalyticsRun,
    zoneMetricsByCode: currentZoneMetricsByCode,
    analyticsLoading,
    analyticsError,
    refresh,
  };
}
