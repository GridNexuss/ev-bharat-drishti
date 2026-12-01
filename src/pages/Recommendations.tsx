import { useMemo, useState } from 'react';
import { Lightbulb, Zap, Gauge, IndianRupee, MapPin, Filter, X, Info } from 'lucide-react';
import PageHeader from '@/components/PageHeader';
import SampleNotice from '@/components/SampleNotice';
import { recommendations, zones, type Recommendation } from '@/data/sampleData';

const severityStyle: Record<string, string> = {
  High: 'bg-red-50 text-red-600 ring-red-200',
  Moderate: 'bg-amber-50 text-amber-600 ring-amber-200',
  Low: 'bg-emerald-50 text-emerald-600 ring-emerald-200',
};

export default function Recommendations({ vehicleFilter }: { vehicleFilter: string }) {
  const [zone, setZone] = useState('All');
  const [vehicle, setVehicle] = useState('All');
  const [maxBudget, setMaxBudget] = useState(100);
  const [selected, setSelected] = useState<Recommendation | null>(null);

  // Sync with global topnav filter when it changes
  const activeVehicle = vehicle !== 'All' ? vehicle : vehicleFilter !== 'All' ? vehicleFilter : 'All';

  const filtered = useMemo(
    () =>
      recommendations.filter((r) => {
        if (zone !== 'All' && r.zoneId !== zone) return false;
        if (activeVehicle !== 'All' && r.vehicleFocus !== activeVehicle) return false;
        if (r.estimatedCostLakh > maxBudget) return false;
        return true;
      }),
    [zone, activeVehicle, maxBudget],
  );

  const totalCost = filtered.reduce((s, r) => s + r.estimatedCostLakh, 0);

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader title="Smart Site Recommendations" subtitle="Explainable candidate locations for new EV charging stations — Pune District" icon={Lightbulb} />
      <SampleNotice text="Recommendations are heuristic illustrations based on sample data — not outputs of an optimization model. The architecture is ready for optimization integration." />

      {/* Filters */}
      <div className="glass-panel p-5">
        <div className="mb-3 flex items-center gap-2 text-sm font-bold text-forest-900"><Filter className="h-4 w-4 text-emerald-600" /> Filters</div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-forest-600">Analysis Zone</label>
            <select value={zone} onChange={(e) => setZone(e.target.value)} className="w-full rounded-xl border border-forest-200 bg-white px-3 py-2.5 text-sm font-medium text-forest-800 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-200">
              <option value="All">All Zones</option>
              {zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-forest-600">Vehicle Category</label>
            <select value={vehicle} onChange={(e) => setVehicle(e.target.value)} className="w-full rounded-xl border border-forest-200 bg-white px-3 py-2.5 text-sm font-medium text-forest-800 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-200">
              <option value="All">All Vehicles</option>
              <option value="E-2W">E-2W (2-Wheeler)</option>
              <option value="E-3W">E-3W (3-Wheeler)</option>
              <option value="E-4W">E-4W (4-Wheeler)</option>
              <option value="E-Bus">E-Bus</option>
            </select>
          </div>
          <div>
            <label className="mb-1.5 flex items-center justify-between text-xs font-semibold text-forest-600">
              <span>Max Installation Budget</span>
              <span className="font-bold text-emerald-700">₹{maxBudget} Lakh</span>
            </label>
            <input type="range" min={10} max={100} step={5} value={maxBudget} onChange={(e) => setMaxBudget(Number(e.target.value))} className="mt-3 w-full accent-emerald-600" />
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-4 text-xs text-forest-500">
          <span>{filtered.length} matching sites</span>
          <span>·</span>
          <span>Estimated total investment: <strong className="text-forest-800">₹{totalCost} Lakh</strong></span>
        </div>
      </div>

      {/* Recommendation cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {filtered.map((r) => (
          <div key={r.id} className="group glass-panel cursor-pointer p-5 transition-all duration-300 hover:-translate-y-1 hover:shadow-glow" onClick={() => setSelected(r)}>
            <div className="flex items-start justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-amber-400 to-amber-600 text-white shadow-card"><Lightbulb className="h-4 w-4" /></span>
                  <div>
                    <p className="text-sm font-bold text-forest-900">{r.name}</p>
                    <p className="text-[11px] text-forest-500">{r.zoneName}</p>
                  </div>
                </div>
              </div>
              <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ring-1 ${severityStyle[r.gapSeverity]}`}>{r.gapSeverity}</span>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-lg bg-forest-50/60 p-2.5">
                <p className="flex items-center gap-1 text-[10px] uppercase text-forest-400"><Gauge className="h-3 w-3" /> Est. Demand</p>
                <p className="text-sm font-bold text-forest-800">{r.estimatedDemandKWh} kWh/day</p>
              </div>
              <div className="rounded-lg bg-forest-50/60 p-2.5">
                <p className="flex items-center gap-1 text-[10px] uppercase text-forest-400"><Zap className="h-3 w-3" /> Charger</p>
                <p className="text-sm font-bold text-forest-800">{r.suggestedCharger}</p>
              </div>
              <div className="rounded-lg bg-forest-50/60 p-2.5">
                <p className="flex items-center gap-1 text-[10px] uppercase text-forest-400"><MapPin className="h-3 w-3" /> Nearby</p>
                <p className="text-sm font-bold text-forest-800">{r.currentAvailability} stations</p>
              </div>
              <div className="rounded-lg bg-forest-50/60 p-2.5">
                <p className="flex items-center gap-1 text-[10px] uppercase text-forest-400"><IndianRupee className="h-3 w-3" /> Est. Cost</p>
                <p className="text-sm font-bold text-forest-800">₹{r.estimatedCostLakh} L</p>
              </div>
            </div>

            <div className="mt-3 rounded-lg border border-emerald-100 bg-emerald-50/50 p-3">
              <p className="flex items-start gap-1.5 text-[11px] text-forest-600"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />{r.reason}</p>
            </div>
            <p className="mt-3 text-center text-[11px] font-bold text-emerald-700 opacity-0 transition group-hover:opacity-100">View details →</p>
          </div>
        ))}
        {filtered.length === 0 && (
          <div className="col-span-full glass-panel p-10 text-center">
            <Lightbulb className="mx-auto h-10 w-10 text-forest-300" />
            <p className="mt-3 text-sm font-semibold text-forest-600">No sites match these filters.</p>
            <p className="text-xs text-forest-400">Try increasing the budget or choosing a different zone.</p>
          </div>
        )}
      </div>

      {/* Detail modal */}
      {selected && (
        <div className="fixed inset-0 z-[1100] flex items-center justify-center bg-forest-950/40 p-4 backdrop-blur-sm" onClick={() => setSelected(null)}>
          <div className="w-full max-w-lg rounded-2xl border border-white/60 bg-white p-6 shadow-glow animate-fade-in" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <span className="grid h-12 w-12 place-items-center rounded-xl bg-gradient-to-br from-amber-400 to-amber-600 text-white shadow-card"><Lightbulb className="h-6 w-6" /></span>
                <div>
                  <h3 className="text-lg font-extrabold text-forest-900">{selected.name}</h3>
                  <p className="text-sm text-forest-500">{selected.zoneName} · {selected.id}</p>
                </div>
              </div>
              <button onClick={() => setSelected(null)} className="rounded-lg p-2 text-forest-500 hover:bg-forest-50"><X className="h-5 w-5" /></button>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-3">
              {[
                { label: 'Estimated Daily Demand', value: `${selected.estimatedDemandKWh} kWh` },
                { label: 'Current Availability', value: `${selected.currentAvailability} nearby stations` },
                { label: 'Suggested Charger', value: selected.suggestedCharger },
                { label: 'Connectors', value: selected.suggestedConnectors },
                { label: 'Vehicle Focus', value: selected.vehicleFocus },
                { label: 'Estimated Cost', value: `₹${selected.estimatedCostLakh} Lakh` },
              ].map((d) => (
                <div key={d.label} className="rounded-xl bg-forest-50/60 p-3">
                  <p className="text-[10px] uppercase text-forest-400">{d.label}</p>
                  <p className="text-sm font-bold text-forest-800">{d.value}</p>
                </div>
              ))}
            </div>

            <div className="mt-4 rounded-xl border border-emerald-100 bg-emerald-50/50 p-4">
              <p className="flex items-center gap-1.5 text-xs font-bold text-emerald-700"><Info className="h-4 w-4" /> Reason for Recommendation</p>
              <p className="mt-1.5 text-sm text-forest-700">{selected.reason}</p>
            </div>

            <div className="mt-4 flex items-center justify-between rounded-xl bg-amber-50 p-3">
              <span className="text-xs font-semibold text-amber-700">Gap Severity</span>
              <span className={`rounded-full px-3 py-1 text-xs font-bold ring-1 ${severityStyle[selected.gapSeverity]}`}>{selected.gapSeverity}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
