import { FileText, Download, FileSpreadsheet, Map, FileBarChart, ArrowRight, CheckCircle2 } from 'lucide-react';
import PageHeader from '@/components/PageHeader';
import SampleNotice from '@/components/SampleNotice';
import { zones, stations, recommendations } from '@/data/sampleData';

function download(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function toCSV(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return '';
  const headers = Object.keys(rows[0]);
  const lines = [headers.join(',')];
  for (const r of rows) {
    lines.push(headers.map((h) => `"${String(r[h] ?? '').replace(/"/g, '""')}"`).join(','));
  }
  return lines.join('\n');
}

export default function Reports({ onNavigate }: { onNavigate: (v: string) => void }) {
  const exportStationsCSV = () => {
    const rows = stations.map((s) => ({
      id: s.id, name: s.name, zone: s.zoneName, address: s.address, lat: s.lat, lng: s.lng,
      chargerType: s.chargerType, powerKW: s.powerKW, connectors: s.connectors,
      status: s.status, operator: s.operator, dataSource: s.dataSource, lastVerified: s.lastVerified,
    }));
    download('evbharat_stations_pune.csv', toCSV(rows), 'text/csv');
  };

  const exportZonesCSV = () => {
    const rows = zones.map((z) => ({
      id: z.id, name: z.name, area: z.area, population: z.population, evRegistrations: z.evRegistrations,
      dailyDemandKWh: z.dailyDemandKWh, publicStations: z.publicStations, totalConnectors: z.totalConnectors,
      gai: z.gai, energyDeficit: z.gaiComponents.energyDeficit, evToCharger: z.gaiComponents.evToCharger,
      roadTraffic: z.gaiComponents.roadTraffic, gridConstraint: z.gaiComponents.gridConstraint,
    }));
    download('evbharat_zones_pune.csv', toCSV(rows), 'text/csv');
  };

  const exportGeoJSON = () => {
    const geo = {
      type: 'FeatureCollection',
      features: stations.map((s) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [s.lng, s.lat] },
        properties: { id: s.id, name: s.name, zone: s.zoneName, chargerType: s.chargerType, powerKW: s.powerKW, connectors: s.connectors, status: s.status, operator: s.operator },
      })),
    };
    download('evbharat_stations_pune.geojson', JSON.stringify(geo, null, 2), 'application/geo+json');
  };

  const exportRecommendationsCSV = () => {
    const rows = recommendations.map((r) => ({
      id: r.id, name: r.name, zone: r.zoneName, lat: r.lat, lng: r.lng,
      estimatedDemandKWh: r.estimatedDemandKWh, currentAvailability: r.currentAvailability,
      gapSeverity: r.gapSeverity, suggestedCharger: r.suggestedCharger, suggestedConnectors: r.suggestedConnectors,
      estimatedCostLakh: r.estimatedCostLakh, vehicleFocus: r.vehicleFocus, reason: r.reason,
    }));
    download('evbharat_recommendations_pune.csv', toCSV(rows), 'text/csv');
  };

  const reports = [
    { title: 'Executive Summary Report', desc: 'District-wide overview, KPIs & gap highlights (PDF)', icon: FileText, action: 'Generate PDF', color: 'from-emerald-500 to-forest-600' },
    { title: 'Charging Infrastructure Gap Report', desc: 'Zone-wise GAI breakdown & prioritisation (PDF)', icon: FileBarChart, action: 'Generate PDF', color: 'from-mint-400 to-mint-600' },
    { title: 'Station Registry Export', desc: 'All stations with coordinates & charger details', icon: FileSpreadsheet, action: 'Export CSV', color: 'from-forest-500 to-forest-700', onClick: exportStationsCSV },
    { title: 'Zone Analysis Summary', desc: 'Zone metrics, demand & GAI components', icon: FileSpreadsheet, action: 'Export CSV', color: 'from-emerald-500 to-emerald-700', onClick: exportZonesCSV },
    { title: 'Station GeoJSON Export', desc: 'GIS-ready point layer for mapping tools', icon: Map, action: 'Export GeoJSON', color: 'from-mint-500 to-forest-600', onClick: exportGeoJSON },
    { title: 'Site Recommendations Export', desc: 'Candidate locations with rationale & cost', icon: FileSpreadsheet, action: 'Export CSV', color: 'from-amber-400 to-amber-600', onClick: exportRecommendationsCSV },
  ];

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader title="Reports & Exports" subtitle="Generate and download reports for Pune District" icon={FileText} />
      <SampleNotice text="Exports contain illustrative sample data only." />

      {/* Quick summary cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[
          { label: 'Zones', value: zones.length },
          { label: 'Stations', value: stations.length },
          { label: 'Recommendations', value: recommendations.length },
          { label: 'High-Gap Zones', value: zones.filter((z) => z.gai >= 75).length },
        ].map((s) => (
          <div key={s.label} className="kpi-card p-4">
            <p className="text-3xl font-extrabold text-forest-900">{s.value}</p>
            <p className="text-xs text-forest-500">{s.label}</p>
          </div>
        ))}
      </div>

      {/* Report cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {reports.map((r) => (
          <div key={r.title} className="glass-panel flex flex-col p-5 transition hover:shadow-glow">
            <div className="flex items-start gap-3">
              <span className={`grid h-11 w-11 place-items-center rounded-xl bg-gradient-to-br ${r.color} text-white shadow-card`}><r.icon className="h-5 w-5" /></span>
              <div>
                <p className="text-sm font-bold text-forest-900">{r.title}</p>
                <p className="text-xs text-forest-500">{r.desc}</p>
              </div>
            </div>
            <button
              onClick={r.onClick}
              className="mt-4 flex items-center justify-center gap-2 rounded-xl bg-emerald-50 py-2.5 text-sm font-bold text-emerald-700 transition hover:bg-emerald-100"
            >
              {r.onClick ? <Download className="h-4 w-4" /> : <FileText className="h-4 w-4" />}
              {r.action}
            </button>
          </div>
        ))}
      </div>

      {/* Zone-wise summary */}
      <div className="glass-panel p-5">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-forest-900">Zone-wise Analysis Summary</h3>
            <p className="text-xs text-forest-500">Consolidated metrics across all 10 Pune analysis zones</p>
          </div>
          <button onClick={exportZonesCSV} className="flex items-center gap-1.5 rounded-lg bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-100"><Download className="h-3.5 w-3.5" /> CSV</button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-forest-100 text-left text-[11px] uppercase tracking-wide text-forest-500">
                <th className="py-2 pr-4">Zone</th><th className="py-2 pr-4">EVs</th><th className="py-2 pr-4">Demand (kWh)</th><th className="py-2 pr-4">Stations</th><th className="py-2 pr-4">GAI</th><th className="py-2 pr-4">Priority</th>
              </tr>
            </thead>
            <tbody>
              {[...zones].sort((a, b) => b.gai - a.gai).map((z) => (
                <tr key={z.id} className="border-b border-forest-50 text-forest-700 hover:bg-forest-50/40">
                  <td className="py-2.5 pr-4 font-semibold text-forest-800">{z.name}</td>
                  <td className="py-2.5 pr-4">{z.evRegistrations.toLocaleString()}</td>
                  <td className="py-2.5 pr-4">{z.dailyDemandKWh.toLocaleString()}</td>
                  <td className="py-2.5 pr-4">{z.publicStations}</td>
                  <td className="py-2.5 pr-4">
                    <span className="rounded-full px-2.5 py-0.5 text-xs font-bold text-white" style={{ background: z.gai >= 75 ? '#ef4444' : z.gai >= 55 ? '#f59e0b' : '#10b981' }}>{z.gai}</span>
                  </td>
                  <td className="py-2.5 pr-4">
                    {z.gai >= 75 ? <span className="text-xs font-bold text-red-600">Critical</span> : z.gai >= 55 ? <span className="text-xs font-bold text-amber-600">Moderate</span> : <span className="text-xs font-bold text-emerald-600">Sufficient</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="glass-panel flex flex-col items-center gap-3 p-6 text-center sm:flex-row sm:justify-between sm:text-left">
        <div className="flex items-center gap-3">
          <CheckCircle2 className="h-8 w-8 text-emerald-500" />
          <div>
            <p className="text-sm font-bold text-forest-900">All exports generated locally</p>
            <p className="text-xs text-forest-500">No data leaves your browser. Ready for backend integration.</p>
          </div>
        </div>
        <button onClick={() => onNavigate('settings')} className="flex items-center gap-1.5 text-sm font-bold text-emerald-700 hover:underline">
          Configure data sources <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
