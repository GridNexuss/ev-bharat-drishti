import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  FlaskConical,
  Info,
  Loader2,
  MapPin,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  X,
} from 'lucide-react';
import { PUNE_ZONES, computeGaiScore, getGapTier } from '../data/puneData';
import { BackendDataState } from '../hooks/useBackendData';
import { ZoneAnalyticsMetrics } from '../types/analytics';
import {
  GAI_CLASSIFICATION_THRESHOLDS,
  formatAnalyticsNumber,
  formatGaiComponentLabel,
  formatNormalizedScore,
  formatPersistedGaiScore,
  getAnalyticsDataStatusMeta,
  getCalculationStatusMeta,
  getPersistedGaiTier,
  getSyntheticFlagMeta,
} from '../utils/analyticsDisplay';

interface GaiViewProps {
  selectedZoneId: string;
  onSelectZone: (zoneId: string) => void;
  onOpenOnMap: (zoneId: string) => void;
  weights: { deficit: number; ratio: number; traffic: number; grid: number };
  onChangeWeights: (w: { deficit: number; ratio: number; traffic: number; grid: number }) => void;
  backendData: BackendDataState;
  demoMode: boolean;
  onToggleDemoMode: (enabled: boolean) => void;
}

export const GaiView: React.FC<GaiViewProps> = ({
  selectedZoneId,
  onSelectZone,
  onOpenOnMap,
  weights,
  onChangeWeights,
  backendData,
  demoMode,
  onToggleDemoMode,
}) => {
  const [includeGrid, setIncludeGrid] = useState(true);
  const [formulaOpen, setFormulaOpen] = useState(false);

  useEffect(() => {
    if (!formulaOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFormulaOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [formulaOpen]);

  const rankedZones = useMemo(() => {
    return PUNE_ZONES.map((zone) => ({
      zone,
      gai: computeGaiScore(zone, weights, includeGrid),
    })).sort((a, b) => b.gai - a.gai);
  }, [weights, includeGrid]);

  const activeEntry = useMemo(
    () => rankedZones.find((r) => r.zone.id === selectedZoneId) ?? rankedZones[0],
    [rankedZones, selectedZoneId]
  );

  const tierCounts = useMemo(() => {
    return {
      high: rankedZones.filter((r) => r.gai >= GAI_CLASSIFICATION_THRESHOLDS.HIGH_MIN).length,
      moderate: rankedZones.filter(
        (r) =>
          r.gai >= GAI_CLASSIFICATION_THRESHOLDS.MODERATE_MIN &&
          r.gai < GAI_CLASSIFICATION_THRESHOLDS.HIGH_MIN
      ).length,
      low: rankedZones.filter((r) => r.gai < GAI_CLASSIFICATION_THRESHOLDS.MODERATE_MIN).length,
    };
  }, [rankedZones]);

  const weightSum =
    weights.deficit + weights.ratio + weights.traffic + (includeGrid ? weights.grid : 0) || 1;
  const pct = (val: number) => Math.round((val / weightSum) * 100);

  const liveZones = backendData.zones?.features ?? [];
  const analytics = backendData.analytics;
  const hasAnalyticsRun = analytics.status === 'ready' && analytics.activeRun !== null;
  const isAnalyticsMock = analytics.sourceMode === 'mock';
  const displayMode = backendData.displayMode;
  const isSyntheticAnalytics = !demoMode && displayMode.id === 'synthetic_analytics';
  const analyticsRunBadge = analytics.calculationStatus
    ? getCalculationStatusMeta(analytics.calculationStatus)
    : null;

  const canonicalZoneNameByCode = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of liveZones) {
      map.set(f.properties.zone_code, f.properties.zone_name);
    }
    return map;
  }, [liveZones]);

  const persistedTierCounts = useMemo(() => {
    let high = 0;
    let moderate = 0;
    let low = 0;
    for (const z of analytics.rankedCompleteZones) {
      if (z.gai_score === null) continue;
      if (z.gai_score >= GAI_CLASSIFICATION_THRESHOLDS.HIGH_MIN) high += 1;
      else if (z.gai_score >= GAI_CLASSIFICATION_THRESHOLDS.MODERATE_MIN) moderate += 1;
      else low += 1;
    }
    return { high, moderate, low, unranked: analytics.unrankedZones.length };
  }, [analytics.rankedCompleteZones, analytics.unrankedZones]);

  const persistedWeights = analytics.zoneMetrics[0]?.gai_components.weights ?? null;

  const selectedPersistedZone = useMemo<ZoneAnalyticsMetrics | null>(() => {
    if (analytics.zoneMetrics.length === 0) return null;
    return (
      analytics.zoneMetricsByCode[selectedZoneId] ??
      analytics.rankedCompleteZones[0] ??
      analytics.zoneMetrics[0] ??
      null
    );
  }, [
    analytics.zoneMetrics,
    analytics.zoneMetricsByCode,
    analytics.rankedCompleteZones,
    selectedZoneId,
  ]);

  const persistedTableRows = useMemo(() => {
    const rankByCode = new Map<string, number>();
    analytics.rankedCompleteZones.forEach((z, idx) => rankByCode.set(z.zone_code, idx + 1));

    const orderedMetrics = [...analytics.rankedCompleteZones, ...analytics.unrankedZones];
    const seen = new Set<string>();
    const rows: {
      zoneCode: string;
      zoneName: string;
      rank: number | null;
      metrics: ZoneAnalyticsMetrics | null;
    }[] = [];

    for (const m of orderedMetrics) {
      seen.add(m.zone_code);
      rows.push({
        zoneCode: m.zone_code,
        zoneName: canonicalZoneNameByCode.get(m.zone_code) ?? m.zone_code,
        rank: rankByCode.get(m.zone_code) ?? null,
        metrics: m,
      });
    }

    for (const f of liveZones) {
      const code = f.properties.zone_code;
      if (seen.has(code)) continue;
      rows.push({
        zoneCode: code,
        zoneName: f.properties.zone_name,
        rank: null,
        metrics: null,
      });
    }

    return rows;
  }, [
    analytics.rankedCompleteZones,
    analytics.unrankedZones,
    canonicalZoneNameByCode,
    liveZones,
  ]);

  if (!demoMode) {
    const selectedTier = selectedPersistedZone
      ? getPersistedGaiTier(
          selectedPersistedZone.gai_score,
          selectedPersistedZone.calculation_status
        )
      : null;
    const selectedCalcMeta = selectedPersistedZone
      ? getCalculationStatusMeta(selectedPersistedZone.calculation_status)
      : null;
    const selectedDataMeta = selectedPersistedZone
      ? getAnalyticsDataStatusMeta(selectedPersistedZone.data_status)
      : null;
    const selectedSynthMeta = selectedPersistedZone
      ? getSyntheticFlagMeta(selectedPersistedZone.is_synthetic)
      : null;
    const persistedGaugeRadius = 58;
    const persistedGaugeCirc = 2 * Math.PI * persistedGaugeRadius;
    const selectedCompleteScore =
      selectedPersistedZone &&
      selectedPersistedZone.calculation_status === 'complete' &&
      selectedPersistedZone.gai_score !== null
        ? selectedPersistedZone.gai_score
        : null;
    const persistedGaugeOffset =
      selectedCompleteScore !== null
        ? persistedGaugeCirc * (1 - Math.min(100, Math.max(0, selectedCompleteScore)) / 100)
        : persistedGaugeCirc;

    return (
      <div className="space-y-5">
        {/* Navy Header Band — Real-Data / Synthetic Opt-In / Contract Mock Analytics */}
        <section
          className={`rounded-2xl border p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 shadow-md ${displayMode.headerGradientClass}`}
        >
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-300">
                <ShieldAlert className="h-3.5 w-3.5" />
                Stage 2 · Persisted Weighted Gap Assessment Index (0–100)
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
              Charging Gap Assessment (Weighted GAI)
            </h1>
            <p className="text-xs sm:text-sm text-slate-200">
              {hasAnalyticsRun && analytics.activeRun
                ? `Persisted scores from run ${analytics.activeRun.run_id.slice(0, 8)}… (${
                    analytics.activeRun.model_version
                  }). Only zones with calculation_status="complete" and non-null gai_score are ranked; incomplete and unavailable zones remain visible and unranked.`
                : 'Load a persisted analytics run_id in the top Analytics Run bar to inspect zone GAI scores, missing components, and source provenance.'}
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
              Interactive Demo Mode
            </button>
          </div>
        </section>

        {/* Loading / Error / Status Notices */}
        {analytics.loading && (
          <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 flex items-center gap-2 text-xs text-sky-900">
            <Loader2 className="h-4 w-4 animate-spin text-sky-600 shrink-0" />
            <span>Loading persisted GAI component scores and run metadata…</span>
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
            <b>Synthetic Analytics Active (Opt-In):</b> Persisted GAI scores in run{' '}
            <code className="font-mono">{analytics.activeRun?.run_id}</code> include synthetic
            inputs (<code>include_synthetic=true</code>) and are displayed outside pure Real-Data
            Mode.
          </div>
        )}

        {/* Persisted Provisional Weights Bar (Read-Only — No Client Recalculation) */}
        {hasAnalyticsRun && persistedWeights && (
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-[#0b1f44]">
                Persisted Provisional GAI Weights (Read-Only · Model{' '}
                <code className="font-mono">{analytics.activeRun?.model_version}</code>)
              </span>
              <span className="text-[11px] text-slate-500">
                Computed server-side — weights are provisional and not recalculated in the browser.
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              {[
                { label: 'Energy Deficit', val: persistedWeights.energy_deficit, color: '#e11d48' },
                {
                  label: 'EV / Charger Ratio',
                  val: persistedWeights.ev_to_charger_ratio,
                  color: '#d97706',
                },
                {
                  label: 'Traffic Throughput',
                  val: persistedWeights.traffic_throughput,
                  color: '#0f2d63',
                },
                { label: 'Grid Risk', val: persistedWeights.grid_risk, color: '#059669' },
              ].map((w) => (
                <div
                  key={w.label}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 flex items-center justify-between"
                >
                  <span className="font-semibold text-[#0b1f44]">{w.label}</span>
                  <span className="font-mono font-extrabold" style={{ color: w.color }}>
                    {Math.round(w.val * 100)}%
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Gap Tier Summary Cards — Counts ONLY Complete Ranked Zones + Explicit Unranked Card */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-4 flex items-center justify-between shadow-sm">
            <div>
              <div className="text-xs font-bold uppercase text-rose-700">
                High Gap (GAI ≥ 70)
              </div>
              <div className="text-xs text-slate-600 mt-0.5">Complete zones only</div>
            </div>
            <span className="text-xl font-extrabold text-rose-700">
              {hasAnalyticsRun && analytics.rankedCompleteZones.length > 0
                ? `${persistedTierCounts.high} zones`
                : 'N/A'}
            </span>
          </div>
          <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 flex items-center justify-between shadow-sm">
            <div>
              <div className="text-xs font-bold uppercase text-amber-800">Moderate (50–69)</div>
              <div className="text-xs text-slate-600 mt-0.5">Complete zones only</div>
            </div>
            <span className="text-xl font-extrabold text-amber-700">
              {hasAnalyticsRun && analytics.rankedCompleteZones.length > 0
                ? `${persistedTierCounts.moderate} zones`
                : 'N/A'}
            </span>
          </div>
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 flex items-center justify-between shadow-sm">
            <div>
              <div className="text-xs font-bold uppercase text-emerald-800">Low Gap (&lt; 50)</div>
              <div className="text-xs text-slate-600 mt-0.5">Complete zones only</div>
            </div>
            <span className="text-xl font-extrabold text-emerald-700">
              {hasAnalyticsRun && analytics.rankedCompleteZones.length > 0
                ? `${persistedTierCounts.low} zones`
                : 'N/A'}
            </span>
          </div>
          <div className="rounded-2xl border border-slate-300 bg-slate-100 p-4 flex items-center justify-between shadow-sm">
            <div>
              <div className="text-xs font-bold uppercase text-slate-700">
                Unranked (Inc. / Unavail.)
              </div>
              <div className="text-xs text-slate-600 mt-0.5">Null GAI preserved</div>
            </div>
            <span className="text-xl font-extrabold text-slate-700">
              {hasAnalyticsRun ? `${persistedTierCounts.unranked} zones` : 'N/A'}
            </span>
          </div>
        </section>

        {/* Rankings + Unranked List & Selected Zone Inspector */}
        {hasAnalyticsRun && selectedPersistedZone ? (
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-5">
              <div>
                <h3 className="text-base font-bold text-[#0b1f44]">
                  Ranked Complete Zones ({analytics.rankedCompleteZones.length})
                </h3>
                <p className="text-xs text-slate-500 mb-3">
                  Only zones with <code>calculation_status=&quot;complete&quot;</code> and a non-null{' '}
                  <code>gai_score</code> receive a rank. Click any zone to inspect components and
                  provenance.
                </p>
                {analytics.rankedCompleteZones.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-5 text-center text-xs text-slate-600">
                    No complete zones available to rank in this run (
                    <code>calculation_status=&quot;{analytics.calculationStatus}&quot;</code>).
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {analytics.rankedCompleteZones.map((zone, idx) => {
                      const tier = getPersistedGaiTier(zone.gai_score, zone.calculation_status);
                      const dataMeta = getAnalyticsDataStatusMeta(zone.data_status);
                      const isSelected = zone.zone_code === selectedPersistedZone.zone_code;
                      const zoneName = canonicalZoneNameByCode.get(zone.zone_code) ?? zone.zone_code;
                      const score = zone.gai_score ?? 0;
                      return (
                        <button
                          key={zone.zone_code}
                          onClick={() => onSelectZone(zone.zone_code)}
                          className={`w-full text-left rounded-xl px-3 py-2 transition border ${
                            isSelected
                              ? 'bg-emerald-50/70 border-emerald-400'
                              : 'bg-slate-50 border-transparent hover:border-slate-300'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-1">
                            <span className="font-semibold text-[#0b1f44]">
                              <span className="font-mono text-slate-500 mr-2">#{idx + 1}</span>
                              <span className="font-mono text-[#0f2d63] mr-1.5">
                                {zone.zone_code}
                              </span>
                              {zoneName !== zone.zone_code ? zoneName : ''}
                            </span>
                            <div className="flex items-center gap-1.5">
                              {zone.is_synthetic === true && (
                                <span className="rounded-full bg-purple-50 border border-purple-200 px-1.5 py-0.5 text-[9px] font-bold text-purple-800">
                                  Synthetic
                                </span>
                              )}
                              <span
                                className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold ${dataMeta.badgeClass}`}
                              >
                                {dataMeta.shortLabel}
                              </span>
                              <span
                                className="font-mono font-bold"
                                style={{ color: tier?.color ?? '#0b1f44' }}
                              >
                                {formatPersistedGaiScore(zone.gai_score, zone.calculation_status)} /
                                100
                              </span>
                            </div>
                          </div>
                          <div className="h-2.5 w-full rounded-full bg-slate-200 overflow-hidden">
                            <div
                              className="h-full rounded-full transition-all duration-500"
                              style={{
                                width: `${Math.min(100, Math.max(0, score))}%`,
                                backgroundColor: tier?.color ?? '#0f2d63',
                              }}
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Unranked Zones — Explicitly Visible with Missing Components */}
              {analytics.unrankedZones.length > 0 && (
                <div className="pt-4 border-t border-slate-200">
                  <h4 className="text-sm font-bold text-[#0b1f44]">
                    Unranked Zones — Incomplete or Unavailable ({analytics.unrankedZones.length})
                  </h4>
                  <p className="text-xs text-slate-500 mb-2.5">
                    Visible for audit transparency with <code>gai_score=null</code> and exact{' '}
                    <code>missing_components</code>; never assigned a rank or substituted with zero.
                  </p>
                  <div className="space-y-2">
                    {analytics.unrankedZones.map((zone) => {
                      const calcMeta = getCalculationStatusMeta(zone.calculation_status);
                      const dataMeta = getAnalyticsDataStatusMeta(zone.data_status);
                      const isSelected = zone.zone_code === selectedPersistedZone.zone_code;
                      const zoneName = canonicalZoneNameByCode.get(zone.zone_code) ?? zone.zone_code;
                      return (
                        <button
                          key={zone.zone_code}
                          onClick={() => onSelectZone(zone.zone_code)}
                          className={`w-full text-left rounded-xl px-3 py-2.5 transition border ${
                            isSelected
                              ? 'bg-amber-50 border-amber-400'
                              : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-[#0b1f44]">
                              <span className="font-mono text-slate-400 mr-2">Unranked</span>
                              <span className="font-mono text-[#0f2d63] mr-1.5">
                                {zone.zone_code}
                              </span>
                              {zoneName !== zone.zone_code ? zoneName : ''}
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {zone.is_synthetic === true && (
                                <span className="rounded-full bg-purple-50 border border-purple-200 px-1.5 py-0.5 text-[9px] font-bold text-purple-800">
                                  Synthetic
                                </span>
                              )}
                              <span
                                className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold ${dataMeta.badgeClass}`}
                              >
                                {dataMeta.shortLabel}
                              </span>
                              <span
                                className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold ${calcMeta.badgeClass}`}
                              >
                                {calcMeta.shortLabel}
                              </span>
                              <span className="italic text-slate-500 font-semibold" title="Unavailable (null)">
                                N/A
                              </span>
                            </div>
                          </div>
                          {zone.missing_components.length > 0 && (
                            <div className="text-[11px] text-amber-900 mt-1">
                              Missing components:{' '}
                              {zone.missing_components.map(formatGaiComponentLabel).join(', ')}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Selected Zone Detail Inspector (Persisted Metrics & Full Provenance) */}
            <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm flex flex-col justify-between gap-4">
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
                      <Sliders className="h-3.5 w-3.5" /> Selected Zone Detail (
                      {isAnalyticsMock ? 'Contract Mock' : 'Persisted'})
                    </span>
                    <h3 className="text-lg font-bold text-[#0b1f44] mt-0.5">
                      {selectedPersistedZone.zone_code} ·{' '}
                      {canonicalZoneNameByCode.get(selectedPersistedZone.zone_code) ??
                        selectedPersistedZone.zone_code}
                    </h3>
                  </div>
                  {selectedTier ? (
                    <span
                      className={`px-2.5 py-1 rounded-full text-xs font-bold ${selectedTier.badgeClass}`}
                    >
                      {selectedTier.label}
                    </span>
                  ) : (
                    selectedCalcMeta && (
                      <span
                        className={`px-2.5 py-1 rounded-full text-xs font-bold ${selectedCalcMeta.badgeClass}`}
                      >
                        {selectedCalcMeta.shortLabel}
                      </span>
                    )
                  )}
                </div>

                {/* Provenance badges: calculation_status, data_status, is_synthetic kept distinct */}
                <div className="flex flex-wrap gap-1.5">
                  {selectedCalcMeta && (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${selectedCalcMeta.badgeClass}`}
                      title={selectedCalcMeta.description}
                    >
                      {selectedCalcMeta.label}
                    </span>
                  )}
                  {selectedDataMeta && (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${selectedDataMeta.badgeClass}`}
                      title={selectedDataMeta.description}
                    >
                      data_status: {selectedDataMeta.shortLabel}
                    </span>
                  )}
                  {selectedSynthMeta && (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${selectedSynthMeta.badgeClass}`}
                      title={selectedSynthMeta.description}
                    >
                      {selectedSynthMeta.label}
                    </span>
                  )}
                </div>

                {/* Radial Gauge (Complete score or explicit Unavailable state) */}
                <div className="my-2 flex items-center justify-center">
                  <div className="relative w-40 h-40">
                    <svg viewBox="0 0 150 150" className="w-full h-full -rotate-90">
                      <circle
                        cx="75"
                        cy="75"
                        r={persistedGaugeRadius}
                        fill="transparent"
                        stroke="#e2e8f0"
                        strokeWidth="14"
                      />
                      {selectedCompleteScore !== null && (
                        <circle
                          cx="75"
                          cy="75"
                          r={persistedGaugeRadius}
                          fill="transparent"
                          stroke={selectedTier?.color ?? '#0f2d63'}
                          strokeWidth="14"
                          strokeLinecap="round"
                          strokeDasharray={persistedGaugeCirc}
                          strokeDashoffset={persistedGaugeOffset}
                          className="transition-all duration-500"
                        />
                      )}
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                      <span
                        className={`font-extrabold ${
                          selectedCompleteScore !== null
                            ? 'text-3xl text-[#0b1f44]'
                            : 'text-sm text-slate-500 italic'
                        }`}
                      >
                        {formatPersistedGaiScore(
                          selectedPersistedZone.gai_score,
                          selectedPersistedZone.calculation_status
                        )}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {selectedCompleteScore !== null ? 'Persisted GAI' : 'Unranked (null)'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Normalized GAI Components (0..1) */}
                <div className="space-y-2.5">
                  {[
                    {
                      key: 'energy_deficit' as const,
                      label: 'Energy Deficit Score',
                      score: selectedPersistedZone.gai_components.energy_deficit_score,
                      weight: selectedPersistedZone.gai_components.weights.energy_deficit,
                      color: '#e11d48',
                    },
                    {
                      key: 'ev_to_charger_ratio' as const,
                      label: 'EV / Charger Ratio Score',
                      score: selectedPersistedZone.gai_components.ev_to_charger_ratio_score,
                      weight: selectedPersistedZone.gai_components.weights.ev_to_charger_ratio,
                      color: '#d97706',
                    },
                    {
                      key: 'traffic_throughput' as const,
                      label: 'Traffic Throughput Score',
                      score: selectedPersistedZone.gai_components.traffic_throughput_score,
                      weight: selectedPersistedZone.gai_components.weights.traffic_throughput,
                      color: '#0f2d63',
                    },
                    {
                      key: 'grid_risk' as const,
                      label: 'Grid Risk Score',
                      score: selectedPersistedZone.gai_components.grid_risk_score,
                      weight: selectedPersistedZone.gai_components.weights.grid_risk,
                      color: '#059669',
                    },
                  ].map((c) => {
                    const isMissing = selectedPersistedZone.missing_components.includes(c.key);
                    return (
                      <div key={c.key}>
                        <div className="flex justify-between text-xs mb-1">
                          <span className="text-[#0b1f44] font-medium">
                            {c.label}{' '}
                            <span className="text-slate-500 text-[11px]">
                              ({Math.round(c.weight * 100)}% wt)
                            </span>
                          </span>
                          {c.score !== null ? (
                            <span className="font-mono font-bold text-[#0b1f44]">
                              {formatNormalizedScore(c.score)}
                            </span>
                          ) : (
                            <span className="text-[11px] italic font-semibold text-amber-700">
                              N/A{isMissing ? ' (Missing)' : ''}
                            </span>
                          )}
                        </div>
                        <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                          {c.score !== null && (
                            <div
                              className="h-full rounded-full transition-all duration-500"
                              style={{
                                width: `${Math.min(100, Math.max(0, c.score * 100))}%`,
                                backgroundColor: c.color,
                              }}
                            />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Source-Specific Raw Traffic, Grid Risk & Provenance Metadata */}
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1.5 text-[11px] text-slate-700">
                  <div>
                    <b>Traffic Throughput:</b>{' '}
                    {formatAnalyticsNumber(selectedPersistedZone.traffic_throughput, {
                      maximumFractionDigits: 1,
                    })}
                    {selectedPersistedZone.traffic_metric
                      ? ` (${selectedPersistedZone.traffic_metric})`
                      : ''}
                    {selectedPersistedZone.traffic_source
                      ? ` · Source: ${selectedPersistedZone.traffic_source}`
                      : ''}
                  </div>
                  <div>
                    <b>Grid Risk:</b>{' '}
                    {formatAnalyticsNumber(selectedPersistedZone.grid_risk, {
                      maximumFractionDigits: 2,
                    })}
                    {selectedPersistedZone.grid_risk_metric
                      ? ` (${selectedPersistedZone.grid_risk_metric})`
                      : ''}
                    {selectedPersistedZone.grid_risk_source
                      ? ` · Source: ${selectedPersistedZone.grid_risk_source}`
                      : ''}
                  </div>
                  <div>
                    <b>Sources:</b>{' '}
                    {selectedPersistedZone.source_names &&
                    selectedPersistedZone.source_names.length > 0
                      ? selectedPersistedZone.source_names.join(', ')
                      : 'N/A'}
                    {selectedPersistedZone.source_ids &&
                    selectedPersistedZone.source_ids.length > 0
                      ? ` [${selectedPersistedZone.source_ids.join(', ')}]`
                      : ''}
                  </div>
                  <div>
                    <b>QA Flags:</b>{' '}
                    {selectedPersistedZone.qa_flags && selectedPersistedZone.qa_flags.length > 0 ? (
                      <span className="font-mono text-amber-800">
                        {selectedPersistedZone.qa_flags.join(', ')}
                      </span>
                    ) : (
                      'None'
                    )}
                  </div>
                </div>
              </div>

              <button
                onClick={() => onOpenOnMap(selectedPersistedZone.zone_code)}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 py-2.5 text-xs font-bold text-white shadow-sm transition"
              >
                <MapPin className="h-3.5 w-3.5" />
                Inspect {selectedPersistedZone.zone_code} on Map
              </button>
            </div>
          </section>
        ) : (
          <section className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center space-y-2.5 shadow-sm">
            <div className="text-sm font-bold text-[#0b1f44]">
              Persisted Weighted GAI Run Required
            </div>
            <p className="text-xs text-slate-600 max-w-2xl mx-auto leading-relaxed">
              Load a persisted <code>run_id</code> above via{' '}
              <code>GET /api/v1/analytics/runs/{'{run_id}'}</code>, or explicitly switch to the{' '}
              <b>Isolated Contract Mock</b> to inspect complete, incomplete, and unavailable zone
              GAI states without substituting demo fixtures.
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
                Open Weighted GAI Demo Mode
              </button>
            </div>
          </section>
        )}

        {/* Canonical Zones Breakdown Table */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-base font-bold text-[#0b1f44] mb-1">
            Canonical Planning Zones — Persisted Weighted GAI Breakdown
          </h3>
          <p className="text-xs text-slate-500 mb-3">
            Normalized component scores (0–1) and persisted GAI (0–100). Incomplete and unavailable
            zones remain visible as <b>Unranked</b> with null scores preserved as <b>Unavailable</b>.
          </p>

          {persistedTableRows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-600">
              {backendData.loading || analytics.loading
                ? 'Loading canonical planning zones and persisted analytics…'
                : backendData.zonesError?.message ?? 'Planning zones unavailable from backend API.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                    <th className="py-2.5 pr-3">Rank</th>
                    <th className="py-2.5 pr-3">Code</th>
                    <th className="py-2.5 pr-3">Zone</th>
                    <th className="py-2.5 px-2">Status &amp; Provenance</th>
                    <th className="py-2.5 px-2 text-right">Deficit</th>
                    <th className="py-2.5 px-2 text-right">EV/Chg</th>
                    <th className="py-2.5 px-2 text-right">Traffic</th>
                    <th className="py-2.5 px-2 text-right">Grid</th>
                    <th className="py-2.5 px-2 text-right">GAI</th>
                    <th className="py-2.5 pl-2 text-right">Priority</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {persistedTableRows.map((row) => {
                    const m = row.metrics;
                    const tier = m ? getPersistedGaiTier(m.gai_score, m.calculation_status) : null;
                    const calcMeta = m ? getCalculationStatusMeta(m.calculation_status) : null;
                    const dataMeta = m ? getAnalyticsDataStatusMeta(m.data_status) : null;
                    const isSelected =
                      selectedPersistedZone !== null &&
                      row.zoneCode === selectedPersistedZone.zone_code;
                    return (
                      <tr
                        key={row.zoneCode}
                        onClick={() => onSelectZone(row.zoneCode)}
                        className={`cursor-pointer transition ${
                          isSelected ? 'bg-emerald-50/70' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="py-2.5 pr-3 font-mono text-slate-500 whitespace-nowrap">
                          {row.rank !== null ? `#${row.rank}` : 'Unranked'}
                        </td>
                        <td className="py-2.5 pr-3 font-mono font-semibold text-[#0f2d63] whitespace-nowrap">
                          {row.zoneCode}
                        </td>
                        <td className="py-2.5 pr-3 font-semibold text-[#0b1f44]">
                          <div>{row.zoneName}</div>
                          {m && m.missing_components.length > 0 && (
                            <div className="text-[10px] font-normal text-amber-800">
                              Missing: {m.missing_components.join(', ')}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2">
                          {m && calcMeta && dataMeta ? (
                            <div className="flex flex-wrap gap-1">
                              <span
                                className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${calcMeta.badgeClass}`}
                              >
                                {calcMeta.shortLabel}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${dataMeta.badgeClass}`}
                              >
                                {dataMeta.shortLabel}
                              </span>
                              {m.is_synthetic === true && (
                                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-purple-50 text-purple-800 border border-purple-200">
                                  Synthetic
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400 italic">Unavailable</span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono text-slate-700">
                          {m && m.gai_components.energy_deficit_score !== null ? (
                            formatNormalizedScore(m.gai_components.energy_deficit_score)
                          ) : (
                            <span className="font-sans italic text-slate-400" title="Unavailable (null)">
                              N/A
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono text-slate-700">
                          {m && m.gai_components.ev_to_charger_ratio_score !== null ? (
                            formatNormalizedScore(m.gai_components.ev_to_charger_ratio_score)
                          ) : (
                            <span className="font-sans italic text-slate-400" title="Unavailable (null)">
                              N/A
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono text-slate-700">
                          {m && m.gai_components.traffic_throughput_score !== null ? (
                            formatNormalizedScore(m.gai_components.traffic_throughput_score)
                          ) : (
                            <span className="font-sans italic text-slate-400" title="Unavailable (null)">
                              N/A
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono text-slate-700">
                          {m && m.gai_components.grid_risk_score !== null ? (
                            formatNormalizedScore(m.gai_components.grid_risk_score)
                          ) : (
                            <span className="font-sans italic text-slate-400" title="Unavailable (null)">
                              N/A
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono font-bold text-[#0b1f44]">
                          {m && m.calculation_status === 'complete' && m.gai_score !== null ? (
                            formatPersistedGaiScore(m.gai_score, m.calculation_status)
                          ) : (
                            <span className="font-sans font-normal italic text-slate-400" title="Unavailable (null)">
                              N/A
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 pl-2 text-right">
                          {tier ? (
                            <span
                              className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${tier.badgeClass}`}
                            >
                              {tier.label}
                            </span>
                          ) : (
                            <span className="text-slate-400 italic">Unranked</span>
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
  const activeTier = getGapTier(activeEntry.gai);
  const gaugeRadius = 58;
  const gaugeCirc = 2 * Math.PI * gaugeRadius;
  const gaugeOffset = gaugeCirc * (1 - activeEntry.gai / 100);

  return (
    <div className="space-y-5">
      {/* Navy Header Band */}
      <section className="rounded-2xl border border-[#163469] bg-gradient-to-r from-[#0a1d42] via-[#102c5e] to-[#0c244f] p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 shadow-md">
        <div className="flex items-center gap-2.5">
          <h1 className="text-xl sm:text-2xl font-bold text-white">
            Charging Gap Assessment (GAI)
          </h1>
          <button
            type="button"
            onClick={() => setFormulaOpen(true)}
            aria-label="Show GAI formula"
            title="View GAI formula"
            className="inline-flex items-center justify-center h-8 w-8 rounded-full border border-emerald-400/40 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/35 hover:text-white transition"
          >
            <Info className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setIncludeGrid((v) => !v)}
            className={`rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
              includeGrid
                ? 'border-emerald-400/50 bg-emerald-500/20 text-white'
                : 'border-amber-300/50 bg-amber-500/20 text-amber-100'
            }`}
          >
            {includeGrid ? 'Grid: Included' : 'Grid: Excluded'}
          </button>
          <button
            onClick={() => {
              onChangeWeights({ deficit: 35, ratio: 25, traffic: 25, grid: 15 });
              setIncludeGrid(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3 py-2 text-xs font-semibold text-white hover:bg-white/20 transition"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Weights
          </button>
        </div>
      </section>

      {/* GAI Formula Info Modal */}
      {formulaOpen && (() => {
        const wD = pct(weights.deficit);
        const wR = pct(weights.ratio);
        const wT = pct(weights.traffic);
        const wG = includeGrid ? pct(weights.grid) : 0;
        const comps = activeEntry.zone.gaiComponents;
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="GAI Formula"
            className="no-print fixed inset-0 z-50 flex items-center justify-center p-4"
          >
            <div
              className="fixed inset-0 bg-[#0a1d42]/50 backdrop-blur-[2px]"
              onClick={() => setFormulaOpen(false)}
            />
            <div className="relative z-10 w-full max-w-xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
              <div className="bg-gradient-to-r from-[#0a1d42] via-[#102c5e] to-[#0c244f] px-5 py-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-white">
                  <Info className="h-4 w-4 text-emerald-300 shrink-0" />
                  <h2 className="text-base font-bold">Gap Assessment Index (GAI) Formula</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setFormulaOpen(false)}
                  aria-label="Close GAI formula"
                  className="rounded-lg p-1 text-slate-300 hover:bg-white/10 hover:text-white transition"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="p-5 space-y-4 text-xs text-[#0b1f44]">
                {/* Primary Formula Box */}
                <div className="rounded-xl border border-[#0f2d63]/20 bg-slate-50 p-4 text-center space-y-2.5">
                  <div className="inline-flex items-center justify-center gap-2.5 font-mono text-sm sm:text-base font-bold text-[#0a1d42]">
                    <span>GAI =</span>
                    <span className="inline-flex flex-col items-center leading-tight">
                      <span className="px-2 pb-1 border-b-2 border-[#0a1d42]">
                        w₁·D + w₂·R + w₃·T + w₄·G
                      </span>
                      <span className="px-2 pt-1 text-xs sm:text-sm text-slate-600">
                        w₁ + w₂ + w₃ + w₄
                      </span>
                    </span>
                  </div>
                  <div>
                    <span className="font-mono text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-1.5 inline-block">
                      GAI = {(wD / 100).toFixed(2)}·D + {(wR / 100).toFixed(2)}·R +{' '}
                      {(wT / 100).toFixed(2)}·T
                      {includeGrid ? ` + ${(wG / 100).toFixed(2)}·G` : ' (Grid excluded)'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Each indicator is normalized to a <b>0–100</b> scale; final GAI ranges from{' '}
                    <b>0 to 100</b>.
                  </div>
                </div>

                {/* Variable Legend */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {[
                    {
                      sym: 'D',
                      name: 'Energy Deficit',
                      wt: `${wD}%`,
                      desc: 'Unmet daily charging demand (kWh/day)',
                      color: '#e11d48',
                    },
                    {
                      sym: 'R',
                      name: 'EV / Charger Ratio',
                      wt: `${wR}%`,
                      desc: 'EV fleet pressure per public charger',
                      color: '#d97706',
                    },
                    {
                      sym: 'T',
                      name: 'Road Traffic Exposure',
                      wt: `${wT}%`,
                      desc: 'Highway & corridor traffic intensity',
                      color: '#0f2d63',
                    },
                    {
                      sym: 'G',
                      name: 'Grid Constraint',
                      wt: `${wG}%`,
                      desc: 'MSEDCL feeder headroom risk',
                      color: '#059669',
                    },
                  ].map((v) => (
                    <div
                      key={v.sym}
                      className="rounded-xl border border-slate-200 bg-white p-3 flex items-start gap-2.5"
                    >
                      <span
                        className="h-6 w-6 rounded-lg font-mono font-extrabold text-xs text-white flex items-center justify-center shrink-0"
                        style={{ backgroundColor: v.color }}
                      >
                        {v.sym}
                      </span>
                      <div className="min-w-0">
                        <div className="font-bold text-[#0b1f44]">
                          {v.name}{' '}
                          <span className="font-mono text-slate-500">({v.wt})</span>
                        </div>
                        <div className="text-[11px] text-slate-500">{v.desc}</div>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Live Worked Example for Selected Zone */}
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 space-y-1">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">
                    Example · {activeEntry.zone.name}
                  </div>
                  <div className="font-mono text-[11px] text-[#0b1f44] leading-relaxed">
                    ({(wD / 100).toFixed(2)} × {comps.energyDeficit}) + ({(wR / 100).toFixed(2)} ×{' '}
                    {comps.evChargerRatio}) + ({(wT / 100).toFixed(2)} × {comps.roadTraffic})
                    {includeGrid
                      ? ` + (${(wG / 100).toFixed(2)} × ${comps.gridConstraint})`
                      : ''}{' '}
                    = <b className="text-emerald-800 text-xs">{activeEntry.gai} / 100</b>
                  </div>
                </div>

                {/* Tier Thresholds */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] font-semibold">
                  <span className="rounded-full bg-rose-100 text-rose-800 px-2.5 py-1">
                    High Gap: ≥ 70
                  </span>
                  <span className="rounded-full bg-amber-100 text-amber-800 px-2.5 py-1">
                    Moderate: 50 – 69
                  </span>
                  <span className="rounded-full bg-emerald-100 text-emerald-800 px-2.5 py-1">
                    Low Gap: &lt; 50
                  </span>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Interactive Weighted GAI Weight Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {(
          [
            {
              key: 'deficit',
              label: 'Energy Deficit',
              sub: 'Unmet daily kWh',
              color: '#e11d48',
              disabled: false,
            },
            {
              key: 'ratio',
              label: 'EV / Charger Ratio',
              sub: 'Fleet pressure on supply',
              color: '#d97706',
              disabled: false,
            },
            {
              key: 'traffic',
              label: 'Road Traffic Exposure',
              sub: 'Highway & corridor load',
              color: '#0f2d63',
              disabled: false,
            },
            {
              key: 'grid',
              label: 'Grid Constraint',
              sub: 'MSEDCL feeder headroom',
              color: '#059669',
              disabled: !includeGrid,
            },
          ] as const
        ).map((item) => (
          <div
            key={item.key}
            className={`rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition ${
              item.disabled ? 'opacity-45' : ''
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#0b1f44]">{item.label}</span>
              <span className="font-mono text-sm font-extrabold" style={{ color: item.color }}>
                {item.disabled ? '0%' : `${pct(weights[item.key])}%`}
              </span>
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 mb-2.5">{item.sub}</div>
            <input
              type="range"
              min={5}
              max={60}
              disabled={item.disabled}
              value={weights[item.key]}
              onChange={(e) =>
                onChangeWeights({ ...weights, [item.key]: Number(e.target.value) })
              }
              className="w-full accent-emerald-600 cursor-pointer"
            />
          </div>
        ))}
      </section>

      {/* Gap Tier Summary Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 flex items-center justify-between shadow-sm">
          <div>
            <div className="text-xs font-bold uppercase text-rose-700">
              High Gap (Weighted GAI ≥ 70)
            </div>
            <div className="text-xs text-slate-600 mt-0.5">Immediate capital intervention</div>
          </div>
          <span className="text-2xl font-extrabold text-rose-700">{tierCounts.high} zones</span>
        </div>
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 flex items-center justify-between shadow-sm">
          <div>
            <div className="text-xs font-bold uppercase text-amber-800">Moderate (50–69)</div>
            <div className="text-xs text-slate-600 mt-0.5">Targeted corridor expansion</div>
          </div>
          <span className="text-2xl font-extrabold text-amber-700">
            {tierCounts.moderate} zones
          </span>
        </div>
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 flex items-center justify-between shadow-sm">
          <div>
            <div className="text-xs font-bold uppercase text-emerald-800">Low Gap (&lt; 50)</div>
            <div className="text-xs text-slate-600 mt-0.5">Monitor &amp; balance residential AC</div>
          </div>
          <span className="text-2xl font-extrabold text-emerald-700">{tierCounts.low} zones</span>
        </div>
      </section>

      {/* Rankings Chart & Selected Zone Radial Inspector */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-base font-bold text-[#0b1f44]">
            Zone Gap Rankings
          </h3>
          <p className="text-xs text-slate-500 mb-4">
            Click any bar or table row to update the Selected Zone Detail gauge
          </p>
          <div className="space-y-2.5">
            {rankedZones.map(({ zone, gai }, idx) => {
              const tier = getGapTier(gai);
              const isSelected = zone.id === activeEntry.zone.id;
              return (
                <button
                  key={zone.id}
                  onClick={() => onSelectZone(zone.id)}
                  className={`w-full text-left rounded-xl px-3 py-2 transition border ${
                    isSelected
                      ? 'bg-emerald-50/70 border-emerald-400'
                      : 'bg-slate-50 border-transparent hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="font-semibold text-[#0b1f44]">
                      <span className="font-mono text-slate-500 mr-2">#{idx + 1}</span>
                      {zone.name}
                    </span>
                    <span className="font-mono font-bold" style={{ color: tier.color }}>
                      {gai} / 100
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-slate-200 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{ width: `${gai}%`, backgroundColor: tier.color }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Selected Zone Radial Gauge Detail */}
        <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
                  <Sliders className="h-3.5 w-3.5" /> Selected Zone Detail
                </span>
                <h3 className="text-lg font-bold text-[#0b1f44] mt-0.5">
                  {activeEntry.zone.name}
                </h3>
              </div>
              <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${activeTier.badgeClass}`}>
                {activeTier.label}
              </span>
            </div>

            <div className="my-5 flex items-center justify-center">
              <div className="relative w-40 h-40">
                <svg viewBox="0 0 150 150" className="w-full h-full -rotate-90">
                  <circle
                    cx="75"
                    cy="75"
                    r={gaugeRadius}
                    fill="transparent"
                    stroke="#e2e8f0"
                    strokeWidth="14"
                  />
                  <circle
                    cx="75"
                    cy="75"
                    r={gaugeRadius}
                    fill="transparent"
                    stroke={activeTier.color}
                    strokeWidth="14"
                    strokeLinecap="round"
                    strokeDasharray={gaugeCirc}
                    strokeDashoffset={gaugeOffset}
                    className="transition-all duration-500"
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-3xl font-extrabold text-[#0b1f44]">{activeEntry.gai}</span>
                  <span className="text-[11px] text-slate-500">Weighted GAI</span>
                </div>
              </div>
            </div>

            <div className="space-y-3">
              {[
                {
                  label: 'Energy Deficit',
                  val: activeEntry.zone.gaiComponents.energyDeficit,
                  weight: pct(weights.deficit),
                  color: '#e11d48',
                },
                {
                  label: 'EV / Charger Ratio',
                  val: activeEntry.zone.gaiComponents.evChargerRatio,
                  weight: pct(weights.ratio),
                  color: '#d97706',
                },
                {
                  label: 'Road Traffic Exposure',
                  val: activeEntry.zone.gaiComponents.roadTraffic,
                  weight: pct(weights.traffic),
                  color: '#0f2d63',
                },
                {
                  label: 'Grid Constraint',
                  val: activeEntry.zone.gaiComponents.gridConstraint,
                  weight: includeGrid ? pct(weights.grid) : 0,
                  color: '#059669',
                },
              ].map((c) => (
                <div key={c.label}>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-[#0b1f44] font-medium">
                      {c.label}{' '}
                      <span className="text-slate-500 text-[11px]">({c.weight}% wt)</span>
                    </span>
                    <span className="font-mono font-bold text-[#0b1f44]">{c.val}</span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{
                        width: `${c.val}%`,
                        backgroundColor: c.color,
                        opacity: c.weight === 0 ? 0.25 : 1,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <button
            onClick={() => onOpenOnMap(activeEntry.zone.id)}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 py-2.5 text-xs font-bold text-white shadow-sm transition"
          >
            <MapPin className="h-3.5 w-3.5" />
            Inspect {activeEntry.zone.shortName} on Map
          </button>
        </div>
      </section>

      {/* Component-wise Breakdown Table */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="text-base font-bold text-[#0b1f44] mb-3">
          Component-wise GAI Breakdown
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                <th className="py-2.5 pr-4">Zone</th>
                <th className="py-2.5 px-3 text-right">Deficit ({pct(weights.deficit)}%)</th>
                <th className="py-2.5 px-3 text-right">EV/Charger ({pct(weights.ratio)}%)</th>
                <th className="py-2.5 px-3 text-right">Traffic ({pct(weights.traffic)}%)</th>
                <th className="py-2.5 px-3 text-right">
                  Grid ({includeGrid ? `${pct(weights.grid)}%` : '0%'})
                </th>
                <th className="py-2.5 px-3 text-right">Weighted GAI</th>
                <th className="py-2.5 pl-3 text-right">Priority</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rankedZones.map(({ zone, gai }) => {
                const t = getGapTier(gai);
                const selected = zone.id === activeEntry.zone.id;
                return (
                  <tr
                    key={zone.id}
                    onClick={() => onSelectZone(zone.id)}
                    className={`cursor-pointer transition ${
                      selected ? 'bg-emerald-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="py-2.5 pr-4 font-semibold text-[#0b1f44]">{zone.name}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-700">
                      {zone.gaiComponents.energyDeficit}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-700">
                      {zone.gaiComponents.evChargerRatio}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-700">
                      {zone.gaiComponents.roadTraffic}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-500">
                      {zone.gaiComponents.gridConstraint}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-[#0b1f44]">
                      {gai}
                    </td>
                    <td className="py-2.5 pl-3 text-right">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${t.badgeClass}`}
                      >
                        {t.label}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
