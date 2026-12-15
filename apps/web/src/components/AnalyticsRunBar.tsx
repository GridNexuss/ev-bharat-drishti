import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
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
import {
  evaluateAnalyticsRunProvenance,
  getCalculationStatusMeta,
} from '../utils/analyticsDisplay';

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
  const isSyntheticOptIn = analytics.includeSynthetic === true;
  const activeRunProvenance = evaluateAnalyticsRunProvenance(
    analytics.activeRun,
    analytics.zoneMetrics,
    analytics.sourceMode
  );
  const isSyntheticActiveRun = !isMock && analytics.activeRun !== null && activeRunProvenance.isSyntheticRun;
  const calcBadge = analytics.calculationStatus
    ? getCalculationStatusMeta(analytics.calculationStatus)
    : null;

  return (
    <section
      aria-label="Persisted Analytics Run Controls"
      className={`no-print rounded-xl border px-4 py-2.5 text-xs space-y-2 ${
        isMock || isSyntheticActiveRun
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

          {isSyntheticActiveRun && (
            <span className="rounded-full border border-purple-300 bg-purple-100 px-2 py-0.5 text-[10px] font-bold text-purple-900">
              Synthetic Analytics (Opt-In) · Not Pure Real Data
            </span>
          )}

          {analytics.loading && (
            <span
              role="status"
              aria-live="polite"
              className="inline-flex items-center gap-1 rounded-full bg-sky-50 border border-sky-200 px-2 py-0.5 text-[10px] font-semibold text-sky-800"
            >
              <Loader2 className="h-3 w-3 animate-spin" />
              {analytics.creatingRun
                ? 'Running analytics (POST /api/v1/analytics/runs)…'
                : 'Loading persisted analytics run…'}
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
              No active <code>run_id</code> loaded — metrics display as <b>N/A</b> until Run
              Analytics completes or a persisted run is loaded.
            </span>
          )}
        </div>

        {/* Right: Controls (Load by run_id, Mock Preset, Explicit Synthetic Opt-In, Run Analytics) */}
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

          {/* Explicit Synthetic-Data Opt-In Control (default false) */}
          <label
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold cursor-pointer select-none transition ${
              isSyntheticOptIn
                ? 'border-purple-400 bg-purple-100 text-purple-950'
                : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300'
            }`}
            title="Synthetic inputs are excluded by default (include_synthetic=false). Check to explicitly opt in to synthetic analytical inputs."
          >
            <input
              type="checkbox"
              aria-label="Include synthetic data opt-in"
              checked={isSyntheticOptIn}
              onChange={(e) => analytics.setIncludeSynthetic(e.target.checked)}
              className="accent-purple-700"
            />
            <span>Include synthetic data (opt-in)</span>
            <span
              className={`rounded px-1 py-0.2 font-mono text-[9px] font-bold ${
                isSyntheticOptIn
                  ? 'bg-purple-700 text-white'
                  : 'bg-slate-200 text-slate-700'
              }`}
            >
              {isSyntheticOptIn ? 'true' : 'false'}
            </span>
          </label>

          <button
            type="button"
            onClick={() => void analytics.createAndLoadRun()}
            disabled={analytics.loading}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-[11px] font-bold text-white disabled:opacity-50 transition ${
              isMock
                ? 'bg-purple-700 hover:bg-purple-800'
                : 'bg-emerald-600 hover:bg-emerald-700'
            }`}
          >
            {analytics.creatingRun ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Play className="h-3 w-3" />
            )}
            {analytics.creatingRun
              ? 'Running…'
              : isMock
              ? 'Run Analytics (Mock)'
              : 'Run Analytics'}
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

      {/* Explicit Synthetic-Data Opt-In Warning Banner */}
      {isSyntheticOptIn && (
        <div
          role="note"
          className="rounded-lg border border-purple-300 bg-purple-50 px-3 py-1.5 flex items-center gap-2 text-[11px] text-purple-950"
        >
          <AlertTriangle className="h-3.5 w-3.5 text-purple-700 shrink-0" />
          <span>
            <b>Synthetic Data Opt-In Enabled</b> (<code>include_synthetic=true</code>): Running
            analytics will include synthetic inputs where configured and label resulting records
            with <code>data_status=&quot;synthetic&quot;</code> and <code>is_synthetic=true</code>.
          </span>
        </div>
      )}

      {!isMock && !analytics.activeRun && (
        <div role="note" className="text-[10px] text-slate-500">
          Primary analytics demo: opt in to synthetic inputs and run analytics to view persisted
          backend results. Legacy local pilot fixtures are available only in Illustrative Demo Mode.
        </div>
      )}

      {/* Explicit Success State Banner */}
      {!analytics.loading && !analytics.error && analytics.successNotice && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-emerald-950"
        >
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
            <span>
              <b>
                {analytics.successNotice.action === 'created'
                  ? 'Run Analytics succeeded'
                  : 'Persisted analytics run loaded'}
              </b>{' '}
              ({analytics.successNotice.sourceMode === 'mock' ? 'Isolated Contract Mock' : 'Live API'}
              ) — <code className="font-mono">{analytics.successNotice.runId}</code> · status:{' '}
              <b>{analytics.successNotice.calculationStatus}</b> ·{' '}
              {analytics.successNotice.zoneCount} zone(s) ·{' '}
              <code className="font-mono">{analytics.successNotice.modelVersion}</code>
            </span>
          </div>
          <button
            type="button"
            onClick={analytics.dismissSuccessNotice}
            aria-label="Dismiss analytics success notice"
            className="rounded p-0.5 text-emerald-700 hover:bg-emerald-100 transition"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Explicit Error State Banner */}
      {analytics.error && (
        <div
          role="alert"
          className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-950"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="h-3.5 w-3.5 text-amber-700 shrink-0" />
            <span>
              <b>Analytics API Error ({analytics.error.status ?? analytics.error.kind}):</b>{' '}
              {analytics.error.message}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() =>
                analytics.activeRunId
                  ? void analytics.loadRun(analytics.activeRunId)
                  : void analytics.createAndLoadRun()
              }
              className="rounded-md border border-amber-400 bg-white hover:bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-950 transition"
            >
              Retry
            </button>
            {!isMock && (
              <button
                type="button"
                onClick={() => analytics.setSourceMode('mock')}
                className="inline-flex items-center gap-1 rounded-md border border-purple-300 bg-purple-50 hover:bg-purple-100 px-2.5 py-1 text-[11px] font-bold text-purple-900 transition"
              >
                <FlaskConical className="h-3 w-3" />
                Use Isolated Contract Mock
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
