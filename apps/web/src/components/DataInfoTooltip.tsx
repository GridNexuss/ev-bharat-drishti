import React, { useEffect, useRef, useState } from 'react';
import { Clock, Database, Info, ShieldCheck, X } from 'lucide-react';
import { DATASET_METADATA } from '../data/puneData';
import { BackendDataState } from '../hooks/useBackendData';

interface DataInfoTooltipProps {
  compact?: boolean;
  align?: 'left' | 'right';
  demoMode?: boolean;
  backendData?: BackendDataState;
}

export const DataInfoTooltip: React.FC<DataInfoTooltipProps> = ({
  compact = false,
  align = 'right',
  demoMode = false,
  backendData,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClickOutside);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClickOutside);
    };
  }, [open]);

  const stationSummary = backendData?.stationSummary;
  const hasLiveStations = Boolean(backendData?.stations);
  const liveZoneCount =
    backendData?.zones?.pagination?.total ?? backendData?.zones?.features.length ?? null;
  const effectiveDisplayMode = backendData?.displayMode;
  const isNonRealMode = demoMode || Boolean(effectiveDisplayMode?.isSyntheticOrMock);
  const modeShortLabel = demoMode
    ? 'Demo'
    : effectiveDisplayMode?.shortLabel ?? 'Real Data';
  const modeFullLabel = demoMode
    ? 'Illustrative Demo Mode'
    : effectiveDisplayMode?.label ?? 'Real-Data Mode';

  return (
    <div
      ref={containerRef}
      className="relative inline-flex items-center"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="Data provenance and mode policy info"
        className={`inline-flex items-center gap-1.5 rounded-xl border transition text-xs font-semibold ${
          compact
            ? 'border-slate-200 bg-white px-2.5 py-1.5 text-[#0b1f44] hover:border-emerald-500/60 hover:text-emerald-700 shadow-sm'
            : 'border-white/25 bg-white/10 px-3 py-1.5 text-white hover:bg-white/20'
        }`}
      >
        <Info className={`h-3.5 w-3.5 shrink-0 ${compact ? 'text-[#0f2d63]' : 'text-emerald-300'}`} />
        <span>Provenance</span>
        <span
          className={`hidden sm:inline text-[10px] font-mono rounded-md px-1.5 py-0.5 border ${
            isNonRealMode
              ? 'text-purple-700 bg-purple-50 border-purple-200'
              : 'text-emerald-700 bg-emerald-50 border-emerald-200'
          }`}
        >
          {modeShortLabel}
        </span>
      </button>

      {open && (
        <div
          role="tooltip"
          className={`absolute top-full mt-2 z-[500] w-80 sm:w-96 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl shadow-[#0b1f44]/15 text-left space-y-3 ${
            align === 'left' ? 'left-0' : 'right-0'
          }`}
        >
          <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-100">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#0b1f44]">
                <Database className="h-3.5 w-3.5 text-[#0f2d63]" />
                Analytical Provenance Policy
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 mt-1 font-medium">
                <Clock className="h-3 w-3" />
                Mode: <b>{modeFullLabel}</b>
                {backendData?.lastSyncedAt ? ` · Synced ${backendData.lastSyncedAt}` : ''}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close provenance tooltip"
              className="rounded-lg p-1 text-slate-400 hover:text-[#0b1f44]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {hasLiveStations && stationSummary && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-[11px] text-emerald-950 space-y-0.5">
              <div className="font-bold">Live PostGIS Snapshot</div>
              <div>
                Stations: <b>{stationSummary.nonSyntheticCount}</b> non-synthetic +{' '}
                <b>{stationSummary.syntheticCount}</b> synthetic = <b>{stationSummary.total}</b>{' '}
                total
              </div>
              <div>
                Canonical Zones: <b>{liveZoneCount !== null ? liveZoneCount : 'N/A'}</b>
              </div>
            </div>
          )}

          {!demoMode && backendData?.analytics.activeRun && (
            <div
              className={`rounded-xl border px-3 py-2 text-[11px] space-y-0.5 ${
                backendData.analytics.sourceMode === 'mock'
                  ? 'bg-purple-50 border-purple-200 text-purple-950'
                  : 'bg-sky-50 border-sky-200 text-sky-950'
              }`}
            >
              <div className="font-bold">
                {backendData.analytics.sourceMode === 'mock'
                  ? 'Isolated Contract Mock Run'
                  : backendData.analyticsProvenance.isSyntheticRun
                  ? 'Synthetic Analytics Run (Opt-In)'
                  : 'Persisted Analytics Run'}
              </div>
              <div className="font-mono text-[10px] break-all">
                run_id: {backendData.analytics.activeRun.run_id}
              </div>
              <div>
                GAI Status: <b>{backendData.analytics.activeRun.calculation_status}</b> · Model:{' '}
                <span className="font-mono">{backendData.analytics.activeRun.model_version}</span>
              </div>
              <div>
                Zones: <b>{backendData.analytics.statusCounts.complete}</b> complete ·{' '}
                <b>{backendData.analytics.statusCounts.incomplete}</b> incomplete ·{' '}
                <b>{backendData.analytics.statusCounts.unavailable}</b> unavailable
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Reference / Roadmap Pipeline Sources (Not All Live)
            </div>
            {DATASET_METADATA.sources.map((src) => (
              <div
                key={src.name}
                className="flex items-start justify-between gap-2 rounded-lg bg-slate-50 border border-slate-200/80 px-2.5 py-1.5 text-[11px]"
              >
                <div>
                  <div className="font-semibold text-[#0b1f44]">{src.name}</div>
                  <div className="text-slate-600 leading-snug">{src.scope}</div>
                </div>
                <span className="shrink-0 rounded-md bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                  {src.access}
                </span>
              </div>
            ))}
          </div>

          <div className="rounded-xl bg-[#0a1d42]/5 border border-[#0a1d42]/15 px-3 py-2 text-[11px] text-[#0b1f44] leading-relaxed flex items-start gap-2">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
            <span>
              <b>Policy:</b> In Real-Data Mode, unavailable demand, EV counts, connector counts, and
              Weighted GAI metrics display as <b>N/A</b> (never zero). Illustrative pilot analytics
              are strictly isolated in Demo Mode.
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
