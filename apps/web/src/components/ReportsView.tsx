import React, { useMemo, useState } from 'react';
import {
  Check,
  Download,
  FileSpreadsheet,
  FileText,
  Printer,
  ShieldCheck,
} from 'lucide-react';
import {
  CHARGING_STATIONS,
  PUNE_ZONES,
  SITE_RECOMMENDATIONS,
  computeGaiScore,
  getGapTier,
  getZoneDailyDemand,
  getZoneTotalEvs,
} from '../data/puneData';
import {
  downloadOptimisationCsv,
  fetchRecommendedHubsGeoJson,
} from '../services/api';

interface ReportsViewProps {
  weights: { deficit: number; ratio: number; traffic: number; grid: number };
}

function downloadBlob(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const ReportsView: React.FC<ReportsViewProps> = ({ weights }) => {
  const [downloadedKey, setDownloadedKey] = useState<string | null>(null);
  const [exportingKey, setExportingKey] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const zoneRows = useMemo(() => {
    return PUNE_ZONES.map((z) => {
      const gai = computeGaiScore(z, weights);
      return {
        zone: z,
        evs: getZoneTotalEvs(z, 'All'),
        demand: getZoneDailyDemand(z, 'All'),
        gai,
        tier: getGapTier(gai),
      };
    }).sort((a, b) => b.gai - a.gai);
  }, [weights]);

  const markDownloaded = (key: string) => {
    setDownloadedKey(key);
    setTimeout(() => setDownloadedKey(null), 2200);
  };

  const exportStationsCsv = () => {
    const header =
      'id,name,zone,charger_type,power_kw,connectors,status,operator,source,verified_date,lat,lng\n';
    const body = CHARGING_STATIONS.map(
      (s) =>
        `"${s.id}","${s.name}","${s.zoneName}","${s.chargerType}",${s.powerKw},${s.connectors},"${s.status}","${s.operator}","${s.source}","${s.verifiedDate}",${s.lat},${s.lng}`
    ).join('\n');
    downloadBlob('evbharat_stations_pune.csv', header + body, 'text/csv;charset=utf-8;');
    markDownloaded('stations-csv');
  };

  const exportZonesCsv = () => {
    const header = 'code,zone,area_type,evs,daily_demand_kwh,stations,gai_score,priority\n';
    const body = zoneRows
      .map(
        (r) =>
          `"${r.zone.code}","${r.zone.name}","${r.zone.areaType}",${r.evs},${r.demand},${r.zone.stations},${r.gai},"${r.tier.label}"`
      )
      .join('\n');
    downloadBlob('evbharat_zone_analysis_pune.csv', header + body, 'text/csv;charset=utf-8;');
    markDownloaded('zones-csv');
  };

  const exportSitesCsv = () => {
    const header =
      'id,title,zone,priority,est_demand_kwh,suggested_charger,connectors,est_cost_lakh,catchment_mins\n';
    const body = SITE_RECOMMENDATIONS.map(
      (s) =>
        `"${s.id}","${s.title}","${s.zoneName}","${s.priority}",${s.estDemandKwh},"${s.suggestedCharger}",${s.connectors},${s.estCostLakh},${s.catchmentMins}`
    ).join('\n');
    downloadBlob('evbharat_site_recommendations.csv', header + body, 'text/csv;charset=utf-8;');
    markDownloaded('sites-csv');
  };

  const handlePrintPdf = (key: string) => {
    markDownloaded(key);
    window.print();
  };

  const defaultOptRequest = {
    budget_inr: 25000000,
    max_travel_minutes: 15.0,
    avg_speed_kmph: 25.0,
  };

  const exportBackendGeoJson = async () => {
    setExportError(null);
    setExportingKey('backend-geojson');
    try {
      const fc = await fetchRecommendedHubsGeoJson(defaultOptRequest);
      if (!fc) {
        setExportError('Backend API unavailable at http://localhost:8000 for GeoJSON export.');
        return;
      }
      downloadBlob(
        'pune_pilot_selected_sites.geojson',
        JSON.stringify(fc, null, 2),
        'application/geo+json;charset=utf-8;'
      );
      markDownloaded('backend-geojson');
    } finally {
      setExportingKey(null);
    }
  };

  const exportBackendCsv = async () => {
    setExportError(null);
    setExportingKey('backend-csv');
    try {
      const ok = await downloadOptimisationCsv(defaultOptRequest);
      if (!ok) {
        setExportError('Backend API unavailable at http://localhost:8000 for CSV export.');
        return;
      }
      markDownloaded('backend-csv');
    } finally {
      setExportingKey(null);
    }
  };

  const exportCards = [
    {
      key: 'exec-pdf',
      title: 'Executive Summary Brief',
      desc: 'Printable policy brief covering Pune fleet growth, GAI rankings & investment mix.',
      btnLabel: 'Generate PDF',
      icon: FileText,
      action: () => handlePrintPdf('exec-pdf'),
    },
    {
      key: 'gap-pdf',
      title: 'Charging Gap Assessment Report',
      desc: 'Component-wise GAI breakdown with current AHP sensitivity weights.',
      btnLabel: 'Generate PDF',
      icon: Printer,
      action: () => handlePrintPdf('gap-pdf'),
    },
    {
      key: 'stations-csv',
      title: 'Station Registry Export',
      desc: 'Canonical deduplicated Pune station table with operator, kW & coordinates.',
      btnLabel: 'Export CSV',
      icon: FileSpreadsheet,
      action: exportStationsCsv,
    },
    {
      key: 'zones-csv',
      title: 'Zone Analysis Summary',
      desc: 'All 10 analysis zones with EV count, kWh/day demand, stations & GAI score.',
      btnLabel: 'Export CSV',
      icon: FileSpreadsheet,
      action: exportZonesCsv,
    },
    {
      key: 'sites-csv',
      title: 'Site Recommendations Shortlist',
      desc: 'Candidate hubs with estimated capex (₹ Lakh), covered demand & catchment.',
      btnLabel: 'Export CSV',
      icon: Download,
      action: exportSitesCsv,
    },
    {
      key: 'backend-geojson',
      title: 'Backend MCLP GeoJSON Export',
      desc: 'Live POST /api/v1/exports/optimisation/geojson with routing & provenance metadata.',
      btnLabel: exportingKey === 'backend-geojson' ? 'Exporting...' : 'Export GeoJSON',
      icon: Download,
      action: exportBackendGeoJson,
    },
    {
      key: 'backend-csv',
      title: 'Backend MCLP CSV Export',
      desc: 'Live POST /api/v1/exports/optimisation/csv for ₹2.5 Cr Pune pilot optimisation.',
      btnLabel: exportingKey === 'backend-csv' ? 'Exporting...' : 'Export API CSV',
      icon: FileSpreadsheet,
      action: exportBackendCsv,
    },
  ];

  const highCount = zoneRows.filter((r) => r.gai >= 70).length;

  return (
    <div className="space-y-5">
      {/* Navy Header Band */}
      <section className="rounded-2xl border border-[#163469] bg-gradient-to-r from-[#0a1d42] via-[#102c5e] to-[#0c244f] p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 shadow-md">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-300">
            <FileText className="h-3.5 w-3.5" />
            Stage 4 · Audit-Ready Evidence Exports
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-white mt-0.5">
            Reports, Policy Briefs &amp; CSV Downloads
          </h1>
          <p className="text-xs sm:text-sm text-slate-200">
            Generate traceable CSV datasets and print-ready PDF policy briefs directly in your browser.
          </p>
        </div>

        <div className="grid grid-cols-4 gap-2 text-center rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 backdrop-blur-sm">
          <div>
            <div className="text-sm font-extrabold text-white">10</div>
            <div className="text-[10px] text-slate-300">Zones</div>
          </div>
          <div>
            <div className="text-sm font-extrabold text-emerald-300">{CHARGING_STATIONS.length}</div>
            <div className="text-[10px] text-slate-300">Stations</div>
          </div>
          <div>
            <div className="text-sm font-extrabold text-emerald-300">
              {SITE_RECOMMENDATIONS.length}
            </div>
            <div className="text-[10px] text-slate-300">Sites</div>
          </div>
          <div>
            <div className="text-sm font-extrabold text-rose-300">{highCount}</div>
            <div className="text-[10px] text-slate-300">High Gap</div>
          </div>
        </div>
      </section>

      {exportError && (
        <div className="no-print rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          {exportError}
        </div>
      )}

      {/* Export Action Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 no-print">
        {exportCards.map((card) => {
          const Icon = card.icon;
          const isDone = downloadedKey === card.key;
          return (
            <div
              key={card.key}
              className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between gap-4 hover:border-emerald-400 transition shadow-sm"
            >
              <div className="flex items-start gap-3">
                <span className="p-2.5 rounded-xl bg-[#0a1d42]/10 text-[#0a1d42] shrink-0">
                  <Icon className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-[#0b1f44]">{card.title}</h3>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">{card.desc}</p>
                </div>
              </div>
              <button
                onClick={card.action}
                className={`w-full inline-flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-bold transition ${
                  isDone
                    ? 'bg-emerald-600 text-white'
                    : 'bg-emerald-50 border border-emerald-200 text-emerald-800 hover:bg-emerald-600 hover:text-white'
                }`}
              >
                {isDone ? (
                  <>
                    <Check className="h-3.5 w-3.5" /> Exported!
                  </>
                ) : (
                  <>
                    <Download className="h-3.5 w-3.5" /> {card.btnLabel}
                  </>
                )}
              </button>
            </div>
          );
        })}
      </section>

      {/* Zone-wise Analysis Summary Table */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="text-base font-bold text-[#0b1f44]">Zone-wise Analysis Summary</h3>
            <p className="text-xs text-slate-500">
              Audit table reflecting current AHP GAI weights across all 10 Pune District zones
            </p>
          </div>
          <button
            onClick={exportZonesCsv}
            className="no-print inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-[#0b1f44] hover:border-emerald-500 hover:bg-emerald-50"
          >
            <Download className="h-3.5 w-3.5" /> CSV
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                <th className="py-2.5 pr-4">Zone</th>
                <th className="py-2.5 px-3 text-right">EVs</th>
                <th className="py-2.5 px-3 text-right">Demand (kWh)</th>
                <th className="py-2.5 px-3 text-right">Stations</th>
                <th className="py-2.5 px-3 text-right">GAI</th>
                <th className="py-2.5 pl-3 text-right">Priority</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {zoneRows.map((r) => (
                <tr key={r.zone.id} className="hover:bg-emerald-50/50">
                  <td className="py-2.5 pr-4 font-semibold text-[#0b1f44]">{r.zone.name}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-slate-700">
                    {r.evs.toLocaleString()}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-semibold text-[#0f2d63]">
                    {r.demand.toLocaleString()}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-semibold text-emerald-700">
                    {r.zone.stations}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-bold text-[#0b1f44]">{r.gai}</td>
                  <td className="py-2.5 pl-3 text-right">
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${r.tier.badgeClass}`}>
                      {r.tier.label}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="no-print rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 flex items-center gap-2 text-xs text-emerald-900">
        <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
        Standard CSV/PDF print reports are generated locally in your browser; the two Backend MCLP GeoJSON/CSV exports above call the FastAPI optimisation export endpoints.
      </div>
    </div>
  );
};
