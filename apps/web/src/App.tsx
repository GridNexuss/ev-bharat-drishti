import React, { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  ChevronDown,
  Database,
  FileText,
  LayoutGrid,
  Lightbulb,
  Map as MapIcon,
  Menu,
  Search,
  ShieldAlert,
  X,
  Zap,
} from 'lucide-react';
import { TabId, VehicleCategory } from './data/puneData';
import { MapsView } from './components/MapsView';
import { OverviewView } from './components/OverviewView';
import { DemandView } from './components/DemandView';
import { GaiView } from './components/GaiView';
import { SitesView } from './components/SitesView';
import { DataView } from './components/DataView';
import { ReportsView } from './components/ReportsView';
import { useBackendData } from './hooks/useBackendData';

const NAV_TABS: {
  id: TabId;
  label: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  { id: 'maps', label: 'Maps', icon: MapIcon },
  { id: 'overview', label: 'Overview', icon: LayoutGrid },
  { id: 'demand', label: 'Demand', icon: BarChart3 },
  { id: 'gai', label: 'GAI', icon: ShieldAlert },
  { id: 'sites', label: 'Sites', icon: Lightbulb },
  { id: 'data', label: 'Data', icon: Database },
  { id: 'reports', label: 'Reports', icon: FileText },
];

export function App() {
  // First thing seen on open MUST be Maps
  const [activeTab, setActiveTab] = useState<TabId>('maps');
  const [navOpen, setNavOpen] = useState<boolean>(false);
  // Default to built-in Pune dataset so the interface displays complete data immediately
  const [demoMode, setDemoMode] = useState<boolean>(true);
  const [selectedVehicle, setSelectedVehicle] = useState<VehicleCategory>('All');
  const [selectedZoneId, setSelectedZoneId] = useState<string>('hinjawadi');
  const [focusSiteId, setFocusSiteId] = useState<string | null>(null);
  const [globalSearch, setGlobalSearch] = useState('');

  const [regionOpen, setRegionOpen] = useState(false);
  const [vehicleOpen, setVehicleOpen] = useState(false);

  const [gaiWeights, setGaiWeights] = useState({
    deficit: 35,
    ratio: 25,
    traffic: 25,
    grid: 15,
  });

  const backendData = useBackendData({ demoMode });
  const headerRef = useRef<HTMLDivElement | null>(null);

  const handleToggleDemoMode = (enabled: boolean) => {
    setDemoMode(enabled);
    if (enabled) {
      setSelectedZoneId('hinjawadi');
    } else {
      const firstCanonicalCode =
        backendData.zones?.features[0]?.properties.zone_code ?? 'PNQ-PAZ-01';
      setSelectedZoneId(firstCanonicalCode);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setNavOpen(false);
        setRegionOpen(false);
        setVehicleOpen(false);
      }
    };
    const onClickOutside = (e: MouseEvent) => {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) {
        setRegionOpen(false);
        setVehicleOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClickOutside);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClickOutside);
    };
  }, []);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (globalSearch.trim()) {
      setActiveTab('data');
    }
  };

  const handleSelectZoneAndMap = (zoneId: string) => {
    setSelectedZoneId(zoneId);
    setActiveTab('maps');
  };

  const handleSelectZoneAndGai = (zoneId: string) => {
    setSelectedZoneId(zoneId);
    setActiveTab('gai');
  };

  const handleLocateSiteOnMap = (siteId: string) => {
    setFocusSiteId(siteId);
    setActiveTab('maps');
  };

  const handleSelectTab = (tabId: TabId) => {
    setActiveTab(tabId);
    setNavOpen(false);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-[#0b1f44] flex flex-col print-shell">
      {/* Slide-over Navigation Drawer triggered by the three-line menu icon */}
      {navOpen && (
        <div className="no-print fixed inset-0 z-50 flex" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <div
            className="fixed inset-0 bg-[#0a1d42]/45 backdrop-blur-[1px]"
            onClick={() => setNavOpen(false)}
          />
          <aside className="relative z-10 h-full w-64 max-w-[82vw] border-r border-[#173466] bg-[#0a1d42] flex flex-col p-4 shadow-2xl overflow-y-auto">
            <div className="flex items-center justify-between gap-2 pb-4 mb-3 border-b border-white/10">
              <button
                type="button"
                onClick={() => handleSelectTab('maps')}
                className="flex items-center gap-2.5 text-left"
              >
                <div className="h-8 w-8 rounded-lg bg-gradient-to-br from-emerald-500 to-green-600 flex items-center justify-center shrink-0">
                  <Zap className="h-4 w-4 text-white" />
                </div>
                <span className="font-nav text-[15px] font-extrabold tracking-tight text-white">
                  EV-Bharat Drishti
                </span>
              </button>
              <button
                type="button"
                onClick={() => setNavOpen(false)}
                aria-label="Close navigation menu"
                className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <nav className="space-y-1.5" aria-label="Primary Navigation">
              {NAV_TABS.map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => handleSelectTab(tab.id)}
                    className={`group w-full flex items-center gap-3.5 rounded-xl px-3.5 py-3 text-left transition-all ${
                      active
                        ? 'bg-gradient-to-r from-emerald-600 to-green-600 text-white shadow-lg shadow-emerald-950/35 ring-1 ring-white/15'
                        : 'text-slate-100 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <Icon
                      className={`h-[18px] w-[18px] shrink-0 transition-transform group-hover:scale-105 ${
                        active ? 'text-white' : 'text-emerald-400'
                      }`}
                    />
                    <span
                      className={`font-nav text-[15px] leading-snug tracking-[0.015em] flex-1 ${
                        active ? 'font-bold text-white' : 'font-semibold text-slate-100 group-hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </span>
                    {active && <span className="w-2 h-2 rounded-full bg-white shadow-sm shrink-0" />}
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col print-content-shell">
        {/* Clean White Sticky Utility Header */}
        <header
          ref={headerRef}
          className="no-print sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-md px-4 sm:px-6 py-2.5 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            {/* Left: Three-Line Menu Icon + Brand + Region */}
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setNavOpen((v) => !v)}
                aria-label="Toggle navigation tabs"
                aria-expanded={navOpen}
                className="inline-flex items-center justify-center h-9 w-9 rounded-xl border border-slate-200 bg-slate-50 text-[#0b1f44] hover:border-emerald-500/60 hover:bg-emerald-50 hover:text-emerald-700 transition"
              >
                <Menu className="h-5 w-5" />
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('maps')}
                className="flex items-center gap-2 text-left pr-1"
              >
                <div className="h-8 w-8 rounded-lg bg-gradient-to-br from-emerald-500 to-green-600 flex items-center justify-center shrink-0">
                  <Zap className="h-4 w-4 text-white" />
                </div>
                <span className="font-nav text-[15px] font-extrabold tracking-tight text-[#0b1f44] hidden sm:inline">
                  EV-Bharat Drishti
                </span>
              </button>

              {/* Region Selector */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setRegionOpen((v) => !v);
                    setVehicleOpen(false);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-[#0b1f44] hover:border-emerald-500/60 hover:bg-white transition"
                >
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                  <span>Pune District</span>
                  <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
                </button>

                {regionOpen && (
                  <div className="absolute left-0 mt-2 w-52 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl z-50 text-xs">
                    <div className="px-2.5 py-2 rounded-lg bg-emerald-50 text-[#0b1f44] font-semibold flex items-center justify-between">
                      <span>Pune District</span>
                      <span className="text-[10px] text-emerald-700 font-bold">Active</span>
                    </div>
                    <div className="px-2.5 py-2 text-slate-500 flex items-center justify-between">
                      <span>Mumbai MMR</span>
                      <span className="text-[10px]">Planned</span>
                    </div>
                    <div className="px-2.5 py-2 text-slate-500 flex items-center justify-between">
                      <span>Nagpur Metro</span>
                      <span className="text-[10px]">Planned</span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Global Search */}
            <form onSubmit={handleSearchSubmit} className="flex-1 max-w-md min-w-[160px]">
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={globalSearch}
                  onChange={(e) => setGlobalSearch(e.target.value)}
                  placeholder="Search stations or operators…"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-8 pr-3 py-1.5 text-xs text-[#0b1f44] placeholder-slate-400 focus:outline-none focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15"
                />
              </div>
            </form>

            {/* Right Control: Vehicle Filter */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setVehicleOpen((v) => !v);
                  setRegionOpen(false);
                }}
                className="inline-flex items-center gap-2 rounded-xl border border-[#0f2d63]/20 bg-[#0f2d63]/5 px-3 py-1.5 text-xs font-semibold text-[#0f2d63] hover:border-[#0f2d63]/40 hover:bg-[#0f2d63]/10 transition"
              >
                <span>{selectedVehicle === 'All' ? 'All Vehicles' : selectedVehicle}</span>
                <ChevronDown className="h-3.5 w-3.5 text-[#0f2d63]/70" />
              </button>

              {vehicleOpen && (
                <div className="absolute right-0 mt-2 w-48 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl z-50 text-xs">
                  {(
                    [
                      { id: 'All', label: 'All Vehicles' },
                      { id: 'E-2W', label: 'E-2W (2-Wheeler)' },
                      { id: 'E-3W', label: 'E-3W (3-Wheeler)' },
                      { id: 'E-4W', label: 'E-4W (4-Wheeler)' },
                      { id: 'E-Bus', label: 'E-Bus (PMPML)' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setSelectedVehicle(opt.id);
                        setVehicleOpen(false);
                      }}
                      className={`w-full text-left px-3 py-2 rounded-lg transition ${
                        selectedVehicle === opt.id
                          ? 'bg-emerald-600 text-white font-bold'
                          : 'text-[#0b1f44] hover:bg-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main Workspace */}
        <main className="flex-1 p-3 sm:p-5 max-w-[1440px] w-full mx-auto space-y-4 print-main">
          {activeTab === 'maps' && (
            <MapsView
              selectedVehicle={selectedVehicle}
              selectedZoneId={selectedZoneId}
              onSelectZone={setSelectedZoneId}
              onNavigateTab={setActiveTab}
              focusSiteId={focusSiteId}
              onClearFocusSite={() => setFocusSiteId(null)}
              weights={gaiWeights}
              backendData={backendData}
              activeOptimisation={backendData.activeOptimisation}
              demoMode={demoMode}
              onToggleDemoMode={handleToggleDemoMode}
            />
          )}

          {activeTab === 'overview' && (
            <OverviewView
              selectedVehicle={selectedVehicle}
              onNavigateTab={setActiveTab}
              onSelectZoneAndMap={handleSelectZoneAndMap}
              onSelectZoneAndGai={handleSelectZoneAndGai}
              weights={gaiWeights}
              backendData={backendData}
              demoMode={demoMode}
              onToggleDemoMode={handleToggleDemoMode}
            />
          )}

          {activeTab === 'demand' && (
            <DemandView
              selectedVehicle={selectedVehicle}
              onSelectVehicle={setSelectedVehicle}
              backendData={backendData}
              demoMode={demoMode}
              onToggleDemoMode={handleToggleDemoMode}
            />
          )}

          {activeTab === 'gai' && (
            <GaiView
              selectedZoneId={selectedZoneId}
              onSelectZone={setSelectedZoneId}
              onOpenOnMap={handleSelectZoneAndMap}
              weights={gaiWeights}
              onChangeWeights={setGaiWeights}
              backendData={backendData}
              demoMode={demoMode}
              onToggleDemoMode={handleToggleDemoMode}
            />
          )}

          {activeTab === 'sites' && (
            <SitesView
              selectedVehicle={selectedVehicle}
              onLocateSiteOnMap={handleLocateSiteOnMap}
              backendData={backendData}
              demoMode={demoMode}
              onToggleDemoMode={handleToggleDemoMode}
            />
          )}

          {activeTab === 'data' && (
            <DataView
              globalSearch={globalSearch}
              onChangeGlobalSearch={setGlobalSearch}
              backendData={backendData}
              demoMode={demoMode}
              onToggleDemoMode={handleToggleDemoMode}
            />
          )}

          {activeTab === 'reports' && (
            <ReportsView
              weights={gaiWeights}
              backendData={backendData}
              demoMode={demoMode}
              onToggleDemoMode={handleToggleDemoMode}
            />
          )}
        </main>

        {/* Footer */}
        <footer className="no-print border-t border-slate-200 bg-white px-6 py-3 text-center text-[11px] text-slate-500">
          <span className="font-semibold text-[#0b1f44]">EV-Bharat Drishti</span> · Pune District
        </footer>
      </div>
    </div>
  );
}

export default App;
