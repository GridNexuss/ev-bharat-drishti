import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BatteryCharging,
  Camera,
  CheckCircle2,
  Database,
  Expand,
  Flame,
  FlaskConical,
  Layers,
  Loader2,
  MapPin,
  ShieldAlert,
  TrendingUp,
  X,
  Zap,
} from 'lucide-react';
import { DataInfoTooltip } from './DataInfoTooltip';
import {
  GalleryImage,
  MONTHLY_TREND,
  OVERVIEW_IMAGES,
  PDF_EVIDENCE_HIGHLIGHTS,
  PUNE_ZONES,
  SITE_RECOMMENDATIONS,
  TabId,
  VehicleCategory,
  computeGaiScore,
  getGapTier,
  getZoneDailyDemand,
  getZoneTotalEvs,
} from '../data/puneData';
import { BackendDataState } from '../hooks/useBackendData';
import {
  GAI_CLASSIFICATION_THRESHOLDS,
  formatAnalyticsNumber,
  formatPersistedGaiScore,
  getAnalyticsDataStatusMeta,
  getCalculationStatusMeta,
  getPersistedGaiTier,
  isHighGapGaiScore,
  summarizePersistedMetric,
} from '../utils/analyticsDisplay';

interface OverviewViewProps {
  selectedVehicle: VehicleCategory;
  onNavigateTab: (tab: TabId) => void;
  onSelectZoneAndMap: (zoneId: string) => void;
  onSelectZoneAndGai: (zoneId: string) => void;
  weights: { deficit: number; ratio: number; traffic: number; grid: number };
  backendData: BackendDataState;
  demoMode: boolean;
  onToggleDemoMode: (enabled: boolean) => void;
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  selectedVehicle,
  onNavigateTab,
  onSelectZoneAndMap,
  onSelectZoneAndGai,
  weights,
  backendData,
  demoMode,
  onToggleDemoMode,
}) => {
  const [activeImage, setActiveImage] = useState<GalleryImage | null>(null);
  const [hoveredMonthIdx, setHoveredMonthIdx] = useState<number | null>(null);

  const hasLiveStations = backendData.stations !== null;
  const hasLiveZones = backendData.zones !== null;
  const activeOpt = backendData.activeOptimisation;
  const optGate = backendData.optimisationGate;
  const isOptUpdating = !demoMode && backendData.optimisationLoading;
  const hasLiveOpt = !demoMode && optGate.eligible && activeOpt !== null && !isOptUpdating;
  const { budgetLakh, maxTravelMinutes, avgSpeedKmph } = backendData.scenario;
  const displayMode = backendData.displayMode;
  const isSyntheticAnalytics = !demoMode && displayMode.id === 'synthetic_analytics';

  const liveZoneCount = hasLiveZones
    ? backendData.zones?.pagination?.total ?? backendData.zones?.features.length ?? 0
    : null;
  const {
    total: liveStationTotal,
    nonSyntheticCount,
    syntheticCount,
  } = backendData.stationSummary;
  const liveStationCount = hasLiveStations ? liveStationTotal : null;
  const liveOptCandidates = hasLiveOpt && activeOpt ? activeOpt.selected_candidates : [];

  const canonicalZoneNameByCode = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of backendData.zones?.features ?? []) {
      map.set(f.properties.zone_code, f.properties.zone_name);
    }
    return map;
  }, [backendData.zones]);

  // Persisted analytics run state (Real-Data Mode / Isolated Contract Mock)
  const analytics = backendData.analytics;
  const hasAnalyticsRun = !demoMode && analytics.status === 'ready' && analytics.activeRun !== null;
  const isAnalyticsMock = !demoMode && analytics.sourceMode === 'mock';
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
  const persistedTopGaiZones = useMemo(
    () => analytics.rankedCompleteZones.slice(0, 5),
    [analytics.rankedCompleteZones]
  );
  const persistedHighGapCount = useMemo(
    () =>
      analytics.rankedCompleteZones.filter((z) =>
        isHighGapGaiScore(z.gai_score, z.calculation_status)
      ).length,
    [analytics.rankedCompleteZones]
  );
  const persistedWeights = analytics.zoneMetrics[0]?.gai_components.weights ?? null;

  const weightSum = weights.deficit + weights.ratio + weights.traffic + weights.grid || 1;
  const weightPct = (val: number) => Math.round((val / weightSum) * 100);

  // Illustrative demo totals — strictly rendered only when demoMode === true
  const demoTotals = useMemo(() => {
    const evs = PUNE_ZONES.reduce((acc, z) => acc + getZoneTotalEvs(z, selectedVehicle), 0);
    const demand = PUNE_ZONES.reduce((acc, z) => acc + getZoneDailyDemand(z, selectedVehicle), 0);
    const pilotStations = PUNE_ZONES.reduce((acc, z) => acc + z.stations, 0);
    const connectors = PUNE_ZONES.reduce(
      (acc, z) => acc + z.connectors.slow + z.connectors.fast + z.connectors.ultra,
      0
    );
    const slow = PUNE_ZONES.reduce((acc, z) => acc + z.connectors.slow, 0);
    const fast = PUNE_ZONES.reduce((acc, z) => acc + z.connectors.fast, 0);
    const ultra = PUNE_ZONES.reduce((acc, z) => acc + z.connectors.ultra, 0);
    const underserved = PUNE_ZONES.filter(
      (z) => computeGaiScore(z, weights) >= GAI_CLASSIFICATION_THRESHOLDS.HIGH_MIN
    ).length;
    const filteredSites = SITE_RECOMMENDATIONS.filter(
      (s) => selectedVehicle === 'All' || s.vehicleFocus.includes(selectedVehicle)
    );
    const evPerStation = pilotStations > 0 ? Math.round(evs / pilotStations) : null;
    const proposedDemand = filteredSites.reduce((acc, s) => acc + s.estDemandKwh, 0);
    return {
      evs,
      demand,
      pilotStations,
      connectors,
      slow,
      fast,
      ultra,
      underserved,
      filteredSites,
      evPerStation,
      proposedDemand,
    };
  }, [selectedVehicle, weights]);

  const topGaiZones = useMemo(() => {
    return [...PUNE_ZONES]
      .map((z) => ({ ...z, gai: computeGaiScore(z, weights) }))
      .sort((a, b) => b.gai - a.gai)
      .slice(0, 5);
  }, [weights]);

  // Scale monthly trend by selected vehicle share (Demo Mode only)
  const vehicleShareFactor = useMemo(() => {
    if (selectedVehicle === 'All') return 1;
    const allEvs = PUNE_ZONES.reduce((acc, z) => acc + getZoneTotalEvs(z, 'All'), 0);
    return demoTotals.evs / (allEvs || 1);
  }, [selectedVehicle, demoTotals.evs]);

  const trendSeries = useMemo(() => {
    const baseDemand = PUNE_ZONES.reduce((acc, z) => acc + getZoneDailyDemand(z, 'All'), 0) || 1;
    return MONTHLY_TREND.map((pt) => ({
      month: pt.month,
      evs: Math.round(pt.evs * vehicleShareFactor),
      demandKwh: Math.round(
        pt.demandKwh * (selectedVehicle === 'All' ? 1 : demoTotals.demand / baseDemand)
      ),
    }));
  }, [vehicleShareFactor, selectedVehicle, demoTotals.demand]);

  const maxTrendValue = Math.max(...trendSeries.map((t) => Math.max(t.evs, t.demandKwh)), 10000);
  const chartMax = Math.ceil(maxTrendValue / 25000) * 25000 || 25000;

  return (
    <div className="space-y-6">
      {/* 1. NAVY BLUE HERO SEGMENT */}
      <section className="relative overflow-hidden rounded-2xl border border-[#163469] bg-gradient-to-br from-[#0a1d42] via-[#102c5e] to-[#0c244f] p-6 sm:p-8 shadow-lg">
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-emerald-400/15 blur-3xl" />
        <div className="pointer-events-none absolute left-1/3 -bottom-24 h-64 w-64 rounded-full bg-white/5 blur-3xl" />

        <div className="relative z-10 space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
            <div className="space-y-3 max-w-2xl">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-3.5 py-1 text-xs font-semibold text-emerald-200">
                  <Zap className="h-3.5 w-3.5 text-emerald-400" />
                  Pune District, Maharashtra — Pilot · Techfest IIT Bombay
                </div>
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold ${displayMode.heroBadgeClass}`}
                >
                  {displayMode.label}
                </span>
                <DataInfoTooltip align="left" demoMode={demoMode} backendData={backendData} />
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white leading-tight">
                From fragmented EV data to unified intelligence for smarter charging planning.
              </h1>
              <p className="text-sm text-slate-200 leading-relaxed">
                {demoMode
                  ? 'Illustrative Demo Mode showing modeled Pune pilot EV registrations, daily public charging demand, Weighted GAI rankings, and local candidate hubs.'
                  : isAnalyticsMock
                  ? 'Isolated Contract Mock analytics active (not live backend analytics) alongside live PostGIS stations and canonical planning zones.'
                  : isSyntheticAnalytics
                  ? 'Synthetic Analytics (Opt-In) active — persisted run includes synthetic inputs and is labeled separately from pure Real-Data Mode.'
                  : 'Real-Data Mode showing live PostGIS charging stations, canonical planning zones, and analytics-gated MCLP site optimisation. Unintegrated analytical metrics display as Unavailable.'}
              </p>
            </div>

            <div className="flex flex-wrap gap-3 shrink-0">
              <button
                onClick={() => onNavigateTab('maps')}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 px-4 py-2.5 text-sm font-bold text-white shadow-md transition"
              >
                Open Live Maps
                <ArrowRight className="h-4 w-4" />
              </button>
              <button
                onClick={() => onNavigateTab('gai')}
                className="inline-flex items-center gap-2 rounded-xl border border-white/25 bg-white/10 hover:bg-white/20 px-4 py-2.5 text-sm font-semibold text-white transition"
              >
                Weighted GAI View
              </button>
            </div>
          </div>

          {/* Punchy Hero Numbers Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-4 border-t border-white/15">
            <div className="rounded-xl bg-white/10 border border-white/15 px-4 py-3 backdrop-blur-sm">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                {demoMode
                  ? `Demo EV Fleet (${selectedVehicle})`
                  : isAnalyticsMock
                  ? 'EV Fleet (Contract Mock)'
                  : isSyntheticAnalytics
                  ? 'EV Fleet (Synthetic Opt-In)'
                  : 'EV Fleet (Persisted Run)'}
              </div>
              <div className="text-2xl sm:text-3xl font-black text-white tabular-nums mt-0.5">
                {demoMode ? (
                  demoTotals.evs.toLocaleString()
                ) : analytics.loading ? (
                  <span className="inline-flex items-center gap-1.5 text-xl">
                    <Loader2 className="h-5 w-5 animate-spin" /> Loading…
                  </span>
                ) : hasAnalyticsRun && persistedEvSummary.sum !== null ? (
                  formatAnalyticsNumber(persistedEvSummary.sum, { maximumFractionDigits: 0 })
                ) : (
                  <span title="Unavailable (null)">N/A</span>
                )}
              </div>
              <div className="text-[11px] font-semibold text-emerald-300 mt-0.5">
                {demoMode
                  ? `${demoTotals.evPerStation?.toLocaleString() ?? '—'} EVs / pilot station (Demo)`
                  : analytics.loading
                  ? 'Fetching persisted zone metrics…'
                  : analytics.error
                  ? 'Analytics API error'
                  : hasAnalyticsRun
                  ? persistedEvSummary.isUnavailable
                    ? `All ${persistedEvSummary.totalCount} zones null (${analytics.calculationStatus})`
                    : persistedEvSummary.isPartial
                    ? `Partial: ${persistedEvSummary.reportedCount}/${persistedEvSummary.totalCount} zones reported`
                    : `${persistedEvSummary.reportedCount} zones · ${
                        isAnalyticsMock ? 'Isolated Contract Mock' : 'Persisted run'
                      }`
                  : 'Load a persisted analytics run_id'}
              </div>
            </div>

            <div className="rounded-xl bg-white/10 border border-white/15 px-4 py-3 backdrop-blur-sm">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                {demoMode
                  ? 'Demo Daily Public Load'
                  : isAnalyticsMock
                  ? 'Daily Load (Contract Mock)'
                  : isSyntheticAnalytics
                  ? 'Daily Load (Synthetic Opt-In)'
                  : 'Daily Public Load'}
              </div>
              <div className="text-2xl sm:text-3xl font-black text-emerald-300 tabular-nums mt-0.5">
                {demoMode ? (
                  <>
                    {(demoTotals.demand / 1000).toFixed(1)}k{' '}
                    <span className="text-sm font-bold text-slate-200">kWh</span>
                  </>
                ) : analytics.loading ? (
                  <span className="inline-flex items-center gap-1.5 text-xl text-white">
                    <Loader2 className="h-5 w-5 animate-spin" /> Loading…
                  </span>
                ) : hasAnalyticsRun && persistedDemandSummary.sum !== null ? (
                  <>
                    {(persistedDemandSummary.sum / 1000).toFixed(1)}k{' '}
                    <span className="text-sm font-bold text-slate-200">kWh</span>
                  </>
                ) : (
                  <span title="Unavailable (null)">N/A</span>
                )}
              </div>
              <div className="text-[11px] font-semibold text-slate-200 mt-0.5">
                {demoMode
                  ? 'Illustrative pilot model'
                  : analytics.loading
                  ? 'Fetching demand_kwh_day…'
                  : hasAnalyticsRun
                  ? persistedDemandSummary.isUnavailable
                    ? 'No zone demand_kwh_day reported'
                    : persistedDemandSummary.isPartial
                    ? `Partial (${persistedDemandSummary.reportedCount}/${persistedDemandSummary.totalCount} zones; nulls preserved)`
                    : `Persisted across ${persistedDemandSummary.reportedCount} zones`
                  : 'Demand analytics run pending'}
              </div>
            </div>

            <div className="rounded-xl bg-white/10 border border-white/15 px-4 py-3 backdrop-blur-sm">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                {demoMode
                  ? `Demo High-Gap Zones (GAI ≥ ${GAI_CLASSIFICATION_THRESHOLDS.HIGH_MIN})`
                  : `High-Gap Zones (GAI ≥ ${GAI_CLASSIFICATION_THRESHOLDS.HIGH_MIN})`}
              </div>
              <div className="text-2xl sm:text-3xl font-black text-amber-300 tabular-nums mt-0.5">
                {demoMode ? (
                  <>
                    {demoTotals.underserved}{' '}
                    <span className="text-base font-bold text-slate-300">/ {PUNE_ZONES.length}</span>
                  </>
                ) : analytics.loading ? (
                  <span className="inline-flex items-center gap-1.5 text-xl text-white">
                    <Loader2 className="h-5 w-5 animate-spin" /> Loading…
                  </span>
                ) : hasAnalyticsRun && analytics.rankedCompleteZones.length > 0 ? (
                  <>
                    {persistedHighGapCount}{' '}
                    <span className="text-base font-bold text-slate-300">
                      / {analytics.rankedCompleteZones.length} ranked
                    </span>
                  </>
                ) : (
                  <span title="Unavailable (null)">N/A</span>
                )}
              </div>
              <div className="text-[11px] font-semibold text-rose-200 mt-0.5">
                {demoMode
                  ? `Peak: ${topGaiZones[0]?.shortName} (${topGaiZones[0]?.gai}/100)`
                  : hasAnalyticsRun && persistedTopGaiZones[0]
                  ? `Peak: ${persistedTopGaiZones[0].zone_code} (${formatPersistedGaiScore(
                      persistedTopGaiZones[0].gai_score,
                      persistedTopGaiZones[0].calculation_status
                    )}/100)${
                      analytics.unrankedZones.length > 0
                        ? ` · ${analytics.unrankedZones.length} unranked`
                        : ''
                    }`
                  : hasAnalyticsRun
                  ? `Run ${analytics.calculationStatus} · 0 complete GAI zones`
                  : `${
                      liveZoneCount !== null ? `${liveZoneCount} canonical zones` : 'Zones unavailable'
                    } · Weighted GAI pending`}
              </div>
            </div>

            <div className="rounded-xl bg-white/10 border border-emerald-400/30 px-4 py-3 backdrop-blur-sm">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                {demoMode
                  ? 'Demo MCLP Hubs (Pilot)'
                  : isSyntheticAnalytics
                  ? `Synthetic MCLP Hubs (₹${budgetLakh} L · ${maxTravelMinutes}m)`
                  : `Live MCLP Hubs (₹${budgetLakh} L · ${maxTravelMinutes}m)`}
              </div>
              <div className="text-2xl sm:text-3xl font-black text-emerald-300 tabular-nums mt-0.5">
                {demoMode ? (
                  `${demoTotals.filteredSites.length} hubs`
                ) : isOptUpdating ? (
                  <span className="inline-flex items-center gap-1.5 text-xl">
                    <Loader2 className="h-5 w-5 animate-spin" /> Updating…
                  </span>
                ) : hasLiveOpt ? (
                  `${liveOptCandidates.length} hubs`
                ) : (
                  <span title="Unavailable">N/A</span>
                )}
              </div>
              <div className="text-[11px] font-semibold text-slate-200 mt-0.5">
                {demoMode
                  ? `Covers ${(demoTotals.proposedDemand / 1000).toFixed(1)}k kWh/day (Demo)`
                  : isOptUpdating
                  ? `Solving ₹${budgetLakh} L · ${maxTravelMinutes}m · ${avgSpeedKmph} km/h…`
                  : hasLiveOpt && activeOpt
                  ? `${activeOpt.coverage_percentage.toFixed(1)}% coverage (${activeOpt.covered_zone_ids.length} zones · ${avgSpeedKmph} km/h)`
                  : !optGate.eligible
                  ? optGate.reasonCode === 'mock_analytics'
                    ? 'Disabled in Contract Mock'
                    : optGate.reasonCode === 'run_not_complete'
                    ? 'Complete analytics run required'
                    : 'Active complete run required'
                  : 'Optimisation API unavailable'}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. IMAGES FIRST IN OVERVIEW */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-4">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-700">
              <Camera className="h-3.5 w-3.5" />
              Pune Charging Visual Typologies (Illustrative Field Concepts)
            </div>
            <h2 className="text-lg font-bold text-[#0b1f44] mt-0.5">
              Infrastructure Field Concepts Across District Segments
            </h2>
          </div>
          <span className="text-xs text-slate-500">
            AI-generated conceptual illustrations; they do not depict verified or operating sites.
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {OVERVIEW_IMAGES.map((img) => (
            <button
              key={img.id}
              onClick={() => setActiveImage(img)}
              className="group text-left rounded-2xl overflow-hidden border border-slate-200 bg-white hover:border-emerald-500/60 transition-all shadow-sm hover:shadow-md hover:-translate-y-0.5 flex flex-col"
            >
              <div className="relative h-44 w-full overflow-hidden bg-slate-100">
                <img
                  src={img.src}
                  alt={img.title}
                  className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-500"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#0a1d42]/90 via-transparent to-transparent opacity-90" />
                <span className="absolute top-2.5 left-2.5 rounded-full bg-white/95 border border-slate-200 px-2.5 py-0.5 text-[10px] font-bold text-[#0a1d42] backdrop-blur-sm">
                  {img.zoneTag}
                </span>
                <span className="absolute top-2.5 right-2.5 rounded-lg bg-[#0a1d42]/80 p-1.5 text-white opacity-0 group-hover:opacity-100 transition">
                  <Expand className="h-3.5 w-3.5" />
                </span>
                <div className="absolute bottom-2.5 left-3 right-3">
                  <div className="text-xs font-semibold text-emerald-300">
                    {demoMode ? img.segment : 'AI-generated concept'}
                  </div>
                  <div className="text-sm font-bold text-white leading-snug">{img.title}</div>
                </div>
              </div>
              <div className="p-3.5 flex-1 flex flex-col justify-between gap-2">
                <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                  {demoMode
                    ? img.caption
                    : `Illustrative charging typology concept for ${img.zoneTag} (not a live metric).`}
                </p>
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] font-semibold text-emerald-700">
                  <span>
                    {demoMode ? `${img.metric} (Demo)` : 'AI-generated conceptual illustration'}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-0.5 transition-transform" />
                </div>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* 3. INFORMATION SECTION — 5 KPI Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div className="rounded-2xl border border-slate-200 border-t-4 border-t-[#0a1d42] bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 uppercase tracking-wider">
            <span>{demoMode ? `Total EVs (${selectedVehicle})` : 'Persisted EV Count'}</span>
            <span className="p-1.5 rounded-lg bg-[#0a1d42]/10 text-[#0a1d42]">
              <Zap className="h-4 w-4" />
            </span>
          </div>
          <div className="text-2xl sm:text-3xl font-black tracking-tight text-[#0b1f44] tabular-nums mt-2">
            {demoMode
              ? demoTotals.evs.toLocaleString()
              : analytics.loading
              ? 'Loading…'
              : hasAnalyticsRun && persistedEvSummary.sum !== null
              ? formatAnalyticsNumber(persistedEvSummary.sum, { maximumFractionDigits: 0 })
              : 'N/A'}
          </div>
          <div className="mt-2 flex items-center gap-1.5 text-xs text-slate-600 font-medium">
            {demoMode ? (
              <span className="inline-flex items-center gap-1 text-purple-700 font-semibold">
                <TrendingUp className="h-3.5 w-3.5" /> Illustrative pilot fixture
              </span>
            ) : hasAnalyticsRun ? (
              <span>
                {persistedEvSummary.isUnavailable
                  ? 'All zone ev_count values null'
                  : persistedEvSummary.isPartial
                  ? `Partial (${persistedEvSummary.reportedCount}/${persistedEvSummary.totalCount} zones)`
                  : `${persistedEvSummary.reportedCount} zones · ${
                      isAnalyticsMock ? 'Contract Mock' : 'Persisted run'
                    }`}
              </span>
            ) : (
              <span>EV counts unavailable until run loaded</span>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 border-t-4 border-t-emerald-500 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 uppercase tracking-wider">
            <span>{demoMode ? 'Pilot Stations (Demo)' : 'DB Stations (Live)'}</span>
            <span className="p-1.5 rounded-lg bg-emerald-50 text-emerald-700">
              <BatteryCharging className="h-4 w-4" />
            </span>
          </div>
          <div className="text-2xl sm:text-3xl font-black tracking-tight text-[#0b1f44] tabular-nums mt-2">
            {demoMode
              ? demoTotals.pilotStations
              : backendData.loading && !hasLiveStations
              ? '…'
              : liveStationCount !== null
              ? liveStationCount
              : 'N/A'}
          </div>
          <div className="mt-2 text-xs text-slate-600 font-medium">
            {demoMode ? (
              <>
                <b className="text-purple-700">{demoTotals.connectors}</b> illustrative connectors
              </>
            ) : hasLiveStations ? (
              <>
                <b className="text-emerald-700">{nonSyntheticCount}</b> non-synthetic +{' '}
                <b className="text-purple-700">{syntheticCount}</b> synthetic
              </>
            ) : (
              <span className="text-amber-700">Stations endpoint unavailable</span>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 border-t-4 border-t-[#0f2d63] bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 uppercase tracking-wider">
            <span>Daily Demand</span>
            <span className="p-1.5 rounded-lg bg-emerald-50 text-emerald-700">
              <Flame className="h-4 w-4" />
            </span>
          </div>
          <div className="text-2xl sm:text-3xl font-black tracking-tight text-[#0f2d63] tabular-nums mt-2">
            {demoMode ? (
              <>
                {(demoTotals.demand / 1000).toFixed(1)}k{' '}
                <span className="text-sm font-bold text-slate-500">kWh</span>
              </>
            ) : analytics.loading ? (
              'Loading…'
            ) : hasAnalyticsRun && persistedDemandSummary.sum !== null ? (
              <>
                {(persistedDemandSummary.sum / 1000).toFixed(1)}k{' '}
                <span className="text-sm font-bold text-slate-500">kWh</span>
              </>
            ) : (
              'N/A'
            )}
          </div>
          <div className="mt-2 text-xs text-slate-600 font-medium">
            {demoMode ? (
              <span className="text-purple-700 font-semibold">Illustrative demo estimate</span>
            ) : hasAnalyticsRun ? (
              <span>
                {persistedDemandSummary.isUnavailable
                  ? 'All zone demand_kwh_day null'
                  : persistedDemandSummary.isPartial
                  ? `Partial (${persistedDemandSummary.reportedCount}/${persistedDemandSummary.totalCount} zones)`
                  : isAnalyticsMock
                  ? 'Isolated Contract Mock'
                  : 'Persisted run snapshot'}
              </span>
            ) : (
              <span>Demand unavailable until run loaded</span>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 border-t-4 border-t-amber-500 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 uppercase tracking-wider">
            <span>
              {demoMode
                ? 'Underserved (Demo)'
                : hasAnalyticsRun
                ? 'Analytics Completeness'
                : 'Canonical Zones'}
            </span>
            <span className="p-1.5 rounded-lg bg-amber-50 text-amber-700">
              <ShieldAlert className="h-4 w-4" />
            </span>
          </div>
          <div className="text-2xl sm:text-3xl font-black tracking-tight text-amber-600 tabular-nums mt-2">
            {demoMode ? (
              <>
                {demoTotals.underserved}{' '}
                <span className="text-base text-slate-400 font-bold">/ {PUNE_ZONES.length}</span>
              </>
            ) : analytics.loading ? (
              'Loading…'
            ) : hasAnalyticsRun ? (
              <>
                {analytics.statusCounts.complete}{' '}
                <span className="text-base text-slate-400 font-bold">
                  / {analytics.statusCounts.total}
                </span>
              </>
            ) : backendData.loading && !hasLiveZones ? (
              '…'
            ) : liveZoneCount !== null ? (
              liveZoneCount
            ) : (
              <span className="text-slate-500">N/A</span>
            )}
          </div>
          <div className="mt-2 text-xs text-slate-600 font-medium">
            {demoMode
              ? `Demo zones with Weighted GAI ≥ ${GAI_CLASSIFICATION_THRESHOLDS.HIGH_MIN}`
              : hasAnalyticsRun
              ? `${analytics.statusCounts.incomplete} incomplete · ${analytics.statusCounts.unavailable} unavailable`
              : hasLiveZones
              ? 'Canonical zones · Weighted GAI: Unavailable'
              : 'Zones endpoint unavailable'}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 border-t-4 border-t-emerald-600 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 uppercase tracking-wider">
            <span>
              {demoMode ? 'Demo Sites' : `MCLP Selected (₹${budgetLakh} L)`}
            </span>
            <span className="p-1.5 rounded-lg bg-[#0a1d42]/10 text-[#0a1d42]">
              <MapPin className="h-4 w-4" />
            </span>
          </div>
          <div className="text-2xl sm:text-3xl font-black tracking-tight text-[#0b1f44] tabular-nums mt-2">
            {demoMode
              ? demoTotals.filteredSites.length
              : isOptUpdating
              ? 'Updating…'
              : hasLiveOpt
              ? liveOptCandidates.length
              : 'N/A'}
          </div>
          <div className="mt-2 text-xs text-emerald-700 font-semibold">
            {demoMode ? (
              <span className="text-purple-700">
                +{(demoTotals.proposedDemand / 1000).toFixed(1)}k kWh/day (Demo)
              </span>
            ) : isOptUpdating ? (
              <span className="text-sky-700">Recalculating scenario…</span>
            ) : hasLiveOpt && activeOpt ? (
              `₹${(activeOpt.total_cost_inr / 100000).toFixed(1)} L allocated (${maxTravelMinutes}m · ${avgSpeedKmph} km/h)`
            ) : !optGate.eligible ? (
              <span className="text-slate-500 font-medium">
                {optGate.reasonCode === 'mock_analytics'
                  ? 'Requires live analytics run'
                  : 'Gated on complete analytics run'}
              </span>
            ) : (
              <span className="text-amber-700 font-medium">Optimisation API unavailable</span>
            )}
          </div>
        </div>
      </section>

      {/* Charts Row */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Dual Trend Chart */}
        <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-base font-bold text-[#0b1f44]">
                Charging Demand &amp; EV Registration Trend
              </h3>
              <p className="text-xs text-slate-500">
                {demoMode
                  ? `Illustrative monthly trajectory — Pune District (${selectedVehicle}) · Demo Mode`
                  : 'Monthly EV registration & charging load series (Real-Data Mode)'}
              </p>
            </div>
            {demoMode && (
              <div className="flex items-center gap-4 text-xs font-semibold">
                <span className="flex items-center gap-1.5 text-[#0f2d63]">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#0f2d63]" /> Demand (kWh/day)
                </span>
                <span className="flex items-center gap-1.5 text-emerald-700">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" /> EVs Registered
                </span>
              </div>
            )}
          </div>

          {demoMode ? (
            <div className="relative w-full h-56">
              <svg viewBox="0 0 640 210" className="w-full h-full overflow-visible">
                <defs>
                  <linearGradient id="skyArea" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#0f2d63" stopOpacity="0.22" />
                    <stop offset="100%" stopColor="#0f2d63" stopOpacity="0.0" />
                  </linearGradient>
                  <linearGradient id="emeraldArea" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#059669" stopOpacity="0.22" />
                    <stop offset="100%" stopColor="#059669" stopOpacity="0.0" />
                  </linearGradient>
                </defs>

                {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                  const y = 175 - frac * 150;
                  return (
                    <g key={frac}>
                      <line
                        x1="48"
                        y1={y}
                        x2="620"
                        y2={y}
                        stroke="rgba(15,45,99,0.10)"
                        strokeDasharray="4 4"
                      />
                      <text
                        x="42"
                        y={y + 4}
                        textAnchor="end"
                        fill="#64748b"
                        fontSize="10"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {Math.round((chartMax * frac) / 1000)}k
                      </text>
                    </g>
                  );
                })}

                <polygon
                  fill="url(#skyArea)"
                  points={`55,175 ${trendSeries
                    .map((t, i) => `${55 + i * 62},${175 - (t.demandKwh / chartMax) * 150}`)
                    .join(' ')} ${55 + (trendSeries.length - 1) * 62},175`}
                />
                <polyline
                  fill="none"
                  stroke="#0f2d63"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={trendSeries
                    .map((t, i) => `${55 + i * 62},${175 - (t.demandKwh / chartMax) * 150}`)
                    .join(' ')}
                />

                <polygon
                  fill="url(#emeraldArea)"
                  points={`55,175 ${trendSeries
                    .map((t, i) => `${55 + i * 62},${175 - (t.evs / chartMax) * 150}`)
                    .join(' ')} ${55 + (trendSeries.length - 1) * 62},175`}
                />
                <polyline
                  fill="none"
                  stroke="#059669"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={trendSeries
                    .map((t, i) => `${55 + i * 62},${175 - (t.evs / chartMax) * 150}`)
                    .join(' ')}
                />

                {trendSeries.map((t, i) => {
                  const x = 55 + i * 62;
                  const yD = 175 - (t.demandKwh / chartMax) * 150;
                  const yE = 175 - (t.evs / chartMax) * 150;
                  const isHover = hoveredMonthIdx === i;
                  return (
                    <g
                      key={t.month}
                      onMouseEnter={() => setHoveredMonthIdx(i)}
                      onMouseLeave={() => setHoveredMonthIdx(null)}
                      className="cursor-pointer"
                    >
                      <rect x={x - 24} y="15" width="48" height="175" fill="transparent" />
                      {isHover && (
                        <line
                          x1={x}
                          y1="20"
                          x2={x}
                          y2="175"
                          stroke="rgba(15,45,99,0.35)"
                          strokeWidth="1.5"
                        />
                      )}
                      <circle
                        cx={x}
                        cy={yD}
                        r={isHover ? 5.5 : 3.5}
                        fill="#0f2d63"
                        stroke="#ffffff"
                        strokeWidth="2"
                      />
                      <circle
                        cx={x}
                        cy={yE}
                        r={isHover ? 5.5 : 3.5}
                        fill="#059669"
                        stroke="#ffffff"
                        strokeWidth="2"
                      />
                      <text x={x} y="196" textAnchor="middle" fill="#475569" fontSize="11">
                        {t.month}
                      </text>
                    </g>
                  );
                })}
              </svg>

              {hoveredMonthIdx !== null && (
                <div className="absolute top-2 right-2 rounded-xl border border-slate-200 bg-white/95 px-3 py-2 text-xs shadow-lg backdrop-blur-md">
                  <div className="font-bold text-[#0b1f44] mb-1">
                    {trendSeries[hoveredMonthIdx].month} 2026 (Demo)
                  </div>
                  <div className="text-[#0f2d63]">
                    Demand: <b>{trendSeries[hoveredMonthIdx].demandKwh.toLocaleString()}</b> kWh/day
                  </div>
                  <div className="text-emerald-700">
                    Fleet: <b>{trendSeries[hoveredMonthIdx].evs.toLocaleString()}</b> EVs
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center space-y-2.5 flex-1 flex flex-col items-center justify-center">
              <div className="text-sm font-bold text-[#0b1f44]">
                Demand &amp; EV Trend: Unavailable in Real-Data Mode
              </div>
              <p className="text-xs text-slate-600 max-w-md">
                Time-series EV registrations and modeled daily kWh demand are not yet connected to a live backend analytics run. Local pilot trend fixtures are isolated in Demo Mode.
              </p>
              <button
                type="button"
                onClick={() => onToggleDemoMode(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-purple-300 bg-purple-50 hover:bg-purple-100 px-3.5 py-1.5 text-xs font-bold text-purple-800 transition"
              >
                <FlaskConical className="h-3.5 w-3.5" />
                Switch to Illustrative Demo Mode
              </button>
            </div>
          )}
        </div>

        {/* Top 5 Zones by Weighted GAI */}
        <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-bold text-[#0b1f44]">
                Top 5 Zones by Gap Score (Weighted GAI)
              </h3>
              {!demoMode && hasAnalyticsRun && analyticsRunBadge && (
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${analyticsRunBadge.badgeClass}`}
                >
                  {analyticsRunBadge.shortLabel}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mb-4">
              {demoMode
                ? 'Illustrative Demo rankings · Higher = greater charging gap · Click a zone to inspect'
                : hasAnalyticsRun
                ? `${
                    isAnalyticsMock ? 'Isolated Contract Mock · ' : 'Persisted run · '
                  }Ranks only zones with complete GAI scores; incomplete & unavailable zones remain unranked.`
                : 'Weighted GAI zone scores require a persisted backend analytics run'}
            </p>

            {demoMode ? (
              <div className="space-y-3.5">
                {topGaiZones.map((z) => {
                  const tier = getGapTier(z.gai);
                  return (
                    <button
                      key={z.id}
                      onClick={() => onSelectZoneAndGai(z.id)}
                      className="w-full text-left group"
                    >
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="font-semibold text-[#0b1f44] group-hover:text-emerald-700 transition">
                          {z.name}
                        </span>
                        <span className="font-mono font-bold" style={{ color: tier.color }}>
                          {z.gai} / 100
                        </span>
                      </div>
                      <div className="h-3 w-full rounded-full bg-slate-100 border border-slate-200/80 overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-500 group-hover:brightness-110"
                          style={{
                            width: `${z.gai}%`,
                            backgroundColor: tier.color,
                          }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : analytics.loading ? (
              <div className="rounded-xl border border-sky-200 bg-sky-50 p-6 flex items-center justify-center gap-2 text-xs text-sky-900">
                <Loader2 className="h-4 w-4 animate-spin text-sky-600 shrink-0" />
                <span>Loading persisted Weighted GAI zone metrics…</span>
              </div>
            ) : analytics.error ? (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-5 text-center space-y-2">
                <div className="text-sm font-bold text-amber-950">
                  Unable to Load Persisted GAI Rankings
                </div>
                <p className="text-xs text-amber-900">{analytics.error.message}</p>
                <button
                  type="button"
                  onClick={() => analytics.setSourceMode('mock')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-purple-300 bg-purple-50 hover:bg-purple-100 px-3 py-1.5 text-xs font-bold text-purple-800 transition"
                >
                  <FlaskConical className="h-3.5 w-3.5" />
                  Inspect Isolated Contract Mock
                </button>
              </div>
            ) : hasAnalyticsRun && persistedTopGaiZones.length > 0 ? (
              <div className="space-y-3">
                {persistedTopGaiZones.map((z, idx) => {
                  const tier = getPersistedGaiTier(z.gai_score, z.calculation_status);
                  const dataMeta = getAnalyticsDataStatusMeta(z.data_status);
                  const zoneName = canonicalZoneNameByCode.get(z.zone_code) ?? z.zone_code;
                  const score = z.gai_score ?? 0;
                  return (
                    <button
                      key={z.zone_code}
                      onClick={() => onSelectZoneAndGai(z.zone_code)}
                      className="w-full text-left group"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs mb-1">
                        <span className="font-semibold text-[#0b1f44] group-hover:text-emerald-700 transition truncate">
                          <span className="font-mono text-slate-400 mr-1.5">#{idx + 1}</span>
                          {z.zone_code} · {zoneName}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {z.is_synthetic === true && (
                            <span className="rounded-full bg-purple-50 border border-purple-200 px-1.5 py-0.2 text-[9px] font-bold text-purple-800">
                              Synthetic
                            </span>
                          )}
                          <span
                            className={`rounded-full px-1.5 py-0.2 text-[9px] font-bold ${dataMeta.badgeClass}`}
                          >
                            {dataMeta.shortLabel}
                          </span>
                          <span
                            className="font-mono font-bold"
                            style={{ color: tier?.color ?? '#0b1f44' }}
                          >
                            {formatPersistedGaiScore(z.gai_score, z.calculation_status)} / 100
                          </span>
                        </div>
                      </div>
                      <div className="h-2.5 w-full rounded-full bg-slate-100 border border-slate-200/80 overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-500 group-hover:brightness-110"
                          style={{
                            width: `${Math.min(100, Math.max(0, score))}%`,
                            backgroundColor: tier?.color ?? '#0f2d63',
                          }}
                        />
                      </div>
                    </button>
                  );
                })}
                {analytics.unrankedZones.length > 0 && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-900">
                    <b>{analytics.unrankedZones.length} zone(s) unranked</b> (
                    {analytics.statusCounts.incomplete} incomplete ·{' '}
                    {analytics.statusCounts.unavailable} unavailable) — null GAI scores are never
                    ranked.
                  </div>
                )}
              </div>
            ) : hasAnalyticsRun ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center space-y-2">
                <div className="text-sm font-bold text-[#0b1f44]">
                  Weighted GAI Rankings: Unavailable
                </div>
                <p className="text-xs text-slate-600">
                  Persisted run <code className="font-mono">{analytics.activeRun?.run_id.slice(0, 8)}…</code>{' '}
                  has status <b>{analytics.calculationStatus}</b> with 0 complete zone GAI scores.
                  Incomplete and unavailable zones remain visible in the GAI tab without ranks.
                </p>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center space-y-2.5">
                <div className="text-sm font-bold text-[#0b1f44]">
                  Weighted GAI Rankings: Unavailable
                </div>
                <p className="text-xs text-slate-600">
                  Load a persisted analytics <code>run_id</code> above, or explicitly inspect the
                  Isolated Contract Mock until backend engine orchestration is enabled.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => analytics.setSourceMode('mock')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-purple-300 bg-purple-50 hover:bg-purple-100 px-3 py-1.5 text-xs font-bold text-purple-800 transition"
                  >
                    <FlaskConical className="h-3.5 w-3.5" />
                    Load Contract Mock
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleDemoMode(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 px-3 py-1.5 text-xs font-semibold text-[#0b1f44] transition"
                  >
                    View Demo Mode
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-xs text-slate-500">
            <span>
              {!demoMode && persistedWeights
                ? `Provisional Model Weights: ${Math.round(
                    persistedWeights.energy_deficit * 100
                  )}% Deficit · ${Math.round(
                    persistedWeights.ev_to_charger_ratio * 100
                  )}% Ratio · ${Math.round(
                    persistedWeights.traffic_throughput * 100
                  )}% Traffic · ${Math.round(persistedWeights.grid_risk * 100)}% Grid`
                : `Weighted GAI Formula: ${weightPct(weights.deficit)}% Deficit · ${weightPct(
                    weights.ratio
                  )}% Ratio · ${weightPct(weights.traffic)}% Traffic · ${weightPct(
                    weights.grid
                  )}% Grid`}
            </span>
            <button
              onClick={() => onNavigateTab('gai')}
              className="text-emerald-700 font-semibold hover:text-emerald-800 shrink-0"
            >
              Weighted GAI →
            </button>
          </div>
        </div>
      </section>

      {/* Infrastructure Mix & Priority Recommendations */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 rounded-2xl border border-slate-200 bg-white p-5 space-y-3.5 shadow-sm">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-[#0b1f44]">Connector Mix</h3>
            <span className="text-xs font-mono font-semibold text-emerald-700">
              {demoMode ? `${demoTotals.connectors} connectors (Demo)` : 'N/A'}
            </span>
          </div>

          {[
            {
              label: 'Slow (AC ≤ 7.4 kW)',
              sub: 'Neighbourhood 2W & overnight residential',
              count: demoMode ? demoTotals.slow : null,
              color: 'bg-emerald-50 text-emerald-700 border-emerald-200',
            },
            {
              label: 'Fast (DC 30–60 kW)',
              sub: 'Urban commercial, 3W hubs & fuel plazas',
              count: demoMode ? demoTotals.fast : null,
              color: 'bg-[#0a1d42]/10 text-[#0a1d42] border-[#0a1d42]/20',
            },
            {
              label: 'Ultra (DC ≥ 120 kW)',
              sub: 'Expressway corridors & PMPML bus depots',
              count: demoMode ? demoTotals.ultra : null,
              color: 'bg-sky-50 text-sky-800 border-sky-200',
            },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 flex items-center justify-between gap-3"
            >
              <div>
                <div className="text-sm font-semibold text-[#0b1f44]">{item.label}</div>
                <div className="text-[11px] text-slate-500 mt-0.5">{item.sub}</div>
              </div>
              <span
                className={`px-2.5 py-1 rounded-lg text-xs font-bold border shrink-0 ${
                  item.count !== null ? item.color : 'bg-slate-100 text-slate-500 border-slate-200'
                }`}
              >
                {item.count !== null ? item.count : 'N/A'}
              </span>
            </div>
          ))}

          {!demoMode && (
            <p className="text-[11px] text-slate-500 leading-relaxed">
              District connector counts and power-tier breakdowns are shown as <b>Unavailable</b> in
              Real-Data Mode because live OSM station records contain incomplete connector and power
              specifications.
            </p>
          )}
        </div>

        <div className="lg:col-span-8 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-base font-bold text-[#0b1f44]">Priority Site Recommendations</h3>
              <p className="text-xs text-slate-500">
                {demoMode
                  ? 'Illustrative Demo Mode pilot shortlist — switch to Real-Data Mode for live FastAPI MCLP'
                  : `Active scenario: ₹${budgetLakh} L · ${maxTravelMinutes} min · ${avgSpeedKmph} km/h — click to locate on map`}
              </p>
            </div>
            <button
              onClick={() => onNavigateTab('sites')}
              className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition"
            >
              {demoMode
                ? `View Demo (${SITE_RECOMMENDATIONS.length})`
                : hasLiveOpt
                ? `View MCLP (${liveOptCandidates.length} live)`
                : 'Open Site Optimizer'}
            </button>
          </div>

          {demoMode ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {demoTotals.filteredSites.slice(0, 4).map((site) => (
                <button
                  key={site.id}
                  onClick={() => onSelectZoneAndMap(site.zoneId)}
                  className="text-left rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-white hover:border-purple-400 p-4 transition group shadow-sm"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-bold text-[#0b1f44] group-hover:text-purple-700 transition">
                        {site.title}
                      </div>
                      <div className="text-xs text-slate-500">{site.zoneName}</div>
                    </div>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-50 text-purple-800 border border-purple-200">
                      Demo · {site.priority}
                    </span>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-slate-600">
                    <span className="text-[#0f2d63] font-semibold">
                      {site.estDemandKwh.toLocaleString()} kWh/day
                    </span>
                    <span>·</span>
                    <span>{site.suggestedCharger}</span>
                    <span>·</span>
                    <span className="text-emerald-700 font-semibold">₹{site.estCostLakh} Lakh</span>
                  </div>
                </button>
              ))}
            </div>
          ) : isOptUpdating ? (
            <div className="rounded-xl border border-sky-200 bg-sky-50 p-6 flex items-center justify-center gap-2 text-xs text-sky-900">
              <Loader2 className="h-4 w-4 animate-spin text-sky-600 shrink-0" />
              <span>
                Recalculating live MCLP recommendations for ₹{budgetLakh} L · {maxTravelMinutes} min
                · {avgSpeedKmph} km/h… (stale results cleared)
              </span>
            </div>
          ) : hasLiveOpt ? (
            liveOptCandidates.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {liveOptCandidates.slice(0, 4).map((cand) => {
                  const zoneName = canonicalZoneNameByCode.get(cand.zone_id) ?? cand.zone_id;
                  return (
                    <button
                      key={cand.candidate_id}
                      onClick={() => onSelectZoneAndMap(cand.zone_id)}
                      className="text-left rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-white hover:border-emerald-400 p-4 transition group shadow-sm"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-bold text-[#0b1f44] group-hover:text-emerald-700 transition">
                            {cand.candidate_name}
                          </div>
                          <div className="text-xs text-slate-500">
                            {cand.zone_id} ({zoneName}) · {cand.site_type}
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-50 text-purple-800 border border-purple-200">
                          {cand.data_status}
                        </span>
                      </div>
                      <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-slate-600">
                        <span className="text-[#0f2d63] font-semibold">{cand.capacity_kw} kW</span>
                        <span>·</span>
                        <span>{cand.charger_count} bays</span>
                        <span>·</span>
                        <span className="text-emerald-700 font-semibold">
                          ₹{(cand.capex_inr / 100000).toFixed(1)} Lakh
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-600 space-y-1">
                <div className="font-bold text-[#0b1f44]">
                  0 candidate hubs selected for the active scenario
                </div>
                <p>
                  Budget ₹{budgetLakh} L ({maxTravelMinutes} min, {avgSpeedKmph} km/h) did not fund
                  any candidate hub. Increase the budget in the Sites tab to view selected hubs.
                </p>
              </div>
            )
          ) : (
            <div className="rounded-xl border border-dashed border-amber-300 bg-amber-50/60 p-6 text-center text-xs text-amber-950 space-y-2">
              <div className="font-bold">
                {!optGate.eligible
                  ? 'MCLP recommendations gated on compatible analytics run'
                  : 'Live MCLP recommendations unavailable'}
              </div>
              <p>
                {!optGate.eligible
                  ? optGate.message
                  : backendData.optimisationError?.message ??
                    'The optimisation endpoint did not return a result. Local demo recommendations are never substituted in Real-Data Mode.'}
              </p>
            </div>
          )}
        </div>
      </section>

      {/* Cited External Public Baselines & 4-Stage Pipeline — Navy Blue Anchor Segment */}
      <section className="rounded-2xl border border-[#163469] bg-gradient-to-r from-[#0a1d42] to-[#102c5e] p-5 space-y-4 shadow-md">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Database className="h-4 w-4 text-emerald-400" />
              Cited External Public Baselines &amp; Planning Pipeline
            </h3>
            <p className="text-xs text-slate-200">
              Reference literature figures from MoRTH/VAHAN, Maharashtra Dec 2025 charger reports,
              and MSRDC (external citations — not live database aggregates)
            </p>
          </div>
          <span className="rounded-lg bg-white/10 border border-white/20 px-2.5 py-1 text-[11px] text-emerald-200 font-medium">
            Classical Optimisation (HiGHS MCLP) · PostGIS + Valhalla / Haversine
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {PDF_EVIDENCE_HIGHLIGHTS.map((item) => (
            <div
              key={item.label}
              className="rounded-xl border border-white/15 bg-white/10 p-3.5 backdrop-blur-sm"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="text-xl font-extrabold text-emerald-300">{item.value}</div>
                <span className="rounded-full border border-white/20 bg-white/10 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-slate-200">
                  Static Citation
                </span>
              </div>
              <div className="text-xs font-bold text-white mt-0.5">{item.label}</div>
              <div className="text-[11px] text-slate-200 mt-1">
                {item.sub.replace(/\s*\[\d+\]\s*$/g, '')}
              </div>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 pt-1">
          {[
            { step: '01 · GATHER', desc: 'VAHAN · EV Yatra · OSM · OCPI' },
            { step: '02 · PREPARE', desc: 'Canonical zone mapping · provenance & duplicate QA · PostGIS' },
            { step: '03 · ASSESS', desc: 'Demand & supply deficit · min-max Weighted GAI (0–100)' },
            { step: '04 · PLAN', desc: 'Valhalla road-time (Haversine fallback) · HiGHS MCLP' },
          ].map((p) => (
            <div
              key={p.step}
              className="rounded-xl border border-emerald-400/25 bg-white/10 px-3.5 py-2.5 flex items-center gap-2.5"
            >
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              <div>
                <div className="text-xs font-bold text-white">{p.step}</div>
                <div className="text-[11px] text-slate-200">{p.desc}</div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Lightbox Modal for Gallery Images */}
      {activeImage && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setActiveImage(null)}
          className="fixed inset-0 z-[1000] bg-[#0a1d42]/70 backdrop-blur-md flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-2xl w-full rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-2xl"
          >
            <div className="relative h-72 sm:h-80 w-full">
              <img
                src={activeImage.src}
                alt={activeImage.title}
                className="w-full h-full object-cover"
              />
              <button
                onClick={() => setActiveImage(null)}
                aria-label="Close image modal"
                className="absolute top-3 right-3 rounded-xl bg-white/90 border border-slate-200 p-2 text-[#0b1f44] hover:bg-white"
              >
                <X className="h-4 w-4" />
              </button>
              <div className="absolute bottom-3 left-4 flex items-center gap-2">
                <span className="rounded-full bg-[#0a1d42] px-3 py-1 text-xs font-bold text-white">
                  {activeImage.zoneTag}
                </span>
                <span className="rounded-full bg-emerald-600 px-3 py-1 text-xs font-semibold text-white">
                  {activeImage.segment}
                </span>
              </div>
            </div>
            <div className="p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-lg font-bold text-[#0b1f44]">{activeImage.title}</h3>
                <span className="text-xs font-semibold text-emerald-700">
                  {demoMode ? `${activeImage.metric} (Demo)` : 'AI-generated conceptual illustration'}
                </span>
              </div>
              <p className="text-sm text-slate-600 leading-relaxed">
                {activeImage.caption} AI-generated concept only; not a photograph or representation
                of an existing charging site.
              </p>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  onClick={() => {
                    setActiveImage(null);
                    onNavigateTab('maps');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-bold text-white transition"
                >
                  <Layers className="h-3.5 w-3.5" />
                  Inspect on Live Map
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
