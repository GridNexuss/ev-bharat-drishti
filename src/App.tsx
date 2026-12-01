import { useState } from 'react';
import Sidebar, { type ViewId, NAV_ITEMS } from '@/components/Sidebar';
import TopNav from '@/components/TopNav';
import Overview from '@/pages/Overview';
import MapPage from '@/pages/MapPage';
import DemandAnalysis from '@/pages/DemandAnalysis';
import GapAssessment from '@/pages/GapAssessment';
import Recommendations from '@/pages/Recommendations';
import DataExplorer from '@/pages/DataExplorer';
import Reports from '@/pages/Reports';
import Settings from '@/pages/Settings';

export default function App() {
  const [view, setView] = useState<ViewId>('overview');
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [vehicleFilter, setVehicleFilter] = useState('All');
  const [search, setSearch] = useState('');

  const navigate = (v: string) => {
    setView(v as ViewId);
    setMobileOpen(false);
  };

  const currentLabel = NAV_ITEMS.find((n) => n.id === view)?.label ?? 'Overview';

  return (
    <div className="flex h-screen overflow-hidden bg-[#f5f9f7] bg-hero-radial">
      <Sidebar
        current={view}
        onNavigate={navigate}
        collapsed={collapsed}
        onToggle={() => setCollapsed((c) => !c)}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />

      <div className="flex flex-1 flex-col overflow-hidden">
        <TopNav
          onToggleSidebar={() => setCollapsed((c) => !c)}
          onOpenMobile={() => setMobileOpen(true)}
          vehicleFilter={vehicleFilter}
          onVehicleFilter={setVehicleFilter}
          search={search}
          onSearch={setSearch}
        />

        {/* Mobile breadcrumb */}
        <div className="flex items-center gap-2 border-b border-forest-100 bg-white/60 px-4 py-2 text-xs text-forest-500 lg:hidden">
          <span>EV-Bharat Drishti</span>
          <span>/</span>
          <span className="font-semibold text-forest-700">{currentLabel}</span>
        </div>

        <main className="flex-1 overflow-y-auto p-4 md:p-6">
          <div className="mx-auto max-w-7xl">
            {view === 'overview' && <Overview onNavigate={navigate} />}
            {view === 'map' && <MapPage />}
            {view === 'demand' && <DemandAnalysis />}
            {view === 'gap' && <GapAssessment />}
            {view === 'recommendations' && <Recommendations vehicleFilter={vehicleFilter} />}
            {view === 'explorer' && <DataExplorer search={search} />}
            {view === 'reports' && <Reports onNavigate={navigate} />}
            {view === 'settings' && <Settings />}
          </div>

          <footer className="mx-auto mt-8 max-w-7xl border-t border-forest-100 pt-4 text-center text-[11px] text-forest-400">
            EV-Bharat Drishti · Pune District Pilot · Illustrative sample data · For demonstration at Techfest IIT Bombay
          </footer>
        </main>
      </div>
    </div>
  );
}
