import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ISOLATED_MOCK_RUN_IDS } from '../mocks/analyticsMocks';
import {
  createAnalyticsRunResult,
  fetchAllZoneAnalyticsMetricsResult,
  fetchAnalyticsRunResult,
} from '../services/analyticsApi';
import {
  AnalyticsCalculationStatus,
  AnalyticsMockPresetId,
  AnalyticsRunRequest,
  AnalyticsSourceMode,
  StoredAnalyticsRunResponse,
  ZoneAnalyticsMetrics,
} from '../types/analytics';
import { ApiErrorInfo, PaginationMeta } from '../types/api';

export type AnalyticsLifecycleStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface AnalyticsStatusCounts {
  total: number;
  complete: number;
  incomplete: number;
  unavailable: number;
  syntheticCount: number;
}

export interface AnalyticsRunState {
  /** Explicit provenance source: live FastAPI persistence vs isolated contract mock */
  sourceMode: AnalyticsSourceMode;
  mockPreset: AnalyticsMockPresetId;
  activeRunId: string | null;
  activeRun: StoredAnalyticsRunResponse | null;
  zoneMetrics: ZoneAnalyticsMetrics[];
  zoneMetricsByCode: Record<string, ZoneAnalyticsMetrics>;
  zoneMetricsPagination: PaginationMeta | null;
  /** Strictly zones with calculation_status === 'complete' and non-null gai_score, sorted descending */
  rankedCompleteZones: ZoneAnalyticsMetrics[];
  /** Zones with incomplete or unavailable GAI (visible but never ranked) */
  unrankedZones: ZoneAnalyticsMetrics[];
  statusCounts: AnalyticsStatusCounts;
  calculationStatus: AnalyticsCalculationStatus | null;
  status: AnalyticsLifecycleStatus;
  loading: boolean;
  creatingRun: boolean;
  error: ApiErrorInfo | null;
  /** Explicit synthetic inclusion preference for POST /api/v1/analytics/runs (defaults to false) */
  includeSynthetic: boolean | null;
  loadRun: (runId: string, overrideSourceMode?: AnalyticsSourceMode) => Promise<boolean>;
  createAndLoadRun: (request?: AnalyticsRunRequest) => Promise<string | null>;
  setSourceMode: (mode: AnalyticsSourceMode) => void;
  setMockPreset: (preset: AnalyticsMockPresetId) => void;
  setIncludeSynthetic: (value: boolean | null) => void;
  clearRun: () => void;
  refreshRun: () => void;
}

export interface UseAnalyticsRunOptions {
  initialSourceMode?: AnalyticsSourceMode;
  initialRunId?: string | null;
  initialMockPreset?: AnalyticsMockPresetId;
}

function readInitialEnvConfig(): {
  envMockMode: boolean;
  envDefaultRunId: string | null;
} {
  const env = (import.meta as unknown as { env?: Record<string, string> }).env;
  const envMockMode = env?.VITE_ANALYTICS_MOCK_MODE === 'true';
  const rawRunId = env?.VITE_DEFAULT_ANALYTICS_RUN_ID?.trim() || null;
  return { envMockMode, envDefaultRunId: rawRunId };
}

function readUrlRunId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const val = params.get('run_id')?.trim();
    return val || null;
  } catch {
    return null;
  }
}

export function useAnalyticsRun(options?: UseAnalyticsRunOptions): AnalyticsRunState {
  const envConfig = useMemo(() => readInitialEnvConfig(), []);
  const resolvedInitialMode: AnalyticsSourceMode =
    options?.initialSourceMode ?? (envConfig.envMockMode ? 'mock' : 'live');
  const resolvedInitialPreset: AnalyticsMockPresetId =
    options?.initialMockPreset ?? 'mixed_pune_run';

  const [sourceMode, setSourceModeState] = useState<AnalyticsSourceMode>(resolvedInitialMode);
  const [mockPreset, setMockPresetState] = useState<AnalyticsMockPresetId>(resolvedInitialPreset);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [activeRun, setActiveRun] = useState<StoredAnalyticsRunResponse | null>(null);
  const [zoneMetrics, setZoneMetrics] = useState<ZoneAnalyticsMetrics[]>([]);
  const [zoneMetricsPagination, setZoneMetricsPagination] = useState<PaginationMeta | null>(null);
  const [status, setStatus] = useState<AnalyticsLifecycleStatus>('idle');
  const [creatingRun, setCreatingRun] = useState<boolean>(false);
  const [error, setError] = useState<ApiErrorInfo | null>(null);
  const [includeSynthetic, setIncludeSynthetic] = useState<boolean | null>(false);

  const requestSeqRef = useRef<number>(0);
  const sourceModeRef = useRef<AnalyticsSourceMode>(sourceMode);
  const mockPresetRef = useRef<AnalyticsMockPresetId>(mockPreset);
  const activeRunIdRef = useRef<string | null>(activeRunId);

  sourceModeRef.current = sourceMode;
  mockPresetRef.current = mockPreset;
  activeRunIdRef.current = activeRunId;

  const loadRun = useCallback(
    async (runId: string, overrideSourceMode?: AnalyticsSourceMode): Promise<boolean> => {
      const trimmed = runId.trim();
      const targetMode = overrideSourceMode ?? sourceModeRef.current;
      const reqSeq = ++requestSeqRef.current;

      // Immediately clear previous run data so stale metrics are never shown during fetch
      setActiveRunId(trimmed || null);
      setActiveRun(null);
      setZoneMetrics([]);
      setZoneMetricsPagination(null);
      setError(null);
      setStatus('loading');

      const [runRes, metricsRes] = await Promise.all([
        fetchAnalyticsRunResult(trimmed, { sourceMode: targetMode }),
        fetchAllZoneAnalyticsMetricsResult(trimmed, { sourceMode: targetMode }),
      ]);

      if (reqSeq !== requestSeqRef.current) {
        return false;
      }

      if (!runRes.ok) {
        setActiveRun(null);
        setZoneMetrics([]);
        setZoneMetricsPagination(null);
        setError(runRes.error);
        setStatus('error');
        return false;
      }

      if (!metricsRes.ok) {
        setActiveRun(null);
        setZoneMetrics([]);
        setZoneMetricsPagination(null);
        setError(metricsRes.error);
        setStatus('error');
        return false;
      }

      setActiveRunId(runRes.data.run_id);
      setActiveRun(runRes.data);
      setZoneMetrics(metricsRes.data.zones);
      setZoneMetricsPagination(metricsRes.data.pagination);
      setError(null);
      setStatus('ready');
      return true;
    },
    []
  );

  const createAndLoadRun = useCallback(
    async (request?: AnalyticsRunRequest): Promise<string | null> => {
      const targetMode = sourceModeRef.current;
      const targetPreset = mockPresetRef.current;
      const reqSeq = ++requestSeqRef.current;

      setCreatingRun(true);
      setError(null);
      setStatus('loading');
      setActiveRun(null);
      setZoneMetrics([]);
      setZoneMetricsPagination(null);

      const payload: AnalyticsRunRequest = {
        include_synthetic:
          request?.include_synthetic !== undefined ? request.include_synthetic : includeSynthetic,
        ...(request?.zone_codes !== undefined ? { zone_codes: request.zone_codes } : {}),
      };

      const createRes = await createAnalyticsRunResult(payload, {
        sourceMode: targetMode,
        mockPreset: targetPreset,
      });

      if (reqSeq !== requestSeqRef.current) {
        return null;
      }

      if (!createRes.ok) {
        setCreatingRun(false);
        setError(createRes.error);
        setStatus('error');
        return null;
      }

      const createdRunId = createRes.data.run_id;
      const loaded = await loadRun(createdRunId, targetMode);
      setCreatingRun(false);
      return loaded ? createdRunId : null;
    },
    [includeSynthetic, loadRun]
  );

  const clearRun = useCallback(() => {
    requestSeqRef.current += 1;
    setActiveRunId(null);
    setActiveRun(null);
    setZoneMetrics([]);
    setZoneMetricsPagination(null);
    setError(null);
    setCreatingRun(false);
    setStatus('idle');
  }, []);

  const setSourceMode = useCallback(
    (mode: AnalyticsSourceMode) => {
      if (mode === sourceModeRef.current) return;
      sourceModeRef.current = mode;
      setSourceModeState(mode);
      if (mode === 'mock') {
        void loadRun(ISOLATED_MOCK_RUN_IDS[mockPresetRef.current], 'mock');
      } else {
        clearRun();
      }
    },
    [clearRun, loadRun]
  );

  const setMockPreset = useCallback(
    (preset: AnalyticsMockPresetId) => {
      mockPresetRef.current = preset;
      setMockPresetState(preset);
      if (sourceModeRef.current === 'mock') {
        void loadRun(ISOLATED_MOCK_RUN_IDS[preset], 'mock');
      }
    },
    [loadRun]
  );

  const refreshRun = useCallback(() => {
    const currentId = activeRunIdRef.current;
    if (currentId) {
      void loadRun(currentId, sourceModeRef.current);
    }
  }, [loadRun]);

  // Initial load: explicit initialRunId > URL ?run_id=... > VITE_DEFAULT_ANALYTICS_RUN_ID > env mock mode
  const hasInitializedRef = useRef<boolean>(false);
  useEffect(() => {
    if (hasInitializedRef.current) return;
    hasInitializedRef.current = true;

    const initialId =
      options?.initialRunId !== undefined
        ? options.initialRunId
        : resolvedInitialMode === 'mock'
        ? ISOLATED_MOCK_RUN_IDS[resolvedInitialPreset]
        : readUrlRunId() ?? envConfig.envDefaultRunId;

    if (initialId) {
      void loadRun(initialId, resolvedInitialMode);
    }
  }, [
    envConfig.envDefaultRunId,
    loadRun,
    options?.initialRunId,
    resolvedInitialMode,
    resolvedInitialPreset,
  ]);

  const zoneMetricsByCode = useMemo<Record<string, ZoneAnalyticsMetrics>>(() => {
    const map: Record<string, ZoneAnalyticsMetrics> = {};
    for (const z of zoneMetrics) {
      map[z.zone_code] = z;
    }
    return map;
  }, [zoneMetrics]);

  // Per contract: rank ONLY zones with calculation_status === 'complete' and non-null gai_score
  const rankedCompleteZones = useMemo<ZoneAnalyticsMetrics[]>(() => {
    return zoneMetrics
      .filter((z) => z.calculation_status === 'complete' && z.gai_score !== null)
      .sort((a, b) => {
        const diff = (b.gai_score as number) - (a.gai_score as number);
        return diff !== 0 ? diff : a.zone_code.localeCompare(b.zone_code);
      });
  }, [zoneMetrics]);

  const unrankedZones = useMemo<ZoneAnalyticsMetrics[]>(() => {
    return zoneMetrics
      .filter((z) => z.calculation_status !== 'complete' || z.gai_score === null)
      .sort((a, b) => a.zone_code.localeCompare(b.zone_code));
  }, [zoneMetrics]);

  const statusCounts = useMemo<AnalyticsStatusCounts>(() => {
    let complete = 0;
    let incomplete = 0;
    let unavailable = 0;
    let syntheticCount = 0;

    for (const z of zoneMetrics) {
      if (z.calculation_status === 'complete') complete += 1;
      else if (z.calculation_status === 'incomplete') incomplete += 1;
      else unavailable += 1;

      if (z.is_synthetic === true || z.data_status === 'synthetic') {
        syntheticCount += 1;
      }
    }

    return {
      total: zoneMetrics.length,
      complete,
      incomplete,
      unavailable,
      syntheticCount,
    };
  }, [zoneMetrics]);

  const calculationStatus = activeRun?.calculation_status ?? null;
  const loading = status === 'loading' || creatingRun;

  return {
    sourceMode,
    mockPreset,
    activeRunId,
    activeRun,
    zoneMetrics,
    zoneMetricsByCode,
    zoneMetricsPagination,
    rankedCompleteZones,
    unrankedZones,
    statusCounts,
    calculationStatus,
    status,
    loading,
    creatingRun,
    error,
    includeSynthetic,
    loadRun,
    createAndLoadRun,
    setSourceMode,
    setMockPreset,
    setIncludeSynthetic,
    clearRun,
    refreshRun,
  };
}
