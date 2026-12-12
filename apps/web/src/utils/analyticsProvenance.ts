import { StoredAnalyticsRunResponse, ZoneAnalyticsMetrics } from '../types/api';

/**
 * Extracts provenance_snapshot.orchestration.effective_include_synthetic_inputs
 * from a persisted analytics run. Returns boolean only when explicitly boolean;
 * missing/null/invalid provenance returns null (fail-closed).
 */
export function getEffectiveIncludeSyntheticInputs(
  analyticsRun: StoredAnalyticsRunResponse | null
): boolean | null {
  if (!analyticsRun) return null;
  const provSnapshot = analyticsRun.provenance_snapshot;
  if (!provSnapshot || typeof provSnapshot !== 'object') return null;
  const orchestration = (provSnapshot as Record<string, unknown>).orchestration;
  if (!orchestration || typeof orchestration !== 'object') return null;
  const flag = (orchestration as Record<string, unknown>).effective_include_synthetic_inputs;
  return typeof flag === 'boolean' ? flag : null;
}

/**
 * Verifies at render time that the loaded analyticsRun matches the active analyticsRunId.
 */
export function isAnalyticsRunCurrent(
  analyticsRunId: string | null,
  analyticsRun: StoredAnalyticsRunResponse | null
): boolean {
  if (!analyticsRunId || !analyticsRun) return false;
  return analyticsRun.run_id.trim().toLowerCase() === analyticsRunId.trim().toLowerCase();
}

/**
 * Filters persisted zone metrics according to strict mode isolation:
 * - Real-Data Mode (`isDemoMode === false`): requires effective_include_synthetic_inputs === false
 *   and row-level `is_synthetic === false && data_status !== 'synthetic'`. Fails closed otherwise.
 * - Illustrative Demo Mode and Synthetic Analytics Opt-In: allow persisted synthetic runs only
 *   where `effective_include_synthetic_inputs === true` and row-level synthetic provenance agrees.
 */
export function filterZoneMetricsForMode(params: {
  isDemoMode: boolean;
  isSyntheticAnalyticsMode?: boolean;
  analyticsRunId: string | null;
  analyticsRun: StoredAnalyticsRunResponse | null;
  rawZoneMetricsByCode: Record<string, ZoneAnalyticsMetrics>;
}): {
  isRunEligible: boolean;
  zoneMetricsByCode: Record<string, ZoneAnalyticsMetrics>;
} {
  const {
    isDemoMode,
    isSyntheticAnalyticsMode = false,
    analyticsRunId,
    analyticsRun,
    rawZoneMetricsByCode,
  } = params;

  if (!isAnalyticsRunCurrent(analyticsRunId, analyticsRun)) {
    return { isRunEligible: false, zoneMetricsByCode: {} };
  }

  const effectiveIncludeSynthetic = getEffectiveIncludeSyntheticInputs(analyticsRun);
  if (effectiveIncludeSynthetic === null) {
    return { isRunEligible: false, zoneMetricsByCode: {} };
  }

  if (!isDemoMode && !isSyntheticAnalyticsMode) {
    // Strict Real-Data Mode: block synthetic or unverified-provenance metrics
    if (effectiveIncludeSynthetic !== false) {
      return { isRunEligible: false, zoneMetricsByCode: {} };
    }
    const filtered: Record<string, ZoneAnalyticsMetrics> = {};
    for (const [code, metric] of Object.entries(rawZoneMetricsByCode)) {
      if (metric.is_synthetic !== false || metric.data_status === 'synthetic') {
        continue;
      }
      filtered[code] = metric;
    }
    return { isRunEligible: true, zoneMetricsByCode: filtered };
  }

  // Illustrative Demo Mode: allow persisted synthetic analytics runs without touching Real-Data Mode
  if (effectiveIncludeSynthetic !== true) {
    return { isRunEligible: false, zoneMetricsByCode: {} };
  }
  const syntheticFiltered: Record<string, ZoneAnalyticsMetrics> = {};
  for (const [code, metric] of Object.entries(rawZoneMetricsByCode)) {
    if (metric.is_synthetic === true || metric.data_status === 'synthetic') {
      syntheticFiltered[code] = metric;
    }
  }
  return { isRunEligible: true, zoneMetricsByCode: syntheticFiltered };
}


/**
 * Formats an exact persisted backend GAI score without rounding away backend precision.
 */
export function formatExactGaiScore(score: number | null | undefined): string {
  if (typeof score !== 'number' || !Number.isFinite(score)) {
    return 'N/A';
  }
  return String(score);
}
