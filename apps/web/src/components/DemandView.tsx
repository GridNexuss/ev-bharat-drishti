import React, { useMemo, useState } from 'react';
import { BarChart3, Bike, Bus, Car, SlidersHorizontal, Truck } from 'lucide-react';
import {
  MONTHLY_TREND,
  PUNE_ZONES,
  STAGE1_ASSUMPTIONS,
  VehicleCategory,
  getZoneDailyDemand,
  getZoneTotalEvs,
} from '../data/puneData';

interface DemandViewProps {
  selectedVehicle: VehicleCategory;
  onSelectVehicle: (v: VehicleCategory) => void;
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

export const DemandView: React.FC<DemandViewProps> = ({ selectedVehicle, onSelectVehicle }) => {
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
    const rows = PUNE_ZONES.map((z) => {
      const evs = getZoneTotalEvs(z, selectedVehicle);
      const demand = getZoneDailyDemand(z, selectedVehicle);
      const ratio = z.stations > 0 ? Math.round(evs / z.stations) : evs;
      const totalSelectedDemand = PUNE_ZONES.reduce(
        (acc, pz) => acc + getZoneDailyDemand(pz, selectedVehicle),
        0
      );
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

  // Donut chart segments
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
  const totalStations = PUNE_ZONES.reduce((acc, z) => acc + z.stations, 0);
  const selectedEvTotal =
    selectedVehicle === 'All'
      ? segmentTotals.totalEvs
      : segmentTotals.totals[selectedVehicle].evs;
  const selectedDemandTotal =
    selectedVehicle === 'All'
      ? segmentTotals.totalDemand
      : segmentTotals.totals[selectedVehicle].demand;
  const topDemandZone = sortedZones[0];

  return (
    <div className="space-y-5">
      {/* Navy Header Band */}
      <section className="rounded-2xl border border-[#163469] bg-gradient-to-r from-[#0a1d42] via-[#102c5e] to-[#0c244f] p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shadow-md">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-300">
              <BarChart3 className="h-3.5 w-3.5" />
              Stage 1 · Daily Public-Charging Demand
            </div>
            <span className="rounded-full border border-amber-300/40 bg-amber-500/20 px-2.5 py-0.5 text-[10px] font-bold text-amber-200">
              Illustrative Pilot Model · Analytics API Pending
            </span>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-white mt-0.5">
            EV Fleet &amp; Energy Demand by Category
          </h1>
          <p className="text-xs sm:text-sm text-slate-200">
            Click any vehicle card below to filter zone demand, shares, and Stage 1 assumptions.
          </p>
        </div>
        {selectedVehicle !== 'All' && (
          <button
            onClick={() => onSelectVehicle('All')}
            className="self-start sm:self-center rounded-xl border border-emerald-400/40 bg-emerald-500/20 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500/30 transition"
          >
            Show All Vehicles
          </button>
        )}
      </section>

      {/* Punchy Headline Numbers Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-2xl border border-slate-200 border-t-4 border-t-[#0a1d42] bg-white p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Active Fleet ({selectedVehicle})
          </div>
          <div className="text-3xl font-black text-[#0b1f44] tabular-nums mt-1">
            {selectedEvTotal.toLocaleString()}
          </div>
          <div className="text-xs text-[#0f2d63] font-semibold mt-1">
            {Math.round((selectedEvTotal / (segmentTotals.totalEvs || 1)) * 100)}% of district fleet
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 border-t-4 border-t-emerald-500 bg-white p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Daily Public Load
          </div>
          <div className="text-3xl font-black text-[#0f2d63] tabular-nums mt-1">
            {(selectedDemandTotal / 1000).toFixed(1)}k{' '}
            <span className="text-sm font-bold text-slate-500">kWh</span>
          </div>
          <div className="text-xs text-emerald-700 font-semibold mt-1">
            +51.4% Jan → Oct trajectory
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 border-t-4 border-t-amber-500 bg-white p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Fleet / Station Pressure
          </div>
          <div className="text-3xl font-black text-amber-600 tabular-nums mt-1">
            {Math.round(selectedEvTotal / (totalStations || 1)).toLocaleString()}
          </div>
          <div className="text-xs text-slate-600 font-medium mt-1">
            EVs per public station ({totalStations} total)
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 border-t-4 border-t-emerald-600 bg-white p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Top Demand Zone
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
          <h3 className="text-base font-bold text-[#0b1f44]">EV Registrations by Category</h3>
          <p className="text-xs text-slate-500 mb-4">
            Total modeled Pune District fleet: {segmentTotals.totalEvs.toLocaleString()} EVs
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
                  {selectedVehicle === 'All'
                    ? '67.5k'
                    : `${(segmentTotals.totals[selectedVehicle].evs / 1000).toFixed(1)}k`}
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
            Zone-wise EV Registrations by Category
          </h3>
          <p className="text-xs text-slate-500 mb-4">
            Segmented fleet pressure across all 10 Pune analysis zones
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
          <h3 className="text-base font-bold text-[#0b1f44]">Estimated Daily Energy Demand Trend</h3>
          <p className="text-xs text-slate-500 mb-3">District aggregate kWh/day (Jan–Oct 2026)</p>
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
            Zone-wise Daily Charging Demand ({selectedVehicle})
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
              Stage 1 Model Parameters (Pilot Calibration Inputs)
            </h3>
            <p className="text-xs text-slate-500">
              Based on Saxena, Gopal &amp; Phadke powertrain benchmark; to be calibrated with ARAI/ICAT telematics.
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
                  <td className="py-2.5 px-3 font-mono text-[#0f2d63] font-semibold">{item.publicSharePct}%</td>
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
            Demand Comparison Across Pune Analysis Zones
          </h3>
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-slate-500">Sort by:</span>
            {(
              [
                { id: 'demand', label: 'Demand' },
                { id: 'evs', label: 'EVs' },
                { id: 'ratio', label: 'EV/Charger' },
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
                <th className="py-2.5 px-3 text-right">Stations</th>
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
