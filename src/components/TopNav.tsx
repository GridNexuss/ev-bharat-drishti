import { Menu, Search, Bell, ChevronDown, Car, Bike, Bus, Truck, Zap } from 'lucide-react';
import { useState } from 'react';

type Props = {
  onToggleSidebar: () => void;
  onOpenMobile: () => void;
  vehicleFilter: string;
  onVehicleFilter: (v: string) => void;
  search: string;
  onSearch: (v: string) => void;
};

const VEHICLE_OPTIONS = [
  { value: 'All', label: 'All Vehicles', icon: Car },
  { value: 'E-2W', label: 'E-2W (2-Wheeler)', icon: Bike },
  { value: 'E-3W', label: 'E-3W (3-Wheeler)', icon: Truck },
  { value: 'E-4W', label: 'E-4W (4-Wheeler)', icon: Car },
  { value: 'E-Bus', label: 'E-Bus', icon: Bus },
];

export default function TopNav({ onOpenMobile, vehicleFilter, onVehicleFilter, search, onSearch }: Props) {
  const [regionOpen, setRegionOpen] = useState(false);
  const [vehicleOpen, setVehicleOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);

  const currentVehicle = VEHICLE_OPTIONS.find((o) => o.value === vehicleFilter) ?? VEHICLE_OPTIONS[0];

  return (
    <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-forest-100 bg-white/85 px-4 backdrop-blur-xl md:px-6">
      <button
        className="rounded-lg p-2 text-forest-600 hover:bg-forest-50 lg:hidden"
        onClick={onOpenMobile}
        aria-label="Open menu"
      >
        <Menu className="h-5 w-5" />
      </button>

      {/* Region selector */}
      <div className="relative">
        <button
          onClick={() => setRegionOpen((v) => !v)}
          className="flex items-center gap-2 rounded-xl border border-forest-200 bg-white px-3 py-2 text-sm font-semibold text-forest-800 transition hover:border-emerald-400 hover:shadow-card"
        >
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-gradient-to-br from-emerald-500 to-forest-600 text-white">
            <Zap className="h-4 w-4" fill="white" />
          </span>
          <span className="hidden flex-col items-start leading-tight sm:flex">
            <span className="text-[10px] font-medium text-forest-500">Region</span>
            <span>Pune District</span>
          </span>
          <ChevronDown className="h-4 w-4 text-forest-400" />
        </button>
        {regionOpen && (
          <div className="absolute left-0 top-full mt-2 w-60 rounded-xl border border-forest-100 bg-white p-2 shadow-glow">
            <p className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-forest-400">Maharashtra</p>
            <button className="flex w-full items-center justify-between rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700">
              Pune District <span className="text-[10px] font-medium text-emerald-500">Active</span>
            </button>
            <button className="mt-1 flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium text-forest-600 hover:bg-forest-50" disabled>
              Mumbai (coming soon)
            </button>
            <button className="mt-1 flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium text-forest-600 hover:bg-forest-50" disabled>
              Nagpur (coming soon)
            </button>
          </div>
        )}
      </div>

      {/* Search */}
      <div className="relative ml-1 hidden flex-1 max-w-md md:block">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-forest-400" />
        <input
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          placeholder="Search zones, stations, recommendations…"
          className="w-full rounded-xl border border-forest-200 bg-forest-50/40 py-2 pl-10 pr-4 text-sm text-forest-800 placeholder:text-forest-400 transition focus:border-emerald-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-200"
        />
      </div>

      <div className="ml-auto flex items-center gap-2">
        {/* Vehicle category filter */}
        <div className="relative">
          <button
            onClick={() => setVehicleOpen((v) => !v)}
            className="flex items-center gap-2 rounded-xl border border-forest-200 bg-white px-3 py-2 text-sm font-semibold text-forest-700 transition hover:border-emerald-400"
          >
            <currentVehicle.icon className="h-4 w-4 text-emerald-600" />
            <span className="hidden sm:inline">{currentVehicle.label}</span>
            <ChevronDown className="h-4 w-4 text-forest-400" />
          </button>
          {vehicleOpen && (
            <div className="absolute right-0 top-full mt-2 w-56 rounded-xl border border-forest-100 bg-white p-2 shadow-glow">
              {VEHICLE_OPTIONS.map((o) => (
                <button
                  key={o.value}
                  onClick={() => {
                    onVehicleFilter(o.value);
                    setVehicleOpen(false);
                  }}
                  className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition ${
                    vehicleFilter === o.value ? 'bg-emerald-50 text-emerald-700' : 'text-forest-600 hover:bg-forest-50'
                  }`}
                >
                  <o.icon className="h-4 w-4" />
                  {o.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Notifications */}
        <div className="relative">
          <button
            onClick={() => setNotifOpen((v) => !v)}
            className="relative grid h-10 w-10 place-items-center rounded-xl border border-forest-200 bg-white text-forest-600 transition hover:border-emerald-400 hover:text-emerald-600"
            aria-label="Notifications"
          >
            <Bell className="h-5 w-5" />
            <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-white" />
          </button>
          {notifOpen && (
            <div className="absolute right-0 top-full mt-2 w-80 rounded-xl border border-forest-100 bg-white p-3 shadow-glow">
              <p className="px-1 pb-2 text-sm font-bold text-forest-900">Notifications</p>
              {[
                { t: 'Hinjawadi gap score increased', s: 'GAI rose to 74 — demand outpacing supply', c: 'bg-red-500' },
                { t: '3 new stations verified', s: 'Last verified Oct 2026 across PMC Core', c: 'bg-emerald-500' },
                { t: 'New recommendation available', s: 'Chakan MIDC Gate 6 flagged as high priority', c: 'bg-amber-500' },
              ].map((n, i) => (
                <div key={i} className="flex gap-3 rounded-lg px-2 py-2 hover:bg-forest-50">
                  <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.c}`} />
                  <div>
                    <p className="text-sm font-semibold text-forest-800">{n.t}</p>
                    <p className="text-xs text-forest-500">{n.s}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Profile */}
        <button className="flex items-center gap-2 rounded-xl border border-forest-200 bg-white py-1.5 pl-1.5 pr-3 transition hover:border-emerald-400">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-gradient-to-br from-emerald-500 to-forest-700 text-sm font-bold text-white">
            RD
          </span>
          <span className="hidden flex-col items-start leading-tight sm:flex">
            <span className="text-sm font-semibold text-forest-800">R. Deshpande</span>
            <span className="text-[10px] text-forest-500">Urban Planner</span>
          </span>
        </button>
      </div>
    </header>
  );
}
