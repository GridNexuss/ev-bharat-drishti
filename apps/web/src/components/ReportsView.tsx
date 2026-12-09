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

  // Shared active optimisation scenario synced across Sites, Maps, Overview, and Reports
  const { budgetLakh, maxTravelMinutes, avgSpeedKmph } = backendData.scenario;
  const scenarioPayload = backendData.scenarioRequest;
  const activeOpt = backendData.activeOptimisation;

  const hasLiveZones = backendData.zones !== null;
  const hasLiveStations = backendData.stations !== null;
  const hasLiveOpt = activeOpt !== null;
  const isOfflineFallback = !backendData.loading && !backendData.isApiReachable;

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

    if (!isOfflineFallback) {
      return [];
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
  }, [hasLiveZones, backendData.zones, weights, isOfflineFallback]);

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

    if (!isOfflineFallback) {
      setExportError(
        `Station Registry CSV unavailable: ${
          backendData.stationsError?.message ?? '/api/v1/stations is currently unavailable.'
        } Offline pilot fixtures are not exported during partial API failures.`
      );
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
    if (!hasLiveZones && !isOfflineFallback) {
      setExportError(
        `Zone Analysis CSV unavailable: ${
          backendData.zonesError?.message ?? '/api/v1/zones is currently unavailable.'
        } Offline pilot fixtures are not exported during partial API failures.`
      );
      return;
    }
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
    if (hasLiveOpt && activeOpt) {
      const header =
        'candidate_id,candidate_name,zone_id,site_type,capex_inr,capacity_kw,charger_count,data_status,cost_basis,grid_feasibility,routing_method\n';
      const body = activeOpt.selected_candidates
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
            activeOpt.routing_method ?? '',
          ]
            .map(csvCell)
            .join(',')
        )
        .join('\n');
      downloadBlob('evbharat_selected_candidates_live.csv', header + body, 'text/csv;charset=utf-8;');
      markDownloaded('sites-csv');
      return;
    }

    if (!isOfflineFallback) {
      setExportError(
        `Site Recommendations CSV unavailable: ${
          backendData.optimisationError?.message ?? '/api/v1/optimisation/run is currently unavailable.'
        } Offline pilot fixtures are not exported during partial API failures.`
      );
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
    : isOfflineFallback
    ? CHARGING_STATIONS.length
    : '—';
  const zoneCountDisplay = hasLiveZones
    ? backendData.zones?.pagination?.total ?? backendData.zones?.features.length ?? 0
    : isOfflineFallback
    ? PUNE_ZONES.length
    : '—';
  const siteCountDisplay = hasLiveOpt
    ? activeOpt?.selected_candidates.length ?? 0
    : isOfflineFallback
    ? SITE_RECOMMENDATIONS.length
    : '—';
  const highCount = zoneRows.filter((r) => (r.gai ?? 0) >= 70).length;

  const exportCards = [
    {
      key: 'backend-geojson',
      title: 'Backend MCLP GeoJSON Export',
      desc: `Live POST ${API_BASE_URL}/api/v1/exports/optimisation/geojson for active scenario (₹${budgetLakh} L / ${maxTravelMinutes} min / ${avgSpeedKmph} km/h).`,
      btnLabel: exportingKey === 'backend-geojson' ? 'Exporting...' : 'Export API GeoJSON',
      badge: 'Live FastAPI',
      icon: Download,
      action: exportBackendGeoJson,
      disabled: false,
    },
    {
      key: 'backend-csv',
      title: 'Backend MCLP CSV Export',
      desc: `Live POST ${API_BASE_URL}/api/v1/exports/optimisation/csv for ₹${budgetLakh} L / ${maxTravelMinutes} min / ${avgSpeedKmph} km/h.`,
      btnLabel: exportingKey === 'backend-csv' ? 'Exporting...' : 'Export API CSV',
      badge: 'Live FastAPI',
      icon: FileSpreadsheet,
      action: exportBackendCsv,
      disabled: false,
    },
    {
      key: 'stations-csv',
      title: 'Station Registry Export',
      desc: hasLiveStations
        ? `Exports all ${stationCountDisplay} live PostGIS station records (${backendData.stationSummary.osmCount} OSM + ${backendData.stationSummary.syntheticCount} synthetic) with QA & provenance fields.`
        : isOfflineFallback
        ? 'Backend offline — exports local synthetic pilot station fixture table.'
        : 'Stations endpoint unavailable — pilot fixtures are not substituted during partial API failures.',
      btnLabel: 'Export Stations CSV',
      badge: hasLiveStations
        ? 'Live DB Data'
        : isOfflineFallback
        ? 'Offline Fixture'
        : 'API Unavailable',
      icon: FileSpreadsheet,
      action: exportStationsCsv,
      disabled: !hasLiveStations && !isOfflineFallback,
    },
    {
      key: 'zones-csv',
      title: 'Zone Analysis Summary',
      desc: hasLiveZones
        ? `All ${zoneCountDisplay} canonical planning zones from /api/v1/zones with provenance & illustrative GAI.`
        : isOfflineFallback
        ? 'All 10 pilot analysis zones with illustrative demand & GAI score.'
        : 'Zones endpoint unavailable — pilot fixtures are not substituted during partial API failures.',
      btnLabel: 'Export Zones CSV',
      badge: hasLiveZones
        ? 'Live Zones + Pilot GAI'
        : isOfflineFallback
        ? 'Offline Fixture'
        : 'API Unavailable',
      icon: FileSpreadsheet,
      action: exportZonesCsv,
      disabled: !hasLiveZones && !isOfflineFallback,
    },
    {
      key: 'sites-csv',
      title: 'Site Recommendations Shortlist',
      desc: hasLiveOpt
        ? `Exports the ${siteCountDisplay} backend MCLP selected candidates for the active scenario (₹${budgetLakh} L / ${maxTravelMinutes} min / ${avgSpeedKmph} km/h).`
        : isOfflineFallback
        ? 'Offline candidate hub shortlist with estimated capex (₹ Lakh).'
        : 'Optimisation endpoint unavailable — pilot fixtures are not substituted during partial API failures.',
      btnLabel: 'Export Sites CSV',
      badge: hasLiveOpt
        ? 'Live MCLP'
        : isOfflineFallback
        ? 'Offline Fixture'
        : 'API Unavailable',
      icon: Download,
      action: exportSitesCsv,
      disabled: !hasLiveOpt && !isOfflineFallback,
    },
    {
      key: 'exec-pdf',
      title: 'Executive Summary Brief',
      desc: 'Printable policy brief covering Pune fleet growth, GAI rankings & investment mix.',
      btnLabel: 'Print / Save PDF',
      badge: 'Browser Print',
      icon: FileText,
      action: () => handlePrintPdf('exec-pdf'),
      disabled: false,
    },
    {
      key: 'gap-pdf',
      title: 'Charging Gap Assessment Report',
      desc: 'Component-wise GAI breakdown with current AHP sensitivity weights.',
      btnLabel: 'Print / Save PDF',
      badge: 'Browser Print',
      icon: Printer,
      action: () => handlePrintPdf('gap-pdf'),
      disabled: false,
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
              {hasLiveZones ? 'Live Zones' : isOfflineFallback ? 'Pilot Zones' : 'Zones N/A'}
            </div>
          </div>
          <div>
            <div className="text-sm font-extrabold text-emerald-300">{stationCountDisplay}</div>
            <div className="text-[10px] text-slate-300">
              {hasLiveStations ? 'DB Stations' : isOfflineFallback ? 'Fixtures' : 'Stations N/A'}
            </div>
          </div>
          <div>
            <div className="text-sm font-extrabold text-emerald-300">{siteCountDisplay}</div>
            <div className="text-[10px] text-slate-300">
              {hasLiveOpt ? 'MCLP Hubs' : isOfflineFallback ? 'Pilot Sites' : 'MCLP N/A'}
            </div>
          </div>
          <div>
            <div className="text-sm font-extrabold text-rose-300">{highCount}</div>
            <div className="text-[10px] text-slate-300">High Gap*</div>
          </div>
        </div>
      </section>

      {/* Scenario Parameters for Backend MCLP Export */}
      <section className="no-print rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#0a1d42]">
              Shared Active MCLP Scenario Parameters
            </h2>
            <p className="text-[11px] text-slate-500">
              Synchronized across Sites, Maps, Overview, and Reports — updates trigger live HiGHS solves and matching exports on {API_BASE_URL}.
            </p>
          </div>
          <span className="font-mono text-[11px] text-slate-500">
            budget_inr={scenarioPayload.budget_inr.toLocaleString()} · travel={maxTravelMinutes}m · speed={avgSpeedKmph}km/h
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
              onChange={(e) =>
                backendData.updateScenario({ budgetLakh: Math.max(0, Number(e.target.value) || 0) })
              }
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
              onChange={(e) =>
                backendData.updateScenario({
                  maxTravelMinutes: Math.min(60, Math.max(1, Number(e.target.value) || 15)),
                })
              }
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
              onChange={(e) =>
                backendData.updateScenario({
                  avgSpeedKmph: Math.min(80, Math.max(1, Number(e.target.value) || 25)),
                })
              }
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-[#0b1f44]"
            />
          </label>
        </div>
        {hasLiveOpt && activeOpt && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl bg-emerald-50/70 border border-emerald-200 px-3 py-2 text-[11px] text-emerald-950">
            <span>
              <b>Active Run:</b> {activeOpt.selected_candidates.length} hubs selected
            </span>
            <span>·</span>
            <span>
              <b>Coverage:</b> {activeOpt.coverage_percentage.toFixed(1)}% ({activeOpt.covered_zone_ids.length} zones)
            </span>
            <span>·</span>
            <span>
              <b>Allocated:</b> ₹{(activeOpt.total_cost_inr / 100000).toFixed(1)} L
            </span>
            <span>·</span>
            <span className="font-mono">{activeOpt.routing_method ?? 'haversine_circuity_estimate'}</span>
          </div>
        )}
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
                disabled={isBusy || card.disabled}
                className={`w-full inline-flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-bold transition disabled:opacity-50 disabled:cursor-not-allowed ${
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
              Zone-wise Analysis Summary (
              {hasLiveZones
                ? 'Live Canonical Zones'
                : isOfflineFallback
                ? 'Offline Pilot Zones'
                : 'Zones Unavailable'}
              )
            </h3>
            <p className="text-xs text-slate-500">
              {hasLiveZones
                ? 'Zone codes, names, and provenance come from /api/v1/zones; EV/demand/GAI columns are illustrative pilot model estimates until analytics endpoints are integrated.'
                : isOfflineFallback
                ? 'Offline pilot fixture table reflecting current AHP GAI weights across 10 Pune District zones.'
                : 'The /api/v1/zones endpoint is unavailable; offline pilot fixtures are not substituted during partial API failures.'}
            </p>
          </div>
          <button
            onClick={exportZonesCsv}
            disabled={!hasLiveZones && !isOfflineFallback}
            className="no-print inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-[#0b1f44] hover:border-emerald-500 hover:bg-emerald-50 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Download className="h-3.5 w-3.5" /> CSV
          </button>
        </div>

        {zoneRows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-xs text-slate-600 space-y-1">
            <div className="font-bold text-[#0b1f44]">
              {hasLiveZones
                ? 'No planning zones returned by /api/v1/zones'
                : backendData.loading
                ? 'Loading canonical planning zones…'
                : 'Planning zones unavailable'}
            </div>
            <p>
              {hasLiveZones
                ? 'The live API returned 0 zone records. Pilot demo zones are intentionally not substituted.'
                : backendData.zonesError?.message ??
                  'Unable to load zones from the backend API. Retry once the database is reachable.'}
            </p>
          </div>
        ) : (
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
        )}
      </section>

      <div className="no-print rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 flex items-center gap-2 text-xs text-emerald-900">
        <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
        The two Backend MCLP GeoJSON/CSV export cards call live FastAPI endpoints on{' '}
        <span className="font-mono font-semibold">{API_BASE_URL}</span>; Station Registry &amp; Zone CSVs export live API records when connected; PDF briefs print directly in the browser.
      </div>
    </div>
  );
};
