import React, { useMemo, useState } from 'react';
import { MapPin, RotateCcw, ShieldAlert, Sliders } from 'lucide-react';
import {
  PUNE_ZONES,
  computeGaiScore,
  getGapTier,
} from '../data/puneData';

interface GaiViewProps {
  selectedZoneId: string;
  onSelectZone: (zoneId: string) => void;
  onOpenOnMap: (zoneId: string) => void;
  weights: { deficit: number; ratio: number; traffic: number; grid: number };
  onChangeWeights: (w: { deficit: number; ratio: number; traffic: number; grid: number }) => void;
}

export const GaiView: React.FC<GaiViewProps> = ({
  selectedZoneId,
  onSelectZone,
  onOpenOnMap,
  weights,
  onChangeWeights,
}) => {
  const [includeGrid, setIncludeGrid] = useState(true);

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
      high: rankedZones.filter((r) => r.gai >= 70).length,
      moderate: rankedZones.filter((r) => r.gai >= 50 && r.gai < 70).length,
      low: rankedZones.filter((r) => r.gai < 50).length,
    };
  }, [rankedZones]);

  const weightSum =
    weights.deficit + weights.ratio + weights.traffic + (includeGrid ? weights.grid : 0) || 1;
  const pct = (val: number) => Math.round((val / weightSum) * 100);

  const activeTier = getGapTier(activeEntry.gai);
  const gaugeRadius = 58;
  const gaugeCirc = 2 * Math.PI * gaugeRadius;
  const gaugeOffset = gaugeCirc * (1 - activeEntry.gai / 100);

  return (
    <div className="space-y-5">
      {/* Navy Header Band */}
      <section className="rounded-2xl border border-[#163469] bg-gradient-to-r from-[#0a1d42] via-[#102c5e] to-[#0c244f] p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 shadow-md">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-300">
              <ShieldAlert className="h-3.5 w-3.5" />
              Stage 2 · Gap Assessment Index (0–100)
            </div>
            <span className="rounded-full border border-amber-300/40 bg-amber-500/20 px-2.5 py-0.5 text-[10px] font-bold text-amber-200">
              Illustrative Pilot Model · Analytics API Pending
            </span>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-white mt-0.5">
            Charging Gap Assessment (GAI) &amp; AHP Sensitivity
          </h1>
          <p className="text-xs sm:text-sm text-slate-200">
            Adjust AHP component weights or toggle MSEDCL grid availability to test ranking stability across all 10 zones.
          </p>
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
            {includeGrid ? 'Grid Constraint: Included' : 'No-Grid Fallback (Rescaled)'}
          </button>
          <button
            onClick={() => {
              onChangeWeights({ deficit: 35, ratio: 25, traffic: 25, grid: 15 });
              setIncludeGrid(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3 py-2 text-xs font-semibold text-white hover:bg-white/20 transition"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset AHP Weights
          </button>
        </div>
      </section>

      {/* Interactive AHP Weight Cards */}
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
            <div className="text-xs font-bold uppercase text-rose-700">High Gap (GAI ≥ 70)</div>
            <div className="text-xs text-slate-600 mt-0.5">Immediate capital intervention</div>
          </div>
          <span className="text-2xl font-extrabold text-rose-700">{tierCounts.high} zones</span>
        </div>
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 flex items-center justify-between shadow-sm">
          <div>
            <div className="text-xs font-bold uppercase text-amber-800">Moderate (50–69)</div>
            <div className="text-xs text-slate-600 mt-0.5">Targeted corridor expansion</div>
          </div>
          <span className="text-2xl font-extrabold text-amber-700">{tierCounts.moderate} zones</span>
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
          <h3 className="text-base font-bold text-[#0b1f44]">Zone Gap Rankings</h3>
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
                <h3 className="text-lg font-bold text-[#0b1f44] mt-0.5">{activeEntry.zone.name}</h3>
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
                  <span className="text-[11px] text-slate-500">of 100 GAI</span>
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
          Component-wise GAI Breakdown (Click row to inspect)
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
                <th className="py-2.5 px-3 text-right">GAI</th>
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
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-[#0b1f44]">{gai}</td>
                    <td className="py-2.5 pl-3 text-right">
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${t.badgeClass}`}>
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
