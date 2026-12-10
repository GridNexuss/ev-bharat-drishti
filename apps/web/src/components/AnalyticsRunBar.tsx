import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Database,
  FlaskConical,
  Loader2,
  Play,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { AnalyticsRunState } from '../hooks/useAnalyticsRun';
import { ISOLATED_MOCK_PRESETS } from '../mocks/analyticsMocks';
import { AnalyticsMockPresetId } from '../types/analytics';
import { getCalculationStatusMeta } from '../utils/analyticsDisplay';

interface AnalyticsRunBarProps {
  analytics: AnalyticsRunState;
}

export const AnalyticsRunBar: React.FC<AnalyticsRunBarProps> = ({ analytics }) => {
  const [runIdInput, setRunIdInput] = useState<string>(analytics.activeRunId ?? '');

  useEffect(() => {
    if (analytics.activeRunId) {
      setRunIdInput(analytics.activeRunId);
    }
  }, [analytics.activeRunId]);

  const handleLoadSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!runIdInput.trim()) return;
    void analytics.loadRun(runIdInput.trim());
  };

  const isMock = analytics.sourceMode === 'mock';
  const calcBadge = analytics.calculationStatus
    ? getCalculationStatusMeta(analytics.calculationStatus)
    : null;

  return (
    <section
      aria-label="Persisted Analytics Run Controls"
      className={`no-print rounded-xl border px-4 py-2.5 text-xs space-y-2 ${
        isMock
          ? 'border-purple-300 bg-purple-50/70 text-purple-950'
          : 'border-slate-200 bg-white text-[#0b1f44] shadow-sm'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        {/* Left: Source Mode Switch + Active Run Summary */}
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1.5 font-bold text-[#0b1f44]">
            {isMock ? (
              <FlaskConical className="h-3.5 w-3.5 text-purple-700 shrink-0" />
            ) : (
              <Database className="h-3.5 w-3.5 text-[#0f2d63] shrink-0" />
            )}
            Analytics Run
          </span>

          <div
            role="group"
            aria-label="Analytics data source"
            className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px] font-bold"
          >
            <button
              type="button"
              onClick={() => analytics.setSourceMode('live')}
              className={`rounded-md px-2 py-0.5 transition ${
                !isMock
                  ? 'bg-[#0a1d42] text-white shadow-sm'
                  : 'text-slate-600 hover:text-[#0b1f44]'
              }`}
            >
              Live API
            </button>
            <button
              type="button"
              onClick={() => analytics.setSourceMode('mock')}
              className={`rounded-md px-2 py-0.5 transition ${
                isMock
                  ? 'bg-purple-700 text-white shadow-sm'
                  : 'text-slate-600 hover:text-purple-800'
              }`}
            >
              Contract Mock
            </button>
          </div>

          {isMock && (
            <span className="rounded-full border border-purple-300 bg-purple-100 px-2 py-0.5 text-[10px] font-bold text-purple-900">
              Isolated Contract Mock · Not Live Backend
            </span>
          )}

          {analytics.loading && (
            <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 border border-sky-200 px-2 py-0.5 text-[10px] font-semibold text-sky-800">
              <Loader2 className="h-3 w-3 animate-spin" />
              {analytics.creatingRun ? 'Creating analytics run…' : 'Loading persisted run…'}
            </span>
          )}

          {!analytics.loading && analytics.activeRun && calcBadge && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${calcBadge.badgeClass}`}
                title={calcBadge.description}
              >
                <CheckCircle2 className="h-3 w-3" />
                {calcBadge.label}
              </span>
              <span
                className="font-mono text-[10px] text-slate-600 bg-slate-100 border border-slate-200 rounded-md px-1.5 py-0.5"
                title={`Active run_id: ${analytics.activeRun.run_id}`}
              >
                run_id: {analytics.activeRun.run_id.slice(0, 8)}…
              </span>
              <span className="font-mono text-[10px] text-slate-500">
                {analytics.activeRun.model_version}
              </span>
              <span className="text-[10px] text-slate-600">
                ({analytics.statusCounts.complete} complete · {analytics.statusCounts.incomplete}{' '}
                incomplete · {analytics.statusCounts.unavailable} unavailable)
              </span>
            </div>
          )}

          {!analytics.loading && !analytics.activeRun && !analytics.error && !isMock && (
            <span className="text-[11px] text-slate-500">
              No active <code>run_id</code> loaded — metrics remain <b>Unavailable</b> until a
              persisted run is loaded.
            </span>
          )}
        </div>

        {/* Right: Controls (Load by run_id, Mock Preset, Trigger POST Run, Synthetic Opt-in) */}
        <div className="flex flex-wrap items-center gap-2">
          {isMock ? (
            <select
              aria-label="Contract mock run preset"
              value={analytics.mockPreset}
              onChange={(e) => analytics.setMockPreset(e.target.value as AnalyticsMockPresetId)}
              className="rounded-lg border border-purple-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-purple-950 focus:outline-none focus:border-purple-500"
            >
              {ISOLATED_MOCK_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
            </select>
          ) : (
            <form onSubmit={handleLoadSubmit} className="flex items-center gap-1.5">
              <div className="relative">
                <Search className="h-3 w-3 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={runIdInput}
                  onChange={(e) => setRunIdInput(e.target.value)}
                  placeholder="Enter persisted run_id (UUID)…"
                  aria-label="Persisted analytics run ID"
                  className="w-56 rounded-lg border border-slate-200 bg-slate-50 pl-7 pr-2 py-1 text-[11px] font-mono text-[#0b1f44] placeholder-slate-400 focus:outline-none focus:bg-white focus:border-emerald-500"
                />
              </div>
              <button
                type="submit"
                disabled={analytics.loading || !runIdInput.trim()}
                className="rounded-lg border border-slate-200 bg-slate-100 hover:bg-slate-200 px-2.5 py-1 text-[11px] font-semibold text-[#0b1f44] disabled:opacity-50 transition"
              >
                Load Run
              </button>
            </form>
          )}

          <label
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 cursor-pointer select-none"
            title="Explicit synthetic-data inclusion toggle sent on POST /api/v1/analytics/runs"
          >
            <input
              type="checkbox"
              checked={analytics.includeSynthetic === true}
              onChange={(e) => analytics.setIncludeSynthetic(e.target.checked)}
              className="accent-purple-700"
            />
            <span>Include synthetic</span>
          </label>

          <button
            type="button"
            onClick={() => void analytics.createAndLoadRun()}
            disabled={analytics.loading}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold text-white disabled:opacity-50 transition ${
              isMock
                ? 'bg-purple-700 hover:bg-purple-800'
                : 'bg-[#0a1d42] hover:bg-[#102c5e]'
            }`}
          >
            <Play className="h-3 w-3" />
            {isMock ? 'POST Mock Run' : 'POST Run'}
          </button>

          {analytics.activeRunId && (
            <>
              <button
                type="button"
                onClick={analytics.refreshRun}
                disabled={analytics.loading}
                title="Reload active analytics run"
                className="rounded-lg border border-slate-200 bg-white p-1 text-slate-600 hover:text-[#0b1f44] disabled:opacity-50 transition"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${analytics.loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setRunIdInput('');
                  analytics.clearRun();
                }}
                title="Clear active analytics run"
                className="rounded-lg border border-slate-200 bg-white p-1 text-slate-500 hover:text-rose-700 transition"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>
      </div>

      {analytics.error && (
        <div
          role="alert"
          className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-950"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="h-3.5 w-3.5 text-amber-700 shrink-0" />
            <span>
              <b>Analytics API ({analytics.error.status ?? analytics.error.kind}):</b>{' '}
              {analytics.error.message}
            </span>
          </div>
          {!isMock && (
            <button
              type="button"
              onClick={() => analytics.setSourceMode('mock')}
              className="inline-flex items-center gap-1 rounded-md border border-purple-300 bg-purple-50 hover:bg-purple-100 px-2.5 py-1 text-[11px] font-bold text-purple-900 shrink-0 transition"
            >
              <FlaskConical className="h-3 w-3" />
              Use Isolated Contract Mock
            </button>
          )}
        </div>
      )}
    </section>
  );
};
