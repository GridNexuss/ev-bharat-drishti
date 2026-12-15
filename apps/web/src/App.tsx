import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  ChevronDown,
  Database,
  FileText,
  FlaskConical,
  LayoutGrid,
  Lightbulb,
  Map as MapIcon,
  Menu,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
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
import { AnalyticsRunBar } from './components/AnalyticsRunBar';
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
  { id: 'gai', label: 'GAI', sub: 'Weighted GAI', icon: ShieldAlert },
  { id: 'sites', label: 'Sites', sub: 'MCLP Hubs', icon: Lightbulb },
  { id: 'data', label: 'Data', sub: 'Station list', icon: Database },
  { id: 'reports', label: 'Reports', sub: 'PDF & CSV', icon: FileText },
];

export function App() {
  // First thing seen on open MUST be Maps
  const [activeTab, setActiveTab] = useState<TabId>('maps');
  const [navOpen, setNavOpen] = useState(false);
  // Explicit analytical provenance mode: Real-Data Mode is default; Illustrative Demo Mode is opt-in
  const [demoMode, setDemoMode] = useState<boolean>(false);
  const [selectedVehicle, setSelectedVehicle] = useState<VehicleCategory>('All');
  const [selectedZoneId, setSelectedZoneId] = useState<string>('PNQ-PAZ-01');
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

  const backendData = useBackendData({ demoMode });
  const headerRef = useRef<HTMLDivElement | null>(null);
  const displayMode = backendData.displayMode;
  const isSyntheticOrMockActive = !demoMode && displayMode.isSyntheticOrMock;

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

  const liveZoneCount =
    backendData.zones?.pagination?.total ?? backendData.zones?.features.length ?? null;
  const liveStationCount = backendData.stations ? backendData.stationSummary.total : null;
  const { nonSyntheticCount, syntheticCount, total: totalStations } = backendData.stationSummary;

  return (
    <div className="min-h-screen bg-slate-50 text-[#0b1f44] flex print-shell">
      {/* Permanent Left Navy Vertical Sidebar */}
      <aside className="no-print hidden lg:flex sticky top-0 left-0 z-40 h-screen w-48 sm:w-56 shrink-0 border-r border-[#173466] bg-[#0a1d42] flex-col justify-between p-3.5 sm:p-4 overflow-y-auto">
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
              <div className="font-nav text-sm font-extrabold tracking-tight text-white truncate">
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
                    <div className="font-nav text-xs font-bold tracking-wide">{tab.label}</div>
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

        {/* Bottom Pilot Region, Data Mode & API Status Badge */}
        <div className="rounded-xl border border-white/15 bg-[#0f2857] p-3 text-xs space-y-1.5 mt-4">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">
              Pilot Region
            </span>
            <span
              className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold uppercase ${displayMode.sidebarBadgeClass}`}
            >
              {displayMode.shortLabel}
            </span>
          </div>
          <div className="font-bold text-white">Pune District, Maharashtra</div>
          <div className="text-[10px] text-slate-300">
            {demoMode
              ? 'Illustrative Demo · 10 Pilot Zones'
              : liveZoneCount !== null && liveStationCount !== null
              ? `${liveZoneCount} Canonical Zones · ${nonSyntheticCount}+${syntheticCount}=${liveStationCount} Stations`
              : `${liveZoneCount !== null ? `${liveZoneCount} Zones` : 'Zones Unavailable'} · ${
                  liveStationCount !== null ? `${liveStationCount} Stations` : 'Stations Unavailable'
                }`}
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

      {navOpen && (
        <div className="no-print fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <button
            type="button"
            aria-label="Close navigation menu"
            className="fixed inset-0 bg-[#0a1d42]/45 backdrop-blur-[1px]"
            onClick={() => setNavOpen(false)}
          />
          <aside className="relative z-10 h-full w-64 max-w-[82vw] border-r border-[#173466] bg-[#0a1d42] flex flex-col p-4 shadow-2xl overflow-y-auto">
            <div className="flex items-center gap-2.5 pb-4 mb-3 border-b border-white/10">
              <div className="h-8 w-8 rounded-lg bg-gradient-to-br from-emerald-500 to-green-600 flex items-center justify-center shrink-0">
                <Zap className="h-4 w-4 text-white" />
              </div>
              <span className="font-nav text-[15px] font-extrabold tracking-tight text-white">EV-Bharat Drishti</span>
            </div>
            <nav className="space-y-1.5" aria-label="Primary Navigation">
              {NAV_TABS.map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => { setActiveTab(tab.id); setNavOpen(false); }}
                    className={`group w-full flex items-center gap-3.5 rounded-xl px-3.5 py-3 text-left transition-all ${active ? 'bg-gradient-to-r from-emerald-600 to-green-600 text-white shadow-lg shadow-emerald-950/35 ring-1 ring-white/15' : 'text-slate-100 hover:bg-white/10 hover:text-white'}`}
                  >
                    <Icon className={`h-[18px] w-[18px] shrink-0 ${active ? 'text-white' : 'text-emerald-400'}`} />
                    <span className={`font-nav text-[15px] leading-snug tracking-[0.015em] flex-1 ${active ? 'font-bold text-white' : 'font-semibold text-slate-100'}`}>{tab.label}</span>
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
            <button
              type="button"
              onClick={() => setNavOpen(true)}
              aria-label="Open navigation tabs"
              className="lg:hidden inline-flex items-center justify-center h-9 w-9 rounded-xl border border-slate-200 bg-slate-50 text-[#0b1f44] hover:border-emerald-500/60 hover:bg-emerald-50 transition"
            >
              <Menu className="h-5 w-5" />
            </button>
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

            {/* Right Controls: Explicit Data Mode Switcher, Vehicle Filter, Alerts, Planner Badge */}
            <div className="flex flex-wrap items-center gap-2">
              {/* Explicit Real-Data vs Illustrative Demo Mode Switcher */}
              <div
                role="group"
                aria-label="Analytical data mode"
                className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-100 p-0.5 text-[11px] font-bold"
              >
                <button
                  type="button"
                  onClick={() => handleToggleDemoMode(false)}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 transition ${
                    !demoMode
                      ? isSyntheticOrMockActive
                        ? 'bg-purple-700 text-white shadow-sm'
                        : 'bg-[#0a1d42] text-white shadow-sm'
                      : 'text-slate-600 hover:text-[#0b1f44]'
                  }`}
                >
                  {isSyntheticOrMockActive ? (
                    <FlaskConical className="h-3 w-3" />
                  ) : (
                    <ShieldCheck className="h-3 w-3" />
                  )}
                  {isSyntheticOrMockActive ? displayMode.shortLabel : 'Real Data'}
                </button>
                <button
                  type="button"
                  onClick={() => handleToggleDemoMode(true)}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 transition ${
                    demoMode
                      ? 'bg-purple-700 text-white shadow-sm'
                      : 'text-slate-600 hover:text-purple-800'
                  }`}
                >
                  <FlaskConical className="h-3 w-3" />
                  Demo Mode
                </button>
              </div>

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
                  {(!backendData.isDbConnected ||
                    backendData.zonesError ||
                    backendData.stationsError ||
                    backendData.optimisationError ||
                    backendData.analytics.error) && (
                    <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-rose-500" />
                  )}
                </button>

                {notifOpen && (
                  <div className="absolute right-0 mt-2 w-80 rounded-xl border border-slate-200 bg-white p-3 shadow-xl z-50 space-y-2 text-xs">
                    <div className="font-bold text-[#0b1f44] pb-1 border-b border-slate-100">
                      System &amp; Provenance Notices
                    </div>
                    <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-2 text-emerald-900">
                      <b>Backend API:</b>{' '}
                      {backendData.isDbConnected &&
                      backendData.zones !== null &&
                      backendData.stations !== null
                        ? `Connected (${nonSyntheticCount} non-synthetic + ${syntheticCount} synthetic = ${totalStations} total stations, ${liveZoneCount ?? 'N/A'} canonical zones).`
                        : backendData.isApiReachable
                        ? 'FastAPI reachable with partial endpoint availability; failed endpoints display N/A.'
                        : `Offline at ${API_BASE_URL}; unavailable datasets display as N/A in Real-Data Mode.`}
                    </div>
                    <div className="rounded-lg bg-purple-50 border border-purple-200 p-2 text-purple-900">
                      <b>Analytical Provenance Policy:</b> In Real-Data Mode, unavailable demand, EV counts, connector counts, and Weighted GAI display as <b>Unavailable</b>. Illustrative pilot analytics are isolated in Demo Mode.
                    </div>
                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-2 text-slate-700">
                      <b>Station Provenance:</b> Non-synthetic records (<code>is_synthetic=false</code>), partial/unverified attributes, and synthetic records (<code>is_synthetic=true</code>) are counted and labelled separately.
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
        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto space-y-4 print-main">
          {/* Provenance & Data Mode Status Bar */}
          {demoMode ? (
            <div className="no-print rounded-xl border border-purple-300 bg-purple-50 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-purple-950">
              <div className="flex items-center gap-2 min-w-0">
                <FlaskConical className="h-4 w-4 text-purple-700 shrink-0" />
                <span>
                  <b>Illustrative Demo Mode Active</b> — Displaying local Pune pilot fixtures for EV counts, daily demand, connector mix, and Weighted GAI. Not live backend measurements.
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleToggleDemoMode(false)}
                  className="inline-flex items-center gap-1 rounded-lg bg-purple-700 hover:bg-purple-800 px-3 py-1 text-[11px] font-bold text-white transition"
                >
                  <ShieldCheck className="h-3 w-3" />
                  Return to Real-Data Mode
                </button>
                <DataInfoTooltip compact align="right" demoMode={demoMode} backendData={backendData} />
              </div>
            </div>
          ) : (
            <div
              className={`no-print rounded-xl border px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs ${
                isSyntheticOrMockActive
                  ? 'border-purple-300 bg-purple-50/90 text-purple-950'
                  : 'border-emerald-200 bg-emerald-50/80 text-emerald-950'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {isSyntheticOrMockActive ? (
                  <FlaskConical className="h-4 w-4 text-purple-700 shrink-0" />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-emerald-700 shrink-0" />
                )}
                <span>
                  {backendData.isDbConnected &&
                  backendData.zones !== null &&
                  backendData.stations !== null ? (
                    <>
                      <b>
                        {displayMode.label} · FastAPI + PostGIS connected
                      </b>{' '}
                      ({nonSyntheticCount} non-synthetic + {syntheticCount} synthetic ={' '}
                      {totalStations} total stations, {liveZoneCount ?? 'N/A'} canonical planning
                      zones · Active scenario: ₹{backendData.scenario.budgetLakh} L /{' '}
                      {backendData.scenario.maxTravelMinutes}m /{' '}
                      {backendData.scenario.avgSpeedKmph} km/h
                      {backendData.optimisationLoading ? ' · Recalculating…' : ''}).{' '}
                      {backendData.analytics.activeRun ? (
                        <>
                          {displayMode.id === 'contract_mock'
                            ? 'Isolated Contract Mock run '
                            : displayMode.id === 'synthetic_analytics'
                            ? 'Synthetic analytics run (opt-in) '
                            : 'Persisted analytics run '}
                          <code className="font-mono">
                            {backendData.analytics.activeRun.run_id.slice(0, 8)}…
                          </code>{' '}
                          (<b>{backendData.analytics.activeRun.calculation_status}</b>
                          {displayMode.id === 'contract_mock'
                            ? ' · Not Live Backend Analytics'
                            : displayMode.id === 'synthetic_analytics'
                            ? ' · Includes Synthetic Inputs'
                            : ''}
                          ) active; null metrics stay <b>N/A</b>.
                        </>
                      ) : (
                        <>
                          Run Analytics or load a persisted <code>run_id</code> below; unavailable
                          metrics display as <b>N/A</b>.
                        </>
                      )}
                    </>
                  ) : backendData.isApiReachable ? (
                    <>
                      <b>
                        {displayMode.label} · FastAPI reachable ({API_BASE_URL})
                      </b>{' '}
                      — partial endpoint availability; unavailable datasets display as{' '}
                      <b>Unavailable</b> rather than substituting demo fixtures.
                    </>
                  ) : (
                    <>
                      <b>
                        {displayMode.label} · FastAPI offline ({API_BASE_URL})
                      </b>{' '}
                      — live endpoints are <b>Unavailable</b>. Switch to Illustrative Demo Mode to
                      inspect local pilot fixtures.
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
                <button
                  type="button"
                  onClick={() => handleToggleDemoMode(true)}
                  className="inline-flex items-center gap-1 rounded-lg border border-purple-300 bg-purple-50 px-2.5 py-1 text-[11px] font-semibold text-purple-800 hover:bg-purple-100 transition"
                >
                  <FlaskConical className="h-3 w-3" />
                  Demo Mode
                </button>
                <DataInfoTooltip compact align="right" demoMode={demoMode} backendData={backendData} />
              </div>
            </div>
          )}

          {!demoMode && <AnalyticsRunBar analytics={backendData.analytics} />}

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
        <footer className="no-print border-t border-slate-200 bg-white px-6 py-3.5 text-center text-[11px] text-slate-500">
          <span className="font-semibold text-[#0b1f44]">EV-Bharat Drishti</span> · Pune District
          Pilot · Challenge 1: EV Infra Map India · Techfest IIT Bombay
        </footer>
      </div>
    </div>
  );
}

export default App;
