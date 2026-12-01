import { Settings as SettingsIcon, Database, Map as MapIcon, Bell, Palette, Shield, Info } from 'lucide-react';
import { useState } from 'react';
import PageHeader from '@/components/PageHeader';
import Panel from '@/components/Panel';
import SampleNotice from '@/components/SampleNotice';

export default function Settings() {
  const [theme, setTheme] = useState('forest');
  const [notifications, setNotifications] = useState({ gapAlerts: true, newStations: true, weeklyDigest: false });
  const [dataSources, setDataSources] = useState({ vahan: true, bee: true, cpcb: false, custom: false });

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader title="Settings" subtitle="Preferences, data sources & display options" icon={SettingsIcon} />
      <SampleNotice />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Data sources */}
        <Panel title="Data Sources" subtitle="Connected registries for infrastructure intelligence" icon={Database}>
          <div className="space-y-3">
            {[
              { key: 'vahan', label: 'VAHAN Registry', desc: 'EV registration records from MoRTH' },
              { key: 'bee', label: 'BEE Charging Stations', desc: 'Bureau of Energy Efficiency station list' },
              { key: 'cpcb', label: 'CPCB Grid Data', desc: 'Grid load & substation reliability (not yet connected)' },
              { key: 'custom', label: 'Custom Upload', desc: 'Bring your own CSV / GeoJSON (coming soon)' },
            ].map((d) => (
              <div key={d.key} className="flex items-center justify-between rounded-xl border border-forest-100 bg-forest-50/40 p-3">
                <div>
                  <p className="text-sm font-semibold text-forest-800">{d.label}</p>
                  <p className="text-xs text-forest-500">{d.desc}</p>
                </div>
                <label className="relative inline-flex cursor-pointer items-center">
                  <input type="checkbox" checked={dataSources[d.key as keyof typeof dataSources]} onChange={(e) => setDataSources((p) => ({ ...p, [d.key]: e.target.checked }))} className="peer sr-only" />
                  <span className="h-6 w-11 rounded-full bg-forest-200 transition peer-checked:bg-emerald-500 peer-focus:ring-2 peer-focus:ring-emerald-200" />
                  <span className="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white transition peer-checked:translate-x-5" />
                </label>
              </div>
            ))}
          </div>
        </Panel>

        {/* Map preferences */}
        <Panel title="Map Preferences" subtitle="Default basemap & layer visibility" icon={MapIcon}>
          <div className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-forest-600">Default Basemap</label>
              <select className="w-full rounded-xl border border-forest-200 bg-white px-3 py-2.5 text-sm font-medium text-forest-800 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-200">
                <option>Carto Voyager (default)</option>
                <option>OpenStreetMap Standard</option>
                <option>Satellite Imagery</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-forest-600">Default Map Zoom</label>
              <input type="range" min={8} max={14} defaultValue={10} className="w-full accent-emerald-600" />
            </div>
            <div className="rounded-lg bg-forest-50/60 p-3 text-xs text-forest-500">
              <Info className="mb-1 h-4 w-4 text-emerald-600" />
              Map tiles are loaded from OpenStreetMap/Carto. No station coordinates are verified real locations.
            </div>
          </div>
        </Panel>

        {/* Appearance */}
        <Panel title="Appearance" subtitle="Color theme & density" icon={Palette}>
          <div className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-forest-600">Color Theme</label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'forest', label: 'Forest', color: '#1f754d' },
                  { id: 'emerald', label: 'Emerald', color: '#10b981' },
                  { id: 'mint', label: 'Mint', color: '#14b8a6' },
                ].map((t) => (
                  <button key={t.id} onClick={() => setTheme(t.id)} className={`rounded-xl border-2 p-3 text-center transition ${theme === t.id ? 'border-emerald-400 bg-emerald-50' : 'border-forest-100 hover:border-emerald-200'}`}>
                    <span className="mx-auto mb-1.5 block h-6 w-6 rounded-full" style={{ background: t.color }} />
                    <span className="text-xs font-semibold text-forest-700">{t.label}</span>
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-forest-600">Display Density</label>
              <select className="w-full rounded-xl border border-forest-200 bg-white px-3 py-2.5 text-sm font-medium text-forest-800 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-200">
                <option>Comfortable (default)</option>
                <option>Compact</option>
              </select>
            </div>
          </div>
        </Panel>

        {/* Notifications */}
        <Panel title="Notifications" subtitle="Alert preferences" icon={Bell}>
          <div className="space-y-3">
            {[
              { key: 'gapAlerts', label: 'Gap Score Alerts', desc: 'Notify when a zone GAI crosses 75' },
              { key: 'newStations', label: 'New Station Verified', desc: 'Alert when a station is newly verified' },
              { key: 'weeklyDigest', label: 'Weekly Digest Email', desc: 'Summary report every Monday' },
            ].map((n) => (
              <div key={n.key} className="flex items-center justify-between rounded-xl border border-forest-100 bg-forest-50/40 p-3">
                <div>
                  <p className="text-sm font-semibold text-forest-800">{n.label}</p>
                  <p className="text-xs text-forest-500">{n.desc}</p>
                </div>
                <label className="relative inline-flex cursor-pointer items-center">
                  <input type="checkbox" checked={notifications[n.key as keyof typeof notifications]} onChange={(e) => setNotifications((p) => ({ ...p, [n.key]: e.target.checked }))} className="peer sr-only" />
                  <span className="h-6 w-11 rounded-full bg-forest-200 transition peer-checked:bg-emerald-500 peer-focus:ring-2 peer-focus:ring-emerald-200" />
                  <span className="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white transition peer-checked:translate-x-5" />
                </label>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      <Panel title="Privacy & Data" subtitle="How EV-Bharat Drishti handles data" icon={Shield}>
        <div className="space-y-2 text-sm text-forest-600">
          <p>· All current data is illustrative and stored locally in your browser session.</p>
          <p>· The architecture is ready for REST API integration with VAHAN, BEE, and CPCB sources.</p>
          <p>· No personal or location data is transmitted to third parties.</p>
          <p>· When connected, station coordinates will be verified against authoritative registries.</p>
        </div>
      </Panel>
    </div>
  );
}
