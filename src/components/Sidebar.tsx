import { LayoutDashboard, Map, BarChart3, Gauge, Lightbulb, Table2, FileText, Settings, Zap, X } from 'lucide-react';

export type ViewId =
  | 'overview'
  | 'map'
  | 'demand'
  | 'gap'
  | 'recommendations'
  | 'explorer'
  | 'reports'
  | 'settings';

export const NAV_ITEMS: { id: ViewId; label: string; icon: typeof LayoutDashboard; desc: string }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard, desc: 'District KPIs & trends' },
  { id: 'map', label: 'Charging Infrastructure Map', icon: Map, desc: 'Interactive Pune map' },
  { id: 'demand', label: 'EV Demand Analysis', icon: BarChart3, desc: 'Demand by vehicle category' },
  { id: 'gap', label: 'Charging Gap Assessment', icon: Gauge, desc: 'Gap Assessment Index (GAI)' },
  { id: 'recommendations', label: 'Site Recommendations', icon: Lightbulb, desc: 'Smart site proposals' },
  { id: 'explorer', label: 'Data Explorer', icon: Table2, desc: 'Searchable station data' },
  { id: 'reports', label: 'Reports & Exports', icon: FileText, desc: 'PDF / CSV / GeoJSON' },
  { id: 'settings', label: 'Settings', icon: Settings, desc: 'Preferences & data sources' },
];

type Props = {
  current: ViewId;
  onNavigate: (v: ViewId) => void;
  collapsed: boolean;
  onToggle: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
};

export default function Sidebar({ current, onNavigate, collapsed, mobileOpen, onCloseMobile }: Props) {
  return (
    <>
      {/* Mobile overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-forest-950/40 backdrop-blur-sm lg:hidden"
          onClick={onCloseMobile}
        />
      )}

      <aside
        className={[
          'z-50 flex h-screen flex-col border-r border-forest-100 bg-gradient-to-b from-white via-white to-forest-50/60 transition-all duration-300',
          collapsed ? 'w-20' : 'w-64',
          'fixed lg:static',
          mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0',
        ].join(' ')}
      >
        {/* Brand */}
        <div className="flex items-center gap-3 px-4 py-5 border-b border-forest-100">
          <div className="relative grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-emerald-500 to-forest-700 text-white shadow-glow">
            <Zap className="h-6 w-6" fill="white" />
            <span className="absolute inset-0 rounded-xl ring-2 ring-emerald-300/50" />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <p className="truncate text-[15px] font-extrabold tracking-tight text-forest-900">EV-Bharat Drishti</p>
              <p className="truncate text-[11px] font-medium text-forest-500">Charging Infrastructure Intelligence</p>
            </div>
          )}
          <button
            className="ml-auto rounded-lg p-1.5 text-forest-500 hover:bg-forest-50 lg:hidden"
            onClick={onCloseMobile}
            aria-label="Close menu"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Nav */}
        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = current === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onNavigate(item.id)}
                className={[
                  'group relative flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition-all duration-200',
                  active
                    ? 'bg-gradient-to-r from-emerald-500 to-forest-600 text-white shadow-glow'
                    : 'text-forest-600 hover:bg-forest-50 hover:text-forest-900',
                  collapsed ? 'justify-center' : '',
                ].join(' ')}
                title={collapsed ? item.label : undefined}
              >
                <Icon className={`h-5 w-5 shrink-0 ${active ? 'text-white' : 'text-forest-500 group-hover:text-forest-700'}`} />
                {!collapsed && (
                  <span className="flex flex-col items-start leading-tight">
                    <span>{item.label}</span>
                    <span className={`text-[10px] font-normal ${active ? 'text-emerald-100' : 'text-forest-400'}`}>{item.desc}</span>
                  </span>
                )}
                {active && !collapsed && (
                  <span className="absolute right-3 h-1.5 w-1.5 rounded-full bg-white/90" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Footer badge */}
        {!collapsed && (
          <div className="px-3 pb-5">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
              <p className="text-[11px] font-semibold text-emerald-700">Pilot Region</p>
              <p className="text-sm font-bold text-forest-800">Pune District, Maharashtra</p>
              <p className="mt-1 text-[10px] text-forest-500">Illustrative data — not verified</p>
            </div>
          </div>
        )}
      </aside>
    </>
  );
}
