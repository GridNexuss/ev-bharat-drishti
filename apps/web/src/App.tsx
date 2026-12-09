import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  ChevronDown,
  Database,
  FileText,
  LayoutGrid,
  Lightbulb,
  Map as MapIcon,
  RefreshCw,
  Search,
  ShieldAlert,
  Wifi,
  WifiOff,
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
import { DataInfoTooltip } from './components/DataInfoTooltip';
import { useBackendData } from './hooks/useBackendData';
import { API_BASE_URL } from './services/api';

const NAV_TABS: {
  id: TabId;
  label: string;
  sub: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  { id: 'maps', label: 'Maps', sub: 'Live Pune GIS', icon: MapIcon },
  { id: 'overview', label: 'Overview', sub: 'Images & KPIs', icon: LayoutGrid },
  { id: 'demand', label: 'Demand', sub: 'Fleet & kWh', icon: BarChart3 },
  { id: 'gai', label: 'GAI', sub: 'Gap Index', icon: ShieldAlert },
  { id: 'sites', label: 'Sites', sub: 'MCLP Hubs', icon: Lightbulb },
  { id: 'data', label: 'Data', sub: 'Station list', icon: Database },
  { id: 'reports', label: 'Reports', sub: 'PDF & CSV', icon: FileText },
];

export function App() {
  // First thing seen on open MUST be Maps
  const [activeTab, setActiveTab] = useState<TabId>('maps');
  const [selectedVehicle, setSelectedVehicle] = useState<VehicleCategory>('All');
  // Canonical backend zone code for Hinjewadi IT Corridor is PNQ-PAZ-01 (see utils/zoneMapping.ts)
  const [selectedZoneId, setSelectedZoneId] = useState<string>('hinjawadi');
  const [focusSiteId, setFocusSiteId] = useState<string | null>(null);
  const [globalSearch, setGlobalSearch] = useState('');

  const [regionOpen, setRegionOpen] = useState(false);
  const [vehicleOpen, setVehicleOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);

  const [gaiWeights, setGaiWeights] = useState({
    deficit: 35,
    ratio: 25,
    traffic: 25,
    grid: 15,
  });

  const backendData = useBackendData();
  const headerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setRegionOpen(false);
        setVehicleOpen(false);
        setNotifOpen(false);
      }
    };
    const onClickOutside = (e: MouseEvent) => {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) {
        setRegionOpen(false);
        setVehicleOpen(false);
        setNotifOpen(false);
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

  const liveZoneCount = backendData.zones?.pagination?.total ?? backendData.zones?.features.length ?? null;
  const liveStationCount = backendData.stations ? backendData.stationSummary.total : null;

  return (
    <div className="min-h-screen bg-slate-50 text-[#0b1f44] flex">
      {/* Permanent Left Navy Vertical Sidebar */}
      <aside className="no-print sticky top-0 left-0 z-40 h-screen w-48 sm:w-56 shrink-0 border-r border-[#173466] bg-[#0a1d42] flex flex-col justify-between p-3.5 sm:p-4 overflow-y-auto">
        <div className="space-y-5">
          {/* Brand Logo */}
          <button
            onClick={() => setActiveTab('maps')}
            className="flex items-center gap-2.5 text-left px-1"
          >
            <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-emerald-500 to-green-600 flex items-center justify-center shadow-lg shadow-emerald-950/30 shrink-0">
              <Zap className="h-5 w-5 text-white" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-extrabold tracking-tight text-white truncate">
                EV-Bharat Drishti
              </div>
              <div className="text-[10px] font-medium text-emerald-300 truncate">
                Pune Infra Intelligence
              </div>
            </div>
          </button>

          {/* Permanent Vertical Navigation Tabs */}
          <nav className="space-y-1.5" aria-label="Primary Navigation">
            {NAV_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-left transition-all ${
                    active
                      ? 'bg-gradient-to-r from-emerald-600 to-green-600 text-white shadow-md shadow-emerald-950/30'
                      : 'text-slate-200 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${active ? 'text-white' : 'text-emerald-400'}`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold tracking-wide">{tab.label}</div>
                    <div
                      className={`text-[10px] truncate ${
                        active ? 'text-emerald-100' : 'text-slate-300/80'
                      }`}
                    >
                      {tab.sub}
                    </div>
                  </div>
                  {active && <span className="w-1.5 h-1.5 rounded-full bg-white shrink-0" />}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Pilot Region & API Status Badge */}
        <div className="rounded-xl border border-white/15 bg-[#0f2857] p-3 text-xs space-y-1.5 mt-4">
          <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">
            Pilot Region
          </div>
          <div className="font-bold text-white">Pune District, Maharashtra</div>
          <div className="text-[10px] text-slate-300">
            {liveZoneCount !== null && liveStationCount !== null
              ? `${liveZoneCount} Live Zones · ${liveStationCount} DB Stations`
              : backendData.isApiReachable
              ? `${liveZoneCount !== null ? `${liveZoneCount} Live Zones` : 'Zones Unavailable'} · ${
                  liveStationCount !== null ? `${liveStationCount} DB Stations` : 'Stations Unavailable'
                }`
              : '10 Pilot Zones · Techfest IIT Bombay'}
          </div>
          <div className="pt-1 border-t border-white/10 flex items-center justify-between text-[10px]">
            <span
              className={`inline-flex items-center gap-1 font-semibold ${
                backendData.loading
                  ? 'text-sky-300'
                  : backendData.isDbConnected
                  ? 'text-emerald-300'
                  : backendData.isApiReachable
                  ? 'text-amber-300'
                  : 'text-rose-300'
              }`}
            >
              {backendData.isApiReachable ? (
                <Wifi className="h-3 w-3" />
              ) : (
                <WifiOff className="h-3 w-3" />
              )}
              {backendData.loading
                ? 'Connecting...'
                : backendData.isDbConnected
                ? 'FastAPI + PostGIS'
                : backendData.isApiReachable
                ? 'API Up · DB 503'
                : 'API Offline'}
            </span>
            <button
              type="button"
              onClick={backendData.refresh}
              disabled={backendData.loading}
              title={`Refresh from ${API_BASE_URL}`}
              className="text-slate-300 hover:text-white disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${backendData.loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean White Sticky Utility Header */}
        <header
          ref={headerRef}
          className="no-print sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-md px-4 sm:px-6 py-2.5 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            {/* Region Selector */}
            <div className="relative">
              <button
                onClick={() => {
                  setRegionOpen((v) => !v);
                  setVehicleOpen(false);
                  setNotifOpen(false);
                }}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-[#0b1f44] hover:border-emerald-500/60 hover:bg-white transition"
              >
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                <span>Pune District</span>
                <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
              </button>

              {regionOpen && (
                <div className="absolute left-0 mt-2 w-56 rounded-xl border border-slate-200 bg-white p-2 shadow-xl z-50 text-xs">
                  <div className="px-2.5 py-2 rounded-lg bg-emerald-50 text-[#0b1f44] font-semibold flex items-center justify-between">
                    <span>Pune District (Pilot)</span>
                    <span className="text-[10px] text-emerald-700 font-bold">Active</span>
                  </div>
                  <div className="px-2.5 py-2 text-slate-500 flex items-center justify-between">
                    <span>Mumbai MMR</span>
                    <span className="text-[10px]">Roadmap</span>
                  </div>
                  <div className="px-2.5 py-2 text-slate-500 flex items-center justify-between">
                    <span>Nagpur Metro</span>
                    <span className="text-[10px]">Roadmap</span>
                  </div>
                </div>
              )}
            </div>

            {/* Global Search */}
            <form onSubmit={handleSearchSubmit} className="flex-1 max-w-md min-w-[160px]">
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={globalSearch}
                  onChange={(e) => setGlobalSearch(e.target.value)}
                  placeholder="Search stations, operators, sources…"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-8 pr-3 py-1.5 text-xs text-[#0b1f44] placeholder-slate-400 focus:outline-none focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15"
                />
              </div>
            </form>

            {/* Right Controls: Vehicle Filter, Alerts, Planner Badge */}
            <div className="flex items-center gap-2">
              <div className="relative">
                <button
                  onClick={() => {
                    setVehicleOpen((v) => !v);
                    setRegionOpen(false);
                    setNotifOpen(false);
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

              {/* Notifications */}
              <div className="relative">
                <button
                  onClick={() => {
                    setNotifOpen((v) => !v);
                    setRegionOpen(false);
                    setVehicleOpen(false);
                  }}
                  aria-label="Notifications"
                  className="relative rounded-xl border border-slate-200 bg-white p-1.5 text-[#0b1f44] hover:bg-slate-50 transition"
                >
                  <Bell className="h-4 w-4" />
                  <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-rose-500" />
                </button>

                {notifOpen && (
                  <div className="absolute right-0 mt-2 w-72 rounded-xl border border-slate-200 bg-white p-3 shadow-xl z-50 space-y-2 text-xs">
                    <div className="font-bold text-[#0b1f44] pb-1 border-b border-slate-100">
                      System &amp; Planning Notices
                    </div>
                    <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-2 text-emerald-900">
                      <b>Backend API:</b>{' '}
                      {backendData.isDbConnected && backendData.zones !== null && backendData.stations !== null
                        ? `Connected (${backendData.stationSummary.total} stations, ${liveZoneCount ?? 0} zones).`
                        : backendData.isApiReachable
                        ? 'FastAPI reachable with partial endpoint availability; failed endpoints are shown as unavailable.'
                        : `Offline at ${API_BASE_URL}; showing local pilot fixtures.`}
                    </div>
                    <div className="rounded-lg bg-amber-50 border border-amber-200 p-2 text-amber-900">
                      <b>Analytics Engine:</b> Demand, supply, and GAI views use illustrative pilot figures until analytics endpoints are integrated.
                    </div>
                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-2 text-slate-700">
                      <b>Provenance:</b> Real OSM records (`is_synthetic=false`), unverified attributes, and synthetic samples (`is_synthetic=true`) are labelled separately.
                    </div>
                  </div>
                )}
              </div>

              <div className="hidden md:flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1">
                <span className="h-7 w-7 rounded-lg bg-[#0a1d42] text-white font-bold text-xs flex items-center justify-center">
                  RD
                </span>
                <div className="leading-tight pr-1">
                  <div className="text-xs font-bold text-[#0b1f44]">R. Deshpande</div>
                  <div className="text-[10px] text-slate-500">Urban Planner</div>
                </div>
              </div>
            </div>
          </div>
        </header>

        {/* Main Workspace */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto space-y-4">
          {/* Provenance & Live API Status Bar */}
          <div className="no-print rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-950">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="h-4 w-4 text-emerald-700 shrink-0" />
              <span>
                {backendData.isDbConnected && backendData.zones !== null && backendData.stations !== null ? (
                  <>
                    <b>Live FastAPI + PostGIS connected</b> ({backendData.stationSummary.osmCount} OSM actual +{' '}
                    {backendData.stationSummary.syntheticCount} synthetic station records,{' '}
                    {liveZoneCount ?? 0} canonical planning zones · Active scenario: ₹{backendData.scenario.budgetLakh} L /{' '}
                    {backendData.scenario.maxTravelMinutes}m / {backendData.scenario.avgSpeedKmph} km/h).
                  </>
                ) : backendData.isApiReachable ? (
                  <>
                    <b>FastAPI reachable ({API_BASE_URL})</b> — partial endpoint availability; unavailable datasets are shown as unavailable rather than substituted with pilot demo fixtures.
                  </>
                ) : (
                  <>
                    <b>FastAPI offline ({API_BASE_URL})</b> — displaying clearly labelled local illustrative pilot fixtures until the backend is started.
                  </>
                )}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={backendData.refresh}
                disabled={backendData.loading}
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 transition"
              >
                <RefreshCw className={`h-3 w-3 ${backendData.loading ? 'animate-spin' : ''}`} />
                {backendData.loading ? 'Syncing…' : 'Sync API'}
              </button>
              <DataInfoTooltip compact align="right" />
            </div>
          </div>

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
            />
          )}

          {activeTab === 'demand' && (
            <DemandView
              selectedVehicle={selectedVehicle}
              onSelectVehicle={setSelectedVehicle}
            />
          )}

          {activeTab === 'gai' && (
            <GaiView
              selectedZoneId={selectedZoneId}
              onSelectZone={setSelectedZoneId}
              onOpenOnMap={handleSelectZoneAndMap}
              weights={gaiWeights}
              onChangeWeights={setGaiWeights}
            />
          )}

          {activeTab === 'sites' && (
            <SitesView
              selectedVehicle={selectedVehicle}
              onLocateSiteOnMap={handleLocateSiteOnMap}
              backendData={backendData}
            />
          )}

          {activeTab === 'data' && (
            <DataView
              globalSearch={globalSearch}
              onChangeGlobalSearch={setGlobalSearch}
              backendData={backendData}
            />
          )}

          {activeTab === 'reports' && (
            <ReportsView weights={gaiWeights} backendData={backendData} />
          )}
        </main>

        {/* Footer */}
        <footer className="no-print border-t border-slate-200 bg-white px-6 py-3.5 text-center text-[11px] text-slate-500">
          <span className="font-semibold text-[#0b1f44]">EV-Bharat Drishti</span> · Pune District Pilot · Challenge 1: EV Infra Map India · Techfest IIT Bombay
        </footer>
      </div>
    </div>
  );
}

export default App;
