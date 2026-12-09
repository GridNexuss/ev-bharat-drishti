import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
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
import { BackendDataState } from '../hooks/useBackendData';
import {
  API_BASE_URL,
  downloadOptimisationCsvResult,
  exportOptimisationGeoJsonResult,
} from '../services/api';
import { findPilotZoneForCanonicalCode } from '../utils/zoneMapping';

interface ReportsViewProps {
  weights: { deficit: number; ratio: number; traffic: number; grid: number };
  backendData: BackendDataState;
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

function csvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export const ReportsView: React.FC<ReportsViewProps> = ({ weights, backendData }) => {
  const [downloadedKey, setDownloadedKey] = useState<string | null>(null);
  const [exportingKey, setExportingKey] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  // Configurable backend optimisation export scenario parameters
  const [budgetLakh, setBudgetLakh] = useState<number>(250);
  const [maxTravelMinutes, setMaxTravelMinutes] = useState<number>(15);
  const [avgSpeedKmph, setAvgSpeedKmph] = useState<number>(25);

  const hasLiveZones = Boolean(backendData.zones?.features?.length);
  const hasLiveStations = Boolean(backendData.stations?.features);
  const hasLiveOpt = Boolean(backendData.defaultOptimisation);

  const zoneRows = useMemo(() => {
    if (hasLiveZones && backendData.zones) {
      return backendData.zones.features.map((f) => {
        const pilot = findPilotZoneForCanonicalCode(f.properties.zone_code);
        const gai = pilot ? computeGaiScore(pilot, weights) : null;
        return {
          key: f.properties.zone_code,
          code: f.properties.zone_code,
          name: f.properties.zone_name,
          zoneType: f.properties.zone_type,
          sourceName: f.properties.source_name,
          isSynthetic: f.properties.is_synthetic,
          evs: pilot ? getZoneTotalEvs(pilot, 'All') : null,
          demand: pilot ? getZoneDailyDemand(pilot, 'All') : null,
          gai,
          tier: gai !== null ? getGapTier(gai) : null,
          isLiveZone: true,
        };
      });
    }

    return PUNE_ZONES.map((z) => {
      const gai = computeGaiScore(z, weights);
      return {
        key: z.id,
        code: z.code,
        name: z.name,
        zoneType: z.areaType,
        sourceName: 'Local Pilot Fixture',
        isSynthetic: true,
        evs: getZoneTotalEvs(z, 'All'),
        demand: getZoneDailyDemand(z, 'All'),
        gai,
        tier: getGapTier(gai),
        isLiveZone: false,
      };
    }).sort((a, b) => (b.gai ?? 0) - (a.gai ?? 0));
  }, [hasLiveZones, backendData.zones, weights]);

  const markDownloaded = (key: string) => {
    setDownloadedKey(key);
    window.setTimeout(() => setDownloadedKey(null), 2200);
  };

  const exportStationsCsv = () => {
    setExportError(null);
    if (hasLiveStations && backendData.stations) {
      const header =
        'id,station_name,operator,total_power_kw,reported_status,qa_status,station_accessibility,access_classification,source_id,source_name,source_record_id,is_synthetic,data_status,effective_date,latitude,longitude\n';
      const body = backendData.stations.features
        .map((f) => {
          const p = f.properties;
          return [
            f.id,
            p.station_name,
            p.operator,
            p.total_power_kw,
            p.reported_status,
            p.qa_status,
            p.station_accessibility,
            p.access_classification,
            p.source_id,
            p.source_name,
            p.source_record_id,
            p.is_synthetic,
            p.data_status,
            p.effective_date,
            f.geometry.coordinates[1],
            f.geometry.coordinates[0],
          ]
            .map(csvCell)
            .join(',');
        })
        .join('\n');
      downloadBlob('evbharat_stations_live_postgis.csv', header + body, 'text/csv;charset=utf-8;');
      markDownloaded('stations-csv');
      return;
    }

    const header =
      'id,name,zone,charger_type,power_kw,connectors,status,operator,source,verified_date,lat,lng,data_status\n';
    const body = CHARGING_STATIONS.map((s) =>
      [
        s.id,
        s.name,
        s.zoneName,
        s.chargerType,
        s.powerKw,
        s.connectors,
        s.status,
        s.operator,
        s.source,
        s.verifiedDate,
        s.lat,
        s.lng,
        'offline_pilot_fixture',
      ]
        .map(csvCell)
        .join(',')
    ).join('\n');
    downloadBlob('evbharat_stations_pilot_fixture.csv', header + body, 'text/csv;charset=utf-8;');
    markDownloaded('stations-csv');
  };

  const exportZonesCsv = () => {
    setExportError(null);
    const header =
      'zone_code,zone_name,zone_type,source_name,is_synthetic,illustrative_evs,illustrative_daily_demand_kwh,illustrative_gai_score,priority\n';
    const body = zoneRows
      .map((r) =>
        [
          r.code,
          r.name,
          r.zoneType,
          r.sourceName,
          r.isSynthetic,
          r.evs,
          r.demand,
          r.gai,
          r.tier?.label ?? 'Unavailable',
        ]
          .map(csvCell)
          .join(',')
      )
      .join('\n');
    downloadBlob('evbharat_zone_analysis_pune.csv', header + body, 'text/csv;charset=utf-8;');
    markDownloaded('zones-csv');
  };

  const exportSitesCsv = () => {
    setExportError(null);
    if (hasLiveOpt && backendData.defaultOptimisation) {
      const header =
        'candidate_id,candidate_name,zone_id,site_type,capex_inr,capacity_kw,charger_count,data_status,cost_basis,grid_feasibility,routing_method\n';
      const body = backendData.defaultOptimisation.selected_candidates
        .map((c) =>
          [
            c.candidate_id,
            c.candidate_name,
            c.zone_id,
            c.site_type,
            c.capex_inr,
            c.capacity_kw,
            c.charger_count,
            c.data_status,
            c.cost_basis,
            c.grid_feasibility,
            backendData.defaultOptimisation?.routing_method ?? '',
          ]
            .map(csvCell)
            .join(',')
        )
        .join('\n');
      downloadBlob('evbharat_selected_candidates_live.csv', header + body, 'text/csv;charset=utf-8;');
      markDownloaded('sites-csv');
      return;
    }

    const header =
      'id,title,zone,priority,est_demand_kwh,suggested_charger,connectors,est_cost_lakh,catchment_mins\n';
    const body = SITE_RECOMMENDATIONS.map((s) =>
      [
        s.id,
        s.title,
        s.zoneName,
        s.priority,
        s.estDemandKwh,
        s.suggestedCharger,
        s.connectors,
        s.estCostLakh,
        s.catchmentMins,
      ]
        .map(csvCell)
        .join(',')
    ).join('\n');
    downloadBlob('evbharat_site_recommendations.csv', header + body, 'text/csv;charset=utf-8;');
    markDownloaded('sites-csv');
  };

  const handlePrintPdf = (key: string) => {
    markDownloaded(key);
    window.print();
  };

  const scenarioPayload = useMemo(
    () => ({
      budget_inr: Math.max(0, Math.round(budgetLakh * 100000)),
      max_travel_minutes: maxTravelMinutes,
      avg_speed_kmph: avgSpeedKmph,
    }),
    [budgetLakh, maxTravelMinutes, avgSpeedKmph]
  );

  const exportBackendGeoJson = async () => {
    setExportError(null);
    setExportingKey('backend-geojson');
    try {
      const res = await exportOptimisationGeoJsonResult(scenarioPayload);
      if (!res.ok) {
        setExportError(
          `GeoJSON export failed (${API_BASE_URL}): ${res.error.message}`
        );
        return;
      }
      downloadBlob(
        'pune-optimisation.geojson',
        JSON.stringify(res.data, null, 2),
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
      const res = await downloadOptimisationCsvResult(scenarioPayload);
      if (!res.ok) {
        setExportError(
          `CSV export failed (${API_BASE_URL}): ${res.error.message}`
        );
        return;
      }
      markDownloaded('backend-csv');
    } finally {
      setExportingKey(null);
    }
  };

  const stationCountDisplay = hasLiveStations
    ? backendData.stationSummary.total
    : CHARGING_STATIONS.length;
  const zoneCountDisplay = hasLiveZones
    ? backendData.zones?.pagination?.total ?? backendData.zones?.features.length ?? 0
    : PUNE_ZONES.length;
  const siteCountDisplay = hasLiveOpt
    ? backendData.defaultOptimisation?.selected_candidates.length ?? 0
    : SITE_RECOMMENDATIONS.length;
  const highCount = zoneRows.filter((r) => (r.gai ?? 0) >= 70).length;

  const exportCards = [
    {
      key: 'backend-geojson',
      title: 'Backend MCLP GeoJSON Export',
      desc: `Live POST ${API_BASE_URL}/api/v1/exports/optimisation/geojson with routing & provenance metadata.`,
      btnLabel: exportingKey === 'backend-geojson' ? 'Exporting...' : 'Export API GeoJSON',
      badge: 'Live FastAPI',
      icon: Download,
      action: exportBackendGeoJson,
    },
    {
      key: 'backend-csv',
      title: 'Backend MCLP CSV Export',
      desc: `Live POST ${API_BASE_URL}/api/v1/exports/optimisation/csv for ₹${budgetLakh} L / ${maxTravelMinutes} min / ${avgSpeedKmph} km/h.`,
      btnLabel: exportingKey === 'backend-csv' ? 'Exporting...' : 'Export API CSV',
      badge: 'Live FastAPI',
      icon: FileSpreadsheet,
      action: exportBackendCsv,
    },
    {
      key: 'stations-csv',
      title: 'Station Registry Export',
      desc: hasLiveStations
        ? `Exports all ${stationCountDisplay} live PostGIS station records (${backendData.stationSummary.osmCount} OSM + ${backendData.stationSummary.syntheticCount} synthetic) with QA & provenance fields.`
        : 'Backend offline — exports local synthetic pilot station fixture table.',
      btnLabel: 'Export Stations CSV',
      badge: hasLiveStations ? 'Live DB Data' : 'Offline Fixture',
      icon: FileSpreadsheet,
      action: exportStationsCsv,
    },
    {
      key: 'zones-csv',
      title: 'Zone Analysis Summary',
      desc: hasLiveZones
        ? `All ${zoneCountDisplay} canonical planning zones (PNQ-PAZ-01..10) with provenance & illustrative GAI.`
        : 'All 10 pilot analysis zones with illustrative demand & GAI score.',
      btnLabel: 'Export Zones CSV',
      badge: hasLiveZones ? 'Live Zones + Pilot GAI' : 'Offline Fixture',
      icon: FileSpreadsheet,
      action: exportZonesCsv,
    },
    {
      key: 'sites-csv',
      title: 'Site Recommendations Shortlist',
      desc: hasLiveOpt
        ? `Exports the ${siteCountDisplay} backend MCLP selected synthetic_demo candidates from the active default run.`
        : 'Offline candidate hub shortlist with estimated capex (₹ Lakh).',
      btnLabel: 'Export Sites CSV',
      badge: hasLiveOpt ? 'Live MCLP' : 'Offline Fixture',
      icon: Download,
      action: exportSitesCsv,
    },
    {
      key: 'exec-pdf',
      title: 'Executive Summary Brief',
      desc: 'Printable policy brief covering Pune fleet growth, GAI rankings & investment mix.',
      btnLabel: 'Print / Save PDF',
      badge: 'Browser Print',
      icon: FileText,
      action: () => handlePrintPdf('exec-pdf'),
    },
    {
      key: 'gap-pdf',
      title: 'Charging Gap Assessment Report',
      desc: 'Component-wise GAI breakdown with current AHP sensitivity weights.',
      btnLabel: 'Print / Save PDF',
      badge: 'Browser Print',
      icon: Printer,
      action: () => handlePrintPdf('gap-pdf'),
    },
  ];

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
            Reports, Backend Exports &amp; CSV Downloads
          </h1>
          <p className="text-xs sm:text-sm text-slate-200">
            Download live FastAPI optimisation artifacts (GeoJSON &amp; CSV), live station/zone tables, or print-ready briefs.
          </p>
        </div>

        <div className="grid grid-cols-4 gap-2 text-center rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 backdrop-blur-sm">
          <div>
            <div className="text-sm font-extrabold text-white">{zoneCountDisplay}</div>
            <div className="text-[10px] text-slate-300">
              {hasLiveZones ? 'Live Zones' : 'Pilot Zones'}
            </div>
          </div>
          <div>
            <div className="text-sm font-extrabold text-emerald-300">{stationCountDisplay}</div>
            <div className="text-[10px] text-slate-300">
              {hasLiveStations ? 'DB Stations' : 'Fixtures'}
            </div>
          </div>
          <div>
            <div className="text-sm font-extrabold text-emerald-300">{siteCountDisplay}</div>
            <div className="text-[10px] text-slate-300">
              {hasLiveOpt ? 'MCLP Hubs' : 'Pilot Sites'}
            </div>
          </div>
          <div>
            <div className="text-sm font-extrabold text-rose-300">{highCount}</div>
            <div className="text-[10px] text-slate-300">High Gap*</div>
          </div>
        </div>
      </section>

      {/* Scenario Parameters for Backend MCLP Export */}
      <section className="no-print rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#0a1d42]">
              Backend MCLP Export Scenario Parameters
            </h2>
            <p className="text-[11px] text-slate-500">
              Each FastAPI export reruns the live HiGHS solver on {API_BASE_URL} with these parameters.
            </p>
          </div>
          <span className="font-mono text-[11px] text-slate-500">
            budget_inr={(budgetLakh * 100000).toLocaleString()} · travel={maxTravelMinutes}m · speed={avgSpeedKmph}km/h
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <label className="space-y-1">
            <span className="font-semibold text-slate-600">Budget (₹ Lakh)</span>
            <input
              type="number"
              min={0}
              max={1000}
              step={10}
              value={budgetLakh}
              onChange={(e) => setBudgetLakh(Math.max(0, Number(e.target.value) || 0))}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-[#0b1f44]"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-slate-600">Max Travel Minutes (1–60)</span>
            <input
              type="number"
              min={1}
              max={60}
              step={1}
              value={maxTravelMinutes}
              onChange={(e) => setMaxTravelMinutes(Math.min(60, Math.max(1, Number(e.target.value) || 15)))}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-[#0b1f44]"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-slate-600">Avg Speed km/h (1–80)</span>
            <input
              type="number"
              min={1}
              max={80}
              step={1}
              value={avgSpeedKmph}
              onChange={(e) => setAvgSpeedKmph(Math.min(80, Math.max(1, Number(e.target.value) || 25)))}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-[#0b1f44]"
            />
          </label>
        </div>
      </section>

      {exportError && (
        <div className="no-print rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 flex items-center gap-2 text-xs text-amber-950">
          <AlertCircle className="h-4 w-4 text-amber-700 shrink-0" />
          <span>{exportError}</span>
        </div>
      )}

      {/* Export Action Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 no-print">
        {exportCards.map((card) => {
          const Icon = card.icon;
          const isDone = downloadedKey === card.key;
          const isBusy = exportingKey === card.key;
          return (
            <div
              key={card.key}
              className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between gap-4 hover:border-emerald-400 transition shadow-sm"
            >
              <div className="flex items-start gap-3">
                <span className="p-2.5 rounded-xl bg-[#0a1d42]/10 text-[#0a1d42] shrink-0">
                  <Icon className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3 className="text-sm font-bold text-[#0b1f44]">{card.title}</h3>
                    <span className="rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                      {card.badge}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed break-words">
                    {card.desc}
                  </p>
                </div>
              </div>
              <button
                onClick={card.action}
                disabled={isBusy}
                className={`w-full inline-flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-bold transition disabled:opacity-60 ${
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
            <h3 className="text-base font-bold text-[#0b1f44]">
              Zone-wise Analysis Summary ({hasLiveZones ? 'Live Canonical Zones' : 'Offline Pilot Zones'})
            </h3>
            <p className="text-xs text-slate-500">
              {hasLiveZones
                ? 'Zone codes, names, and provenance come from /api/v1/zones; EV/demand/GAI columns are illustrative pilot model estimates until analytics endpoints are integrated.'
                : 'Offline pilot fixture table reflecting current AHP GAI weights across 10 Pune District zones.'}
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
                <th className="py-2.5 pr-4">Code</th>
                <th className="py-2.5 pr-4">Zone</th>
                <th className="py-2.5 px-3">Provenance</th>
                <th className="py-2.5 px-3 text-right">Est. EVs*</th>
                <th className="py-2.5 px-3 text-right">Est. Demand (kWh)*</th>
                <th className="py-2.5 px-3 text-right">Est. GAI*</th>
                <th className="py-2.5 pl-3 text-right">Priority*</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {zoneRows.map((r) => (
                <tr key={r.key} className="hover:bg-emerald-50/50">
                  <td className="py-2.5 pr-4 font-mono font-semibold text-[#0f2d63] whitespace-nowrap">
                    {r.code}
                  </td>
                  <td className="py-2.5 pr-4 font-semibold text-[#0b1f44]">{r.name}</td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        r.isSynthetic
                          ? 'bg-purple-50 text-purple-800 border border-purple-200'
                          : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      }`}
                    >
                      {r.isSynthetic ? 'Synthetic Boundary' : 'Actual Source'}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-slate-700">
                    {r.evs !== null ? r.evs.toLocaleString() : 'Unavailable'}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-semibold text-[#0f2d63]">
                    {r.demand !== null ? r.demand.toLocaleString() : 'Unavailable'}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-bold text-[#0b1f44]">
                    {r.gai !== null ? r.gai : 'Unavailable'}
                  </td>
                  <td className="py-2.5 pl-3 text-right">
                    {r.tier ? (
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${r.tier.badgeClass}`}>
                        {r.tier.label}
                      </span>
                    ) : (
                      <span className="text-slate-400 italic">Unavailable</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="no-print rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 flex items-center gap-2 text-xs text-emerald-900">
        <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
        The two Backend MCLP GeoJSON/CSV export cards call live FastAPI endpoints on{' '}
        <span className="font-mono font-semibold">{API_BASE_URL}</span>; Station Registry &amp; Zone CSVs export live API records when connected; PDF briefs print directly in the browser.
      </div>
    </div>
  );
};
