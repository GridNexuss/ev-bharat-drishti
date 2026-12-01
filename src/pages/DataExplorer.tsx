import { useMemo, useState } from 'react';
import { Table2, Search, ChevronUp, ChevronDown, ChevronLeft, ChevronRight, Filter } from 'lucide-react';
import PageHeader from '@/components/PageHeader';
import SampleNotice from '@/components/SampleNotice';
import { stations, zones, type Station } from '@/data/sampleData';

type SortKey = keyof Station;

const statusStyle: Record<string, string> = {
  Operational: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  'Partially Operational': 'bg-amber-50 text-amber-700 ring-amber-200',
  Planned: 'bg-sky-50 text-sky-700 ring-sky-200',
  'Under Maintenance': 'bg-red-50 text-red-700 ring-red-200',
};

const chargerStyle: Record<string, string> = {
  'Slow (AC)': 'bg-forest-100 text-forest-700',
  'Fast (DC)': 'bg-emerald-100 text-emerald-700',
  'Ultra (DC)': 'bg-mint-100 text-mint-700',
};

export default function DataExplorer({ search }: { search: string }) {
  const [zone, setZone] = useState('All');
  const [chargerType, setChargerType] = useState('All');
  const [status, setStatus] = useState('All');
  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const pageSize = 8;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return stations.filter((s) => {
      if (zone !== 'All' && s.zoneId !== zone) return false;
      if (chargerType !== 'All' && s.chargerType !== chargerType) return false;
      if (status !== 'All' && s.status !== status) return false;
      if (q && !(`${s.name} ${s.address} ${s.operator} ${s.zoneName}`.toLowerCase().includes(q))) return false;
      return true;
    });
  }, [zone, chargerType, status, search]);

  const sorted = useMemo(() => {
    const arr = [...filtered];
    arr.sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      const cmp = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv));
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return arr;
  }, [filtered, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const pageData = sorted.slice((page - 1) * pageSize, page * pageSize);

  const toggleSort = (k: SortKey) => {
    if (sortKey === k) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else { setSortKey(k); setSortDir('asc'); }
    setPage(1);
  };

  const columns: { key: SortKey; label: string; sortable?: boolean }[] = [
    { key: 'name', label: 'Station' },
    { key: 'zoneName', label: 'Zone' },
    { key: 'chargerType', label: 'Charger' },
    { key: 'powerKW', label: 'Power (kW)' },
    { key: 'connectors', label: 'Connectors' },
    { key: 'status', label: 'Status' },
    { key: 'operator', label: 'Operator' },
    { key: 'dataSource', label: 'Source' },
    { key: 'lastVerified', label: 'Verified' },
  ];

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader title="Data Explorer" subtitle="Searchable, filterable station registry — Pune District" icon={Table2} />
      <SampleNotice />

      {/* Filters */}
      <div className="glass-panel p-5">
        <div className="mb-3 flex items-center gap-2 text-sm font-bold text-forest-900"><Filter className="h-4 w-4 text-emerald-600" /> Filters</div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <select value={zone} onChange={(e) => { setZone(e.target.value); setPage(1); }} className="rounded-xl border border-forest-200 bg-white px-3 py-2.5 text-sm font-medium text-forest-800 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-200">
            <option value="All">All Zones</option>
            {zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
          </select>
          <select value={chargerType} onChange={(e) => { setChargerType(e.target.value); setPage(1); }} className="rounded-xl border border-forest-200 bg-white px-3 py-2.5 text-sm font-medium text-forest-800 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-200">
            <option value="All">All Charger Types</option>
            <option value="Slow (AC)">Slow (AC)</option>
            <option value="Fast (DC)">Fast (DC)</option>
            <option value="Ultra (DC)">Ultra (DC)</option>
          </select>
          <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="rounded-xl border border-forest-200 bg-white px-3 py-2.5 text-sm font-medium text-forest-800 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-200">
            <option value="All">All Statuses</option>
            <option value="Operational">Operational</option>
            <option value="Partially Operational">Partially Operational</option>
            <option value="Planned">Planned</option>
            <option value="Under Maintenance">Under Maintenance</option>
          </select>
        </div>
        <div className="mt-3 flex items-center gap-2 text-xs text-forest-500">
          <Search className="h-3.5 w-3.5" />
          Showing {sorted.length} of {stations.length} stations
        </div>
      </div>

      {/* Table */}
      <div className="glass-panel overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-forest-100 bg-forest-50/40 text-left text-[11px] uppercase tracking-wide text-forest-500">
                {columns.map((c) => (
                  <th key={c.key} className="cursor-pointer select-none whitespace-nowrap py-3 px-4 font-semibold hover:text-forest-800" onClick={() => toggleSort(c.key)}>
                    <span className="inline-flex items-center gap-1">
                      {c.label}
                      {sortKey === c.key && (sortDir === 'asc' ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />)}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pageData.map((s) => (
                <tr key={s.id} className="border-b border-forest-50 text-forest-700 transition hover:bg-emerald-50/40">
                  <td className="py-3 px-4">
                    <p className="font-semibold text-forest-900">{s.name}</p>
                    <p className="text-[11px] text-forest-400">{s.address}</p>
                  </td>
                  <td className="py-3 px-4 text-xs">{s.zoneName}</td>
                  <td className="py-3 px-4"><span className={`rounded-lg px-2 py-0.5 text-[11px] font-semibold ${chargerStyle[s.chargerType]}`}>{s.chargerType}</span></td>
                  <td className="py-3 px-4 font-semibold">{s.powerKW}</td>
                  <td className="py-3 px-4">{s.connectors}</td>
                  <td className="py-3 px-4"><span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ring-1 ${statusStyle[s.status]}`}>{s.status}</span></td>
                  <td className="py-3 px-4 text-xs">{s.operator}</td>
                  <td className="py-3 px-4 text-[11px] text-forest-500">{s.dataSource}</td>
                  <td className="py-3 px-4 text-[11px] text-forest-500">{s.lastVerified}</td>
                </tr>
              ))}
              {pageData.length === 0 && (
                <tr><td colSpan={columns.length} className="py-10 text-center text-sm text-forest-400">No stations match these filters.</td></tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex items-center justify-between border-t border-forest-100 px-4 py-3">
          <span className="text-xs text-forest-500">Page {page} of {totalPages}</span>
          <div className="flex items-center gap-2">
            <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1} className="grid h-8 w-8 place-items-center rounded-lg border border-forest-200 text-forest-600 transition hover:bg-forest-50 disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button>
            <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page === totalPages} className="grid h-8 w-8 place-items-center rounded-lg border border-forest-200 text-forest-600 transition hover:bg-forest-50 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
          </div>
        </div>
      </div>
    </div>
  );
}
