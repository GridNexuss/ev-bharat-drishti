import React, { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Database,
  GitMerge,
  Layers,
  Search,
  X,
} from 'lucide-react';
import {
  CHARGING_STATIONS,
  ChargingStation,
  DATA_SOURCES_PIPELINE,
  PUNE_ZONES,
} from '../data/puneData';

interface DataViewProps {
  globalSearch: string;
  onChangeGlobalSearch: (val: string) => void;
}

type SortKey =
  | 'name'
  | 'zoneName'
  | 'chargerType'
  | 'powerKw'
  | 'connectors'
  | 'status'
  | 'operator'
  | 'source'
  | 'verifiedDate';

export const DataView: React.FC<DataViewProps> = ({
  globalSearch,
  onChangeGlobalSearch,
}) => {
  const [zoneFilter, setZoneFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortKey, setSortKey] = useState<SortKey>('powerKw');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [selectedStation, setSelectedStation] = useState<ChargingStation | null>(null);
  const [showPipeline, setShowPipeline] = useState(false);

  const pageSize = 8;

  const filtered = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    const list = CHARGING_STATIONS.filter((s) => {
      if (zoneFilter !== 'all' && s.zoneId !== zoneFilter) return false;
      if (typeFilter !== 'all' && s.chargerType !== typeFilter) return false;
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (
        q &&
        !`${s.name} ${s.zoneName} ${s.operator} ${s.source} ${s.id}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });

    list.sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      if (typeof av === 'number' && typeof bv === 'number') {
        return sortDir === 'asc' ? av - bv : bv - av;
      }
      return sortDir === 'asc'
        ? String(av).localeCompare(String(bv))
        : String(bv).localeCompare(String(av));
    });
    return list;
  }, [globalSearch, zoneFilter, typeFilter, statusFilter, sortKey, sortDir]);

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
      <section className="rounded-2xl border border-[#163469] bg-gradient-to-r from-[#0a1d42] via-[#102c5e] to-[#0c244f] p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 shadow-md">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-300">
            <Database className="h-3.5 w-3.5" />
            Unified Canonical Station Register
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-white mt-0.5">
            Station Data Explorer &amp; Deduplication Ledger
          </h1>
          <p className="text-xs sm:text-sm text-slate-200">
            Records merged within 50m (UTM 43N / EPSG:32643 DBSCAN). Click any station row to inspect provenance.
          </p>
        </div>

        <button
          onClick={() => setShowPipeline((v) => !v)}
          className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-xs font-bold transition ${
            showPipeline
              ? 'border-emerald-400 bg-emerald-500 text-white'
              : 'border-white/25 bg-white/10 text-white hover:bg-white/20'
          }`}
        >
          <Layers className="h-3.5 w-3.5" />
          {showPipeline ? 'Hide Pipeline Sources' : 'Pipeline Sources & Licences'}
        </button>
      </section>

      {/* Optional Pipeline Sources Table */}
      {showPipeline && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3 shadow-sm">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-[#0b1f44]">
              Main Data Sources &amp; Access Status (EV-Bharat Pipeline)
            </h3>
            <span className="text-xs text-slate-500">7 Primary Feeds</span>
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

      {/* Filter Bar */}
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
            placeholder="Filter by station, operator, zone, source..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-8 pr-3 py-2 text-xs text-[#0b1f44] placeholder-slate-400 focus:outline-none focus:bg-white focus:border-emerald-500"
          />
        </div>

        <select
          value={zoneFilter}
          onChange={(e) => {
            setZoneFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-[#0b1f44] focus:outline-none focus:bg-white focus:border-emerald-500"
        >
          <option value="all">All Zones (10)</option>
          {PUNE_ZONES.map((z) => (
            <option key={z.id} value={z.id}>
              {z.name}
            </option>
          ))}
        </select>

        <select
          value={typeFilter}
          onChange={(e) => {
            setTypeFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-[#0b1f44] focus:outline-none focus:bg-white focus:border-emerald-500"
        >
          <option value="all">All Charger Types</option>
          <option value="Slow (AC)">Slow (AC)</option>
          <option value="Fast (DC)">Fast (DC)</option>
          <option value="Ultra (DC)">Ultra (DC)</option>
        </select>

        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-[#0b1f44] focus:outline-none focus:bg-white focus:border-emerald-500"
        >
          <option value="all">All Statuses</option>
          <option value="Operational">Operational</option>
          <option value="Partially Operational">Partially Operational</option>
          <option value="Planned">Planned</option>
          <option value="Under Maintenance">Under Maintenance</option>
        </select>
      </section>

      {/* Station Table */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-sm">
        <div className="flex items-center justify-between text-xs text-slate-600">
          <span>
            Showing <b className="text-[#0b1f44]">{filtered.length}</b> of{' '}
            <b>{CHARGING_STATIONS.length}</b> sample canonical stations
          </span>
          <span className="text-slate-500">
            Page {safePage} of {totalPages}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                {(
                  [
                    ['name', 'Station'],
                    ['zoneName', 'Zone'],
                    ['chargerType', 'Charger'],
                    ['powerKw', 'Power (kW)'],
                    ['connectors', 'Connectors'],
                    ['status', 'Status'],
                    ['operator', 'Operator'],
                    ['source', 'Source'],
                    ['verifiedDate', 'Verified'],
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
                  key={stn.id}
                  onClick={() => setSelectedStation(stn)}
                  className="cursor-pointer hover:bg-emerald-50/50 transition"
                >
                  <td className="py-3 px-2.5 font-semibold text-[#0b1f44]">{stn.name}</td>
                  <td className="py-3 px-2.5 text-slate-600 whitespace-nowrap">{stn.zoneName}</td>
                  <td className="py-3 px-2.5 text-[#0f2d63] font-medium whitespace-nowrap">{stn.chargerType}</td>
                  <td className="py-3 px-2.5 font-mono text-slate-700">{stn.powerKw}</td>
                  <td className="py-3 px-2.5 font-mono text-slate-700">{stn.connectors}</td>
                  <td className="py-3 px-2.5 whitespace-nowrap">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        stn.status === 'Operational'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : stn.status === 'Partially Operational'
                          ? 'bg-[#0a1d42]/10 text-[#0a1d42] border border-[#0a1d42]/20'
                          : stn.status === 'Planned'
                          ? 'bg-amber-50 text-amber-800 border border-amber-200'
                          : 'bg-rose-50 text-rose-700 border border-rose-200'
                      }`}
                    >
                      {stn.status}
                    </span>
                  </td>
                  <td className="py-3 px-2.5 text-slate-600">{stn.operator}</td>
                  <td className="py-3 px-2.5 text-slate-500">{stn.source}</td>
                  <td className="py-3 px-2.5 font-mono text-slate-500 whitespace-nowrap">
                    {stn.verifiedDate}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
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
      </section>

      {/* Station Provenance & DBSCAN Modal */}
      {selectedStation && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setSelectedStation(null)}
          className="fixed inset-0 z-[1000] bg-[#0a1d42]/65 backdrop-blur-md flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-lg w-full rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="font-mono text-xs font-semibold text-[#0f2d63]">{selectedStation.id}</span>
                <h3 className="text-lg font-bold text-[#0b1f44] mt-0.5">{selectedStation.name}</h3>
                <p className="text-xs text-slate-500">
                  {selectedStation.zoneName} · {selectedStation.operator}
                </p>
              </div>
              <button
                onClick={() => setSelectedStation(null)}
                className="rounded-xl bg-slate-100 border border-slate-200 p-2 text-slate-600 hover:text-[#0b1f44]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <div className="text-slate-500">Rated Capacity</div>
                <div className="text-sm font-bold text-[#0f2d63] mt-0.5">
                  {selectedStation.powerKw} kW ({selectedStation.chargerType})
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <div className="text-slate-500">Connector Bays</div>
                <div className="text-sm font-bold text-[#0b1f44] mt-0.5">
                  {selectedStation.connectors} connectors
                </div>
              </div>
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3">
                <div className="text-emerald-800">WGS84 Coordinates</div>
                <div className="text-xs font-mono font-bold text-emerald-700 mt-0.5">
                  {selectedStation.lat.toFixed(4)}, {selectedStation.lng.toFixed(4)}
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <div className="text-slate-500">UTM 43N (EPSG:32643)</div>
                <div className="text-xs font-mono font-bold text-slate-700 mt-0.5">
                  {selectedStation.utmCoord}
                </div>
              </div>
            </div>

            <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3.5 text-xs space-y-1">
              <div className="font-bold text-emerald-800 flex items-center gap-1.5">
                <GitMerge className="h-3.5 w-3.5" />
                DBSCAN 50m Deduplication Provenance
              </div>
              <p className="text-slate-700">
                Canonical record consolidated from <b>{selectedStation.mergedSourcesCount}</b>{' '}
                source feed(s) ({selectedStation.source}) within cluster distance{' '}
                <b>{selectedStation.clusterEpsM} m</b> (threshold: 50 m).
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
