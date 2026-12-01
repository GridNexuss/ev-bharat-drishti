import { BarChart3, Zap, Bike, Truck, Car, Bus } from 'lucide-react';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell, LineChart, Line, Legend,
} from 'recharts';
import PageHeader from '@/components/PageHeader';
import Panel from '@/components/Panel';
import SampleNotice from '@/components/SampleNotice';
import { zones, vehicleDistribution, zoneDemandByCategory, monthlyTrend } from '@/data/sampleData';

const tooltipStyle = {
  borderRadius: 12,
  border: '1px solid #dcf0e3',
  background: 'rgba(255,255,255,0.95)',
  fontSize: 12,
  boxShadow: '0 8px 24px rgba(15,118,110,0.15)',
};

const CATEGORY_INFO = [
  { key: 'E-2W', label: 'E-2W (2-Wheeler)', icon: Bike, color: '#10b981', desc: 'Highest adoption volume, kerbside slow charging' },
  { key: 'E-3W', label: 'E-3W (3-Wheeler)', icon: Truck, color: '#2dd4bf', desc: 'Last-mile freight & autos, depot charging' },
  { key: 'E-4W', label: 'E-4W (4-Wheeler)', icon: Car, color: '#1f754d', desc: 'Private cars & fleet, fast DC preferred' },
  { key: 'E-Bus', label: 'E-Bus', icon: Bus, color: '#52ad7d', desc: 'Public transit, ultra-fast depot overnight' },
];

const zoneDailyDemand = zones.map((z) => ({ zone: z.shortName, demand: z.dailyDemandKWh }));

export default function DemandAnalysis() {
  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader title="EV Demand Analysis" subtitle="Vehicle-category and zone-wise charging demand — Pune District" icon={BarChart3} />
      <SampleNotice />

      {/* Vehicle category cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {vehicleDistribution.map((v, i) => {
          const info = CATEGORY_INFO[i];
          const Icon = info.icon;
          return (
            <div key={v.name} className="kpi-card p-5">
              <div className="flex items-center gap-3">
                <span className="grid h-11 w-11 place-items-center rounded-xl text-white shadow-card" style={{ background: info.color }}>
                  <Icon className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-sm font-bold text-forest-900">{info.label}</p>
                  <p className="text-2xl font-extrabold text-forest-800">{v.value.toLocaleString()}</p>
                </div>
              </div>
              <p className="mt-3 text-xs text-forest-500">{info.desc}</p>
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Category distribution donut */}
        <Panel title="EV Registrations by Category" subtitle="District-wide share (illustrative)">
          <ResponsiveContainer width="100%" height={280}>
            <PieChart>
              <Pie data={vehicleDistribution} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={62} outerRadius={100} paddingAngle={3}>
                {vehicleDistribution.map((v) => <Cell key={v.name} fill={v.color} />)}
              </Pie>
              <Tooltip contentStyle={tooltipStyle} />
              <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
            </PieChart>
          </ResponsiveContainer>
        </Panel>

        {/* Zone demand stacked bar */}
        <Panel className="lg:col-span-2" title="Zone-wise EV Registrations by Category" subtitle="Stacked registrations across 10 zones">
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={zoneDemandByCategory} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#dcf0e3" vertical={false} />
              <XAxis dataKey="zone" tick={{ fontSize: 10, fill: '#1a5e3f' }} axisLine={false} tickLine={false} interval={0} angle={-25} textAnchor="end" height={60} />
              <YAxis tick={{ fontSize: 11, fill: '#1a5e3f' }} axisLine={false} tickLine={false} />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend iconType="circle" wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="E-2W" stackId="a" fill="#10b981" radius={[0, 0, 0, 0]} />
              <Bar dataKey="E-3W" stackId="a" fill="#2dd4bf" />
              <Bar dataKey="E-4W" stackId="a" fill="#1f754d" />
              <Bar dataKey="E-Bus" stackId="a" fill="#52ad7d" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Daily energy demand line */}
        <Panel title="Estimated Daily Energy Demand Trend" subtitle="kWh/day — district aggregate (illustrative)">
          <ResponsiveContainer width="100%" height={260}>
            <LineChart data={monthlyTrend} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#dcf0e3" vertical={false} />
              <XAxis dataKey="month" tick={{ fontSize: 12, fill: '#1a5e3f' }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11, fill: '#1a5e3f' }} axisLine={false} tickLine={false} />
              <Tooltip contentStyle={tooltipStyle} />
              <Line type="monotone" dataKey="demand" name="Demand (kWh)" stroke="#10b981" strokeWidth={3} dot={{ r: 4, fill: '#10b981' }} activeDot={{ r: 6 }} />
            </LineChart>
          </ResponsiveContainer>
        </Panel>

        {/* Zone daily demand bar */}
        <Panel title="Zone-wise Daily Charging Demand" subtitle="kWh/day per analysis zone">
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={zoneDailyDemand} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#dcf0e3" vertical={false} />
              <XAxis dataKey="zone" tick={{ fontSize: 10, fill: '#1a5e3f' }} axisLine={false} tickLine={false} interval={0} angle={-25} textAnchor="end" height={60} />
              <YAxis tick={{ fontSize: 11, fill: '#1a5e3f' }} axisLine={false} tickLine={false} />
              <Tooltip contentStyle={tooltipStyle} />
              <Bar dataKey="demand" radius={[6, 6, 0, 0]} barSize={24}>
                {zoneDailyDemand.map((d, i) => (
                  <Cell key={i} fill={d.demand > 12000 ? '#10b981' : d.demand > 5000 ? '#2dd4bf' : '#52ad7d'} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </Panel>
      </div>

      {/* Demand comparison table */}
      <Panel title="Demand Comparison Across Pune Analysis Zones" subtitle="Side-by-side demand, supply & gap metrics">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-forest-100 text-left text-[11px] uppercase tracking-wide text-forest-500">
                <th className="py-2 pr-4">Zone</th>
                <th className="py-2 pr-4">EVs</th>
                <th className="py-2 pr-4">Daily Demand</th>
                <th className="py-2 pr-4">Stations</th>
                <th className="py-2 pr-4">EV/Charger</th>
                <th className="py-2 pr-4">Demand Share</th>
              </tr>
            </thead>
            <tbody>
              {(() => {
                const total = zones.reduce((s, z) => s + z.dailyDemandKWh, 0);
                return zones.map((z) => {
                  const ratio = z.totalConnectors ? (z.evRegistrations / z.totalConnectors).toFixed(0) : '—';
                  const share = ((z.dailyDemandKWh / total) * 100).toFixed(1);
                  return (
                    <tr key={z.id} className="border-b border-forest-50 text-forest-700 transition hover:bg-forest-50/50">
                      <td className="py-2.5 pr-4 font-semibold text-forest-800">{z.name}</td>
                      <td className="py-2.5 pr-4">{z.evRegistrations.toLocaleString()}</td>
                      <td className="py-2.5 pr-4">{z.dailyDemandKWh.toLocaleString()} kWh</td>
                      <td className="py-2.5 pr-4">{z.publicStations}</td>
                      <td className="py-2.5 pr-4">{ratio}</td>
                      <td className="py-2.5 pr-4">
                        <div className="flex items-center gap-2">
                          <div className="h-2 w-24 overflow-hidden rounded-full bg-forest-100">
                            <span className="block h-full rounded-full bg-emerald-500" style={{ width: `${share}%` }} />
                          </div>
                          <span className="text-xs font-semibold text-forest-600">{share}%</span>
                        </div>
                      </td>
                    </tr>
                  );
                });
              })()}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
