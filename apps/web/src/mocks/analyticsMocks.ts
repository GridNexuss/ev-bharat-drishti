/**
 * ISOLATED ANALYTICS CONTRACT MOCKS
 *
 * These fixtures strictly conform to `services/api/app/schemas/analytics.py` and
 * `docs/analytics-integration-contract.md`. They are isolated behind explicit
 * `sourceMode === 'mock'` opt-in and are NEVER substituted silently for live
 * FastAPI responses.
 */

import {
  AnalyticsCalculationStatus,
  AnalyticsMockPresetId,
  AnalyticsRunRequest,
  AnalyticsRunResponse,
  GAIComponentWeights,
  PaginatedZoneAnalyticsMetricsResponse,
  StoredAnalyticsRunResponse,
  ZoneAnalyticsMetrics,
  ZoneAnalyticsMetricsQueryParams,
} from '../types/analytics';
import { ApiResult } from '../types/api';

export const PROVISIONAL_GAI_WEIGHTS: GAIComponentWeights = {
  energy_deficit: 0.35,
  ev_to_charger_ratio: 0.25,
  traffic_throughput: 0.25,
  grid_risk: 0.15,
};

export const ISOLATED_MOCK_RUN_IDS: Record<AnalyticsMockPresetId, string> = {
  mixed_pune_run: '11111111-1111-4111-8111-111111111101',
  complete_pune_run: '11111111-1111-4111-8111-111111111102',
  unavailable_pune_run: '11111111-1111-4111-8111-111111111103',
};

export const ISOLATED_MOCK_PRESETS: {
  id: AnalyticsMockPresetId;
  runId: string;
  label: string;
  description: string;
}[] = [
  {
    id: 'mixed_pune_run',
    runId: ISOLATED_MOCK_RUN_IDS.mixed_pune_run,
    label: 'Mixed (Complete + Incomplete + Unavailable)',
    description:
      'Exercises complete rankings, missing grid/zero-charger incomplete zones, unavailable zones, and explicit synthetic labels.',
  },
  {
    id: 'complete_pune_run',
    runId: ISOLATED_MOCK_RUN_IDS.complete_pune_run,
    label: 'All Complete Run',
    description: 'All canonical Pune zones complete with persisted scores and source provenance.',
  },
  {
    id: 'unavailable_pune_run',
    runId: ISOLATED_MOCK_RUN_IDS.unavailable_pune_run,
    label: 'All Unavailable Run',
    description: 'All zones unavailable with JSON nulls preserved (never converted to zero).',
  },
];

const CANONICAL_PUNE_ZONE_CODES = [
  'PNQ-PAZ-01',
  'PNQ-PAZ-02',
  'PNQ-PAZ-03',
  'PNQ-PAZ-04',
  'PNQ-PAZ-05',
  'PNQ-PAZ-06',
  'PNQ-PAZ-07',
  'PNQ-PAZ-08',
  'PNQ-PAZ-09',
  'PNQ-PAZ-10',
] as const;

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MOCK_MODEL_VERSION = 'contract-mock-v0.1.0';

function cloneValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function deriveAggregateCalculationStatus(
  zones: ZoneAnalyticsMetrics[]
): AnalyticsCalculationStatus {
  if (zones.length === 0) return 'unavailable';
  if (zones.every((z) => z.calculation_status === 'complete')) return 'complete';
  if (zones.every((z) => z.calculation_status === 'unavailable')) return 'unavailable';
  return 'incomplete';
}

function makeUnavailableZone(
  zoneCode: string,
  options?: {
    dataStatus?: ZoneAnalyticsMetrics['data_status'];
    isSynthetic?: boolean | null;
    sourceIds?: string[] | null;
    sourceNames?: string[] | null;
    qaFlags?: string[] | null;
  }
): ZoneAnalyticsMetrics {
  return {
    zone_code: zoneCode,
    data_status: options?.dataStatus ?? 'unknown',
    demand_kwh_day: null,
    supply_kwh_day: null,
    deficit_kwh_day: null,
    ev_count: null,
    charger_count: null,
    ev_to_charger_ratio: null,
    traffic_throughput: null,
    traffic_metric: null,
    traffic_source: null,
    grid_risk: null,
    grid_risk_metric: null,
    grid_risk_source: null,
    gai_components: {
      energy_deficit_score: null,
      ev_to_charger_ratio_score: null,
      traffic_throughput_score: null,
      grid_risk_score: null,
      weights: { ...PROVISIONAL_GAI_WEIGHTS },
    },
    gai_score: null,
    missing_components: [
      'energy_deficit',
      'ev_to_charger_ratio',
      'traffic_throughput',
      'grid_risk',
    ],
    calculation_status: 'unavailable',
    model_version: MOCK_MODEL_VERSION,
    source_ids: options?.sourceIds ?? null,
    source_names: options?.sourceNames ?? null,
    is_synthetic: options?.isSynthetic ?? null,
    qa_flags: options?.qaFlags ?? ['zone_inputs_unavailable', 'contract_mock_fixture'],
  };
}

/**
 * Persisted static contract-compliant zone fixtures for the mixed Pune run.
 * Note: All numeric values and scores are pre-computed static fixture values
 * mirroring backend persisted snapshots — no analytics math runs in the browser.
 */
const MIXED_PUNE_ZONES: ZoneAnalyticsMetrics[] = [
  {
    zone_code: 'PNQ-PAZ-01',
    data_status: 'provisional',
    demand_kwh_day: 14820,
    supply_kwh_day: 4620,
    deficit_kwh_day: 10200,
    ev_count: 11420,
    charger_count: 14,
    ev_to_charger_ratio: 815.71,
    traffic_throughput: 68400,
    traffic_metric: 'avg_daily_pcu_corridor',
    traffic_source: 'PMC Mobility Baseline (Provisional)',
    grid_risk: 0.72,
    grid_risk_metric: 'feeder_peak_utilization_ratio',
    grid_risk_source: 'MSEDCL Pune Circle Feeder Report',
    gai_components: {
      energy_deficit_score: 0.91,
      ev_to_charger_ratio_score: 0.86,
      traffic_throughput_score: 0.84,
      grid_risk_score: 0.72,
      weights: { ...PROVISIONAL_GAI_WEIGHTS },
    },
    gai_score: 85.2,
    missing_components: [],
    calculation_status: 'complete',
    model_version: MOCK_MODEL_VERSION,
    source_ids: ['SRC-OSM-01', 'SRC-VAHAN-01', 'SRC-MSEDCL-01'],
    source_names: [
      'OpenStreetMap Pune Charging Snapshot',
      'VAHAN District Registration Extract',
      'MSEDCL Pune Circle Feeder Report',
    ],
    is_synthetic: false,
    qa_flags: ['provisional_traffic_calibration', 'contract_mock_fixture'],
  },
  {
    zone_code: 'PNQ-PAZ-02',
    data_status: 'provisional',
    demand_kwh_day: 11640,
    supply_kwh_day: 4980,
    deficit_kwh_day: 6660,
    ev_count: 9180,
    charger_count: 16,
    ev_to_charger_ratio: 573.75,
    traffic_throughput: 54200,
    traffic_metric: 'avg_daily_pcu_corridor',
    traffic_source: 'PMC Mobility Baseline (Provisional)',
    grid_risk: 0.58,
    grid_risk_metric: 'feeder_peak_utilization_ratio',
    grid_risk_source: 'MSEDCL Pune Circle Feeder Report',
    gai_components: {
      energy_deficit_score: 0.74,
      ev_to_charger_ratio_score: 0.69,
      traffic_throughput_score: 0.71,
      grid_risk_score: 0.58,
      weights: { ...PROVISIONAL_GAI_WEIGHTS },
    },
    gai_score: 69.6,
    missing_components: [],
    calculation_status: 'complete',
    model_version: MOCK_MODEL_VERSION,
    source_ids: ['SRC-OSM-01', 'SRC-VAHAN-01'],
    source_names: [
      'OpenStreetMap Pune Charging Snapshot',
      'VAHAN District Registration Extract',
    ],
    is_synthetic: false,
    qa_flags: ['contract_mock_fixture'],
  },
  {
    zone_code: 'PNQ-PAZ-03',
    data_status: 'curated_seed',
    demand_kwh_day: 13250,
    supply_kwh_day: 5100,
    deficit_kwh_day: 8150,
    ev_count: 10340,
    charger_count: 15,
    ev_to_charger_ratio: 689.33,
    traffic_throughput: 61500,
    traffic_metric: 'avg_daily_pcu_corridor',
    traffic_source: 'PCMC Arterial Traffic Count',
    grid_risk: 0.66,
    grid_risk_metric: 'feeder_peak_utilization_ratio',
    grid_risk_source: 'MSEDCL Bhosari Industrial Feeder',
    gai_components: {
      energy_deficit_score: 0.83,
      ev_to_charger_ratio_score: 0.78,
      traffic_throughput_score: 0.76,
      grid_risk_score: 0.66,
      weights: { ...PROVISIONAL_GAI_WEIGHTS },
    },
    gai_score: 77.5,
    missing_components: [],
    calculation_status: 'complete',
    model_version: MOCK_MODEL_VERSION,
    source_ids: ['SRC-OSM-01', 'SRC-SEED-PCMC'],
    source_names: ['OpenStreetMap Pune Charging Snapshot', 'PCMC Curated Industrial Seed'],
    is_synthetic: false,
    qa_flags: ['curated_seed_demand_input', 'contract_mock_fixture'],
  },
  {
    zone_code: 'PNQ-PAZ-04',
    data_status: 'verified',
    demand_kwh_day: 8420,
    supply_kwh_day: 6120,
    deficit_kwh_day: 2300,
    ev_count: 6850,
    charger_count: 22,
    ev_to_charger_ratio: 311.36,
    traffic_throughput: 46800,
    traffic_metric: 'avg_daily_pcu_corridor',
    traffic_source: 'PMC Smart City Corridor Sensor',
    grid_risk: 0.41,
    grid_risk_metric: 'feeder_peak_utilization_ratio',
    grid_risk_source: 'MSEDCL Central Substation Audit',
    gai_components: {
      energy_deficit_score: 0.38,
      ev_to_charger_ratio_score: 0.42,
      traffic_throughput_score: 0.59,
      grid_risk_score: 0.41,
      weights: { ...PROVISIONAL_GAI_WEIGHTS },
    },
    gai_score: 44.7,
    missing_components: [],
    calculation_status: 'complete',
    model_version: MOCK_MODEL_VERSION,
    source_ids: ['SRC-OSM-01', 'SRC-PMC-SMART-01', 'SRC-MSEDCL-02'],
    source_names: [
      'OpenStreetMap Pune Charging Snapshot',
      'PMC Smart City Corridor Sensor',
      'MSEDCL Central Substation Audit',
    ],
    is_synthetic: false,
    qa_flags: ['contract_mock_fixture'],
  },
  {
    // Incomplete zone: missing grid_risk component -> gai_score MUST be null
    zone_code: 'PNQ-PAZ-05',
    data_status: 'provisional',
    demand_kwh_day: 7910,
    supply_kwh_day: 3250,
    deficit_kwh_day: 4660,
    ev_count: 6410,
    charger_count: 11,
    ev_to_charger_ratio: 582.73,
    traffic_throughput: 39400,
    traffic_metric: 'avg_daily_pcu_corridor',
    traffic_source: 'PMC Mobility Baseline (Provisional)',
    grid_risk: null,
    grid_risk_metric: null,
    grid_risk_source: null,
    gai_components: {
      energy_deficit_score: 0.62,
      ev_to_charger_ratio_score: 0.67,
      traffic_throughput_score: 0.51,
      grid_risk_score: null,
      weights: { ...PROVISIONAL_GAI_WEIGHTS },
    },
    gai_score: null,
    missing_components: ['grid_risk'],
    calculation_status: 'incomplete',
    model_version: MOCK_MODEL_VERSION,
    source_ids: ['SRC-OSM-01', 'SRC-VAHAN-01'],
    source_names: [
      'OpenStreetMap Pune Charging Snapshot',
      'VAHAN District Registration Extract',
    ],
    is_synthetic: false,
    qa_flags: ['missing_grid_headroom_feed', 'contract_mock_fixture'],
  },
  {
    zone_code: 'PNQ-PAZ-06',
    data_status: 'verified',
    demand_kwh_day: 9120,
    supply_kwh_day: 5480,
    deficit_kwh_day: 3640,
    ev_count: 7490,
    charger_count: 19,
    ev_to_charger_ratio: 394.21,
    traffic_throughput: 51200,
    traffic_metric: 'avg_daily_pcu_corridor',
    traffic_source: 'PMC Airport Corridor Sensor',
    grid_risk: 0.49,
    grid_risk_metric: 'feeder_peak_utilization_ratio',
    grid_risk_source: 'MSEDCL Nagar Road Feeder Audit',
    gai_components: {
      energy_deficit_score: 0.52,
      ev_to_charger_ratio_score: 0.51,
      traffic_throughput_score: 0.64,
      grid_risk_score: 0.49,
      weights: { ...PROVISIONAL_GAI_WEIGHTS },
    },
    gai_score: 54.3,
    missing_components: [],
    calculation_status: 'complete',
    model_version: MOCK_MODEL_VERSION,
    source_ids: ['SRC-OSM-01', 'SRC-PMC-AIRPORT-01'],
    source_names: [
      'OpenStreetMap Pune Charging Snapshot',
      'PMC Airport Corridor Sensor',
    ],
    is_synthetic: false,
    qa_flags: ['contract_mock_fixture'],
  },
  {
    // Explicitly labeled synthetic inputs (data_status="synthetic", is_synthetic=true)
    zone_code: 'PNQ-PAZ-07',
    data_status: 'synthetic',
    demand_kwh_day: 12890,
    supply_kwh_day: 4410,
    deficit_kwh_day: 8480,
    ev_count: 9920,
    charger_count: 12,
    ev_to_charger_ratio: 826.67,
    traffic_throughput: 59800,
    traffic_metric: 'avg_daily_pcu_corridor',
    traffic_source: 'Synthetic Corridor Supplement (Pilot Fixture)',
    grid_risk: 0.74,
    grid_risk_metric: 'feeder_peak_utilization_ratio',
    grid_risk_source: 'Synthetic Feeder Estimate (Pilot Fixture)',
    gai_components: {
      energy_deficit_score: 0.85,
      ev_to_charger_ratio_score: 0.88,
      traffic_throughput_score: 0.77,
      grid_risk_score: 0.74,
      weights: { ...PROVISIONAL_GAI_WEIGHTS },
    },
    gai_score: 82.1,
    missing_components: [],
    calculation_status: 'complete',
    model_version: MOCK_MODEL_VERSION,
    source_ids: ['SRC-OSM-01', 'SRC-SYNTH-PILOT-07'],
    source_names: [
      'OpenStreetMap Pune Charging Snapshot',
      'Synthetic Pilot Corridor Supplement',
    ],
    is_synthetic: true,
    qa_flags: ['synthetic_inputs_included', 'contract_mock_fixture'],
  },
  {
    // Zero-charger edge case: charger_count=0 MUST preserve ev_to_charger_ratio=null
    zone_code: 'PNQ-PAZ-08',
    data_status: 'provisional',
    demand_kwh_day: 7340,
    supply_kwh_day: 0,
    deficit_kwh_day: 7340,
    ev_count: 5890,
    charger_count: 0,
    ev_to_charger_ratio: null,
    traffic_throughput: 44100,
    traffic_metric: 'avg_daily_pcu_corridor',
    traffic_source: 'NH-48 Katraj South Traffic Count',
    grid_risk: 0.61,
    grid_risk_metric: 'feeder_peak_utilization_ratio',
    grid_risk_source: 'MSEDCL Katraj Feeder Baseline',
    gai_components: {
      energy_deficit_score: 0.79,
      ev_to_charger_ratio_score: null,
      traffic_throughput_score: 0.61,
      grid_risk_score: 0.61,
      weights: { ...PROVISIONAL_GAI_WEIGHTS },
    },
    gai_score: null,
    missing_components: ['ev_to_charger_ratio'],
    calculation_status: 'incomplete',
    model_version: MOCK_MODEL_VERSION,
    source_ids: ['SRC-OSM-01', 'SRC-NH48-01'],
    source_names: ['OpenStreetMap Pune Charging Snapshot', 'NH-48 Katraj South Traffic Count'],
    is_synthetic: false,
    qa_flags: ['zero_chargers_ratio_null', 'contract_mock_fixture'],
  },
  // Unavailable zone with unknown data_status and null provenance
  makeUnavailableZone('PNQ-PAZ-09', {
    dataStatus: 'unknown',
    isSynthetic: null,
    sourceIds: null,
    sourceNames: null,
    qaFlags: ['zone_inputs_unavailable', 'contract_mock_fixture'],
  }),
  // Unavailable zone with synthetic boundary provenance preserved
  makeUnavailableZone('PNQ-PAZ-10', {
    dataStatus: 'synthetic',
    isSynthetic: true,
    sourceIds: ['SRC-SYNTH-BOUNDARY-10'],
    sourceNames: ['GridNexus Pilot Zone Fixture (WGS84)'],
    qaFlags: ['synthetic_boundary_no_analytics_inputs', 'contract_mock_fixture'],
  }),
];

const COMPLETE_PUNE_ZONES: ZoneAnalyticsMetrics[] = MIXED_PUNE_ZONES.map((z) => {
  if (z.calculation_status === 'complete') return cloneValue(z);
  const overrides: Record<string, Partial<ZoneAnalyticsMetrics>> = {
    'PNQ-PAZ-05': {
      grid_risk: 0.54,
      grid_risk_metric: 'feeder_peak_utilization_ratio',
      grid_risk_source: 'MSEDCL Kothrud Feeder Audit',
      gai_components: {
        energy_deficit_score: 0.62,
        ev_to_charger_ratio_score: 0.67,
        traffic_throughput_score: 0.51,
        grid_risk_score: 0.54,
        weights: { ...PROVISIONAL_GAI_WEIGHTS },
      },
      gai_score: 59.3,
      missing_components: [],
      calculation_status: 'complete',
      qa_flags: ['contract_mock_fixture'],
    },
    'PNQ-PAZ-08': {
      supply_kwh_day: 1920,
      deficit_kwh_day: 5420,
      charger_count: 6,
      ev_to_charger_ratio: 981.67,
      gai_components: {
        energy_deficit_score: 0.72,
        ev_to_charger_ratio_score: 0.89,
        traffic_throughput_score: 0.61,
        grid_risk_score: 0.61,
        weights: { ...PROVISIONAL_GAI_WEIGHTS },
      },
      gai_score: 71.9,
      missing_components: [],
      calculation_status: 'complete',
      qa_flags: ['contract_mock_fixture'],
    },
    'PNQ-PAZ-09': {
      data_status: 'provisional',
      demand_kwh_day: 6420,
      supply_kwh_day: 2400,
      deficit_kwh_day: 4020,
      ev_count: 4950,
      charger_count: 8,
      ev_to_charger_ratio: 618.75,
      traffic_throughput: 48900,
      traffic_metric: 'avg_daily_pcu_corridor',
      traffic_source: 'NH-60 Chakan Corridor Sensor',
      grid_risk: 0.52,
      grid_risk_metric: 'feeder_peak_utilization_ratio',
      grid_risk_source: 'MSEDCL Chakan MIDC Feeder',
      gai_components: {
        energy_deficit_score: 0.58,
        ev_to_charger_ratio_score: 0.65,
        traffic_throughput_score: 0.63,
        grid_risk_score: 0.52,
        weights: { ...PROVISIONAL_GAI_WEIGHTS },
      },
      gai_score: 60.1,
      missing_components: [],
      calculation_status: 'complete',
      source_ids: ['SRC-OSM-01', 'SRC-NH60-01'],
      source_names: ['OpenStreetMap Pune Charging Snapshot', 'NH-60 Chakan Corridor Sensor'],
      is_synthetic: false,
      qa_flags: ['contract_mock_fixture'],
    },
    'PNQ-PAZ-10': {
      data_status: 'curated_seed',
      demand_kwh_day: 4180,
      supply_kwh_day: 2150,
      deficit_kwh_day: 2030,
      ev_count: 3120,
      charger_count: 7,
      ev_to_charger_ratio: 445.71,
      traffic_throughput: 64200,
      traffic_metric: 'avg_daily_pcu_corridor',
      traffic_source: 'MSRDC Expressway Toll Count',
      grid_risk: 0.44,
      grid_risk_metric: 'feeder_peak_utilization_ratio',
      grid_risk_source: 'MSEDCL Lonavala Substation',
      gai_components: {
        energy_deficit_score: 0.36,
        ev_to_charger_ratio_score: 0.49,
        traffic_throughput_score: 0.81,
        grid_risk_score: 0.44,
        weights: { ...PROVISIONAL_GAI_WEIGHTS },
      },
      gai_score: 51.7,
      missing_components: [],
      calculation_status: 'complete',
      source_ids: ['SRC-OSM-01', 'SRC-MSRDC-01'],
      source_names: ['OpenStreetMap Pune Charging Snapshot', 'MSRDC Expressway Toll Count'],
      is_synthetic: false,
      qa_flags: ['contract_mock_fixture'],
    },
  };
  return cloneValue({ ...z, ...(overrides[z.zone_code] ?? {}) });
});

const UNAVAILABLE_PUNE_ZONES: ZoneAnalyticsMetrics[] = CANONICAL_PUNE_ZONE_CODES.map((code) =>
  makeUnavailableZone(code)
);

function buildPresetStoredRun(preset: AnalyticsMockPresetId): StoredAnalyticsRunResponse {
  const zones =
    preset === 'complete_pune_run'
      ? cloneValue(COMPLETE_PUNE_ZONES)
      : preset === 'unavailable_pune_run'
      ? cloneValue(UNAVAILABLE_PUNE_ZONES)
      : cloneValue(MIXED_PUNE_ZONES);

  const sortedZones = [...zones].sort((a, b) => a.zone_code.localeCompare(b.zone_code));
  const includeSynthetic = preset === 'unavailable_pune_run' ? false : true;

  return {
    run_id: ISOLATED_MOCK_RUN_IDS[preset],
    calculation_status: deriveAggregateCalculationStatus(sortedZones),
    model_version: MOCK_MODEL_VERSION,
    zones: sortedZones,
    request_snapshot: {
      zone_codes: null,
      include_synthetic: includeSynthetic,
    },
    scenario_snapshot: {
      note: 'Scenario schema pending engine/API agreement; provisional snapshot only.',
    },
    provenance_snapshot: {
      is_mock_fixture: true,
      contract_mock_preset: preset,
      orchestration: {
        effective_include_synthetic_inputs: includeSynthetic,
      },
      synthetic_policy: includeSynthetic
        ? 'synthetic_inputs_explicitly_labeled'
        : 'synthetic_inputs_excluded',
      warning: 'Isolated frontend contract mock — not persisted live backend analytics.',
    },
    created_at: '2026-12-10T10:00:00Z',
    completed_at: '2026-12-10T10:00:01Z',
  };
}

let mockRunCounter = 100;
const mockRunStore = new Map<string, StoredAnalyticsRunResponse>();

function ensureSeededMockStore(): void {
  if (mockRunStore.size > 0) return;
  (['mixed_pune_run', 'complete_pune_run', 'unavailable_pune_run'] as const).forEach((preset) => {
    const run = buildPresetStoredRun(preset);
    mockRunStore.set(run.run_id, run);
  });
}

export function resetAnalyticsMockStore(): void {
  mockRunStore.clear();
  mockRunCounter = 100;
  ensureSeededMockStore();
}

function nextMockUuid(): string {
  mockRunCounter += 1;
  const suffix = String(mockRunCounter).padStart(12, '0');
  return `22222222-2222-4222-8222-${suffix}`;
}

export async function mockCreateAnalyticsRun(
  payload: AnalyticsRunRequest = {},
  preset: AnalyticsMockPresetId = 'mixed_pune_run'
): Promise<ApiResult<AnalyticsRunResponse>> {
  ensureSeededMockStore();

  let requestedZoneCodes: string[] | null = null;
  if (payload.zone_codes !== undefined && payload.zone_codes !== null) {
    if (!Array.isArray(payload.zone_codes) || payload.zone_codes.length === 0) {
      return {
        ok: false,
        error: {
          status: 422,
          kind: 'validation',
          message: 'Invalid parameters for analytics run (zone_codes must contain at least 1 zone code).',
        },
      };
    }
    const normalized = payload.zone_codes.map((c) => c.trim());
    if (normalized.some((c) => !c)) {
      return {
        ok: false,
        error: {
          status: 422,
          kind: 'validation',
          message: 'Invalid parameters for analytics run (zone_codes must not contain blank identifiers).',
        },
      };
    }
    if (new Set(normalized).size !== normalized.length) {
      return {
        ok: false,
        error: {
          status: 422,
          kind: 'validation',
          message: 'Invalid parameters for analytics run (zone_codes must not contain duplicate identifiers).',
        },
      };
    }
    const canonicalSet = new Set<string>(CANONICAL_PUNE_ZONE_CODES);
    const unknown = normalized.filter((c) => !canonicalSet.has(c));
    if (unknown.length > 0) {
      return {
        ok: false,
        error: {
          status: 422,
          kind: 'validation',
          message: `Invalid parameters for analytics run (unknown zone_codes: ${unknown.join(', ')}).`,
        },
      };
    }
    requestedZoneCodes = normalized;
  }

  const baseZones =
    preset === 'complete_pune_run'
      ? cloneValue(COMPLETE_PUNE_ZONES)
      : preset === 'unavailable_pune_run'
      ? cloneValue(UNAVAILABLE_PUNE_ZONES)
      : cloneValue(MIXED_PUNE_ZONES);

  const includeSynthetic = payload.include_synthetic ?? null;
  const effectiveIncludeSynthetic = includeSynthetic === true;
  const filteredZones = (
    requestedZoneCodes
      ? baseZones.filter((z) => requestedZoneCodes?.includes(z.zone_code))
      : baseZones
  )
    .map((zone) => {
      // Never silently drop a zone when synthetic inputs are excluded; represent it as unavailable.
      if (!effectiveIncludeSynthetic && (zone.is_synthetic === true || zone.data_status === 'synthetic')) {
        return makeUnavailableZone(zone.zone_code, {
          dataStatus: 'unknown',
          isSynthetic: false,
          sourceIds: null,
          sourceNames: null,
          qaFlags: ['synthetic_inputs_excluded_by_request', 'contract_mock_fixture'],
        });
      }
      return zone;
    })
    .sort((a, b) => a.zone_code.localeCompare(b.zone_code));

  const runId = nextMockUuid();
  const nowIso = new Date().toISOString();
  const aggregateStatus = deriveAggregateCalculationStatus(filteredZones);

  const storedRun: StoredAnalyticsRunResponse = {
    run_id: runId,
    calculation_status: aggregateStatus,
    model_version: MOCK_MODEL_VERSION,
    zones: filteredZones,
    request_snapshot: {
      zone_codes: requestedZoneCodes,
      include_synthetic: includeSynthetic,
    },
    scenario_snapshot: {
      note: 'Isolated contract mock snapshot; backend scenario contract pending.',
    },
    provenance_snapshot: {
      is_mock_fixture: true,
      contract_mock_preset: preset,
      include_synthetic: includeSynthetic,
      orchestration: {
        effective_include_synthetic_inputs: effectiveIncludeSynthetic,
      },
      warning: 'Isolated frontend contract mock — not live backend analytics.',
    },
    created_at: nowIso,
    completed_at: nowIso,
  };

  mockRunStore.set(runId, storedRun);

  return {
    ok: true,
    status: 201,
    data: cloneValue({
      run_id: storedRun.run_id,
      calculation_status: storedRun.calculation_status,
      model_version: storedRun.model_version,
      zones: storedRun.zones,
    }),
  };
}

export async function mockGetAnalyticsRun(
  runId: string
): Promise<ApiResult<StoredAnalyticsRunResponse>> {
  ensureSeededMockStore();
  const trimmed = runId.trim();
  if (!UUID_REGEX.test(trimmed)) {
    return {
      ok: false,
      error: {
        status: 422,
        kind: 'validation',
        message: 'Invalid parameters for analytics run (run_id must be a valid UUID).',
      },
    };
  }
  const stored = mockRunStore.get(trimmed);
  if (!stored) {
    return {
      ok: false,
      error: {
        status: 404,
        kind: 'not_found',
        message: 'Analytics run not found',
      },
    };
  }
  return {
    ok: true,
    status: 200,
    data: cloneValue(stored),
  };
}

export async function mockGetZoneAnalyticsMetrics(
  params: ZoneAnalyticsMetricsQueryParams
): Promise<ApiResult<PaginatedZoneAnalyticsMetricsResponse>> {
  ensureSeededMockStore();
  const trimmedRunId = params.run_id.trim();
  if (!UUID_REGEX.test(trimmedRunId)) {
    return {
      ok: false,
      error: {
        status: 422,
        kind: 'validation',
        message: 'Invalid parameters for zone analytics metrics (run_id must be a valid UUID).',
      },
    };
  }

  const limit = params.limit ?? 100;
  const offset = params.offset ?? 0;

  if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
    return {
      ok: false,
      error: {
        status: 422,
        kind: 'validation',
        message: 'Invalid parameters for zone analytics metrics (limit must be an integer between 1 and 500).',
      },
    };
  }
  if (!Number.isInteger(offset) || offset < 0) {
    return {
      ok: false,
      error: {
        status: 422,
        kind: 'validation',
        message: 'Invalid parameters for zone analytics metrics (offset must be a non-negative integer).',
      },
    };
  }
  if (params.zone_code !== undefined && !params.zone_code.trim()) {
    return {
      ok: false,
      error: {
        status: 422,
        kind: 'validation',
        message: 'Invalid parameters for zone analytics metrics (zone_code must not be blank).',
      },
    };
  }

  const stored = mockRunStore.get(trimmedRunId);
  if (!stored) {
    return {
      ok: false,
      error: {
        status: 404,
        kind: 'not_found',
        message: 'Analytics run not found',
      },
    };
  }

  const ordered = [...stored.zones].sort((a, b) => a.zone_code.localeCompare(b.zone_code));
  const filtered = params.zone_code
    ? ordered.filter((z) => z.zone_code === params.zone_code)
    : ordered;

  const page = filtered.slice(offset, offset + limit);

  return {
    ok: true,
    status: 200,
    data: cloneValue({
      zones: page,
      pagination: {
        limit,
        offset,
        returned: page.length,
        total: filtered.length,
      },
    }),
  };
}
