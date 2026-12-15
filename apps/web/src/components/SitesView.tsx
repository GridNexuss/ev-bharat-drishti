import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Cpu,
  Download,
  FileSpreadsheet,
  FlaskConical,
  IndianRupee,
  Lightbulb,
  Loader2,
  MapPin,
  RefreshCw,
  ShieldCheck,
  X,
  Zap,
} from 'lucide-react';
import {
  PUNE_ZONES,
  SITE_RECOMMENDATIONS,
  SiteRecommendation,
  VehicleCategory,
} from '../data/puneData';
import { BackendDataState } from '../hooks/useBackendData';
import {
  API_BASE_URL,
  downloadOptimisationCsvResult,
  exportOptimisationGeoJsonResult,
} from '../services/api';
import { SelectedCandidate } from '../types/api';

interface SitesViewProps {
  selectedVehicle: VehicleCategory;
  onLocateSiteOnMap: (siteId: string) => void;
  backendData: BackendDataState;
  demoMode: boolean;
  onToggleDemoMode: (enabled: boolean) => void;
}

function downloadBlob(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function formatInrLakh(inr: number): string {
  return `₹${(inr / 100000).toFixed(1)} L`;
}

export const SitesView: React.FC<SitesViewProps> = ({
  selectedVehicle,
  onLocateSiteOnMap,
  backendData,
  demoMode,
  onToggleDemoMode,
}) => {
  const [zoneFilter, setZoneFilter] = useState<string>('all');
  const [vehicleFilter, setVehicleFilter] = useState<VehicleCategory>(selectedVehicle);
  const [maxSiteCost, setMaxSiteCost] = useState<number>(100);
  const [budgetViewFilter, setBudgetViewFilter] = useState<'all' | 'funded' | 'deferred'>('all');

  const [activeCandidate, setActiveCandidate] = useState<SelectedCandidate | null>(null);
  const [activeFallbackSite, setActiveFallbackSite] = useState<SiteRecommendation | null>(null);

  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportingType, setExportingType] = useState<'geojson' | 'csv' | null>(null);

  const {
    budgetLakh: districtBudgetLakh,
    maxTravelMinutes,
    avgSpeedKmph,
  } = backendData.scenario;
  const liveOptResult = backendData.activeOptimisation;
  const optLoading = backendData.optimisationLoading;
  const optError = backendData.optimisationError;
  const optGate = backendData.optimisationGate;
  const exportSupport = backendData.optimisationExportSupport;
  const displayMode = backendData.displayMode;
  const currentPayload = backendData.scenarioRequest;

  const zoneNameByCode = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of backendData.zones?.features ?? []) {
      map.set(f.properties.zone_code, f.properties.zone_name);
    }
    return map;
  }, [backendData.zones]);

  useEffect(() => {
    setVehicleFilter(selectedVehicle);
  }, [selectedVehicle]);

  // Clear stale modals and export notices whenever data mode, active run, or scenario key changes
  useEffect(() => {
    setActiveCandidate(null);
    setActiveFallbackSite(null);
    setExportStatus(null);
    setExportError(null);
  }, [
    demoMode,
    backendData.analyticsRunId,
    backendData.analytics.sourceMode,
    backendData.optimisationScenarioKey,
  ]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveCandidate(null);
        setActiveFallbackSite(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleExportGeoJson = async () => {
    setExportError(null);
    setExportStatus(null);
    if (!exportSupport.supported) {
      setExportError(
        exportSupport.reason ??
          'GeoJSON optimisation export is disabled until backend integration is available.'
      );
      return;
    }
    setExportingType('geojson');
    try {
      const res = await exportOptimisationGeoJsonResult(currentPayload);
      if (!res.ok) {
        setExportError(res.error.message);
        return;
      }
      downloadBlob(
        'pune-optimisation.geojson',
        JSON.stringify(res.data, null, 2),
        'application/geo+json;charset=utf-8;'
      );
      setExportStatus('GeoJSON exported');
      window.setTimeout(() => setExportStatus(null), 2500);
    } finally {
      setExportingType(null);
    }
  };

  const handleExportCsv = async () => {
    setExportError(null);
    setExportStatus(null);
    if (!exportSupport.supported) {
      setExportError(
        exportSupport.reason ??
          'CSV optimisation export is disabled until backend integration is available.'
      );
      return;
    }
    setExportingType('csv');
    try {
      const res = await downloadOptimisationCsvResult(currentPayload);
      if (!res.ok) {
        setExportError(res.error.message);
        return;
      }
      setExportStatus('CSV exported');
      window.setTimeout(() => setExportStatus(null), 2500);
    } finally {
      setExportingType(null);
    }
  };

  // Filtered live candidates from FastAPI /api/v1/optimisation/run
  const filteredLiveCandidates = useMemo(() => {
    const list = liveOptResult?.selected_candidates ?? [];
    return list.filter((c) => {
      if (zoneFilter !== 'all' && c.zone_id !== zoneFilter) return false;
      if (c.capex_inr / 100000 > maxSiteCost) return false;
      return true;
    });
  }, [liveOptResult, zoneFilter, maxSiteCost]);

  // Fallback local pilot simulation when backend is offline
  const filteredFallbackSites = useMemo(() => {
    return SITE_RECOMMENDATIONS.filter((site) => {
      if (zoneFilter !== 'all' && site.zoneId !== zoneFilter) return false;
      if (vehicleFilter !== 'All' && !site.vehicleFocus.includes(vehicleFilter)) return false;
      if (site.estCostLakh > maxSiteCost) return false;
      return true;
    });
  }, [zoneFilter, vehicleFilter, maxSiteCost]);

  const fallbackKnapsackEstimate = useMemo(() => {
    const items = filteredFallbackSites;
    const B = districtBudgetLakh;
    const n = items.length;
    const dp: number[][] = Array.from({ length: n + 1 }, () => Array(B + 1).fill(0));

    for (let i = 1; i <= n; i++) {
      const cost = items[i - 1].estCostLakh;
      const val = items[i - 1].estDemandKwh;
      for (let w = 0; w <= B; w++) {
        dp[i][w] = dp[i - 1][w];
        if (cost <= w) {
          dp[i][w] = Math.max(dp[i][w], dp[i - 1][w - cost] + val);
        }
      }
    }

    const selectedIds = new Set<string>();
    let w = B;
    for (let i = n; i >= 1; i--) {
      if (dp[i][w] !== dp[i - 1][w]) {
        selectedIds.add(items[i - 1].id);
        w -= items[i - 1].estCostLakh;
      }
    }

    const totalPossibleDemand = items.reduce((a, b) => a + b.estDemandKwh, 0) || 1;
    const coveredDemand = dp[n][B];
    const spent = items
      .filter((s) => selectedIds.has(s.id))
      .reduce((a, b) => a + b.estCostLakh, 0);

    return {
      selectedIds,
      coveredDemand,
      coveragePct: Math.round((coveredDemand / totalPossibleDemand) * 100),
      spent,
      count: selectedIds.size,
    };
  }, [filteredFallbackSites, districtBudgetLakh]);

  const displayedFallbackSites = useMemo(() => {
    const sorted = [...filteredFallbackSites].sort((a, b) => {
      const aFunded = fallbackKnapsackEstimate.selectedIds.has(a.id) ? 1 : 0;
      const bFunded = fallbackKnapsackEstimate.selectedIds.has(b.id) ? 1 : 0;
      if (aFunded !== bFunded) return bFunded - aFunded;
      return b.estDemandKwh - a.estDemandKwh;
    });
    if (budgetViewFilter === 'funded') {
      return sorted.filter((s) => fallbackKnapsackEstimate.selectedIds.has(s.id));
    }
    if (budgetViewFilter === 'deferred') {
      return sorted.filter((s) => !fallbackKnapsackEstimate.selectedIds.has(s.id));
    }
    return sorted;
  }, [filteredFallbackSites, fallbackKnapsackEstimate.selectedIds, budgetViewFilter]);

  const isLiveMode = !demoMode && optGate.eligible && liveOptResult !== null && !optLoading;
  const isGatedOut = !demoMode && !optGate.eligible;
  const isOfflineFallback = demoMode;
  const isSolverUnavailable = !demoMode && optGate.eligible && !isLiveMode && !optLoading;

  const liveDataStatuses = useMemo(() => {
    const statuses = Array.from(
      new Set(
        (liveOptResult?.selected_candidates ?? [])
          .map((c) => c.data_status)
          .filter((v): v is string => Boolean(v))
      )
    );
    return statuses.length > 0 ? statuses.join(', ') : null;
  }, [liveOptResult]);

  const liveGridFeasibilities = useMemo(() => {
    const vals = Array.from(
      new Set(
        (liveOptResult?.selected_candidates ?? [])
          .map((c) => c.grid_feasibility)
          .filter((v): v is string => Boolean(v))
      )
    );
    return vals.length > 0 ? vals.join(', ') : null;
  }, [liveOptResult]);
  const availableLiveZoneIds = useMemo(() => {
    if (backendData.zones?.features?.length) {
      return backendData.zones.features.map((z) => ({
        id: z.properties.zone_code,
        label: `${z.properties.zone_code} · ${z.properties.zone_name}`,
      }));
    }
    const ids = new Set<string>(
      (liveOptResult?.selected_candidates ?? []).map((c) => c.zone_id)
    );
    return Array.from(ids).map((id) => ({ id, label: id }));
  }, [backendData.zones, liveOptResult]);

  return (
    <div className="space-y-5">
      {/* Navy Header Band */}
      <section
        className={`rounded-2xl border p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 shadow-md ${displayMode.headerGradientClass}`}
      >
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-300">
              <Lightbulb className="h-3.5 w-3.5" />
              {demoMode
                ? 'Stage 3 · Illustrative Knapsack Estimate (Not MCLP)'
                : 'Live Backend MCLP Solver (POST /api/v1/optimisation/run)'}
            </div>
            <span
              className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${displayMode.heroBadgeClass}`}
            >
              {displayMode.label}
            </span>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-white">
            Smart Site Recommendations &amp; Budget Optimizer
          </h1>
          <p className="text-xs sm:text-sm text-slate-200">
            {demoMode ? 'Demo calculation:' : 'Routing:'}{' '}
            <span className="font-mono text-emerald-200">
              {demoMode
                ? 'local knapsack · not backend MCLP'
                : isLiveMode && liveOptResult?.routing_method
                ? liveOptResult.routing_method
                : optLoading
                ? 'recalculating...'
                : 'N/A'}
            </span>{' '}
            · Candidate provenance:{' '}
            <span className="font-mono text-amber-200">
              {demoMode ? 'illustrative_demo' : liveDataStatuses ?? 'N/A'}
            </span>{' '}
            (grid feasibility:{' '}
            <span className="font-mono text-amber-200">
              {demoMode ? 'N/A' : liveGridFeasibilities ?? 'N/A'}
            </span>
            )
            {!demoMode && currentPayload.analytics_run_id && (
              <>
                {' '}
                · Run:{' '}
                <span className="font-mono text-sky-200">
                  {currentPayload.analytics_run_id.slice(0, 8)}…
                </span>{' '}
                (<code>include_synthetic={String(Boolean(currentPayload.include_synthetic))}</code>)
              </>
            )}
            .
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-white/20 bg-white/10 px-4 py-3 backdrop-blur-sm">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-300">
              {isLiveMode ? 'Solver Status' : 'Mode'}
            </div>
            <div className="text-sm font-bold text-white flex items-center gap-1.5">
              {!demoMode && optLoading && (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-300" />
              )}
              {demoMode
                ? 'Demo Mode'
                : isLiveMode && liveOptResult
                ? liveOptResult.solver_status.toUpperCase()
                : optLoading
                ? 'Recalculating…'
                : isGatedOut
                ? 'Gated'
                : 'N/A'}
            </div>
          </div>
          <div className="h-8 w-px bg-white/20" />
          <div>
            <div className="text-[10px] uppercase tracking-wider text-emerald-300">
              {demoMode
                ? 'Illustrative Knapsack Estimate'
                : isLiveMode
                ? 'Backend MCLP Result'
                : 'Solver Response'}
            </div>
            <div className="text-sm font-bold text-emerald-300">
              {demoMode
                ? `${fallbackKnapsackEstimate.count} hubs · ${fallbackKnapsackEstimate.coveragePct}% estimated demand`
                : isLiveMode && liveOptResult
                ? `${liveOptResult.selected_candidates.length} hubs · ${liveOptResult.coverage_percentage.toFixed(1)}% coverage`
                : optLoading
                ? 'Syncing scenario…'
                : isGatedOut
                ? 'Complete run required'
                : 'N/A'}
            </div>
          </div>
          {demoMode && (
            <button
              type="button"
              onClick={() => onToggleDemoMode(false)}
              className="inline-flex items-center gap-1 rounded-lg border border-white/25 bg-white/15 hover:bg-white/25 px-2.5 py-1.5 text-[11px] font-bold text-white transition"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Real-Data Mode
            </button>
          )}
        </div>
      </section>

      {/* Error / Unavailable Alert (eligible live runs only) */}
      {!demoMode && optGate.eligible && optError && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950 shadow-sm">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">
                {optError.kind === 'validation'
                  ? 'Optimisation Parameter Validation Error (HTTP 422)'
                  : optError.kind === 'unavailable'
                  ? 'Optimisation Datasets Unavailable (HTTP 503)'
                  : `Optimisation Request Failed (${API_BASE_URL})`}
              </div>
              <p className="text-amber-900 mt-0.5">
                {optError.message} Local illustrative demo recommendations are never substituted in
                Real-Data Mode.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={backendData.rerunOptimisation}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-700 hover:bg-amber-800 px-3 py-1.5 text-xs font-bold text-white transition"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry Solver
            </button>
            <button
              type="button"
              onClick={() => onToggleDemoMode(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-purple-300 bg-purple-50 hover:bg-purple-100 px-3 py-1.5 text-xs font-bold text-purple-800 transition"
            >
              <FlaskConical className="h-3.5 w-3.5" />
              Switch to Demo Mode
            </button>
          </div>
        </div>
      )}

      {/* Scenario Controls & Budget Optimizer */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Live API Scenario Parameters */}
        <div className="lg:col-span-7 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 space-y-3 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-emerald-900 flex items-center gap-1.5">
              <Cpu className="h-4 w-4 text-emerald-700" />
              {demoMode
                ? 'Illustrative Knapsack Budget Parameters (Not Backend MCLP)'
                : 'MCLP Scenario Parameters (POST /api/v1/optimisation/run)'}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExportGeoJson}
                disabled={
                  !exportSupport.supported || exportingType !== null || (!demoMode && optLoading)
                }
                title={
                  exportSupport.reason ??
                  'Export illustrative demo-only sites as GeoJSON (include_synthetic=true; separate from persisted-run MCLP recommendations)'
                }
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-bold text-emerald-800 hover:bg-emerald-600 hover:text-white disabled:opacity-50 disabled:cursor-not-allowed transition"
              >
                <Download className="h-3 w-3" />
                {exportingType === 'geojson'
                  ? 'Exporting…'
                  : demoMode
                  ? 'Demo GeoJSON'
                  : 'GeoJSON'}
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={
                  !exportSupport.supported || exportingType !== null || (!demoMode && optLoading)
                }
                title={
                  exportSupport.reason ??
                  'Export illustrative demo-only sites as CSV (include_synthetic=true; separate from persisted-run MCLP recommendations)'
                }
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-bold text-emerald-800 hover:bg-emerald-600 hover:text-white disabled:opacity-50 disabled:cursor-not-allowed transition"
              >
                <FileSpreadsheet className="h-3 w-3" />
                {exportingType === 'csv' ? 'Exporting…' : demoMode ? 'Demo CSV' : 'CSV'}
              </button>
              {exportStatus && (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                  <Check className="h-3 w-3" /> {exportStatus}
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <div className="flex justify-between text-[11px] font-semibold text-slate-700 mb-1">
                <span>District Budget</span>
                <span className="font-mono font-extrabold text-[#0b1f44]">
                  ₹{districtBudgetLakh} L ({(districtBudgetLakh / 100).toFixed(2)} Cr)
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1000}
                step={10}
                value={districtBudgetLakh}
                onChange={(e) => backendData.updateScenario({ budgetLakh: Number(e.target.value) })}
                className="w-full accent-emerald-600 cursor-pointer"
              />
            </div>

            <div>
              <div className="flex justify-between text-[11px] font-semibold text-slate-700 mb-1">
                <span>Max Travel Time</span>
                <span className="font-mono font-extrabold text-[#0b1f44]">{maxTravelMinutes} min</span>
              </div>
              <input
                type="range"
                min={1}
                max={60}
                step={1}
                value={maxTravelMinutes}
                onChange={(e) =>
                  backendData.updateScenario({ maxTravelMinutes: Number(e.target.value) })
                }
                className="w-full accent-[#0a1d42] cursor-pointer"
              />
            </div>

            <div>
              <div className="flex justify-between text-[11px] font-semibold text-slate-700 mb-1">
                <span>Avg Urban Speed</span>
                <span className="font-mono font-extrabold text-[#0b1f44]">{avgSpeedKmph} km/h</span>
              </div>
              <input
                type="range"
                min={5}
                max={80}
                step={5}
                value={avgSpeedKmph}
                onChange={(e) =>
                  backendData.updateScenario({ avgSpeedKmph: Number(e.target.value) })
                }
                className="w-full accent-[#0f2d63] cursor-pointer"
              />
            </div>
          </div>

          {!exportSupport.supported && exportSupport.reason && (
            <div className="rounded-lg border border-slate-200 bg-white/80 px-3 py-1.5 text-[11px] text-slate-600">
              <b>Exports disabled:</b> {exportSupport.reason}
            </div>
          )}

          {exportError && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-900">
              Export failed: {exportError}
            </div>
          )}

          {isLiveMode && liveOptResult && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[11px]">
              <div className="rounded-lg bg-white border border-emerald-200/80 px-2.5 py-1.5">
                <div className="text-slate-500">Allocated Capex</div>
                <div className="font-mono font-bold text-emerald-700">
                  {formatInrLakh(liveOptResult.total_cost_inr)}
                </div>
              </div>
              <div className="rounded-lg bg-white border border-emerald-200/80 px-2.5 py-1.5">
                <div className="text-slate-500">Remaining Budget</div>
                <div className="font-mono font-bold text-[#0b1f44]">
                  {formatInrLakh(liveOptResult.remaining_budget_inr)}
                </div>
              </div>
              <div className="rounded-lg bg-white border border-emerald-200/80 px-2.5 py-1.5">
                <div className="text-slate-500">Zones Covered</div>
                <div className="font-mono font-bold text-[#0f2d63]">
                  {liveOptResult.covered_zone_ids.length} ({liveOptResult.coverage_percentage.toFixed(1)}%)
                </div>
              </div>
              <div className="rounded-lg bg-white border border-emerald-200/80 px-2.5 py-1.5">
                <div className="text-slate-500">Routing Basis</div>
                <div className="font-mono font-bold text-slate-700 truncate" title={liveOptResult.routing_method ?? 'N/A'}>
                  {liveOptResult.routing_method === 'valhalla_road_network'
                    ? 'Valhalla Road'
                    : liveOptResult.routing_method === 'haversine_circuity_estimate'
                    ? 'Haversine Est.'
                    : liveOptResult.routing_method ?? 'N/A'}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Display Filters */}
        <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 items-end shadow-sm">
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">
              {isLiveMode ? 'Canonical Zone Filter' : 'Analysis Zone'}
            </label>
            <select
              value={zoneFilter}
              onChange={(e) => setZoneFilter(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-[#0b1f44] focus:outline-none focus:bg-white focus:border-emerald-500"
            >
              <option value="all">All Zones</option>
              {isLiveMode
                ? availableLiveZoneIds.map((z) => (
                    <option key={z.id} value={z.id}>
                      {z.label}
                    </option>
                  ))
                : PUNE_ZONES.map((z) => (
                    <option key={z.id} value={z.id}>
                      {z.name}
                    </option>
                  ))}
            </select>
          </div>

          <div>
            <div className="flex justify-between text-[11px] font-semibold text-slate-500 mb-1">
              <span>Max Site Capex Filter</span>
              <span className="text-[#0f2d63] font-mono font-bold">₹{maxSiteCost} L</span>
            </div>
            <input
              type="range"
              min={25}
              max={120}
              step={5}
              value={maxSiteCost}
              onChange={(e) => setMaxSiteCost(Number(e.target.value))}
              className="w-full accent-[#0a1d42] cursor-pointer"
            />
          </div>

          {isOfflineFallback && (
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Vehicle Category (Offline Pilot Fallback)
              </label>
              <select
                value={vehicleFilter}
                onChange={(e) => setVehicleFilter(e.target.value as VehicleCategory)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-[#0b1f44] focus:outline-none focus:bg-white focus:border-emerald-500"
              >
                <option value="All">All Vehicles</option>
                <option value="E-2W">E-2W (2-Wheeler)</option>
                <option value="E-3W">E-3W (3-Wheeler)</option>
                <option value="E-4W">E-4W (4-Wheeler)</option>
                <option value="E-Bus">E-Bus (Depot)</option>
              </select>
            </div>
          )}

          {isLiveMode && liveOptResult?.model_note && (
            <div className="sm:col-span-2 rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-[11px] text-slate-600">
              <b>Model Note:</b> {liveOptResult.model_note}
            </div>
          )}
        </div>
      </section>

      {/* LIVE BACKEND CANDIDATES GRID */}
      {isLiveMode && liveOptResult ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span>
              Showing <b className="text-[#0b1f44]">{filteredLiveCandidates.length}</b> of{' '}
              <b>{liveOptResult.selected_candidates.length}</b> backend MCLP-selected candidate hubs ·{' '}
              Covered zones:{' '}
              <span className="font-mono text-emerald-700 font-semibold">
                {liveOptResult.covered_zone_ids.length > 0
                  ? liveOptResult.covered_zone_ids.join(', ')
                  : 'None'}
              </span>
            </span>
            <span className="rounded-full bg-purple-50 border border-purple-200 px-2.5 py-0.5 text-[10px] font-bold text-purple-800">
              Provenance: {liveDataStatuses ?? 'N/A'}
            </span>
          </div>

          {filteredLiveCandidates.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-600 shadow-sm space-y-1">
              <div className="font-bold text-[#0b1f44]">
                No candidate hubs selected for the current scenario
              </div>
              <p className="text-xs text-slate-500">
                {liveOptResult.selected_candidates.length === 0
                  ? `Budget ₹${districtBudgetLakh} Lakh is below the minimum candidate capex for this run. Increase the District Budget slider to fund candidate hubs.`
                  : 'No selected candidate matches your active zone or max capex filter.'}
              </p>
            </div>
          ) : (
            <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredLiveCandidates.map((cand) => {
                const resolvedZoneName = zoneNameByCode.get(cand.zone_id) ?? cand.zone_id;
                return (
                  <div
                    key={cand.candidate_id}
                    onClick={() => setActiveCandidate(cand)}
                    className="cursor-pointer rounded-2xl border border-emerald-300 bg-white ring-1 ring-emerald-500/20 p-5 transition-all hover:-translate-y-0.5 shadow-sm hover:shadow-md"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11px] font-semibold text-[#0f2d63]">
                            {cand.candidate_id}
                          </span>
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                            <CheckCircle2 className="h-3 w-3" /> MCLP Selected
                          </span>
                          <span className="rounded-full bg-purple-50 border border-purple-200 px-2 py-0.5 text-[10px] font-bold text-purple-800">
                            {cand.data_status}
                          </span>
                        </div>
                        <h3 className="text-base font-bold text-[#0b1f44] mt-1">
                          {cand.candidate_name}
                        </h3>
                        <div className="text-xs text-slate-500">
                          {cand.zone_id} ({resolvedZoneName}) · {cand.site_type}
                        </div>
                      </div>
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 bg-amber-50 text-amber-800 border border-amber-200">
                        Grid: {cand.grid_feasibility}
                      </span>
                    </div>

                    <div className="mt-4 grid grid-cols-4 gap-2 rounded-xl bg-slate-50 border border-slate-200/80 p-2.5 text-center">
                      <div>
                        <div className="text-[10px] text-slate-500">Capacity</div>
                        <div className="text-xs font-bold text-[#0f2d63]">{cand.capacity_kw} kW</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">Chargers</div>
                        <div className="text-xs font-bold text-[#0b1f44]">{cand.charger_count} bays</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">Capex</div>
                        <div className="text-xs font-bold text-emerald-700">
                          {formatInrLakh(cand.capex_inr)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">Threshold</div>
                        <div className="text-xs font-bold text-slate-700">
                          {liveOptResult.max_travel_minutes ?? maxTravelMinutes} min
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
                      <span className="font-mono truncate max-w-[260px]" title={cand.cost_basis}>
                        {cand.cost_basis}
                      </span>
                      <span className="text-emerald-700 font-semibold shrink-0">Inspect →</span>
                    </div>
                  </div>
                );
              })}
            </section>
          )}
        </>
      ) : !demoMode && optLoading ? (
        <div className="rounded-2xl border border-sky-200 bg-sky-50 px-5 py-8 flex items-center justify-center gap-3 text-sm text-sky-900 shadow-sm">
          <Loader2 className="h-5 w-5 animate-spin text-sky-600 shrink-0" />
          <span>
            Recalculating live MCLP optimisation for ₹{districtBudgetLakh} L · {maxTravelMinutes}{' '}
            min · {avgSpeedKmph} km/h… (previous scenario results cleared to prevent stale display)
          </span>
        </div>
      ) : isGatedOut ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center space-y-2.5 shadow-sm">
          <AlertCircle className="h-6 w-6 text-slate-500 mx-auto" />
          <div className="text-sm font-bold text-[#0b1f44]">
            MCLP Recommendations Gated on Compatible Analytics Run
          </div>
          <p className="text-xs text-slate-600 max-w-lg mx-auto">
            {optGate.message ??
              'Run Analytics or load a complete persisted analytics run_id to generate MCLP site recommendations.'}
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
      ) : isSolverUnavailable ? (
        <div className="rounded-2xl border border-dashed border-amber-300 bg-white p-10 text-center space-y-2.5 shadow-sm">
          <AlertCircle className="h-6 w-6 text-amber-600 mx-auto" />
          <div className="text-sm font-bold text-[#0b1f44]">
            Live MCLP Optimisation Unavailable
          </div>
          <p className="text-xs text-slate-600 max-w-lg mx-auto">
            {optError?.message ??
              'The optimisation endpoint did not return a valid result. Local illustrative demo recommendations are never substituted in Real-Data Mode.'}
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
      ) : (
        /* ILLUSTRATIVE DEMO MODE SIMULATION (explicit opt-in only) */
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-slate-600">
              Showing <b className="text-[#0b1f44]">{displayedFallbackSites.length}</b> of{' '}
              <b>{filteredFallbackSites.length}</b> illustrative demo hubs ·{' '}
              <span className="text-emerald-700 font-semibold">
                {fallbackKnapsackEstimate.count} selected by illustrative knapsack
              </span>{' '}
              under ₹{districtBudgetLakh} L budget (not backend MCLP)
            </div>
            <div className="flex items-center rounded-xl border border-slate-200 bg-white p-1 text-xs shadow-sm">
              {(
                [
                  { id: 'all', label: `All (${filteredFallbackSites.length})` },
                  {
                    id: 'funded',
                    label: `Knapsack selected (${fallbackKnapsackEstimate.count})`,
                  },
                  {
                    id: 'deferred',
                    label: `Deferred (${filteredFallbackSites.length - fallbackKnapsackEstimate.count})`,
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setBudgetViewFilter(tab.id)}
                  className={`px-3 py-1 rounded-lg font-semibold transition ${
                    budgetViewFilter === tab.id
                      ? 'bg-[#0a1d42] text-white'
                      : 'text-slate-600 hover:text-[#0b1f44]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {displayedFallbackSites.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 shadow-sm">
              No candidate sites match the current Zone / Vehicle / Cost / Budget filter.
            </div>
          ) : (
            <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {displayedFallbackSites.map((site) => {
                const isOptimal = fallbackKnapsackEstimate.selectedIds.has(site.id);
                return (
                  <div
                    key={site.id}
                    onClick={() => setActiveFallbackSite(site)}
                    className={`cursor-pointer rounded-2xl border p-5 transition-all hover:-translate-y-0.5 shadow-sm hover:shadow-md ${
                      isOptimal
                        ? 'border-emerald-300 bg-white ring-1 ring-emerald-500/20'
                        : 'border-slate-200 bg-slate-50/70 opacity-75 hover:opacity-100 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[11px] font-semibold text-[#0f2d63]">
                            {site.id}
                          </span>
                          <span className="rounded-full bg-purple-50 border border-purple-200 px-2 py-0.5 text-[10px] font-bold text-purple-800">
                            Illustrative Demo
                          </span>
                        </div>
                        <h3 className="text-base font-bold text-[#0b1f44] mt-1">{site.title}</h3>
                        <div className="text-xs text-slate-500">
                          {site.zoneName} · {site.siteType}
                        </div>
                      </div>
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold shrink-0 bg-amber-50 text-amber-800 border border-amber-200">
                        {site.priority}
                      </span>
                    </div>
                    <div className="mt-4 grid grid-cols-4 gap-2 rounded-xl bg-slate-50 border border-slate-200/80 p-2.5 text-center">
                      <div>
                        <div className="text-[10px] text-slate-500">Demand</div>
                        <div className="text-xs font-bold text-[#0f2d63]">
                          {site.estDemandKwh.toLocaleString()} kWh
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">Charger</div>
                        <div className="text-xs font-bold text-[#0b1f44]">{site.suggestedCharger}</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">Nearby</div>
                        <div className="text-xs font-bold text-slate-700">{site.nearbyStations} stn</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">Capex</div>
                        <div className="text-xs font-bold text-emerald-700">₹{site.estCostLakh} L</div>
                      </div>
                    </div>
                    <p className="mt-3 text-xs text-slate-600 line-clamp-2 leading-relaxed">
                      {site.reason}
                    </p>
                  </div>
                );
              })}
            </section>
          )}
        </>
      )}

      {/* Live Candidate Detail Modal */}
      {activeCandidate && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setActiveCandidate(null)}
          className="fixed inset-0 z-[1000] bg-[#0a1d42]/65 backdrop-blur-md flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-xl w-full rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold text-[#0f2d63]">
                    {activeCandidate.candidate_id}
                  </span>
                  <span className="rounded-full bg-purple-50 border border-purple-200 px-2.5 py-0.5 text-[11px] font-bold text-purple-800">
                    {activeCandidate.data_status}
                  </span>
                </div>
                <h2 className="text-xl font-bold text-[#0b1f44] mt-1">
                  {activeCandidate.candidate_name}
                </h2>
                <p className="text-xs text-slate-500">
                  {activeCandidate.zone_id} ({zoneNameByCode.get(activeCandidate.zone_id) ?? 'Canonical Zone'}) ·{' '}
                  {activeCandidate.site_type}
                </p>
              </div>
              <button
                onClick={() => setActiveCandidate(null)}
                aria-label="Close candidate details"
                className="rounded-xl bg-slate-100 border border-slate-200 p-2 text-slate-600 hover:text-[#0b1f44]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <div className="text-slate-500">Proposed Capacity</div>
                <div className="text-base font-bold text-[#0f2d63] mt-0.5">
                  {activeCandidate.capacity_kw} kW
                </div>
              </div>
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3">
                <div className="text-emerald-800">Charger Bays</div>
                <div className="text-base font-bold text-emerald-700 mt-0.5">
                  {activeCandidate.charger_count} points
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <div className="text-slate-500">Estimated Capex</div>
                <div className="text-base font-bold text-amber-700 mt-0.5 flex items-center gap-0.5">
                  <IndianRupee className="h-3.5 w-3.5" />
                  {(activeCandidate.capex_inr / 100000).toFixed(1)} Lakh
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <div className="text-slate-500">Grid Feasibility</div>
                <div className="text-sm font-bold text-amber-800 mt-0.5">
                  {activeCandidate.grid_feasibility}
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 sm:col-span-2">
                <div className="text-slate-500">WGS84 Coordinates</div>
                <div className="text-sm font-mono font-bold text-[#0b1f44] mt-0.5">
                  {activeCandidate.latitude.toFixed(5)}, {activeCandidate.longitude.toFixed(5)}
                </div>
              </div>
            </div>

            <div className="rounded-xl bg-amber-50/70 border border-amber-200 p-4 space-y-1 text-xs text-amber-950">
              <div className="font-bold flex items-center gap-1.5">
                <Zap className="h-3.5 w-3.5 text-amber-700" />
                Provenance &amp; Assumptions
              </div>
              <p>
                Cost basis: <b className="font-mono">{activeCandidate.cost_basis || 'N/A'}</b>.
                Routing method:{' '}
                <b className="font-mono">{liveOptResult?.routing_method ?? 'N/A'}</b>. Candidate
                data status: <b className="font-mono">{activeCandidate.data_status || 'N/A'}</b>{' '}
                (grid feasibility:{' '}
                <b className="font-mono">{activeCandidate.grid_feasibility || 'N/A'}</b>).
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                onClick={() => setActiveCandidate(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                Close
              </button>
              <button
                onClick={() => {
                  const id = activeCandidate.candidate_id;
                  setActiveCandidate(null);
                  onLocateSiteOnMap(id);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-bold text-white shadow-sm transition"
              >
                <MapPin className="h-3.5 w-3.5" />
                Locate on Map
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Offline Fallback Site Detail Modal */}
      {activeFallbackSite && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setActiveFallbackSite(null)}
          className="fixed inset-0 z-[1000] bg-[#0a1d42]/65 backdrop-blur-md flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-xl w-full rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="font-mono text-xs font-bold text-[#0f2d63]">
                  {activeFallbackSite.id} · Offline Pilot Fallback
                </span>
                <h2 className="text-xl font-bold text-[#0b1f44] mt-1">
                  {activeFallbackSite.title}
                </h2>
                <p className="text-xs text-slate-500">
                  {activeFallbackSite.zoneName} · {activeFallbackSite.siteType}
                </p>
              </div>
              <button
                onClick={() => setActiveFallbackSite(null)}
                aria-label="Close site details"
                className="rounded-xl bg-slate-100 border border-slate-200 p-2 text-slate-600 hover:text-[#0b1f44]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-700 leading-relaxed">{activeFallbackSite.reason}</p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setActiveFallbackSite(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600"
              >
                Close
              </button>
              <button
                onClick={() => {
                  const id = activeFallbackSite.id;
                  setActiveFallbackSite(null);
                  onLocateSiteOnMap(id);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-bold text-white"
              >
                <MapPin className="h-3.5 w-3.5" />
                Locate on Map
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
