# Frontend Analytics -> MapsView Handoff (Coordination with Anas)

This note documents the centralized analytics state and helper contract exposed to `MapsView` so map choropleth layers, popups, and zone detail drawers can consume persisted analytics results without duplicating API calls or calculation logic.

## Shared State Already Passed to `MapsView`

`MapsView` already receives `backendData?: BackendDataState` from `apps/web/src/App.tsx`.
The centralized analytics state is available at `backendData.analytics` (`AnalyticsRunState` from `apps/web/src/hooks/useAnalyticsRun.ts`):

- `activeRunId: string | null`
- `activeRun: StoredAnalyticsRunResponse | null`
- `zoneMetrics: ZoneAnalyticsMetrics[]` (loaded via `GET /api/v1/zones/metrics?run_id=...`)
- `zoneMetricsByCode: Record<string, ZoneAnalyticsMetrics>` (keyed by canonical `zone_code`, e.g., `PNQ-PAZ-01`)
- `rankedCompleteZones: ZoneAnalyticsMetrics[]` (ONLY `calculation_status === 'complete' && gai_score !== null`, sorted descending)
- `unrankedZones: ZoneAnalyticsMetrics[]` (`incomplete` or `unavailable` zones; never ranked)
- `calculationStatus: 'complete' | 'incomplete' | 'unavailable' | null`
- `sourceMode: 'live' | 'mock'` (`mock` is isolated contract fixtures, never live backend data)
- `loading: boolean`
- `error: ApiErrorInfo | null`

## Recommended Lookup Helper

Import `getZoneAnalyticsForMap` and formatting helpers from `apps/web/src/utils/analyticsDisplay.ts`:

```ts
import {
  formatAnalyticsNumber,
  formatPersistedGaiScore,
  getZoneAnalyticsForMap,
} from '../utils/analyticsDisplay';

const analytics = backendData?.analytics;
const zoneVm = analytics
  ? getZoneAnalyticsForMap(
      zoneCode,
      analytics.zoneMetricsByCode,
      analytics.rankedCompleteZones
    )
  : null;
```

`zoneVm` returns:

- `isRankable`: `true` only when `calculation_status === 'complete' && gai_score !== null`
- `rank`: 1-based rank or `null` (never rank `incomplete` / `unavailable` zones)
- `gaiScore`: persisted `0..100` score or `null`
- `tier`: `{ label, color, badgeClass }` or `null` (use neutral/unranked styling when `null`)
- `calculationStatus`, `dataStatus`, `isSynthetic`, `missingComponents`, `sourceNames`, `qaFlags`

## Provenance & Display Rules for `MapsView`

1. **No client-side recalculation**: Never compute `gai_score`, `deficit_kwh_day`, or `ev_to_charger_ratio` in `MapsView`; read persisted fields from `zoneVm.metrics`.
2. **Null preservation**: Render `null` metrics as `Unavailable` (never `0`). When `charger_count === 0`, preserve `ev_to_charger_ratio === null` as `Unavailable`.
3. **Choropleth styling**: Color zones by `zoneVm.tier.color` only when `zoneVm.isRankable === true`. Render `incomplete`, `unavailable`, or no-run zones with a distinct neutral/unranked fill and label their `calculation_status` and `missing_components` in tooltips/drawers.
4. **Synthetic & mock labels**: Keep `data_status`, `is_synthetic`, `source_names`, and `qa_flags` visible in popups/drawers. Whenever `analytics.sourceMode === 'mock'`, explicitly badge the layer as `Isolated Contract Mock`.
5. **Testing locally before backend POST orchestration lands**: Switch the top `Analytics Run` bar to `Contract Mock` (`Mixed`, `All Complete`, or `All Unavailable` presets) or pass `?run_id=<persisted-uuid>` in the URL to test against live `GET /api/v1/analytics/runs/{run_id}` and `GET /api/v1/zones/metrics?run_id=...`.
