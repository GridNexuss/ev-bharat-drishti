import type { LucideIcon } from 'lucide-react';
import { ArrowUpRight, ArrowDownRight } from 'lucide-react';

type Props = {
  label: string;
  value: string | number;
  unit?: string;
  icon: LucideIcon;
  trend?: { value: number; up: boolean };
  accent?: 'emerald' | 'mint' | 'forest' | 'amber' | 'red';
  sublabel?: string;
};

const ACCENTS: Record<string, { bg: string; ring: string; text: string }> = {
  emerald: { bg: 'from-emerald-500 to-emerald-600', ring: 'ring-emerald-200', text: 'text-emerald-600' },
  mint: { bg: 'from-mint-400 to-mint-600', ring: 'ring-mint-200', text: 'text-mint-600' },
  forest: { bg: 'from-forest-500 to-forest-700', ring: 'ring-forest-200', text: 'text-forest-600' },
  amber: { bg: 'from-amber-400 to-amber-600', ring: 'ring-amber-200', text: 'text-amber-600' },
  red: { bg: 'from-red-400 to-red-600', ring: 'ring-red-200', text: 'text-red-600' },
};

export default function KpiCard({ label, value, unit, icon: Icon, trend, accent = 'emerald', sublabel }: Props) {
  const a = ACCENTS[accent];
  return (
    <div className="kpi-card p-5">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-[12px] font-semibold uppercase tracking-wide text-forest-500">{label}</p>
          <p className="mt-2 text-3xl font-extrabold tracking-tight text-forest-900">
            {value}
            {unit && <span className="ml-1 text-base font-semibold text-forest-400">{unit}</span>}
          </p>
          {sublabel && <p className="mt-1 text-xs text-forest-400">{sublabel}</p>}
        </div>
        <div className={`grid h-12 w-12 place-items-center rounded-xl bg-gradient-to-br ${a.bg} text-white shadow-card ring-4 ${a.ring}/40`}>
          <Icon className="h-6 w-6" />
        </div>
      </div>
      {trend && (
        <div className="mt-4 flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold ${
              trend.up ? 'bg-emerald-50 text-emerald-600' : 'bg-red-50 text-red-500'
            }`}
          >
            {trend.up ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
            {trend.value}%
          </span>
          <span className="text-xs text-forest-400">vs last month</span>
        </div>
      )}
    </div>
  );
}
