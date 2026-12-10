import {
  AnalyticsCalculationStatus,
  AnalyticsDataStatus,
  GAIComponentName,
  ZoneAnalyticsMetrics,
} from '../types/analytics';

export interface BadgeMeta {
  label: string;
  shortLabel: string;
  badgeClass: string;
  description: string;
}

export interface PersistedGaiTier {
  label: 'High Gap' | 'Moderate Gap' | 'Low Gap';
  color: string;
  badgeClass: string;
}

export interface MetricAvailabilitySummary {
  sum: number | null;
  reportedCount: number;
  totalCount: number;
  isPartial: boolean;
  isUnavailable: boolean;
}

export interface MapZoneAnalyticsViewModel {
  zoneCode: string;
  metrics: ZoneAnalyticsMetrics | null;
  isRankable: boolean;
  rank: number | null;
  gaiScore: number | null;
  tier: PersistedGaiTier | null;
  calculationStatus: AnalyticsCalculationStatus | null;
  dataStatus: AnalyticsDataStatus | null;
  isSynthetic: boolean | null;
  missingComponents: GAIComponentName[];
  sourceNames: string[];
  qaFlags: string[];
}

export const GAI_COMPONENT_LABELS: Record<GAIComponentName, string> = {
  energy_deficit: 'Energy Deficit',
  ev_to_charger_ratio: 'EV / Charger Ratio',
  traffic_throughput: 'Traffic Throughput',
  grid_risk: 'Grid Risk',
};

export function formatGaiComponentLabel(component: GAIComponentName): string {
  return GAI_COMPONENT_LABELS[component];
}

/**
 * Formats nullable numeric metrics while preserving `0` and rendering `null` as `Unavailable`.
 */
export function formatAnalyticsNumber(
  value: number | null | undefined,
  options?: {
    maximumFractionDigits?: number;
    minimumFractionDigits?: number;
    suffix?: string;
  }
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'Unavailable';
  }
  const formatted = value.toLocaleString(undefined, {
    maximumFractionDigits: options?.maximumFractionDigits ?? 1,
    minimumFractionDigits: options?.minimumFractionDigits ?? 0,
  });
  return options?.suffix ? `${formatted}${options.suffix}` : formatted;
}

/**
 * Formats a normalized [0, 1] GAI component score without recalculating or substituting zero.
 */
export function formatNormalizedScore(score: number | null | undefined): string {
  if (score === null || score === undefined || !Number.isFinite(score)) {
    return 'Unavailable';
  }
  return score.toFixed(2);
}

/**
 * Formats a persisted 0..100 GAI score strictly when calculation_status === 'complete'.
 */
export function formatPersistedGaiScore(
  score: number | null | undefined,
  calculationStatus: AnalyticsCalculationStatus | null | undefined
): string {
  if (
    calculationStatus !== 'complete' ||
    score === null ||
    score === undefined ||
    !Number.isFinite(score)
  ) {
    return 'Unavailable';
  }
  return score.toFixed(1);
}

/**
 * Classifies a persisted GAI score into a visual priority tier ONLY when complete.
 * Never ranks or assigns tiers to incomplete or unavailable zones.
 */
export function getPersistedGaiTier(
  score: number | null | undefined,
  calculationStatus: AnalyticsCalculationStatus | null | undefined
): PersistedGaiTier | null {
  if (
    calculationStatus !== 'complete' ||
    score === null ||
    score === undefined ||
    !Number.isFinite(score)
  ) {
    return null;
  }
  if (score >= 70) {
    return {
      label: 'High Gap',
      color: '#e11d48',
      badgeClass: 'bg-rose-50 text-rose-700 border border-rose-200',
    };
  }
  if (score >= 50) {
    return {
      label: 'Moderate Gap',
      color: '#d97706',
      badgeClass: 'bg-amber-50 text-amber-800 border border-amber-200',
    };
  }
  return {
    label: 'Low Gap',
    color: '#059669',
    badgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
  };
}

/**
 * GAI completeness status badge — strictly separate from data verification status.
 */
export function getCalculationStatusMeta(status: AnalyticsCalculationStatus): BadgeMeta {
  switch (status) {
    case 'complete':
      return {
        label: 'Complete GAI',
        shortLabel: 'Complete',
        badgeClass: 'bg-emerald-50 text-emerald-800 border border-emerald-200',
        description: 'All four GAI component scores and final gai_score are persisted.',
      };
    case 'incomplete':
      return {
        label: 'Incomplete GAI',
        shortLabel: 'Incomplete',
        badgeClass: 'bg-amber-50 text-amber-800 border border-amber-200',
        description: 'Some GAI components are missing; gai_score is null and zone is unranked.',
      };
    case 'unavailable':
      return {
        label: 'Unavailable GAI',
        shortLabel: 'Unavailable',
        badgeClass: 'bg-slate-100 text-slate-700 border border-slate-300',
        description: 'All GAI components and final gai_score are unavailable (null).',
      };
  }
}

/**
 * Provenance `data_status` badge — distinct from `is_synthetic` and `calculation_status`.
 */
export function getAnalyticsDataStatusMeta(status: AnalyticsDataStatus): BadgeMeta {
  switch (status) {
    case 'verified':
      return {
        label: 'Verified Data',
        shortLabel: 'verified',
        badgeClass: 'bg-emerald-50 text-emerald-800 border border-emerald-200',
        description: 'Persisted inputs classified as verified by source governance.',
      };
    case 'provisional':
      return {
        label: 'Provisional Data',
        shortLabel: 'provisional',
        badgeClass: 'bg-sky-50 text-sky-800 border border-sky-200',
        description: 'Persisted inputs are provisional and subject to calibration.',
      };
    case 'curated_seed':
      return {
        label: 'Curated Seed',
        shortLabel: 'curated_seed',
        badgeClass: 'bg-indigo-50 text-indigo-800 border border-indigo-200',
        description: 'Curated pilot seed inputs; not independently field-verified.',
      };
    case 'synthetic':
      return {
        label: 'Synthetic Data',
        shortLabel: 'synthetic',
        badgeClass: 'bg-purple-50 text-purple-800 border border-purple-200',
        description: 'Includes synthetic inputs; explicitly labeled as non-observed.',
      };
    case 'unknown':
      return {
        label: 'Data Status Unknown',
        shortLabel: 'unknown',
        badgeClass: 'bg-slate-100 text-slate-600 border border-slate-300',
        description: 'Measurement provenance classification is unknown.',
      };
  }
}

/**
 * Synthetic flag badge — never infers verification from `is_synthetic === false`.
 */
export function getSyntheticFlagMeta(isSynthetic: boolean | null | undefined): BadgeMeta {
  if (isSynthetic === true) {
    return {
      label: 'Synthetic (is_synthetic=true)',
      shortLabel: 'Synthetic',
      badgeClass: 'bg-purple-50 text-purple-800 border border-purple-200',
      description: 'Contains synthetic data inputs (is_synthetic=true).',
    };
  }
  if (isSynthetic === false) {
    return {
      label: 'Non-Synthetic (is_synthetic=false)',
      shortLabel: 'Non-Synthetic',
      badgeClass: 'bg-slate-100 text-slate-700 border border-slate-200',
      description:
        'No synthetic inputs flagged (is_synthetic=false); does not imply independent verification.',
    };
  }
  return {
    label: 'Synthetic Flag Unknown (null)',
    shortLabel: 'Synthetic: Unknown',
    badgeClass: 'bg-slate-100 text-slate-500 border border-slate-200',
    description: 'Synthetic-data inclusion flag is null/unknown.',
  };
}

/**
 * Summarizes an additive persisted metric across zones without converting nulls to zero.
 * Returns `sum: null` when no zones report the metric, and `isPartial: true` when only
 * a subset of zones have non-null persisted values.
 */
export function summarizePersistedMetric(
  zones: ZoneAnalyticsMetrics[],
  field:
    | 'ev_count'
    | 'demand_kwh_day'
    | 'supply_kwh_day'
    | 'deficit_kwh_day'
    | 'charger_count'
): MetricAvailabilitySummary {
  const totalCount = zones.length;
  let reportedCount = 0;
  let sum = 0;

  for (const zone of zones) {
    const val = zone[field];
    if (typeof val === 'number' && Number.isFinite(val)) {
      sum += val;
      reportedCount += 1;
    }
  }

  if (reportedCount === 0) {
    return {
      sum: null,
      reportedCount: 0,
      totalCount,
      isPartial: false,
      isUnavailable: true,
    };
  }

  return {
    sum,
    reportedCount,
    totalCount,
    isPartial: reportedCount < totalCount,
    isUnavailable: false,
  };
}

/**
 * Read-only adapter helper for MapsView coordination (Anas).
 * Looks up a canonical zone's persisted analytics result, rank (only if complete),
 * and provenance without performing any client-side calculations.
 */
export function getZoneAnalyticsForMap(
  zoneCode: string,
  metricsByCode: Record<string, ZoneAnalyticsMetrics>,
  rankedCompleteZones: ZoneAnalyticsMetrics[]
): MapZoneAnalyticsViewModel {
  const metrics = metricsByCode[zoneCode] ?? null;
  if (!metrics) {
    return {
      zoneCode,
      metrics: null,
      isRankable: false,
      rank: null,
      gaiScore: null,
      tier: null,
      calculationStatus: null,
      dataStatus: null,
      isSynthetic: null,
      missingComponents: [],
      sourceNames: [],
      qaFlags: [],
    };
  }

  const isRankable = metrics.calculation_status === 'complete' && metrics.gai_score !== null;
  const rankIdx = isRankable
    ? rankedCompleteZones.findIndex((z) => z.zone_code === zoneCode)
    : -1;

  return {
    zoneCode,
    metrics,
    isRankable,
    rank: rankIdx >= 0 ? rankIdx + 1 : null,
    gaiScore: isRankable ? metrics.gai_score : null,
    tier: getPersistedGaiTier(metrics.gai_score, metrics.calculation_status),
    calculationStatus: metrics.calculation_status,
    dataStatus: metrics.data_status,
    isSynthetic: metrics.is_synthetic,
    missingComponents: metrics.missing_components,
    sourceNames: metrics.source_names ?? [],
    qaFlags: metrics.qa_flags ?? [],
  };
}
