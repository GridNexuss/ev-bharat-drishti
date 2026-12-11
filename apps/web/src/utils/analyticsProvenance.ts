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
 * - Illustrative Demo Mode (`isDemoMode === true`): allows persisted synthetic runs where
 *   `effective_include_synthetic_inputs === true` and row-level `is_synthetic === true || data_status === 'synthetic'`.
 */
export function filterZoneMetricsForMode(params: {
  isDemoMode: boolean;
  analyticsRunId: string | null;
  analyticsRun: StoredAnalyticsRunResponse | null;
  rawZoneMetricsByCode: Record<string, ZoneAnalyticsMetrics>;
}): {
  isRunEligible: boolean;
  zoneMetricsByCode: Record<string, ZoneAnalyticsMetrics>;
} {
  const { isDemoMode, analyticsRunId, analyticsRun, rawZoneMetricsByCode } = params;

  if (!isAnalyticsRunCurrent(analyticsRunId, analyticsRun)) {
    return { isRunEligible: false, zoneMetricsByCode: {} };
  }

  const effectiveIncludeSynthetic = getEffectiveIncludeSyntheticInputs(analyticsRun);
  if (effectiveIncludeSynthetic === null) {
    return { isRunEligible: false, zoneMetricsByCode: {} };
  }

  if (!isDemoMode) {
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

const LEGACY_PILOT_TO_CANONICAL: Record<string, string> = {
  Z01: 'PNQ-PAZ-01',
  Z02: 'PNQ-PAZ-02',
  Z03: 'PNQ-PAZ-03',
  Z04: 'PNQ-PAZ-04',
  Z05: 'PNQ-PAZ-05',
  Z06: 'PNQ-PAZ-06',
  Z07: 'PNQ-PAZ-07',
  Z08: 'PNQ-PAZ-08',
  Z09: 'PNQ-PAZ-09',
  Z10: 'PNQ-PAZ-10',
};

/**
 * Resolves either a canonical zone code (PNQ-PAZ-01..10) or legacy pilot code (Z01..Z10)
 * to the canonical PNQ-PAZ-XX identifier.
 */
export function toCanonicalZoneCode(code: string | null | undefined): string | null {
  if (!code) return null;
  const normalized = code.trim().toUpperCase();
  if (/^PNQ-PAZ-(0[1-9]|10)$/.test(normalized)) {
    return normalized;
  }
  return LEGACY_PILOT_TO_CANONICAL[normalized] ?? null;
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
