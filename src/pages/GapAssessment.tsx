import { Gauge, AlertTriangle, CheckCircle2 } from 'lucide-react';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell, RadialBarChart, RadialBar, PolarAngleAxis,
} from 'recharts';
import { useState } from 'react';
import PageHeader from '@/components/PageHeader';
import Panel from '@/components/Panel';
import SampleNotice from '@/components/SampleNotice';
import { zones, GAI_WEIGHTS, type Zone } from '@/data/sampleData';

const gaiColor = (g: number) => (g >= 75 ? '#ef4444' : g >= 55 ? '#f59e0b' : '#10b981');
const gaiLabel = (g: number) => (g >= 75 ? 'High Gap' : g >= 55 ? 'Moderate Gap' : 'Low Gap');

const tooltipStyle = {
  borderRadius: 12,
  border: '1px solid #dcf0e3',
  background: 'rgba(255,255,255,0.95)',
  fontSize: 12,
  boxShadow: '0 8px 24px rgba(15,118,110,0.15)',
};

const COMPONENTS = [
  { key: 'energyDeficit', label: 'Energy Deficit', weight: 35, desc: 'Gap between daily demand and available supply capacity', color: '#10b981' },
  { key: 'evToCharger', label: 'EV-to-Charger Ratio', weight: 25, desc: 'Number of EVs per public charging connector', color: '#2dd4bf' },
  { key: 'roadTraffic', label: 'Road Traffic Exposure', weight: 25, desc: 'Traffic volume on highways and major arterial roads', color: '#1f754d' },
  { key: 'gridConstraint', label: 'Grid Constraint', weight: 15, desc: 'Substation load headroom and reliability index', color: '#52ad7d' },
] as const;

export default function GapAssessment() {
  const [selected, setSelected] = useState<Zone>(zones.reduce((max, z) => (z.gai > max.gai ? z : max), zones[0]));

  const ranked = [...zones].sort((a, b) => b.gai - a.gai);
  const highCount = zones.filter((z) => z.gai >= 75).length;
  const modCount = zones.filter((z) => z.gai >= 55 && z.gai < 75).length;
  const lowCount = zones.filter((z) => z.gai < 55).length;

  const radialData = [{ name: 'GAI', value: selected.gai, fill: gaiColor(selected.gai) }];

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader title="Charging Gap Assessment" subtitle="Gap Assessment Index (GAI) — 0 to 100 across 10 Pune analysis zones" icon={Gauge} />
      <SampleNotice />

      {/* GAI component weights */}
      <Panel title="GAI Composition — Weighted Components" subtitle="How the Gap Assessment Index is calculated">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {COMPONENTS.map((c) => (
            <div key={c.key} className="rounded-xl border border-forest-100 bg-gradient-to-br from-white to-forest-50/40 p-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-forest-800">{c.label}</span>
                <span className="rounded-full px-2 py-0.5 text-xs font-extrabold text-white" style={{ background: c.color }}>{c.weight}%</span>
              </div>
              <p className="mt-2 text-xs text-forest-500">{c.desc}</p>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-forest-100">
                <span className="block h-full rounded-full" style={{ width: `${c.weight}%`, background: c.color }} />
              </div>
            </div>
          ))}
        </div>
      </Panel>

      {/* Summary tiles */}
      <div className="grid grid-cols-3 gap-4">
        <div className="kpi-card flex items-center gap-3 p-4">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-red-100 text-red-600"><AlertTriangle className="h-5 w-5" /></span>
          <div><p className="text-2xl font-extrabold text-forest-900">{highCount}</p><p className="text-xs text-forest-500">High gap zones</p></div>
        </div>
        <div className="kpi-card flex items-center gap-3 p-4">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-amber-100 text-amber-600"><Gauge className="h-5 w-5" /></span>
          <div><p className="text-2xl font-extrabold text-forest-900">{modCount}</p><p className="text-xs text-forest-500">Moderate gap zones</p></div>
        </div>
        <div className="kpi-card flex items-center gap-3 p-4">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-100 text-emerald-600"><CheckCircle2 className="h-5 w-5" /></span>
          <div><p className="text-2xl font-extrabold text-forest-900">{lowCount}</p><p className="text-xs text-forest-500">Low gap zones</p></div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Zone ranking */}
        <Panel className="lg:col-span-2" title="Zone Gap Rankings" subtitle="Sorted by GAI (highest gap first)">
          <ResponsiveContainer width="100%" height={360}>
            <BarChart data={ranked} layout="vertical" margin={{ top: 4, right: 16, left: 10, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#dcf0e3" horizontal={false} />
              <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 11, fill: '#1a5e3f' }} axisLine={false} tickLine={false} />
              <YAxis type="category" dataKey="shortName" tick={{ fontSize: 11, fill: '#1a5e3f' }} axisLine={false} tickLine={false} width={92} />
              <Tooltip contentStyle={tooltipStyle} />
              <Bar dataKey="gai" radius={[0, 6, 6, 0]} barSize={20} onClick={(d) => setSelected(d as unknown as Zone)}>
                {ranked.map((z) => <Cell key={z.id} fill={gaiColor(z.gai)} cursor="pointer" />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </Panel>

        {/* Selected zone radial */}
        <Panel title="Selected Zone Detail" subtitle={selected.name}>
          <div className="relative mx-auto" style={{ height: 200 }}>
            <ResponsiveContainer width="100%" height={200}>
              <RadialBarChart innerRadius="70%" outerRadius="100%" data={radialData} startAngle={90} endAngle={-270}>
                <PolarAngleAxis type="number" domain={[0, 100]} tick={false} />
                <RadialBar background={{ fill: '#dcf0e3' }} dataKey="value" cornerRadius={12} fill={gaiColor(selected.gai)} />
              </RadialBarChart>
            </ResponsiveContainer>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-4xl font-extrabold" style={{ color: gaiColor(selected.gai) }}>{selected.gai}</span>
              <span className="text-xs font-semibold text-forest-500">/ 100 — {gaiLabel(selected.gai)}</span>
            </div>
          </div>
          <div className="mt-3 space-y-2">
            {COMPONENTS.map((c) => (
              <div key={c.key}>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-forest-700">{c.label}</span>
                  <span className="font-bold text-forest-800">{selected.gaiComponents[c.key]} <span className="font-normal text-forest-400">· {c.weight}%</span></span>
                </div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-forest-100">
                  <span className="block h-full rounded-full" style={{ width: `${selected.gaiComponents[c.key]}%`, background: c.color }} />
                </div>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      {/* Component-wise breakdown table */}
      <Panel title="Component-wise GAI Breakdown" subtitle="Per-zone scores across all four weighted components">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-forest-100 text-left text-[11px] uppercase tracking-wide text-forest-500">
                <th className="py-2 pr-4">Zone</th>
                <th className="py-2 pr-4">Energy Deficit (35%)</th>
                <th className="py-2 pr-4">EV/Charger (25%)</th>
                <th className="py-2 pr-4">Road Traffic (25%)</th>
                <th className="py-2 pr-4">Grid (15%)</th>
                <th className="py-2 pr-4">GAI</th>
              </tr>
            </thead>
            <tbody>
              {ranked.map((z) => (
                <tr key={z.id} className="border-b border-forest-50 text-forest-700 transition hover:bg-forest-50/50">
                  <td className="py-2.5 pr-4 font-semibold text-forest-800">{z.name}</td>
                  {COMPONENTS.map((c) => (
                    <td key={c.key} className="py-2.5 pr-4">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2 w-12 overflow-hidden rounded-full bg-forest-100">
                          <span className="block h-full rounded-full" style={{ width: `${z.gaiComponents[c.key]}%`, background: gaiColor(z.gaiComponents[c.key]) }} />
                        </span>
                        <span className="text-xs font-semibold">{z.gaiComponents[c.key]}</span>
                      </span>
                    </td>
                  ))}
                  <td className="py-2.5 pr-4">
                    <span className="rounded-full px-2.5 py-0.5 text-xs font-extrabold text-white" style={{ background: gaiColor(z.gai) }}>{z.gai}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
