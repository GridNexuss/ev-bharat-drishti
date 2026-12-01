import { BatteryCharging, Zap, MapPin, AlertTriangle, Lightbulb, Plug, Gauge, TrendingUp } from 'lucide-react';
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, BarChart, Bar, Cell,
} from 'recharts';
import KpiCard from '@/components/KpiCard';
import Panel from '@/components/Panel';
import SampleNotice from '@/components/SampleNotice';
import { kpis, monthlyTrend, zones, recommendations } from '@/data/sampleData';

const gaiColor = (g: number) => (g >= 75 ? '#ef4444' : g >= 55 ? '#f59e0b' : '#10b981');

export default function Overview({ onNavigate }: { onNavigate: (v: string) => void }) {
  const topGaps = [...zones].sort((a, b) => b.gai - a.gai).slice(0, 5);

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Hero band */}
      <div className="relative overflow-hidden rounded-2xl border border-white/60 bg-gradient-to-br from-forest-800 via-forest-700 to-emerald-600 p-6 text-white shadow-glow md:p-8">
        <div className="absolute inset-0 bg-hero-radial opacity-40" />
        <div className="relative flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="max-w-2xl">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold backdrop-blur">
              <MapPin className="h-3.5 w-3.5" /> Pune District, Maharashtra — Pilot
            </span>
            <h2 className="mt-3 text-2xl font-extrabold leading-tight md:text-3xl">
              From fragmented EV data to unified intelligence for smarter charging planning.
            </h2>
            <p className="mt-2 text-sm text-emerald-100/90">
              Unified view of EV demand, existing charging supply, and infrastructure gaps across 10 analysis zones.
            </p>
          </div>
          <div className="flex gap-3">
            <button
              onClick={() => onNavigate('map')}
              className="rounded-xl bg-white px-4 py-2.5 text-sm font-bold text-forest-800 shadow-card transition hover:shadow-glow"
            >
              Explore Map
            </button>
            <button
              onClick={() => onNavigate('gap')}
              className="rounded-xl border border-white/30 bg-white/10 px-4 py-2.5 text-sm font-bold text-white backdrop-blur transition hover:bg-white/20"
            >
              View Gap Report
            </button>
          </div>
        </div>
      </div>

      <SampleNotice />

      {/* KPI cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <KpiCard label="Total EV Registrations" value="67,510" icon={Zap} trend={kpis.trends.ev} accent="emerald" sublabel="Across Pune District" />
        <KpiCard label="Public Charging Stations" value={195} icon={BatteryCharging} trend={kpis.trends.stations} accent="mint" sublabel="568 total connectors" />
        <KpiCard label="Daily Charging Demand" value="85.4k" unit="kWh" icon={TrendingUp} trend={kpis.trends.demand} accent="forest" sublabel="Estimated" />
        <KpiCard label="Underserved Zones" value={6} icon={AlertTriangle} trend={kpis.trends.underserved} accent="amber" sublabel="of 10 zones" />
        <KpiCard label="Recommended New Sites" value={10} icon={Lightbulb} accent="emerald" sublabel="High-priority candidates" />
      </div>

      {/* Charts row */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Panel className="lg:col-span-2" title="Charging Demand & EV Registration Trend" subtitle="Monthly — Pune District (illustrative)">
          <ResponsiveContainer width="100%" height={260}>
            <AreaChart data={monthlyTrend} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
              <defs>
                <linearGradient id="demandGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#10b981" stopOpacity={0.4} />
                  <stop offset="100%" stopColor="#10b981" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="regGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#2dd4bf" stopOpacity={0.3} />
                  <stop offset="100%" stopColor="#2dd4bf" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#dcf0e3" vertical={false} />
              <XAxis dataKey="month" tick={{ fontSize: 12, fill: '#1a5e3f' }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11, fill: '#1a5e3f' }} axisLine={false} tickLine={false} />
              <Tooltip contentStyle={tooltipStyle} />
              <Area type="monotone" dataKey="demand" name="Demand (kWh)" stroke="#10b981" strokeWidth={2.5} fill="url(#demandGrad)" />
              <Area type="monotone" dataKey="registrations" name="EVs Registered" stroke="#2dd4bf" strokeWidth={2.5} fill="url(#regGrad)" />
            </AreaChart>
          </ResponsiveContainer>
        </Panel>

        <Panel title="Top 5 Zones by Gap Score (GAI)" subtitle="Higher = greater charging gap">
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={topGaps} layout="vertical" margin={{ top: 4, right: 16, left: 10, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#dcf0e3" horizontal={false} />
              <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 11, fill: '#1a5e3f' }} axisLine={false} tickLine={false} />
              <YAxis type="category" dataKey="shortName" tick={{ fontSize: 11, fill: '#1a5e3f' }} axisLine={false} tickLine={false} width={84} />
              <Tooltip contentStyle={tooltipStyle} />
              <Bar dataKey="gai" radius={[0, 6, 6, 0]} barSize={18}>
                {topGaps.map((z) => (
                  <Cell key={z.id} fill={gaiColor(z.gai)} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </Panel>
      </div>

      {/* Mini stats + quick links */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
        <Panel className="lg:col-span-1" title="Infrastructure Mix">
          <div className="space-y-3">
            {[
              { label: 'Slow (AC ≤7kW)', value: 356, icon: Plug, color: 'bg-forest-500' },
              { label: 'Fast (DC 50–60kW)', value: 212, icon: Zap, color: 'bg-emerald-500' },
              { label: 'Ultra (DC ≥120kW)', value: 68, icon: BatteryCharging, color: 'bg-mint-500' },
            ].map((r) => (
              <div key={r.label} className="flex items-center gap-3 rounded-xl bg-forest-50/60 p-3">
                <span className={`grid h-9 w-9 place-items-center rounded-lg ${r.color} text-white`}>
                  <r.icon className="h-4 w-4" />
                </span>
                <div className="flex-1">
                  <p className="text-sm font-semibold text-forest-800">{r.value} <span className="text-xs font-normal text-forest-400">connectors</span></p>
                  <p className="text-xs text-forest-500">{r.label}</p>
                </div>
              </div>
            ))}
          </div>
        </Panel>

        <Panel className="lg:col-span-3" title="Priority Site Recommendations" subtitle="Top candidates across Pune District" action={
          <button onClick={() => onNavigate('recommendations')} className="rounded-lg bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700 transition hover:bg-emerald-100">View all</button>
        }>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {recommendations.slice(0, 4).map((r) => (
              <div key={r.id} className="rounded-xl border border-forest-100 bg-gradient-to-br from-white to-forest-50/50 p-4 transition hover:border-emerald-300 hover:shadow-card">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-sm font-bold text-forest-900">{r.name}</p>
                    <p className="text-xs text-forest-500">{r.zoneName}</p>
                  </div>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    r.gapSeverity === 'High' ? 'bg-red-50 text-red-600' : r.gapSeverity === 'Moderate' ? 'bg-amber-50 text-amber-600' : 'bg-emerald-50 text-emerald-600'
                  }`}>{r.gapSeverity}</span>
                </div>
                <div className="mt-3 flex items-center gap-4 text-xs text-forest-600">
                  <span className="flex items-center gap-1"><Gauge className="h-3.5 w-3.5" /> {r.estimatedDemandKWh} kWh/day</span>
                  <span className="flex items-center gap-1"><Zap className="h-3.5 w-3.5" /> {r.suggestedCharger}</span>
                </div>
              </div>
            ))}
          </div>
        </Panel>
      </div>
    </div>
  );
}

const tooltipStyle = {
  borderRadius: 12,
  border: '1px solid #dcf0e3',
  background: 'rgba(255,255,255,0.95)',
  fontSize: 12,
  boxShadow: '0 8px 24px rgba(15,118,110,0.15)',
};
