import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchHealth,
  fetchStationsResult,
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

export interface StationSourceSummary {
  total: number;
  actualCount: number;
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
  updateScenario: (patch: Partial<OptimisationScenarioParams>) => void;
  resetScenario: () => void;
  activeOptimisation: MCLPResult | null;
  /** @deprecated Alias for activeOptimisation kept for backward compatibility */
  defaultOptimisation: MCLPResult | null;
  optimisationLoading: boolean;
  optimisationError: ApiErrorInfo | null;
  rerunOptimisation: () => void;
  isApiReachable: boolean;
  isDbConnected: boolean;
  stationSummary: StationSourceSummary;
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
  const [activeOptimisation, setActiveOptimisation] = useState<MCLPResult | null>(null);
  const [optimisationLoading, setOptimisationLoading] = useState<boolean>(true);
  const [optimisationError, setOptimisationError] = useState<ApiErrorInfo | null>(null);

  const [reloadToken, setReloadToken] = useState<number>(0);
  const [optimisationReloadToken, setOptimisationReloadToken] = useState<number>(0);
  const hasRunInitialOptimisationRef = useRef<boolean>(false);

  const scenarioRequest = useMemo<PuneOptimisationRequest>(
    () => toOptimisationRequest(scenario),
    [scenario]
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
    const delayMs = hasRunInitialOptimisationRef.current ? 180 : 0;
    hasRunInitialOptimisationRef.current = true;

    const execute = () => {
      if (!active) return;
      setOptimisationLoading(true);
      setOptimisationError(null);

      runOptimisationResult(scenarioRequest)
        .then((optRes) => {
          if (!active) return;
          if (optRes.ok) {
            setActiveOptimisation(optRes.data);
            setOptimisationError(null);
          } else {
            setActiveOptimisation(null);
            setOptimisationError(optRes.error);
          }
          setLastSyncedAt(new Date().toLocaleTimeString());
        })
        .finally(() => {
          if (active) {
            setOptimisationLoading(false);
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
  }, [scenarioRequest, optimisationReloadToken, reloadToken]);

  const loading = coreLoading || initialOptPending;

  const isApiReachable = Boolean(
    health ||
      zones ||
      stations ||
      activeOptimisation ||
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
    let actualCount = 0;
    let osmCount = 0;
    let syntheticCount = 0;
    let unknownPowerCount = 0;
    let unknownStatusCount = 0;
    let needsReviewCount = 0;
    let publicAccessCount = 0;

    for (const f of features) {
      const p = f.properties;
      if (p.is_synthetic) {
        syntheticCount += 1;
      } else {
        actualCount += 1;
      }
      if (p.source_id === 'SRC-OSM-01' || p.source_name.toLowerCase().includes('openstreetmap')) {
        osmCount += 1;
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

    return {
      total: stations?.pagination?.total ?? features.length,
      actualCount,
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
    updateScenario,
    resetScenario,
    activeOptimisation,
    defaultOptimisation: activeOptimisation,
    optimisationLoading,
    optimisationError,
    rerunOptimisation,
    isApiReachable,
    isDbConnected,
    stationSummary,
    refresh,
  };
}
