import { StoredAnalyticsRunResponse, ZoneAnalyticsMetrics } from '../types/api';
import {
  filterZoneMetricsForMode,
  getEffectiveIncludeSyntheticInputs,
  isAnalyticsRunCurrent,
} from './analyticsProvenance';
import { toCanonicalZoneCode, formatExactGaiScore } from './analyticsProvenance';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

function makeMetric(overrides: Partial<ZoneAnalyticsMetrics>): ZoneAnalyticsMetrics {
  return {
    zone_code: 'PNQ-PAZ-01',
    data_status: 'verified',
    demand_kwh_day: 48000,
    supply_kwh_day: 18000,
    deficit_kwh_day: 30000,
    ev_count: 12000,
    charger_count: 14,
    ev_to_charger_ratio: 857.1,
    traffic_throughput: 95000,
    traffic_metric: 'avg_daily_pcu',
    traffic_source: 'pune_traffic_feed',
    grid_risk: 0.42,
    grid_risk_metric: 'feeder_load_ratio',
    grid_risk_source: 'msedcl_feeder_snapshot',
    gai_components: {
      energy_deficit_score: 0.72,
      ev_to_charger_ratio_score: 0.68,
      traffic_throughput_score: 0.64,
      grid_risk_score: 0.42,
      weights: {
        energy_deficit: 0.35,
        ev_to_charger_ratio: 0.25,
        traffic_throughput: 0.25,
        grid_risk: 0.15,
      },
    },
    gai_score: 64.5,
    missing_components: [],
    calculation_status: 'complete',
    model_version: 'gai-v1.0.0',
    source_ids: ['src-1'],
    source_names: ['Canonical Pune Dataset'],
    is_synthetic: false,
    qa_flags: [],
    ...overrides,
  };
}

function makeRun(
  runId: string,
  effectiveIncludeSynthetic: unknown
): StoredAnalyticsRunResponse {
  return {
    run_id: runId,
    calculation_status: 'complete',
    model_version: 'gai-v1.0.0',
    zones: [],
    request_snapshot: {
      zone_codes: ['PNQ-PAZ-01'],
      include_synthetic: typeof effectiveIncludeSynthetic === 'boolean' ? effectiveIncludeSynthetic : null,
    },
    scenario_snapshot: {},
    provenance_snapshot:
      effectiveIncludeSynthetic === undefined
        ? {}
        : {
            orchestration: {
              effective_include_synthetic_inputs: effectiveIncludeSynthetic,
            },
          },
    created_at: '2026-12-10T10:00:00Z',
    completed_at: '2026-12-10T10:00:02Z',
  };
}

export function runAnalyticsProvenanceTests(): void {
  const runA = '11111111-1111-1111-1111-111111111111';
  const runB = '22222222-2222-2222-2222-222222222222';

  // 1. Provenance flag extraction (fail-closed on non-boolean / missing)
  assert(getEffectiveIncludeSyntheticInputs(null) === null, 'null run must return null');
  assert(
    getEffectiveIncludeSyntheticInputs(makeRun(runA, undefined)) === null,
    'missing orchestration must return null'
  );
  assert(
    getEffectiveIncludeSyntheticInputs(makeRun(runA, null)) === null,
    'null effective flag must return null'
  );
  assert(
    getEffectiveIncludeSyntheticInputs(makeRun(runA, 'false')) === null,
    'string "false" must return null'
  );
  assert(
    getEffectiveIncludeSyntheticInputs(makeRun(runA, false)) === false,
    'boolean false must return false'
  );
  assert(
    getEffectiveIncludeSyntheticInputs(makeRun(runA, true)) === true,
    'boolean true must return true'
  );

  // 2. Render-time run_id coupling
  assert(isAnalyticsRunCurrent(null, makeRun(runA, false)) === false, 'null runId must fail');
  assert(isAnalyticsRunCurrent(runA, null) === false, 'null run must fail');
  assert(
    isAnalyticsRunCurrent(runA, makeRun(runB, false)) === false,
    'mismatched run_id must fail'
  );
  assert(
    isAnalyticsRunCurrent(`  ${runA.toUpperCase()} `, makeRun(runA, false)) === true,
    'case/whitespace-normalized matching run_id must pass'
  );

  const realMetric = makeMetric({ zone_code: 'PNQ-PAZ-01', is_synthetic: false, data_status: 'verified' });
  const syntheticMetric = makeMetric({
    zone_code: 'PNQ-PAZ-02',
    is_synthetic: true,
    data_status: 'synthetic',
    qa_flags: ['synthetic_demo_dataset'],
  });
  const unknownProvMetric = makeMetric({
    zone_code: 'PNQ-PAZ-03',
    is_synthetic: null,
    data_status: 'unknown',
  });

  // 3. Real-Data Mode: verified non-synthetic run allows ONLY verified non-synthetic rows
  const realRes = filterZoneMetricsForMode({
    isDemoMode: false,
    analyticsRunId: runA,
    analyticsRun: makeRun(runA, false),
    rawZoneMetricsByCode: {
      'PNQ-PAZ-01': realMetric,
      'PNQ-PAZ-02': syntheticMetric,
      'PNQ-PAZ-03': unknownProvMetric,
    },
  });
  assert(realRes.isRunEligible === true, 'verified non-synthetic run must be eligible in Real-Data Mode');
  assert(Object.keys(realRes.zoneMetricsByCode).length === 1, 'only 1 non-synthetic row allowed');
  assert(Boolean(realRes.zoneMetricsByCode['PNQ-PAZ-01']), 'PNQ-PAZ-01 must be retained');

  // 4. Real-Data Mode: synthetic or missing-provenance run fails closed
  const blockedSynthInReal = filterZoneMetricsForMode({
    isDemoMode: false,
    analyticsRunId: runA,
    analyticsRun: makeRun(runA, true),
    rawZoneMetricsByCode: { 'PNQ-PAZ-02': syntheticMetric },
  });
  assert(blockedSynthInReal.isRunEligible === false, 'synthetic run must fail closed in Real-Data Mode');
  assert(Object.keys(blockedSynthInReal.zoneMetricsByCode).length === 0, 'zero rows allowed');

  const blockedMissingProvInReal = filterZoneMetricsForMode({
    isDemoMode: false,
    analyticsRunId: runA,
    analyticsRun: makeRun(runA, null),
    rawZoneMetricsByCode: { 'PNQ-PAZ-01': realMetric },
  });
  assert(
    blockedMissingProvInReal.isRunEligible === false,
    'missing provenance must fail closed in Real-Data Mode'
  );

  // 5. Render-time stale run_id mismatch fails closed in both modes
  const staleSwitch = filterZoneMetricsForMode({
    isDemoMode: false,
    analyticsRunId: runB,
    analyticsRun: makeRun(runA, false),
    rawZoneMetricsByCode: { 'PNQ-PAZ-01': realMetric },
  });
  assert(staleSwitch.isRunEligible === false, 'stale run_id mismatch must fail closed');

  // 6. Illustrative Demo Mode: allows persisted synthetic runs and excludes real runs
  const demoSynthRes = filterZoneMetricsForMode({
    isDemoMode: true,
    analyticsRunId: runA,
    analyticsRun: makeRun(runA, true),
    rawZoneMetricsByCode: {
      'PNQ-PAZ-01': realMetric,
      'PNQ-PAZ-02': syntheticMetric,
    },
  });
  assert(demoSynthRes.isRunEligible === true, 'synthetic run must be eligible in Demo Mode');
  assert(Object.keys(demoSynthRes.zoneMetricsByCode).length === 1, 'only synthetic row retained in Demo Mode');
  assert(Boolean(demoSynthRes.zoneMetricsByCode['PNQ-PAZ-02']), 'PNQ-PAZ-02 must be retained in Demo Mode');
}

runAnalyticsProvenanceTests();

// 7. Canonical zone code mapping across all 10 zones (PNQ-PAZ-01..10 & Z01..Z10)
for (let i = 1; i <= 10; i += 1) {
  const padded = String(i).padStart(2, '0');
  const canonical = `PNQ-PAZ-${padded}`;
  const legacy = `Z${padded}`;
  assert(toCanonicalZoneCode(canonical) === canonical, `Expected ${canonical} to resolve to ${canonical}`);
  assert(toCanonicalZoneCode(legacy) === canonical, `Expected ${legacy} to resolve to ${canonical}`);
  assert(
    toCanonicalZoneCode(legacy.toLowerCase()) === canonical,
    `Expected ${legacy.toLowerCase()} to resolve to ${canonical}`
  );
}
assert(toCanonicalZoneCode('UNKNOWN-99') === null, 'Unknown zone code should return null');

// 8. Exact persisted GAI score formatting (preserves backend decimals, returns N/A when missing)
assert(formatExactGaiScore(74.62) === '74.62', 'Should preserve decimal precision');
assert(formatExactGaiScore(68) === '68', 'Should preserve integer score');
assert(formatExactGaiScore(null) === 'N/A', 'Null score should format as N/A');
assert(formatExactGaiScore(undefined) === 'N/A', 'Undefined score should format as N/A');

console.log('analyticsProvenance unit tests passed (all assertions verified)!');
