import { useCallback, useEffect, useMemo, useState } from 'react';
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
  StationFeature,
  ZoneFeature,
} from '../types/api';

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
  defaultOptimisation: MCLPResult | null;
  optimisationError: ApiErrorInfo | null;
  isApiReachable: boolean;
  isDbConnected: boolean;
  stationSummary: StationSourceSummary;
  refresh: () => void;
}

const DEFAULT_OPTIMISATION_PAYLOAD = {
  budget_inr: 25000000,
  max_travel_minutes: 15.0,
  avg_speed_kmph: 25.0,
};

export function useBackendData(): BackendDataState {
  const [loading, setLoading] = useState<boolean>(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<ApiErrorInfo | null>(null);
  const [zones, setZones] = useState<GeoJSONFeatureCollection<ZoneFeature> | null>(null);
  const [zonesError, setZonesError] = useState<ApiErrorInfo | null>(null);
  const [stations, setStations] = useState<GeoJSONFeatureCollection<StationFeature> | null>(null);
  const [stationsError, setStationsError] = useState<ApiErrorInfo | null>(null);
  const [defaultOptimisation, setDefaultOptimisation] = useState<MCLPResult | null>(null);
  const [optimisationError, setOptimisationError] = useState<ApiErrorInfo | null>(null);
  const [reloadToken, setReloadToken] = useState<number>(0);

  const refresh = useCallback(() => {
    setReloadToken((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);

    Promise.all([
      fetchHealth(),
      fetchZonesResult({ limit: 100 }),
      fetchStationsResult({ limit: 500 }),
      runOptimisationResult(DEFAULT_OPTIMISATION_PAYLOAD),
    ])
      .then(([healthRes, zonesRes, stationsRes, optRes]) => {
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

        if (optRes.ok) {
          setDefaultOptimisation(optRes.data);
          setOptimisationError(null);
        } else {
          setDefaultOptimisation(null);
          setOptimisationError(optRes.error);
        }

        setLastSyncedAt(new Date().toLocaleTimeString());
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [reloadToken]);

  const isApiReachable = Boolean(
    health ||
      zones ||
      stations ||
      defaultOptimisation ||
      (healthError && healthError.status !== null) ||
      (zonesError && zonesError.status !== null) ||
      (stationsError && stationsError.status !== null)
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
    defaultOptimisation,
    optimisationError,
    isApiReachable,
    isDbConnected,
    stationSummary,
    refresh,
  };
}
