import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Database,
  ExternalLink,
  FlaskConical,
  GitMerge,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  CHARGING_STATIONS,
  DATA_SOURCES_PIPELINE,
} from '../data/puneData';
import { BackendDataState } from '../hooks/useBackendData';
import { API_BASE_URL, fetchStationDetail } from '../services/api';
import { StationFeature, StationRead } from '../types/api';
import {
  ProvenanceCategory,
  classifyStationProvenance,
  formatOptionalValue,
} from '../utils/zoneMapping';

interface DataViewProps {
  globalSearch: string;
  onChangeGlobalSearch: (val: string) => void;
  backendData: BackendDataState;
  demoMode: boolean;
  onToggleDemoMode: (enabled: boolean) => void;
}

type SortKey =
  | 'name'
  | 'operator'
  | 'powerKw'
  | 'connectorsCount'
  | 'reportedStatus'
  | 'qaStatus'
  | 'accessibility'
  | 'sourceName'
  | 'provenance';

interface NormalizedStationRow {
  rowKey: string;
  apiId: number | null;
  name: string;
  operator: string | null;
  powerKw: number | null;
  connectorsCount: number | null;
  connectorsRaw: unknown[];
  reportedStatus: string;
  qaStatus: string;
  qaFlags: string[];
  accessibility: string;
  accessClassification: string | null;
  sourceId: string | null;
  sourceName: string;
  sourceRecordId: string;
  sourceUrl: string | null;
  effectiveDate: string | null;
  fetchedAt: string | null;
  dataStatus: string | null;
  isSynthetic: boolean;
  provenanceCategory: ProvenanceCategory;
  provenanceLabel: string;
  provenanceShortLabel: string;
  provenanceBadgeClass: string;
  provenanceDescription: string;
  lat: number;
  lng: number;
  isFromBackend: boolean;
  utmCoord?: string;
  mergedSourcesCount?: number;
  clusterEpsM?: number;
}

function normalizeApiStation(f: StationFeature): NormalizedStationRow {
  const p = f.properties;
  const prov = classifyStationProvenance(p);
  const connectorsList = Array.isArray(p.connectors) ? p.connectors : [];
  return {
    rowKey: `api-${f.id}`,
    apiId: f.id,
    name: p.station_name || `Station #${f.id}`,
    operator: p.operator ?? null,
    powerKw: p.total_power_kw ?? null,
    connectorsCount: connectorsList.length > 0 ? connectorsList.length : null,
    connectorsRaw: connectorsList,
    reportedStatus: p.reported_status || 'unknown',
    qaStatus: p.qa_status || 'unknown',
    qaFlags: Array.isArray(p.qa_flags) ? p.qa_flags : [],
    accessibility: p.station_accessibility || 'unknown',
    accessClassification: p.access_classification ?? null,
    sourceId: p.source_id ?? null,
    sourceName: p.source_name || 'Unknown source',
    sourceRecordId: p.source_record_id || String(f.id),
    sourceUrl: p.source_url ?? null,
    effectiveDate: p.effective_date ?? null,
    fetchedAt: p.fetched_at ?? null,
    dataStatus: p.data_status ?? null,
    isSynthetic: Boolean(p.is_synthetic),
    provenanceCategory: prov.category,
    provenanceLabel: prov.label,
    provenanceShortLabel: prov.shortLabel,
    provenanceBadgeClass: prov.badgeClass,
    provenanceDescription: prov.description,
    lat: f.geometry.coordinates[1],
    lng: f.geometry.coordinates[0],
    isFromBackend: true,
  };
}

function normalizeFallbackStations(): NormalizedStationRow[] {
  return CHARGING_STATIONS.map((s) => ({
    rowKey: `fixture-${s.id}`,
    apiId: null,
    name: s.name,
    operator: s.operator,
    powerKw: s.powerKw,
    connectorsCount: s.connectors,
    connectorsRaw: [],
    reportedStatus: s.status,
    qaStatus: 'pilot_fixture',
    qaFlags: [],
    accessibility: 'yes',
    accessClassification: 'UNVERIFIED',
    sourceId: 'LOCAL-FIXTURE',
    sourceName: `${s.source} (Local Pilot Fixture)`,
    sourceRecordId: s.id,
    sourceUrl: null,
    effectiveDate: s.verifiedDate,
    fetchedAt: null,
    dataStatus: 'synthetic_demo',
    isSynthetic: true,
    provenanceCategory: 'synthetic',
    provenanceLabel: 'Offline Pilot Fixture (Synthetic)',
    provenanceShortLabel: 'Pilot Fixture',
    provenanceBadgeClass: 'bg-purple-50 text-purple-800 border border-purple-200',
    provenanceDescription:
      'Static local fixture displayed only in explicit Illustrative Demo Mode.',
    lat: s.lat,
    lng: s.lng,
    isFromBackend: false,
    utmCoord: s.utmCoord,
    mergedSourcesCount: s.mergedSourcesCount,
    clusterEpsM: s.clusterEpsM,
  }));
}

export const DataView: React.FC<DataViewProps> = ({
  globalSearch,
  onChangeGlobalSearch,
  backendData,
  demoMode,
  onToggleDemoMode,
}) => {
  const [provenanceFilter, setProvenanceFilter] = useState<'all' | 'actual' | 'unverified' | 'synthetic'>('all');
  const [accessFilter, setAccessFilter] = useState<string>('all');
  const [qaFilter, setQaFilter] = useState<string>('all');
  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [selectedRow, setSelectedRow] = useState<NormalizedStationRow | null>(null);
  const [stationDetail, setStationDetail] = useState<StationRead | null>(null);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [showPipeline, setShowPipeline] = useState(false);

  const pageSize = 10;
  const hasLiveStations = !demoMode && backendData.stations !== null;

  useEffect(() => {
    if (!selectedRow || selectedRow.apiId === null) {
      setStationDetail(null);
      setDetailLoading(false);
      setDetailError(null);
      return;
    }
    let active = true;
    setDetailLoading(true);
    setDetailError(null);
    setStationDetail(null);
    fetchStationDetail(selectedRow.apiId)
      .then((res) => {
        if (!active) return;
        if (res.ok) {
          setStationDetail(res.data);
        } else {
          setDetailError(res.error.message);
        }
      })
      .finally(() => {
        if (active) setDetailLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedRow]);

  const rows = useMemo<NormalizedStationRow[]>(() => {
    if (demoMode) {
      return normalizeFallbackStations();
    }
    if (hasLiveStations) {
      return (backendData.stations?.features ?? []).map(normalizeApiStation);
    }
    return [];
  }, [demoMode, hasLiveStations, backendData.stations]);

  const filtered = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    const list = rows.filter((s) => {
      if (provenanceFilter === 'actual' && s.isSynthetic) return false;
      if (provenanceFilter === 'synthetic' && !s.isSynthetic) return false;
      if (provenanceFilter === 'unverified' && s.provenanceCategory !== 'unverified_source') {
        return false;
      }
      if (accessFilter !== 'all' && s.accessibility.toLowerCase() !== accessFilter) return false;
      if (qaFilter !== 'all' && s.qaStatus.toLowerCase() !== qaFilter) return false;
      if (
        q &&
        !`${s.name} ${s.operator ?? ''} ${s.sourceName} ${s.sourceId ?? ''} ${s.sourceRecordId} ${s.reportedStatus} ${s.qaStatus} ${s.accessibility}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });

    list.sort((a, b) => {
      const compareNullableNum = (x: number | null, y: number | null) => {
        if (x === null && y === null) return 0;
        if (x === null) return 1;
        if (y === null) return -1;
        return sortDir === 'asc' ? x - y : y - x;
      };
      if (sortKey === 'powerKw') return compareNullableNum(a.powerKw, b.powerKw);
      if (sortKey === 'connectorsCount') return compareNullableNum(a.connectorsCount, b.connectorsCount);

      const getVal = (row: NormalizedStationRow): string => {
        switch (sortKey) {
          case 'name':
            return row.name;
          case 'operator':
            return row.operator ?? 'zzz';
          case 'reportedStatus':
            return row.reportedStatus;
          case 'qaStatus':
            return row.qaStatus;
          case 'accessibility':
            return row.accessibility;
          case 'sourceName':
            return row.sourceName;
          case 'provenance':
            return row.provenanceLabel;
          default:
            return row.name;
        }
      };
      const av = getVal(a);
      const bv = getVal(b);
      return sortDir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
    });
    return list;
  }, [rows, globalSearch, provenanceFilter, accessFilter, qaFilter, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
    setPage(1);
  };

  return (
    <div className="space-y-5">
      {/* Navy Header Band */}
      <section className="rounded-2xl border border-[#163469] bg-gradient-to-r from-[#0a1d42] via-[#102c5e] to-[#0c244f] p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 shadow-md">
        <div>
          {!demoMode && (
            <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-300">
              <Database className="h-3.5 w-3.5" />
              {hasLiveStations ? 'Live PostGIS Station Register (/api/v1/stations)' : 'Canonical Station Register'}
            </div>
          )}
          <h1 className="text-xl sm:text-2xl font-bold text-white">
            {demoMode ? 'Charging Stations' : 'Station Data Explorer & Provenance Ledger'}
          </h1>
          {!demoMode && (
            <p className="text-xs sm:text-sm text-slate-200">
              Null power/status values are preserved as unavailable (never coerced to zero). Reported status, QA status, and synthetic flags are shown separately.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!demoMode && (
            <button
              onClick={backendData.refresh}
              disabled={backendData.loading}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-50 transition"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${backendData.loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          )}
          <button
            onClick={() => setShowPipeline((v) => !v)}
            className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-xs font-bold transition ${
              showPipeline
                ? 'border-emerald-400 bg-emerald-500 text-white'
                : 'border-white/25 bg-white/10 text-white hover:bg-white/20'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            {showPipeline ? 'Hide Sources' : 'Data Sources'}
          </button>
        </div>
      </section>

      {/* Live Source Breakdown Strip */}
      {hasLiveStations && (
        <section className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Total DB Records
            </div>
            <div className="text-2xl font-black text-[#0b1f44] tabular-nums mt-0.5">
              {backendData.stationSummary.total}
            </div>
            <div className="text-[11px] text-slate-500">
              {backendData.stationSummary.nonSyntheticCount} non-synthetic +{' '}
              {backendData.stationSummary.syntheticCount} synthetic
            </div>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 shadow-sm">
            <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">
              Non-Synthetic Records
            </div>
            <div className="text-2xl font-black text-emerald-700 tabular-nums mt-0.5">
              {backendData.stationSummary.nonSyntheticCount}
            </div>
            <div className="text-[11px] text-emerald-800/80">
              {backendData.stationSummary.osmCount} OpenStreetMap (is_synthetic=false)
            </div>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5 shadow-sm">
            <div className="text-[11px] font-bold uppercase tracking-wider text-amber-800">
              Unverified / Unknown Specs
            </div>
            <div className="text-2xl font-black text-amber-700 tabular-nums mt-0.5">
              {backendData.stationSummary.unknownPowerCount}
            </div>
            <div className="text-[11px] text-amber-800/80">
              Null power · {backendData.stationSummary.unknownStatusCount} unknown status
            </div>
          </div>
          <div className="rounded-xl border border-purple-200 bg-purple-50/60 p-3.5 shadow-sm">
            <div className="text-[11px] font-bold uppercase tracking-wider text-purple-800">
              Synthetic Records
            </div>
            <div className="text-2xl font-black text-purple-700 tabular-nums mt-0.5">
              {backendData.stationSummary.syntheticCount}
            </div>
            <div className="text-[11px] text-purple-800/80">Explicit is_synthetic=true records</div>
          </div>
        </section>
      )}

      {/* Optional Pipeline Sources Table */}
      {showPipeline && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3 shadow-sm">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-[#0b1f44]">
              Main Data Sources &amp; Access Status (EV-Bharat Pipeline)
            </h3>
            <span className="text-xs text-slate-500">
              {DATA_SOURCES_PIPELINE.length} Reference Feeds
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                  <th className="py-2 pr-4">Source</th>
                  <th className="py-2 px-3">Contribution</th>
                  <th className="py-2 px-3">Access</th>
                  <th className="py-2 pl-3">Next Verification Step</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {DATA_SOURCES_PIPELINE.map((src) => (
                  <tr key={src.source} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-4 font-bold text-[#0b1f44]">{src.source}</td>
                    <td className="py-2.5 px-3 text-slate-600">{src.contributes}</td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          src.status.startsWith('Open')
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : src.status === 'Conditional'
                            ? 'bg-[#0a1d42]/10 text-[#0a1d42] border border-[#0a1d42]/20'
                            : src.status === 'Restricted'
                            ? 'bg-amber-50 text-amber-800 border border-amber-200'
                            : 'bg-rose-50 text-rose-700 border border-rose-200'
                        }`}
                      >
                        {src.status}
                      </span>
                    </td>
                    <td className="py-2.5 pl-3 text-slate-500">{src.nextStep}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Loading / Error / Unavailable Banner */}
      {!demoMode && backendData.loading && !hasLiveStations && (
        <div className="rounded-2xl border border-sky-200 bg-sky-50 px-5 py-6 flex items-center gap-3 text-sm text-sky-900 shadow-sm">
          <Loader2 className="h-5 w-5 animate-spin text-sky-600 shrink-0" />
          <div>
            <div className="font-bold">Loading live charging stations from {API_BASE_URL}/api/v1/stations…</div>
            <div className="text-xs text-sky-800">Fetching station geometry, QA status, accessibility, and source provenance.</div>
          </div>
        </div>
      )}

      {!demoMode && !backendData.loading && !hasLiveStations && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-5 space-y-3 shadow-sm">
          <div className="flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="space-y-1 flex-1">
              <div className="text-sm font-bold text-amber-950">
                {backendData.stationsError?.kind === 'unavailable'
                  ? 'Station Database Temporarily Unavailable (HTTP 503)'
                  : 'Live Station API Unavailable'}
              </div>
              <p className="text-xs text-amber-900">
                {backendData.stationsError?.message ??
                  `Could not load /api/v1/stations from ${API_BASE_URL}. Local demo fixtures are never substituted in Real-Data Mode.`}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 pl-8">
            <button
              type="button"
              onClick={backendData.refresh}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-700 hover:bg-amber-800 px-3.5 py-1.5 text-xs font-bold text-white transition"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry Live API
            </button>
            <button
              type="button"
              onClick={() => onToggleDemoMode(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-purple-300 bg-purple-50 hover:bg-purple-100 px-3.5 py-1.5 text-xs font-bold text-purple-800 transition"
            >
              <FlaskConical className="h-3.5 w-3.5" />
              Switch to Illustrative Demo Mode
            </button>
          </div>
        </div>
      )}

      {demoMode && (
        <div className="rounded-2xl border border-purple-200 bg-purple-50 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-purple-950">
          <span>
            <b>Illustrative Demo Mode:</b> Showing {rows.length} static local pilot station
            fixtures (<code>is_synthetic=true</code>).
          </span>
          <button
            type="button"
            onClick={() => onToggleDemoMode(false)}
            className="inline-flex items-center gap-1 rounded-lg bg-purple-700 hover:bg-purple-800 px-3 py-1 text-[11px] font-bold text-white transition"
          >
            <ShieldCheck className="h-3 w-3" />
            Return to Real-Data Mode
          </button>
        </div>
      )}

      {/* Filter Bar */}
      {(hasLiveStations || demoMode) && (
        <>
          <section className="rounded-2xl border border-slate-200 bg-white p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-center shadow-sm">
            <div className="lg:col-span-2 relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={globalSearch}
                onChange={(e) => {
                  onChangeGlobalSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search station name, operator, source ID, record ID..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-8 pr-3 py-2 text-xs text-[#0b1f44] placeholder-slate-400 focus:outline-none focus:bg-white focus:border-emerald-500"
              />
            </div>

            <select
              value={provenanceFilter}
              onChange={(e) => {
                setProvenanceFilter(e.target.value as 'all' | 'actual' | 'unverified' | 'synthetic');
                setPage(1);
              }}
              aria-label="Filter by data provenance"
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-[#0b1f44] focus:outline-none focus:bg-white focus:border-emerald-500"
            >
              <option value="all">All Provenance ({rows.length})</option>
              <option value="actual">Actual Source (is_synthetic=false)</option>
              <option value="unverified">Actual · Unverified/Unknown Specs</option>
              <option value="synthetic">Synthetic Samples (is_synthetic=true)</option>
            </select>

            <select
              value={accessFilter}
              onChange={(e) => {
                setAccessFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by station accessibility"
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-[#0b1f44] focus:outline-none focus:bg-white focus:border-emerald-500"
            >
              <option value="all">All Accessibility</option>
              <option value="yes">Public (access=yes)</option>
              <option value="customers">Customers Only</option>
              <option value="private">Private</option>
              <option value="unknown">Unknown</option>
            </select>

            <select
              value={qaFilter}
              onChange={(e) => {
                setQaFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by QA status"
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-[#0b1f44] focus:outline-none focus:bg-white focus:border-emerald-500"
            >
              <option value="all">All QA Statuses</option>
              <option value="passed">QA: Passed</option>
              <option value="needs_review">QA: Needs Review</option>
              <option value="rejected">QA: Rejected</option>
            </select>
          </section>

          {/* Station Table */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <span>
                Showing <b className="text-[#0b1f44]">{filtered.length}</b> of{' '}
                <b>{rows.length}</b>{' '}
                {hasLiveStations ? 'live database stations' : 'offline synthetic pilot fixtures'}
              </span>
              <span className="text-slate-500">
                Page {safePage} of {totalPages} · Click any row for full provenance
              </span>
            </div>

            {filtered.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-10 text-center space-y-2">
                <ShieldAlert className="h-6 w-6 text-slate-400 mx-auto" />
                <div className="text-sm font-bold text-[#0b1f44]">
                  {rows.length === 0
                    ? 'No stations returned by /api/v1/stations'
                    : 'No station records match the active filters'}
                </div>
                <p className="text-xs text-slate-500">
                  {rows.length === 0
                    ? 'The database query succeeded with 0 records. Run the OSM station loader to populate the development database.'
                    : 'Clear or broaden your search, provenance, accessibility, or QA status filters.'}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                      {(
                        [
                          ['name', 'Station'],
                          ['provenance', 'Data Provenance'],
                          ['operator', 'Operator'],
                          ['powerKw', 'Power (kW)'],
                          ['reportedStatus', 'Reported Status'],
                          ['qaStatus', 'QA Status'],
                          ['accessibility', 'Access'],
                          ['sourceName', 'Source'],
                        ] as [SortKey, string][]
                      ).map(([key, label]) => (
                        <th
                          key={key}
                          onClick={() => handleSort(key)}
                          className="py-2.5 px-2.5 cursor-pointer hover:text-emerald-700 select-none whitespace-nowrap"
                        >
                          <span className="inline-flex items-center gap-1">
                            {label}
                            <ArrowUpDown className="h-3 w-3 opacity-60" />
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {paginated.map((stn) => (
                      <tr
                        key={stn.rowKey}
                        onClick={() => setSelectedRow(stn)}
                        className="cursor-pointer hover:bg-emerald-50/50 transition"
                      >
                        <td className="py-3 px-2.5 font-semibold text-[#0b1f44]">
                          <div>{stn.name}</div>
                          <div className="text-[10px] font-mono text-slate-400">
                            {stn.apiId !== null ? `#${stn.apiId} · ` : ''}
                            {stn.sourceRecordId}
                          </div>
                        </td>
                        <td className="py-3 px-2.5 whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${stn.provenanceBadgeClass}`}
                            title={stn.provenanceDescription}
                          >
                            {stn.provenanceShortLabel}
                          </span>
                        </td>
                        <td className="py-3 px-2.5 text-slate-600">
                          {stn.operator ?? (
                            <span className="italic text-slate-400" title="Unavailable (null)">
                              N/A
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-2.5 font-mono text-slate-700 whitespace-nowrap">
                          {stn.powerKw !== null ? (
                            `${stn.powerKw} kW`
                          ) : (
                            <span className="italic text-slate-400 font-sans" title="Unavailable (null)">
                              N/A
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-2.5 whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              stn.reportedStatus.toLowerCase().includes('oper') ||
                              stn.reportedStatus.toLowerCase() === 'active'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : stn.reportedStatus.toLowerCase() === 'unknown'
                                ? 'bg-slate-100 text-slate-600 border border-slate-200'
                                : 'bg-amber-50 text-amber-800 border border-amber-200'
                            }`}
                          >
                            {stn.reportedStatus}
                          </span>
                        </td>
                        <td className="py-3 px-2.5 whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              stn.qaStatus === 'passed'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : stn.qaStatus === 'needs_review'
                                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                : stn.qaStatus === 'rejected'
                                ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                : 'bg-slate-100 text-slate-600 border border-slate-200'
                            }`}
                          >
                            {stn.qaStatus}
                          </span>
                        </td>
                        <td className="py-3 px-2.5 font-mono text-slate-600 whitespace-nowrap">
                          {stn.accessibility}
                        </td>
                        <td className="py-3 px-2.5 text-slate-500">
                          <div className="truncate max-w-[160px]" title={stn.sourceName}>
                            {stn.sourceName}
                          </div>
                          {stn.sourceId && (
                            <div className="text-[10px] font-mono text-slate-400">{stn.sourceId}</div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pagination */}
            {filtered.length > pageSize && (
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#0b1f44] disabled:opacity-40 hover:border-emerald-500"
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Prev
                </button>
                <button
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#0b1f44] disabled:opacity-40 hover:border-emerald-500"
                >
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </section>
        </>
      )}

      {/* Station Provenance Detail Modal (backed by GET /api/v1/stations/{id}) */}
      {selectedRow && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setSelectedRow(null)}
          className="fixed inset-0 z-[1000] bg-[#0a1d42]/65 backdrop-blur-md flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-xl w-full rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-[#0f2d63]">
                    {selectedRow.apiId !== null ? `ID #${selectedRow.apiId}` : selectedRow.sourceRecordId}
                  </span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${selectedRow.provenanceBadgeClass}`}>
                    {selectedRow.provenanceLabel}
                  </span>
                </div>
                <h3 className="text-lg font-bold text-[#0b1f44]">
                  {stationDetail?.station_name ?? selectedRow.name}
                </h3>
                <p className="text-xs text-slate-500">
                  Operator: <b>{formatOptionalValue(stationDetail?.operator ?? selectedRow.operator)}</b>
                </p>
              </div>
              <button
                onClick={() => setSelectedRow(null)}
                aria-label="Close station details"
                className="rounded-xl bg-slate-100 border border-slate-200 p-2 text-slate-600 hover:text-[#0b1f44]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {detailLoading && (
              <div className="rounded-xl bg-sky-50 border border-sky-200 px-3 py-2 text-xs text-sky-900 flex items-center gap-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Fetching live record details from /api/v1/stations/{selectedRow.apiId}…
              </div>
            )}

            {detailError && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
                Detail fetch warning: {detailError} (showing list record fields below).
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <div className="text-slate-500">Total Power (kW)</div>
                <div className="text-sm font-bold text-[#0f2d63] mt-0.5">
                  {formatOptionalValue(
                    stationDetail ? stationDetail.total_power_kw : selectedRow.powerKw,
                    ' kW'
                  )}
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <div className="text-slate-500">Reported Status / QA Status</div>
                <div className="text-sm font-bold text-[#0b1f44] mt-0.5">
                  {stationDetail?.reported_status ?? selectedRow.reportedStatus} ·{' '}
                  <span className="text-emerald-700">{stationDetail?.qa_status ?? selectedRow.qaStatus}</span>
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <div className="text-slate-500">Accessibility / Classification</div>
                <div className="text-sm font-bold text-[#0b1f44] mt-0.5">
                  access={stationDetail?.station_accessibility ?? selectedRow.accessibility} ·{' '}
                  {formatOptionalValue(stationDetail?.access_classification ?? selectedRow.accessClassification)}
                </div>
              </div>
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3">
                <div className="text-emerald-800">WGS84 Coordinates</div>
                <div className="text-xs font-mono font-bold text-emerald-700 mt-0.5">
                  {selectedRow.lat.toFixed(5)}, {selectedRow.lng.toFixed(5)}
                </div>
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs space-y-1.5">
              <div className="font-bold text-[#0b1f44] flex items-center gap-1.5">
                <GitMerge className="h-3.5 w-3.5 text-emerald-600" />
                Source Provenance &amp; Audit Fields
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-slate-700">
                <div>Source ID: <b className="font-mono">{formatOptionalValue(stationDetail?.source_id ?? selectedRow.sourceId)}</b></div>
                <div>Source Name: <b>{stationDetail?.source_name ?? selectedRow.sourceName}</b></div>
                <div>Record ID: <b className="font-mono">{stationDetail?.source_record_id ?? selectedRow.sourceRecordId}</b></div>
                <div>is_synthetic: <b className="font-mono">{String(stationDetail?.is_synthetic ?? selectedRow.isSynthetic)}</b></div>
                <div>data_status: <b className="font-mono">{formatOptionalValue(stationDetail?.data_status ?? selectedRow.dataStatus)}</b></div>
                <div>Effective Date: <b className="font-mono">{formatOptionalValue(stationDetail?.effective_date ?? selectedRow.effectiveDate)}</b></div>
                <div>Fetched At: <b className="font-mono">{formatOptionalValue(stationDetail?.fetched_at ?? selectedRow.fetchedAt)}</b></div>
                <div>
                  QA Flags:{' '}
                  <b className="font-mono">
                    {(stationDetail?.qa_flags ?? selectedRow.qaFlags).length > 0
                      ? (stationDetail?.qa_flags ?? selectedRow.qaFlags).join(', ')
                      : 'None'}
                  </b>
                </div>
              </div>
              {(stationDetail?.source_url ?? selectedRow.sourceUrl) && (
                <a
                  href={(stationDetail?.source_url ?? selectedRow.sourceUrl) as string}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-emerald-700 font-semibold hover:underline pt-1"
                >
                  Open Source Reference <ExternalLink className="h-3 w-3" />
                </a>
              )}
              <p className="text-[11px] text-slate-500 pt-1">
                {selectedRow.provenanceDescription}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
