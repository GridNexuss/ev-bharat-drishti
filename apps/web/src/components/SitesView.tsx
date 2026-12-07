import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  IndianRupee,
  Lightbulb,
  MapPin,
  X,
  Zap,
} from 'lucide-react';
import {
  PUNE_ZONES,
  SITE_RECOMMENDATIONS,
  SiteRecommendation,
  VehicleCategory,
} from '../data/puneData';
import { runOptimisation } from '../services/api';
import { MCLPResult } from '../types/api';

interface SitesViewProps {
  selectedVehicle: VehicleCategory;
  onLocateSiteOnMap: (siteId: string) => void;
}

export const SitesView: React.FC<SitesViewProps> = ({
  selectedVehicle,
  onLocateSiteOnMap,
}) => {
  const [zoneFilter, setZoneFilter] = useState<string>('all');
  const [vehicleFilter, setVehicleFilter] = useState<VehicleCategory>(selectedVehicle);
  const [maxSiteCost, setMaxSiteCost] = useState<number>(100);
  const [districtBudget, setDistrictBudget] = useState<number>(280);
  const [budgetViewFilter, setBudgetViewFilter] = useState<'all' | 'funded' | 'deferred'>('all');
  const [activeSite, setActiveSite] = useState<SiteRecommendation | null>(null);
  const [liveOptResult, setLiveOptResult] = useState<MCLPResult | null>(null);
  const [optLoading, setOptLoading] = useState<boolean>(false);
  const [optError, setOptError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setOptLoading(true);
    setOptError(null);
    runOptimisation({
      budget_inr: districtBudget * 100000,
      max_travel_minutes: 15.0,
      avg_speed_kmph: 25.0,
    })
      .then((res) => {
        if (!active) return;
        setLiveOptResult(res);
        if (!res) {
          setOptError('Backend solver offline — showing local MCLP budget simulation');
        }
      })
      .finally(() => {
        if (active) setOptLoading(false);
      });
    return () => {
      active = false;
    };
  }, [districtBudget]);

  useEffect(() => {
    setVehicleFilter(selectedVehicle);
  }, [selectedVehicle]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveSite(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const filteredSites = useMemo(() => {
    return SITE_RECOMMENDATIONS.filter((site) => {
      if (zoneFilter !== 'all' && site.zoneId !== zoneFilter) return false;
      if (vehicleFilter !== 'All' && !site.vehicleFocus.includes(vehicleFilter)) return false;
      if (site.estCostLakh > maxSiteCost) return false;
      return true;
    });
  }, [zoneFilter, vehicleFilter, maxSiteCost]);

  // Exact 0-1 Knapsack MCLP solver on filtered sites for districtBudget
  const mclpSolution = useMemo(() => {
    const items = filteredSites;
    const B = districtBudget;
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
  }, [filteredSites, districtBudget]);

  const totalFilteredCost = filteredSites.reduce((a, b) => a + b.estCostLakh, 0);

  const displayedSites = useMemo(() => {
    const sorted = [...filteredSites].sort((a, b) => {
      const aFunded = mclpSolution.selectedIds.has(a.id) ? 1 : 0;
      const bFunded = mclpSolution.selectedIds.has(b.id) ? 1 : 0;
      if (aFunded !== bFunded) return bFunded - aFunded;
      return b.estDemandKwh - a.estDemandKwh;
    });
    if (budgetViewFilter === 'funded') {
      return sorted.filter((s) => mclpSolution.selectedIds.has(s.id));
    }
    if (budgetViewFilter === 'deferred') {
      return sorted.filter((s) => !mclpSolution.selectedIds.has(s.id));
    }
    return sorted;
  }, [filteredSites, mclpSolution.selectedIds, budgetViewFilter]);

  return (
    <div className="space-y-5">
      {/* Navy Header Band */}
      <section className="rounded-2xl border border-[#163469] bg-gradient-to-r from-[#0a1d42] via-[#102c5e] to-[#0c244f] p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 shadow-md">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-300">
            <Lightbulb className="h-3.5 w-3.5" />
            Stage 3 · Maximal Covering Location Problem (MCLP)
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-white mt-0.5">
            Smart Site Recommendations &amp; Budget Optimizer
          </h1>
          <p className="text-xs sm:text-sm text-slate-200">
            Select candidate hubs within a district capital budget. Routing:{' '}
            <span className="font-mono text-emerald-200">
              {liveOptResult?.routing_method ?? 'haversine_circuity_estimate'}
            </span>{' '}
            · Candidates: <span className="font-mono text-amber-200">synthetic_demo</span> · Priority weights: provisional.
          </p>
          {optError && <p className="text-[11px] text-amber-200 mt-1">{optError}</p>}
        </div>

        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-white/20 bg-white/10 px-4 py-3 backdrop-blur-sm">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-300">
              Matching Sites
            </div>
            <div className="text-sm font-bold text-white">
              {filteredSites.length} sites · ₹{totalFilteredCost} L
            </div>
          </div>
          <div className="h-8 w-px bg-white/20" />
          <div>
            <div className="text-[10px] uppercase tracking-wider text-emerald-300">
              {optLoading ? 'Solving MCLP...' : liveOptResult ? 'Backend MCLP' : 'Local MCLP'}
            </div>
            <div className="text-sm font-bold text-emerald-300">
              {liveOptResult
                ? `${liveOptResult.selected_candidates.length} hubs · ${liveOptResult.coverage_percentage.toFixed(1)}% zone coverage`
                : `${mclpSolution.count} hubs · ${mclpSolution.coveragePct}% demand`}
            </div>
          </div>
        </div>
      </section>

      {/* Filters & District Budget Optimizer */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end shadow-sm">
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">
              Analysis Zone
            </label>
            <select
              value={zoneFilter}
              onChange={(e) => setZoneFilter(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-[#0b1f44] focus:outline-none focus:bg-white focus:border-emerald-500"
            >
              <option value="all">All Zones (10)</option>
              {PUNE_ZONES.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">
              Vehicle Category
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

          <div>
            <div className="flex justify-between text-[11px] font-semibold text-slate-500 mb-1">
              <span>Max Site Capex</span>
              <span className="text-[#0f2d63] font-mono font-bold">₹{maxSiteCost} L</span>
            </div>
            <input
              type="range"
              min={25}
              max={100}
              step={5}
              value={maxSiteCost}
              onChange={(e) => setMaxSiteCost(Number(e.target.value))}
              className="w-full accent-[#0a1d42] cursor-pointer"
            />
          </div>
        </div>

        {/* District Total Budget Optimizer */}
        <div className="lg:col-span-5 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 flex flex-col justify-between gap-2 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-emerald-800 flex items-center gap-1.5">
              <Cpu className="h-4 w-4" />
              MCLP District Budget Simulator
            </span>
            <span className="font-mono text-sm font-extrabold text-[#0b1f44]">
              ₹{districtBudget} Lakh
            </span>
          </div>
          <input
            type="range"
            min={60}
            max={500}
            step={10}
            value={districtBudget}
            onChange={(e) => setDistrictBudget(Number(e.target.value))}
            className="w-full accent-emerald-600 cursor-pointer"
          />
          <div className="flex flex-wrap items-center justify-between text-[11px] text-slate-600">
            <span>
              Allocated: <b className="text-emerald-700">₹{mclpSolution.spent} L</b> ({mclpSolution.count}{' '}
              hubs)
            </span>
            <span>
              Covered Demand:{' '}
              <b className="text-[#0f2d63]">{mclpSolution.coveredDemand.toLocaleString()} kWh/day</b>
            </span>
          </div>
        </div>
      </section>

      {/* Candidate Site Cards Grid */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-slate-600">
          Showing <b className="text-[#0b1f44]">{displayedSites.length}</b> of{' '}
          <b>{filteredSites.length}</b> matching hubs ·{' '}
          <span className="text-emerald-700 font-semibold">{mclpSolution.count} funded</span> under ₹
          {districtBudget} L budget
        </div>
        <div className="flex items-center rounded-xl border border-slate-200 bg-white p-1 text-xs shadow-sm">
          {(
            [
              { id: 'all', label: `All (${filteredSites.length})` },
              { id: 'funded', label: `Funded (${mclpSolution.count})` },
              { id: 'deferred', label: `Deferred (${filteredSites.length - mclpSolution.count})` },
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

      {displayedSites.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 shadow-sm">
          No candidate sites match the current Zone / Vehicle / Cost / Budget filter. Try increasing District Budget or Max Site Capex.
        </div>
      ) : (
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {displayedSites.map((site) => {
            const isOptimal = mclpSolution.selectedIds.has(site.id);
            return (
              <div
                key={site.id}
                onClick={() => setActiveSite(site)}
                className={`cursor-pointer rounded-2xl border p-5 transition-all hover:-translate-y-0.5 shadow-sm hover:shadow-md ${
                  isOptimal
                    ? 'border-emerald-300 bg-white ring-1 ring-emerald-500/20'
                    : 'border-slate-200 bg-slate-50/70 opacity-75 hover:opacity-100 hover:bg-white'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] font-semibold text-[#0f2d63]">{site.id}</span>
                      {isOptimal ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                          <CheckCircle2 className="h-3 w-3" /> In Budget Plan
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-500">
                          Outside ₹{districtBudget}L Budget
                        </span>
                      )}
                    </div>
                    <h3 className="text-base font-bold text-[#0b1f44] mt-1">{site.title}</h3>
                    <div className="text-xs text-slate-500">
                      {site.zoneName} · {site.siteType}
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold shrink-0 ${
                      site.priority === 'High'
                        ? 'bg-rose-50 text-rose-700 border border-rose-200'
                        : site.priority === 'Moderate'
                        ? 'bg-amber-50 text-amber-800 border border-amber-200'
                        : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    }`}
                  >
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

                <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                  <div className="flex gap-1.5">
                    {site.vehicleFocus.map((v) => (
                      <span
                        key={v}
                        className="rounded-md bg-[#0a1d42]/5 border border-[#0a1d42]/15 px-2 py-0.5 text-[10px] font-semibold text-[#0a1d42]"
                      >
                        {v}
                      </span>
                    ))}
                  </div>
                  <span className="text-emerald-700 font-semibold">Inspect →</span>
                </div>
              </div>
            );
          })}
        </section>
      )}

      {/* Accessible Site Detail Modal */}
      {activeSite && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setActiveSite(null)}
          className="fixed inset-0 z-[1000] bg-[#0a1d42]/65 backdrop-blur-md flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-xl w-full rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-bold text-[#0f2d63]">{activeSite.id}</span>
                  <span className="rounded-full bg-rose-50 border border-rose-200 px-2.5 py-0.5 text-[11px] font-bold text-rose-700">
                    {activeSite.priority} Priority
                  </span>
                </div>
                <h2 className="text-xl font-bold text-[#0b1f44] mt-1">{activeSite.title}</h2>
                <p className="text-xs text-slate-500">
                  {activeSite.zoneName} · {activeSite.siteType} · {activeSite.catchmentMins}-min
                  OSRM catchment
                </p>
              </div>
              <button
                onClick={() => setActiveSite(null)}
                aria-label="Close site details"
                className="rounded-xl bg-slate-100 border border-slate-200 p-2 text-slate-600 hover:text-[#0b1f44]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <div className="text-[11px] text-slate-500">Est. Daily Demand</div>
                <div className="text-base font-bold text-[#0f2d63] mt-0.5">
                  {activeSite.estDemandKwh.toLocaleString()} kWh
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <div className="text-[11px] text-slate-500">Nearby Stations</div>
                <div className="text-base font-bold text-[#0b1f44] mt-0.5">
                  {activeSite.nearbyStations} within zone
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <div className="text-[11px] text-slate-500">Suggested Spec</div>
                <div className="text-base font-bold text-[#0b1f44] mt-0.5">
                  {activeSite.suggestedCharger}
                </div>
              </div>
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3">
                <div className="text-[11px] text-emerald-800">Connectors</div>
                <div className="text-base font-bold text-emerald-700 mt-0.5">
                  {activeSite.connectors} bays
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <div className="text-[11px] text-slate-500">Vehicle Focus</div>
                <div className="text-sm font-bold text-[#0b1f44] mt-0.5">
                  {activeSite.vehicleFocus.join(', ')}
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <div className="text-[11px] text-slate-500">Estimated Cost</div>
                <div className="text-base font-bold text-amber-700 mt-0.5 flex items-center gap-0.5">
                  <IndianRupee className="h-3.5 w-3.5" />
                  {activeSite.estCostLakh} Lakh
                </div>
              </div>
            </div>

            <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-4 space-y-1.5">
              <div className="text-xs font-bold text-emerald-800 flex items-center gap-1.5">
                <Zap className="h-3.5 w-3.5" />
                Reason for Recommendation
              </div>
              <p className="text-xs text-slate-700 leading-relaxed">{activeSite.reason}</p>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                onClick={() => setActiveSite(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 hover:text-[#0b1f44]"
              >
                Close
              </button>
              <button
                onClick={() => {
                  const id = activeSite.id;
                  setActiveSite(null);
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
    </div>
  );
};
