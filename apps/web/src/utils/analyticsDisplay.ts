import {
  AnalyticsCalculationStatus,
  AnalyticsDataStatus,
  AnalyticsSourceMode,
  GAIComponentName,
  StoredAnalyticsRunResponse,
  ZoneAnalyticsMetrics,
} from '../types/analytics';

/**
 * Standardized GAI priority classification thresholds shared across all dashboards
 * (Maps, Overview, GAI, and Reports):
 * - High Gap: score >= 70
 * - Moderate Gap: 50 <= score < 70
 * - Low Gap: score < 50
 */
export const GAI_CLASSIFICATION_THRESHOLDS = {
  HIGH_MIN: 70,
  MODERATE_MIN: 50,
} as const;

export type EffectiveDisplayModeId =
  | 'real_data'
  | 'synthetic_analytics'
  | 'contract_mock'
  | 'illustrative_demo';

export interface EffectiveDisplayModeMeta {
  id: EffectiveDisplayModeId;
  /** Full banner / header label (never labels synthetic or mock analytics as "Real Data") */
  label: string;
  /** Compact sidebar / pill badge label */
  shortLabel: string;
  /** Machine-readable provenance token for CSV/audit exports */
  csvDataMode: 'real_data' | 'synthetic_analytics_opt_in' | 'isolated_contract_mock' | 'illustrative_demo';
  /** True only when strictly in Real-Data Mode without synthetic or mock analytics */
  isRealData: boolean;
  /** True when synthetic or mock analytics are active outside Demo Mode */
  isSyntheticOrMock: boolean;
  headerGradientClass: string;
  heroBadgeClass: string;
  sidebarBadgeClass: string;
}

export interface AnalyticsRunProvenanceSummary {
  isMock: boolean;
  /** Verified boolean effective synthetic policy from run provenance/scenario snapshots, or null if missing/conflicting */
  effectiveIncludeSynthetic: boolean | null;
  hasConflictingProvenance: boolean;
  hasSyntheticZoneMetrics: boolean;
  /** True whenever the active run explicitly includes synthetic inputs or synthetic zone records */
  isSyntheticRun: boolean;
  /** True ONLY for live runs explicitly verified non-synthetic at both run and zone levels */
  isVerifiedNonSynthetic: boolean;
}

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
 * Formats nullable numeric metrics while preserving `0` and rendering `null` as `N/A`.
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
    return 'N/A';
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
    return 'N/A';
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
    return 'N/A';
  }
  return score.toFixed(1);
}

/**
 * Classifies a numeric 0..100 GAI score using the standardized dashboard thresholds
 * (High >= 70, Moderate 50-69, Low < 50).
 */
export function classifyGaiTier(score: number): PersistedGaiTier {
  if (score >= GAI_CLASSIFICATION_THRESHOLDS.HIGH_MIN) {
    return {
      label: 'High Gap',
      color: '#e11d48',
      badgeClass: 'bg-rose-50 text-rose-700 border border-rose-200',
    };
  }
  if (score >= GAI_CLASSIFICATION_THRESHOLDS.MODERATE_MIN) {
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
 * Returns true when a persisted or demo GAI score meets the standardized High-Gap threshold (>= 70).
 * For persisted metrics, pass `calculationStatus` so incomplete/unavailable zones never qualify.
 */
export function isHighGapGaiScore(
  score: number | null | undefined,
  calculationStatus?: AnalyticsCalculationStatus | null
): boolean {
  if (calculationStatus !== undefined && calculationStatus !== 'complete') {
    return false;
  }
  return (
    typeof score === 'number' &&
    Number.isFinite(score) &&
    score >= GAI_CLASSIFICATION_THRESHOLDS.HIGH_MIN
  );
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
  return classifyGaiTier(score);
}

/**
 * Inspects persisted analytics run snapshots and zone metrics to determine effective synthetic
 * provenance consistently across optimization gating, MapsView, and UI mode banners.
 */
export function evaluateAnalyticsRunProvenance(
  run: StoredAnalyticsRunResponse | null,
  zones: ZoneAnalyticsMetrics[],
  sourceMode: AnalyticsSourceMode
): AnalyticsRunProvenanceSummary {
  const isMock = sourceMode === 'mock';
  const hasSyntheticZoneMetrics = zones.some(
    (z) => z.is_synthetic === true || z.data_status === 'synthetic'
  );

  if (!run) {
    return {
      isMock,
      effectiveIncludeSynthetic: null,
      hasConflictingProvenance: false,
      hasSyntheticZoneMetrics,
      isSyntheticRun: hasSyntheticZoneMetrics,
      isVerifiedNonSynthetic: false,
    };
  }

  const provSnapshot =
    run.provenance_snapshot && typeof run.provenance_snapshot === 'object'
      ? (run.provenance_snapshot as Record<string, unknown>)
      : null;
  const orchestration =
    provSnapshot?.orchestration && typeof provSnapshot.orchestration === 'object'
      ? (provSnapshot.orchestration as Record<string, unknown>)
      : null;
  const orchestrationEffective =
    typeof orchestration?.effective_include_synthetic_inputs === 'boolean'
      ? orchestration.effective_include_synthetic_inputs
      : null;

  const scenarioSnapshot =
    run.scenario_snapshot && typeof run.scenario_snapshot === 'object'
      ? (run.scenario_snapshot as Record<string, unknown>)
      : null;
  const effectiveScenarioProv =
    scenarioSnapshot?.effective_provenance &&
    typeof scenarioSnapshot.effective_provenance === 'object'
      ? (scenarioSnapshot.effective_provenance as Record<string, unknown>)
      : null;
  const scenarioEffective =
    typeof effectiveScenarioProv?.include_synthetic_inputs === 'boolean'
      ? effectiveScenarioProv.include_synthetic_inputs
      : null;

  const hasConflictingProvenance =
    orchestrationEffective !== null &&
    scenarioEffective !== null &&
    orchestrationEffective !== scenarioEffective;

  const effectiveIncludeSynthetic = hasConflictingProvenance
    ? null
    : orchestrationEffective ?? scenarioEffective;

  const requestSynthetic = run.request_snapshot?.include_synthetic === true;
  const isSyntheticRun =
    effectiveIncludeSynthetic === true || requestSynthetic || hasSyntheticZoneMetrics;

  const isVerifiedNonSynthetic =
    !isMock &&
    !hasConflictingProvenance &&
    effectiveIncludeSynthetic === false &&
    !requestSynthetic &&
    !hasSyntheticZoneMetrics;

  return {
    isMock,
    effectiveIncludeSynthetic,
    hasConflictingProvenance,
    hasSyntheticZoneMetrics,
    isSyntheticRun,
    isVerifiedNonSynthetic,
  };
}

/**
 * Resolves the truthful user-facing display mode across all views and exports.
 * Synthetic analytics and Isolated Contract Mock runs are NEVER labeled as "Real Data".
 */
export function getEffectiveDisplayMode(params: {
  demoMode: boolean;
  analyticsSourceMode: AnalyticsSourceMode;
  isSyntheticRun: boolean;
}): EffectiveDisplayModeMeta {
  if (params.demoMode) {
    return {
      id: 'illustrative_demo',
      label: 'Illustrative Demo Mode',
      shortLabel: 'Demo Mode',
      csvDataMode: 'illustrative_demo',
      isRealData: false,
      isSyntheticOrMock: true,
      headerGradientClass:
        'border-purple-700/60 bg-gradient-to-r from-[#0a1d42] via-[#1c2563] to-[#2e1659]',
      heroBadgeClass: 'border-purple-300/40 bg-purple-500/30 text-purple-100',
      sidebarBadgeClass: 'bg-purple-500/30 text-purple-200 border border-purple-400/40',
    };
  }

  if (params.analyticsSourceMode === 'mock') {
    return {
      id: 'contract_mock',
      label: 'Isolated Contract Mock',
      shortLabel: 'Contract Mock',
      csvDataMode: 'isolated_contract_mock',
      isRealData: false,
      isSyntheticOrMock: true,
      headerGradientClass:
        'border-purple-700/60 bg-gradient-to-r from-[#0a1d42] via-[#1c2563] to-[#2e1659]',
      heroBadgeClass: 'border-purple-300/40 bg-purple-500/30 text-purple-100',
      sidebarBadgeClass: 'bg-purple-500/30 text-purple-200 border border-purple-400/40',
    };
  }

  if (params.isSyntheticRun) {
    return {
      id: 'synthetic_analytics',
      label: 'Synthetic Analytics (Opt-In)',
      shortLabel: 'Synthetic Opt-In',
      csvDataMode: 'synthetic_analytics_opt_in',
      isRealData: false,
      isSyntheticOrMock: true,
      headerGradientClass:
        'border-purple-700/60 bg-gradient-to-r from-[#0a1d42] via-[#24205c] to-[#3b1761]',
      heroBadgeClass: 'border-purple-300/40 bg-purple-500/30 text-purple-100',
      sidebarBadgeClass: 'bg-purple-500/30 text-purple-200 border border-purple-400/40',
    };
  }

  return {
    id: 'real_data',
    label: 'Real-Data Mode',
    shortLabel: 'Real Data',
    csvDataMode: 'real_data',
    isRealData: true,
    isSyntheticOrMock: false,
    headerGradientClass:
      'border-[#163469] bg-gradient-to-r from-[#0a1d42] via-[#102c5e] to-[#0c244f]',
    heroBadgeClass: 'border-sky-300/40 bg-sky-500/20 text-sky-100',
    sidebarBadgeClass: 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/30',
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
