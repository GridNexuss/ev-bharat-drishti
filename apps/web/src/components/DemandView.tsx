import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Bike,
  Bus,
  Car,
  FlaskConical,
  Loader2,
  ShieldCheck,
  SlidersHorizontal,
  Truck,
} from 'lucide-react';
import {
  MONTHLY_TREND,
  PUNE_ZONES,
  STAGE1_ASSUMPTIONS,
  VehicleCategory,
  getZoneDailyDemand,
  getZoneTotalEvs,
} from '../data/puneData';
import { BackendDataState } from '../hooks/useBackendData';
import { ZoneAnalyticsMetrics } from '../types/analytics';
import {
  formatAnalyticsNumber,
  getAnalyticsDataStatusMeta,
  getCalculationStatusMeta,
  getSyntheticFlagMeta,
  summarizePersistedMetric,
} from '../utils/analyticsDisplay';

interface DemandViewProps {
  selectedVehicle: VehicleCategory;
  onSelectVehicle: (v: VehicleCategory) => void;
  backendData: BackendDataState;
  demoMode: boolean;
  onToggleDemoMode: (enabled: boolean) => void;
}

const SEGMENTS: {
  id: Exclude<VehicleCategory, 'All'>;
  label: string;
  desc: string;
  color: string;
  barClass: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  {
    id: 'E-2W',
    label: 'E-2W (2-Wheeler)',
    desc: 'Highest adoption volume, kerbside slow AC charging',
    color: '#0f2d63',
    barClass: 'bg-[#0f2d63]',
    icon: Bike,
  },
  {
    id: 'E-3W',
    label: 'E-3W (3-Wheeler)',
    desc: 'Last-mile freight & autos, shared fast hubs',
    color: '#059669',
    barClass: 'bg-emerald-600',
    icon: Truck,
  },
  {
    id: 'E-4W',
    label: 'E-4W (4-Wheeler)',
    desc: 'IT commuters, cabs & expressway DC fast charging',
    color: '#0284c7',
    barClass: 'bg-sky-600',
    icon: Car,
  },
  {
    id: 'E-Bus',
    label: 'E-Bus (PMPML)',
    desc: 'Dedicated depot overnight & terminal top-ups',
    color: '#d97706',
    barClass: 'bg-amber-600',
    icon: Bus,
  },
];

const CANONICAL_SYNTHETIC_DEMAND_ASSUMPTIONS = [
  { category: 'E-2W', vmtKmDay: 28, energyKwhKm: 0.035, publicShare: 0.12 },
  { category: 'E-3W', vmtKmDay: 85, energyKwhKm: 0.08, publicShare: 0.55 },
  { category: 'E-4W', vmtKmDay: 65, energyKwhKm: 0.14, publicShare: 0.4 },
  { category: 'E-BUS', vmtKmDay: 180, energyKwhKm: 1.25, publicShare: 0.35 },
];

export const DemandView: React.FC<DemandViewProps> = ({
  selectedVehicle,
  onSelectVehicle,
  backendData,
  demoMode,
  onToggleDemoMode,
}) => {
  const [sortBy, setSortBy] = useState<'evs' | 'demand' | 'ratio'>('demand');

  const segmentTotals = useMemo(() => {
    const totals: Record<Exclude<VehicleCategory, 'All'>, { evs: number; demand: number }> = {
      'E-2W': { evs: 0, demand: 0 },
      'E-3W': { evs: 0, demand: 0 },
      'E-4W': { evs: 0, demand: 0 },
      'E-Bus': { evs: 0, demand: 0 },
    };
    PUNE_ZONES.forEach((z) => {
      (Object.keys(totals) as Exclude<VehicleCategory, 'All'>[]).forEach((seg) => {
        totals[seg].evs += z.evs[seg];
        totals[seg].demand += z.dailyDemandKwh[seg];
      });
    });
    const totalEvs = Object.values(totals).reduce((a, b) => a + b.evs, 0);
    const totalDemand = Object.values(totals).reduce((a, b) => a + b.demand, 0);
    return { totals, totalEvs, totalDemand };
  }, []);

  const sortedZones = useMemo(() => {
    const totalSelectedDemand = PUNE_ZONES.reduce(
      (acc, pz) => acc + getZoneDailyDemand(pz, selectedVehicle),
      0
    );
    const rows = PUNE_ZONES.map((z) => {
      const evs = getZoneTotalEvs(z, selectedVehicle);
      const demand = getZoneDailyDemand(z, selectedVehicle);
      const ratio = z.stations > 0 ? Math.round(evs / z.stations) : evs;
      const share = ((demand / (totalSelectedDemand || 1)) * 100).toFixed(1);
      return { zone: z, evs, demand, ratio, share };
    });

    rows.sort((a, b) => {
      if (sortBy === 'evs') return b.evs - a.evs;
      if (sortBy === 'ratio') return b.ratio - a.ratio;
      return b.demand - a.demand;
    });
    return rows;
  }, [selectedVehicle, sortBy]);

  const donutArcs = useMemo(() => {
    const radius = 56;
    const circumference = 2 * Math.PI * radius;
    let offset = 0;
    return SEGMENTS.map((seg) => {
      const val = segmentTotals.totals[seg.id].evs;
      const pct = val / (segmentTotals.totalEvs || 1);
      const dash = pct * circumference;
      const arc = {
        ...seg,
        val,
        pct: Math.round(pct * 1000) / 10,
        dashArray: `${dash} ${circumference - dash}`,
        dashOffset: -offset,
      };
      offset += dash;
      return arc;
    });
  }, [segmentTotals]);

  const maxZoneEvs = Math.max(...PUNE_ZONES.map((z) => getZoneTotalEvs(z, 'All')));
  const maxZoneDemand = Math.max(...PUNE_ZONES.map((z) => getZoneDailyDemand(z, selectedVehicle)));
  const totalPilotStations = PUNE_ZONES.reduce((acc, z) => acc + z.stations, 0);
  const selectedEvTotal =
    selectedVehicle === 'All'
      ? segmentTotals.totalEvs
      : segmentTotals.totals[selectedVehicle].evs;
  const selectedDemandTotal =
    selectedVehicle === 'All'
      ? segmentTotals.totalDemand
      : segmentTotals.totals[selectedVehicle].demand;
  const topDemandZone = sortedZones[0];

  const liveZones = backendData.zones?.features ?? [];
  const analytics = backendData.analytics;
  const hasAnalyticsRun = analytics.status === 'ready' && analytics.activeRun !== null;
  const isAnalyticsMock = analytics.sourceMode === 'mock';
  const displayMode = backendData.displayMode;
  const isSyntheticAnalytics = !demoMode && displayMode.id === 'synthetic_analytics';
  const analyticsRunBadge = analytics.calculationStatus
    ? getCalculationStatusMeta(analytics.calculationStatus)
    : null;

  const persistedEvSummary = useMemo(
    () => summarizePersistedMetric(analytics.zoneMetrics, 'ev_count'),
    [analytics.zoneMetrics]
  );
  const persistedDemandSummary = useMemo(
    () => summarizePersistedMetric(analytics.zoneMetrics, 'demand_kwh_day'),
    [analytics.zoneMetrics]
  );
  const persistedSupplySummary = useMemo(
    () => summarizePersistedMetric(analytics.zoneMetrics, 'supply_kwh_day'),
    [analytics.zoneMetrics]
  );
  const persistedDeficitSummary = useMemo(
    () => summarizePersistedMetric(analytics.zoneMetrics, 'deficit_kwh_day'),
    [analytics.zoneMetrics]
  );

  const canonicalZoneNameByCode = useMemo(() => {
    const map = new Map<string, string>();
    for (const z of liveZones) {
      map.set(z.properties.zone_code, z.properties.zone_name);
    }
    return map;
  }, [liveZones]);

  const topPersistedDemandZone = useMemo(() => {
    let best: ZoneAnalyticsMetrics | null = null;
    for (const z of analytics.zoneMetrics) {
      if (z.demand_kwh_day === null) continue;
      if (!best || (best.demand_kwh_day ?? -1) < z.demand_kwh_day) {
        best = z;
      }
    }
    return best;
  }, [analytics.zoneMetrics]);

  const maxPersistedDemand = useMemo(() => {
    let maxVal = 0;
    for (const z of analytics.zoneMetrics) {
      if (z.demand_kwh_day !== null && z.demand_kwh_day > maxVal) {
        maxVal = z.demand_kwh_day;
      }
    }
    return maxVal;
  }, [analytics.zoneMetrics]);

  // Combine canonical /api/v1/zones with persisted zone metrics by zone_code (preserving all zones)
  const persistedZoneRows = useMemo(() => {
    const seen = new Set<string>();
    const rows: {
      zoneCode: string;
      zoneName: string;
      boundarySynthetic: boolean | null;
      metrics: ZoneAnalyticsMetrics | null;
    }[] = [];

    for (const f of liveZones) {
      const code = f.properties.zone_code;
      seen.add(code);
      rows.push({
        zoneCode: code,
        zoneName: f.properties.zone_name,
        boundarySynthetic: Boolean(f.properties.is_synthetic),
        metrics: analytics.zoneMetricsByCode[code] ?? null,
      });
    }

    for (const m of analytics.zoneMetrics) {
      if (seen.has(m.zone_code)) continue;
      rows.push({
        zoneCode: m.zone_code,
        zoneName: canonicalZoneNameByCode.get(m.zone_code) ?? m.zone_code,
        boundarySynthetic: null,
        metrics: m,
      });
    }

    return rows.sort((a, b) => a.zoneCode.localeCompare(b.zoneCode));
  }, [liveZones, analytics.zoneMetrics, analytics.zoneMetricsByCode, canonicalZoneNameByCode]);

  if (!demoMode) {
    return (
      <div className="space-y-5">
        {/* Navy Header Band — Real-Data / Synthetic Opt-In / Contract Mock Analytics */}
        <section
          className={`rounded-2xl border p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 shadow-md ${displayMode.headerGradientClass}`}
        >
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-300">
                <BarChart3 className="h-3.5 w-3.5" />
                Stage 1 · Persisted Demand &amp; Supply Metrics
              </div>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${displayMode.heroBadgeClass}`}
              >
                {isAnalyticsMock
                  ? 'Isolated Contract Mock · Not Live Backend'
                  : isSyntheticAnalytics && analyticsRunBadge
                  ? `Synthetic Analytics (Opt-In) · ${analyticsRunBadge.label}`
                  : hasAnalyticsRun && analyticsRunBadge
                  ? `Persisted Run · ${analyticsRunBadge.label}`
                  : 'Real-Data Mode · No Active Run'}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-white mt-0.5">
              Zone EV Fleet, Demand, Supply &amp; Energy Deficit
            </h1>
            <p className="text-xs sm:text-sm text-slate-200">
              {hasAnalyticsRun && analytics.activeRun
                ? `Displaying persisted zone metrics from run ${analytics.activeRun.run_id.slice(
                    0,
                    8
                  )}… (${analytics.activeRun.model_version}). Null values, zero-charger ratios, and provenance are preserved verbatim without client recalculation.`
                : 'Load a persisted analytics run_id in the top Analytics Run bar to inspect zone demand, supply, deficit, and EV counts. Unreported metrics stay Unavailable.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start lg:self-center">
            {!isAnalyticsMock && !hasAnalyticsRun && (
              <button
                type="button"
                onClick={() => analytics.setSourceMode('mock')}
                className="inline-flex items-center gap-1.5 rounded-xl border border-purple-300/50 bg-purple-500/25 hover:bg-purple-500/35 px-3.5 py-2 text-xs font-bold text-white transition"
              >
                <FlaskConical className="h-3.5 w-3.5" />
                Load Contract Mock
              </button>
            )}
            <button
              type="button"
              onClick={() => onToggleDemoMode(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 hover:bg-white/20 px-3.5 py-2 text-xs font-semibold text-white transition"
            >
              <FlaskConical className="h-3.5 w-3.5" />
              Demo Mode
            </button>
          </div>
        </section>

        {/* Loading / Error / Incomplete / Unavailable Run Status Notice */}
        {analytics.loading && (
          <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 flex items-center gap-2 text-xs text-sky-900">
            <Loader2 className="h-4 w-4 animate-spin text-sky-600 shrink-0" />
            <span>
              Fetching persisted zone demand and supply metrics from{' '}
              <code>/api/v1/zones/metrics</code>…
            </span>
          </div>
        )}

        {analytics.error && (
          <div
            role="alert"
            className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 flex items-center gap-2 text-xs text-amber-950"
          >
            <AlertCircle className="h-4 w-4 text-amber-700 shrink-0" />
            <span>
              <b>Analytics retrieval failed:</b> {analytics.error.message}
            </span>
          </div>
        )}

        {hasAnalyticsRun && isSyntheticAnalytics && (
          <div className="rounded-xl border border-purple-300 bg-purple-50 px-4 py-2.5 text-xs text-purple-950">
            <b>Synthetic Analytics Active (Opt-In):</b> Run{' '}
            <code className="font-mono">{analytics.activeRun?.run_id}</code> includes synthetic
            inputs (<code>include_synthetic=true</code>). These metrics are labeled separately from
            pure Real-Data Mode.
          </div>
        )}

        {hasAnalyticsRun && isSyntheticAnalytics && (
          <section
            aria-label="Canonical synthetic backend demand assumptions"
            className="rounded-xl border border-purple-200 bg-white p-4 shadow-sm space-y-2"
          >
            <div>
              <h2 className="text-sm font-bold text-purple-950">
                Canonical Synthetic Backend Demand Assumptions
              </h2>
              <p className="text-[11px] text-slate-600">
                Matches the persisted synthetic input configuration (
                <code>data/model_inputs/pune_synthetic_demo_inputs.json</code>). These assumptions
                are separate from the legacy local illustrative fixtures.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table
                aria-label="Canonical synthetic backend demand assumptions"
                className="w-full text-left text-xs"
              >
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3">Vehicle</th>
                    <th className="py-2 px-3 text-right">km/day</th>
                    <th className="py-2 px-3 text-right">kWh/km</th>
                    <th className="py-2 px-3 text-right">Public share</th>
                    <th className="py-2 pl-3 text-right">Public kWh/vehicle/day*</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {CANONICAL_SYNTHETIC_DEMAND_ASSUMPTIONS.map((item) => (
                    <tr key={item.category}>
                      <td className="py-2 pr-3 font-semibold text-[#0b1f44]">{item.category}</td>
                      <td className="py-2 px-3 text-right font-mono">{item.vmtKmDay}</td>
                      <td className="py-2 px-3 text-right font-mono">
                        {item.energyKwhKm.toFixed(3)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono">
                        {item.publicShare * 100}%
                      </td>
                      <td className="py-2 pl-3 text-right font-mono">
                        {(item.vmtKmDay * item.energyKwhKm * item.publicShare).toFixed(4)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[10px] text-slate-500">
              *Derived from the configured parameters; persisted zone demand remains the backend
              result and is displayed above without client recalculation.
            </p>
          </section>
        )}

        {hasAnalyticsRun && analytics.calculationStatus === 'incomplete' && (
          <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-2.5 text-xs text-amber-950">
            <b>Partial / Incomplete Run:</b> {analytics.statusCounts.complete} complete ·{' '}
            {analytics.statusCounts.incomplete} incomplete · {analytics.statusCounts.unavailable}{' '}
            unavailable zone(s). Null demand, supply, EV, and ratio fields are preserved as{' '}
            <b>Unavailable</b> and never replaced with zero.
          </div>
        )}

        {hasAnalyticsRun && analytics.calculationStatus === 'unavailable' && (
          <div className="rounded-xl border border-slate-300 bg-slate-100 px-4 py-2.5 text-xs text-slate-800">
            <b>Run Status: Unavailable</b> — All zones in run{' '}
            <code className="font-mono">{analytics.activeRun?.run_id}</code> returned unavailable
            analytics metrics. Null fields are preserved as <b>Unavailable</b>.
          </div>
        )}

        {/* Headline KPI Cards — Persisted Analytics or Explicit Unavailable */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="rounded-2xl border border-slate-200 border-t-4 border-t-[#0a1d42] bg-white p-4 shadow-sm">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Persisted EV Count
            </div>
            <div className="text-2xl sm:text-3xl font-black text-[#0b1f44] tabular-nums mt-1">
              {analytics.loading ? (
                <span className="text-slate-500">Loading…</span>
              ) : hasAnalyticsRun && persistedEvSummary.sum !== null ? (
                formatAnalyticsNumber(persistedEvSummary.sum, { maximumFractionDigits: 0 })
              ) : (
                <span className="text-slate-500" title="Unavailable (null)">N/A</span>
              )}
            </div>
            <div className="text-xs text-slate-500 mt-1">
              {hasAnalyticsRun
                ? persistedEvSummary.isUnavailable
                  ? 'All zone ev_count values null'
                  : persistedEvSummary.isPartial
                  ? `Partial sum (${persistedEvSummary.reportedCount}/${persistedEvSummary.totalCount} zones)`
                  : `Sum across ${persistedEvSummary.reportedCount} zones`
                : 'Persisted analytics run required'}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 border-t-4 border-t-emerald-500 bg-white p-4 shadow-sm">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Daily Demand (kWh/day)
            </div>
            <div className="text-2xl sm:text-3xl font-black text-[#0f2d63] tabular-nums mt-1">
              {analytics.loading ? (
                <span className="text-slate-500">Loading…</span>
              ) : hasAnalyticsRun && persistedDemandSummary.sum !== null ? (
                <>
                  {(persistedDemandSummary.sum / 1000).toFixed(1)}k{' '}
                  <span className="text-sm font-bold text-slate-500">kWh</span>
                </>
              ) : (
                <span className="text-slate-500" title="Unavailable (null)">N/A</span>
              )}
            </div>
            <div className="text-xs text-slate-500 mt-1">
              {hasAnalyticsRun
                ? persistedDemandSummary.isUnavailable
                  ? 'All zone demand_kwh_day null'
                  : persistedDemandSummary.isPartial
                  ? `Partial (${persistedDemandSummary.reportedCount}/${persistedDemandSummary.totalCount} zones)`
                  : `${formatAnalyticsNumber(persistedDemandSummary.sum, {
                      maximumFractionDigits: 0,
                    })} kWh/day`
                : 'Persisted demand_kwh_day pending'}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 border-t-4 border-t-amber-500 bg-white p-4 shadow-sm">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Supply &amp; Deficit (kWh/day)
            </div>
            <div className="text-2xl sm:text-3xl font-black text-amber-700 tabular-nums mt-1">
              {analytics.loading ? (
                <span className="text-slate-500">Loading…</span>
              ) : hasAnalyticsRun && persistedDeficitSummary.sum !== null ? (
                <>
                  {(persistedDeficitSummary.sum / 1000).toFixed(1)}k{' '}
                  <span className="text-sm font-bold text-slate-500">deficit</span>
                </>
              ) : (
                <span className="text-slate-500" title="Unavailable (null)">N/A</span>
              )}
            </div>
            <div className="text-xs text-slate-600 font-medium mt-1">
              {hasAnalyticsRun
                ? persistedSupplySummary.sum !== null
                  ? `Supply: ${(persistedSupplySummary.sum / 1000).toFixed(1)}k kWh (${
                      persistedSupplySummary.reportedCount
                    }/${persistedSupplySummary.totalCount} zones)`
                  : 'Persisted supply & deficit null'
                : 'Persisted supply/deficit pending'}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 border-t-4 border-t-emerald-600 bg-white p-4 shadow-sm">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Top Demand Zone
            </div>
            <div className="text-xl sm:text-2xl font-black text-emerald-700 truncate mt-1">
              {analytics.loading ? (
                <span className="text-slate-500">Loading…</span>
              ) : hasAnalyticsRun && topPersistedDemandZone ? (
                topPersistedDemandZone.zone_code
              ) : (
                <span className="text-slate-500" title="Unavailable (null)">N/A</span>
              )}
            </div>
            <div className="text-xs text-slate-600 mt-1 truncate">
              {hasAnalyticsRun && topPersistedDemandZone
                ? `${
                    canonicalZoneNameByCode.get(topPersistedDemandZone.zone_code) ??
                    topPersistedDemandZone.zone_code
                  } · ${formatAnalyticsNumber(topPersistedDemandZone.demand_kwh_day, {
                    maximumFractionDigits: 0,
                    suffix: ' kWh/day',
                  })}`
                : 'No persisted zone demand available'}
            </div>
          </div>
        </section>

        {/* Persisted Zone-wise Daily Demand Comparison Chart (when run has demand values) */}
        {hasAnalyticsRun && maxPersistedDemand > 0 ? (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-[#0b1f44]">
                  Zone-wise Persisted Daily Demand (kWh/day)
                </h3>
                <p className="text-xs text-slate-500">
                  Values rendered verbatim from persisted <code>demand_kwh_day</code>. Vehicle
                  category breakdowns (E-2W/E-3W/E-4W/E-Bus) are not part of the zone metrics
                  contract and remain Unavailable outside Demo Mode.
                </p>
              </div>
              {isAnalyticsMock && (
                <span className="rounded-full border border-purple-200 bg-purple-50 px-2.5 py-0.5 text-[10px] font-bold text-purple-800">
                  Isolated Contract Mock
                </span>
              )}
            </div>
            <div className="space-y-2">
              {persistedZoneRows.map((row) => {
                const demand = row.metrics?.demand_kwh_day ?? null;
                const widthPct = demand !== null ? (demand / maxPersistedDemand) * 100 : 0;
                return (
                  <div
                    key={row.zoneCode}
                    className="grid grid-cols-12 items-center gap-2 text-xs"
                  >
                    <span className="col-span-4 sm:col-span-3 truncate text-[#0b1f44] font-medium">
                      <span className="font-mono text-[#0f2d63] mr-1.5">{row.zoneCode}</span>
                      {row.zoneName !== row.zoneCode ? row.zoneName : ''}
                    </span>
                    <div className="col-span-6 sm:col-span-7 h-3 rounded-full bg-slate-100 overflow-hidden">
                      {demand !== null ? (
                        <div
                          style={{ width: `${Math.min(100, Math.max(0, widthPct))}%` }}
                          className="h-full rounded-full bg-gradient-to-r from-[#0a1d42] to-emerald-500 transition-all duration-500"
                        />
                      ) : (
                        <div className="h-full w-full bg-slate-100" />
                      )}
                    </div>
                    <span className="col-span-2 text-right font-mono font-semibold text-[#0f2d63]">
                      {demand !== null ? (
                        formatAnalyticsNumber(demand, { maximumFractionDigits: 0 })
                      ) : (
                        <span className="font-sans font-normal italic text-slate-400" title="Unavailable (null)">
                          N/A
                        </span>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        ) : (
          <section className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center space-y-2.5 shadow-sm">
            <div className="text-sm font-bold text-[#0b1f44]">
              {hasAnalyticsRun
                ? 'Persisted Zone Demand Chart: Unavailable for This Run'
                : 'Persisted Zone Demand Metrics Are Not Loaded Yet'}
            </div>
            <p className="text-xs text-slate-600 max-w-2xl mx-auto leading-relaxed">
              {hasAnalyticsRun
                ? 'All zones in the active analytics run have null demand_kwh_day values. Null values are never converted to zero or replaced with local demo fixtures.'
                : 'Load a persisted run_id via GET /api/v1/analytics/runs/{run_id} above, or switch explicitly to the Isolated Contract Mock to inspect contract-compliant demand and supply responses.'}
            </p>
            <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
              {!isAnalyticsMock && (
                <button
                  type="button"
                  onClick={() => analytics.setSourceMode('mock')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-purple-700 hover:bg-purple-800 px-4 py-2 text-xs font-bold text-white shadow-sm transition"
                >
                  <FlaskConical className="h-3.5 w-3.5" />
                  Load Isolated Contract Mock
                </button>
              )}
              <button
                type="button"
                onClick={() => onToggleDemoMode(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-4 py-2 text-xs font-bold text-[#0b1f44] transition"
              >
                Open Illustrative Demo Mode
              </button>
            </div>
          </section>
        )}

        {/* Canonical Zones Table — Real Zone Metadata + Persisted Analytics Metrics */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-base font-bold text-[#0b1f44]">
                Canonical Planning Zones — Persisted Demand &amp; Supply Metrics
              </h3>
              <p className="text-xs text-slate-500">
                Zone boundaries from <code>/api/v1/zones</code> joined by <code>zone_code</code>{' '}
                with persisted metrics from <code>/api/v1/zones/metrics?run_id=…</code>. Null values
                and zero-charger null ratios are preserved explicitly as <b>Unavailable</b>.
              </p>
            </div>
          </div>

          {persistedZoneRows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-600">
              {backendData.loading || analytics.loading
                ? 'Loading canonical planning zones and persisted analytics…'
                : backendData.zonesError?.message ??
                  'Planning zones and persisted analytics unavailable.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                    <th className="py-2.5 pr-3">Code</th>
                    <th className="py-2.5 pr-3">Zone</th>
                    <th className="py-2.5 px-2">Provenance &amp; Status</th>
                    <th className="py-2.5 px-2 text-right">EVs</th>
                    <th className="py-2.5 px-2 text-right">Chargers</th>
                    <th className="py-2.5 px-2 text-right">EV / Charger</th>
                    <th className="py-2.5 px-2 text-right">Demand (kWh)</th>
                    <th className="py-2.5 px-2 text-right">Supply (kWh)</th>
                    <th className="py-2.5 pl-2 text-right">Deficit (kWh)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {persistedZoneRows.map((row) => {
                    const m = row.metrics;
                    const calcMeta = m ? getCalculationStatusMeta(m.calculation_status) : null;
                    const dataMeta = m ? getAnalyticsDataStatusMeta(m.data_status) : null;
                    const synthMeta = m ? getSyntheticFlagMeta(m.is_synthetic) : null;
                    const zeroChargersNullRatio =
                      m !== null && m.charger_count === 0 && m.ev_to_charger_ratio === null;
                    return (
                      <tr key={row.zoneCode} className="hover:bg-slate-50 align-top">
                        <td className="py-2.5 pr-3 font-mono font-semibold text-[#0f2d63] whitespace-nowrap">
                          {row.zoneCode}
                        </td>
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold text-[#0b1f44]">{row.zoneName}</div>
                          {m?.source_names && m.source_names.length > 0 && (
                            <div className="text-[10px] text-slate-500 mt-0.5">
                              Sources: {m.source_names.join(', ')}
                            </div>
                          )}
                          {m?.qa_flags && m.qa_flags.length > 0 && (
                            <div className="text-[10px] font-mono text-amber-800 mt-0.5">
                              QA: {m.qa_flags.join(', ')}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2">
                          {m && calcMeta && dataMeta && synthMeta ? (
                            <div className="flex flex-wrap gap-1">
                              <span
                                className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${dataMeta.badgeClass}`}
                                title={dataMeta.description}
                              >
                                {dataMeta.shortLabel}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${synthMeta.badgeClass}`}
                                title={synthMeta.description}
                              >
                                {synthMeta.shortLabel}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${calcMeta.badgeClass}`}
                                title={calcMeta.description}
                              >
                                GAI: {calcMeta.shortLabel}
                              </span>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400 italic">
                              No run metrics
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono text-slate-700">
                          {m && m.ev_count !== null ? (
                            formatAnalyticsNumber(m.ev_count, { maximumFractionDigits: 0 })
                          ) : (
                            <span className="font-sans italic text-slate-400" title="Unavailable (null)">
                              N/A
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono text-slate-700">
                          {m && m.charger_count !== null ? (
                            formatAnalyticsNumber(m.charger_count, { maximumFractionDigits: 0 })
                          ) : (
                            <span className="font-sans italic text-slate-400" title="Unavailable (null)">
                              N/A
                            </span>
                          )}
                        </td>
                        <td
                          className="py-2.5 px-2 text-right font-mono text-amber-800"
                          title={
                            zeroChargersNullRatio
                              ? 'charger_count is 0; ev_to_charger_ratio is preserved as null (N/A).'
                              : undefined
                          }
                        >
                          {m && m.ev_to_charger_ratio !== null ? (
                            formatAnalyticsNumber(m.ev_to_charger_ratio, {
                              maximumFractionDigits: 2,
                            })
                          ) : (
                            <span className="font-sans italic text-slate-400">
                              N/A{zeroChargersNullRatio ? ' (0 chg)' : ''}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono font-semibold text-[#0f2d63]">
                          {m && m.demand_kwh_day !== null ? (
                            formatAnalyticsNumber(m.demand_kwh_day, { maximumFractionDigits: 0 })
                          ) : (
                            <span className="font-sans font-normal italic text-slate-400" title="Unavailable (null)">
                              N/A
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono text-emerald-700">
                          {m && m.supply_kwh_day !== null ? (
                            formatAnalyticsNumber(m.supply_kwh_day, { maximumFractionDigits: 0 })
                          ) : (
                            <span className="font-sans italic text-slate-400" title="Unavailable (null)">
                              N/A
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 pl-2 text-right font-mono font-semibold text-rose-700">
                          {m && m.deficit_kwh_day !== null ? (
                            formatAnalyticsNumber(m.deficit_kwh_day, { maximumFractionDigits: 0 })
                          ) : (
                            <span className="font-sans font-normal italic text-slate-400" title="Unavailable (null)">
                              N/A
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    );
  }

  // ILLUSTRATIVE DEMO MODE
  return (
    <div className="space-y-5">
      {/* Navy Header Band — Demo Mode */}
      <section className="rounded-2xl border border-[#163469] bg-gradient-to-r from-[#0a1d42] via-[#102c5e] to-[#0c244f] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shadow-md">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-300">
              <BarChart3 className="h-3.5 w-3.5" />
              Stage 1 · Daily Public-Charging Demand
            </div>
            <span className="rounded-full border border-purple-300/40 bg-purple-500/30 px-2.5 py-0.5 text-[10px] font-bold text-purple-100">
              Illustrative Demo Mode · Local Pilot Model
            </span>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-white mt-0.5">
            EV Fleet &amp; Energy Demand by Category (Demo)
          </h1>
          <p className="text-xs sm:text-sm text-slate-200">
            Click any vehicle card below to filter illustrative pilot zone demand, shares, and Stage
            1 calibration assumptions.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
          {selectedVehicle !== 'All' && (
            <button
              onClick={() => onSelectVehicle('All')}
              className="rounded-xl border border-emerald-400/40 bg-emerald-500/20 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500/30 transition"
            >
              Show All Vehicles
            </button>
          )}
          <button
            type="button"
            onClick={() => onToggleDemoMode(false)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 hover:bg-white/20 px-3.5 py-2 text-xs font-semibold text-white transition"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            Real-Data Mode
          </button>
        </div>
      </section>

      {/* Punchy Headline Numbers Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-2xl border border-slate-200 border-t-4 border-t-[#0a1d42] bg-white p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Demo Fleet ({selectedVehicle})
          </div>
          <div className="text-3xl font-black text-[#0b1f44] tabular-nums mt-1">
            {selectedEvTotal.toLocaleString()}
          </div>
          <div className="text-xs text-[#0f2d63] font-semibold mt-1">
            {Math.round((selectedEvTotal / (segmentTotals.totalEvs || 1)) * 100)}% of illustrative
            fleet
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 border-t-4 border-t-emerald-500 bg-white p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Demo Daily Public Load
          </div>
          <div className="text-3xl font-black text-[#0f2d63] tabular-nums mt-1">
            {(selectedDemandTotal / 1000).toFixed(1)}k{' '}
            <span className="text-sm font-bold text-slate-500">kWh</span>
          </div>
          <div className="text-xs text-purple-700 font-semibold mt-1">
            Illustrative Jan → Oct model
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 border-t-4 border-t-amber-500 bg-white p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Demo Fleet / Station Pressure
          </div>
          <div className="text-3xl font-black text-amber-600 tabular-nums mt-1">
            {Math.round(selectedEvTotal / (totalPilotStations || 1)).toLocaleString()}
          </div>
          <div className="text-xs text-slate-600 font-medium mt-1">
            EVs per pilot station ({totalPilotStations} demo total)
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 border-t-4 border-t-emerald-600 bg-white p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Top Demo Demand Zone
          </div>
          <div className="text-2xl sm:text-3xl font-black text-emerald-700 truncate mt-1">
            {topDemandZone?.zone.shortName}
          </div>
          <div className="text-xs text-slate-600 font-semibold mt-1">
            {topDemandZone?.demand.toLocaleString()} kWh/day ({topDemandZone?.share}%)
          </div>
        </div>
      </section>

      {/* 4 Vehicle Category Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {SEGMENTS.map((seg) => {
          const Icon = seg.icon;
          const active = selectedVehicle === seg.id;
          const stats = segmentTotals.totals[seg.id];
          return (
            <button
              key={seg.id}
              onClick={() => onSelectVehicle(active ? 'All' : seg.id)}
              className={`text-left rounded-2xl border p-4 transition-all shadow-sm ${
                active
                  ? 'border-emerald-500 bg-emerald-50/70 ring-1 ring-emerald-500/40'
                  : 'border-slate-200 bg-white hover:border-emerald-400'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#0b1f44]">{seg.label}</span>
                <span
                  className="p-2 rounded-xl"
                  style={{ backgroundColor: `${seg.color}18`, color: seg.color }}
                >
                  <Icon className="h-4 w-4" />
                </span>
              </div>
              <div className="text-2xl font-extrabold text-[#0b1f44] mt-2">
                {stats.evs.toLocaleString()}
              </div>
              <div className="text-xs font-semibold mt-1" style={{ color: seg.color }}>
                {stats.demand.toLocaleString()} kWh / day
              </div>
              <p className="text-[11px] text-slate-500 mt-1.5 leading-snug">{seg.desc}</p>
            </button>
          );
        })}
      </section>

      {/* 4 Charts Grid */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Donut Chart */}
        <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-base font-bold text-[#0b1f44]">EV Registrations by Category (Demo)</h3>
          <p className="text-xs text-slate-500 mb-4">
            Illustrative Pune District pilot fleet: {segmentTotals.totalEvs.toLocaleString()} EVs
          </p>
          <div className="flex flex-col sm:flex-row items-center gap-6">
            <div className="relative w-40 h-40 shrink-0">
              <svg viewBox="0 0 160 160" className="w-full h-full -rotate-90">
                {donutArcs.map((arc) => (
                  <circle
                    key={arc.id}
                    cx="80"
                    cy="80"
                    r="56"
                    fill="transparent"
                    stroke={arc.color}
                    strokeWidth={selectedVehicle === arc.id ? '22' : '18'}
                    strokeDasharray={arc.dashArray}
                    strokeDashoffset={arc.dashOffset}
                    className="cursor-pointer transition-all"
                    onClick={() => onSelectVehicle(selectedVehicle === arc.id ? 'All' : arc.id)}
                  />
                ))}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
                <span className="text-lg font-extrabold text-[#0b1f44]">
                  {`${(selectedEvTotal / 1000).toFixed(1)}k`}
                </span>
                <span className="text-[10px] text-slate-500 uppercase">{selectedVehicle}</span>
              </div>
            </div>

            <div className="flex-1 w-full space-y-2.5">
              {donutArcs.map((arc) => (
                <div
                  key={arc.id}
                  onClick={() => onSelectVehicle(selectedVehicle === arc.id ? 'All' : arc.id)}
                  className="flex items-center justify-between text-xs cursor-pointer rounded-lg px-2 py-1 hover:bg-slate-50 transition"
                >
                  <span className="flex items-center gap-2 text-[#0b1f44] font-medium">
                    <span
                      className="w-2.5 h-2.5 rounded-full"
                      style={{ backgroundColor: arc.color }}
                    />
                    {arc.id}
                  </span>
                  <span className="font-mono text-slate-600">
                    {arc.val.toLocaleString()} ({arc.pct}%)
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Zone-wise Stacked Bar Chart */}
        <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-base font-bold text-[#0b1f44]">
            Zone-wise EV Registrations by Category (Demo)
          </h3>
          <p className="text-xs text-slate-500 mb-4">
            Illustrative fleet pressure across 10 Pune pilot zones
          </p>
          <div className="space-y-2.5">
            {PUNE_ZONES.map((z) => {
              const total = getZoneTotalEvs(z, 'All');
              const widthPct = (total / maxZoneEvs) * 100;
              return (
                <div key={z.id} className="grid grid-cols-12 items-center gap-2 text-xs">
                  <span className="col-span-4 sm:col-span-3 truncate text-[#0b1f44] font-medium">
                    {z.shortName}
                  </span>
                  <div className="col-span-6 sm:col-span-7 h-3.5 rounded-full bg-slate-100 overflow-hidden flex">
                    <div
                      style={{ width: `${widthPct}%` }}
                      className="h-full flex overflow-hidden rounded-full"
                    >
                      {SEGMENTS.map((seg) => {
                        const segPct = (z.evs[seg.id] / total) * 100;
                        const dimmed = selectedVehicle !== 'All' && selectedVehicle !== seg.id;
                        return (
                          <div
                            key={seg.id}
                            style={{
                              width: `${segPct}%`,
                              backgroundColor: seg.color,
                              opacity: dimmed ? 0.2 : 1,
                            }}
                            title={`${z.shortName} ${seg.id}: ${z.evs[seg.id].toLocaleString()}`}
                          />
                        );
                      })}
                    </div>
                  </div>
                  <span className="col-span-2 text-right font-mono text-slate-600">
                    {(getZoneTotalEvs(z, selectedVehicle) / 1000).toFixed(1)}k
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* District Daily Energy Trend & Zone-wise Daily Demand */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-base font-bold text-[#0b1f44]">
            Estimated Daily Energy Demand Trend (Demo)
          </h3>
          <p className="text-xs text-slate-500 mb-3">
            Illustrative district aggregate kWh/day (Jan–Oct 2026)
          </p>
          <div className="flex items-end gap-2 h-44 pt-4">
            {MONTHLY_TREND.map((m) => {
              const hPct = (m.demandKwh / 90000) * 100;
              return (
                <div key={m.month} className="flex-1 flex flex-col items-center gap-1.5 group">
                  <span className="text-[10px] font-mono text-[#0f2d63] font-semibold opacity-0 group-hover:opacity-100 transition">
                    {(m.demandKwh / 1000).toFixed(0)}k
                  </span>
                  <div className="w-full h-32 flex items-end">
                    <div
                      style={{ height: `${hPct}%` }}
                      className="w-full rounded-t-md bg-gradient-to-t from-[#0a1d42] to-emerald-500 group-hover:brightness-110 transition"
                    />
                  </div>
                  <span className="text-[10px] text-slate-500">{m.month}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-base font-bold text-[#0b1f44]">
            Zone-wise Daily Charging Demand ({selectedVehicle} · Demo)
          </h3>
          <p className="text-xs text-slate-500 mb-3">
            Formula: Σ [ vehicles × km/day × kWh/km × public share ]
          </p>
          <div className="space-y-2">
            {sortedZones.map((row) => (
              <div key={row.zone.id} className="grid grid-cols-12 items-center gap-2 text-xs">
                <span className="col-span-4 sm:col-span-3 truncate text-[#0b1f44] font-medium">
                  {row.zone.shortName}
                </span>
                <div className="col-span-6 sm:col-span-7 h-3 rounded-full bg-slate-100 overflow-hidden">
                  <div
                    style={{ width: `${(row.demand / (maxZoneDemand || 1)) * 100}%` }}
                    className="h-full rounded-full bg-gradient-to-r from-[#0a1d42] to-emerald-500 transition-all duration-500"
                  />
                </div>
                <span className="col-span-2 text-right font-mono font-semibold text-[#0f2d63]">
                  {row.demand.toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Stage 1 Starting Assumptions Table */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="text-base font-bold text-[#0b1f44] flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-emerald-600" />
              Stage 1 Model Parameters (Illustrative Pilot Calibration Inputs)
            </h3>
            <p className="text-xs text-slate-500">
              Legacy local illustrative fixture assumptions; not used by persisted backend
              analytics. Based on Saxena, Gopal &amp; Phadke powertrain benchmark; to be calibrated
              with ARAI/ICAT telematics.
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                <th className="py-2.5 pr-4">Segment</th>
                <th className="py-2.5 px-3">km / day</th>
                <th className="py-2.5 px-3">kWh / km</th>
                <th className="py-2.5 px-3">Public Share</th>
                <th className="py-2.5 px-3">Est. Public kWh / veh / day</th>
                <th className="py-2.5 pl-3">Likely Infrastructure Need</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {STAGE1_ASSUMPTIONS.map((item) => (
                <tr key={item.segment} className="hover:bg-slate-50">
                  <td className="py-2.5 pr-4 font-bold text-[#0b1f44]">{item.label}</td>
                  <td className="py-2.5 px-3 font-mono text-slate-700">{item.kmPerDay}</td>
                  <td className="py-2.5 px-3 font-mono text-slate-700">{item.kwhPerKm}</td>
                  <td className="py-2.5 px-3 font-mono text-[#0f2d63] font-semibold">
                    {item.publicSharePct}%
                  </td>
                  <td className="py-2.5 px-3 font-mono text-emerald-700 font-semibold">
                    {item.estKwhPerVehDay}
                  </td>
                  <td className="py-2.5 pl-3 text-slate-600">{item.infraNeed}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Zone Comparison Table */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 className="text-base font-bold text-[#0b1f44]">
            Demand Comparison Across Pune Pilot Zones (Illustrative Demo)
          </h3>
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-slate-500">Sort by:</span>
            {(
              [
                { id: 'demand', label: 'Demand' },
                { id: 'evs', label: 'EVs' },
                { id: 'ratio', label: 'EV/Station' },
              ] as const
            ).map((s) => (
              <button
                key={s.id}
                onClick={() => setSortBy(s.id)}
                className={`px-2.5 py-1 rounded-lg font-semibold transition ${
                  sortBy === s.id
                    ? 'bg-[#0a1d42] text-white'
                    : 'bg-slate-100 text-[#0b1f44] hover:bg-slate-200'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                <th className="py-2.5 pr-4">Zone</th>
                <th className="py-2.5 px-3">Area Type</th>
                <th className="py-2.5 px-3 text-right">EVs</th>
                <th className="py-2.5 px-3 text-right">Daily Demand (kWh)</th>
                <th className="py-2.5 px-3 text-right">Pilot Stations</th>
                <th className="py-2.5 px-3 text-right">EV / Station</th>
                <th className="py-2.5 pl-3 text-right">Demand Share</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sortedZones.map((row) => (
                <tr key={row.zone.id} className="hover:bg-emerald-50/50 transition">
                  <td className="py-2.5 pr-4 font-semibold text-[#0b1f44]">{row.zone.name}</td>
                  <td className="py-2.5 px-3 text-slate-500">{row.zone.areaType}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-slate-700">
                    {row.evs.toLocaleString()}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-semibold text-[#0f2d63]">
                    {row.demand.toLocaleString()}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-semibold text-emerald-700">
                    {row.zone.stations}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-amber-700">{row.ratio}</td>
                  <td className="py-2.5 pl-3 text-right font-mono text-slate-600">{row.share}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
