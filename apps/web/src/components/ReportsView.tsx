import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Download,
  FileSpreadsheet,
  FileText,
  FlaskConical,
  Loader2,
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
import {
  classifyStationProvenance,
  formatUnavailableCsvValue,
} from '../utils/zoneMapping';
import {
  GAI_CLASSIFICATION_THRESHOLDS,
  formatAnalyticsNumber,
  formatPersistedGaiScore,
  getAnalyticsDataStatusMeta,
  getCalculationStatusMeta,
  getPersistedGaiTier,
  isHighGapGaiScore,
  summarizePersistedMetric,
} from '../utils/analyticsDisplay';

interface ReportsViewProps {
  weights: { deficit: number; ratio: number; traffic: number; grid: number };
  backendData: BackendDataState;
  demoMode: boolean;
  onToggleDemoMode: (enabled: boolean) => void;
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
  const text = formatUnavailableCsvValue(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  weights,
  backendData,
  demoMode,
  onToggleDemoMode,
}) => {
  const [downloadedKey, setDownloadedKey] = useState<string | null>(null);
  const [exportingKey, setExportingKey] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [printReportTitle, setPrintReportTitle] = useState<string>(
    'EV-Bharat Drishti — Executive & Charging Gap Summary Brief'
  );

  // Shared active optimisation scenario synced across Sites, Maps, Overview, and Reports
  const { budgetLakh, maxTravelMinutes, avgSpeedKmph } = backendData.scenario;
  const scenarioPayload = backendData.scenarioRequest;
  const activeOpt = backendData.activeOptimisation;
  const optGate = backendData.optimisationGate;
  const exportSupport = backendData.optimisationExportSupport;
  const displayMode = backendData.displayMode;
  const isOptUpdating = !demoMode && backendData.optimisationLoading;

  const hasLiveZones = !demoMode && backendData.zones !== null;
  const hasLiveStations = !demoMode && backendData.stations !== null;
  const hasLiveOpt = !demoMode && optGate.eligible && !isOptUpdating && activeOpt !== null;

  const analytics = backendData.analytics;
  const hasAnalyticsRun = !demoMode && analytics.status === 'ready' && analytics.activeRun !== null;
  const isAnalyticsLoading = !demoMode && analytics.loading;
  const isAnalyticsMock = !demoMode && analytics.sourceMode === 'mock';
  const isSyntheticAnalytics = !demoMode && displayMode.id === 'synthetic_analytics';
  const persistedWeights = analytics.zoneMetrics[0]?.gai_components.weights ?? null;

  // Clear stale export feedback whenever active run, data mode, or optimisation fingerprint changes
  useEffect(() => {
    setExportError(null);
    setDownloadedKey(null);
  }, [
    demoMode,
    backendData.analyticsRunId,
    analytics.sourceMode,
    backendData.optimisationScenarioKey,
  ]);

  const persistedEvSummary = useMemo(
    () => summarizePersistedMetric(analytics.zoneMetrics, 'ev_count'),
    [analytics.zoneMetrics]
  );
  const persistedDemandSummary = useMemo(
    () => summarizePersistedMetric(analytics.zoneMetrics, 'demand_kwh_day'),
    [analytics.zoneMetrics]
  );
  const persistedChargerSummary = useMemo(
    () => summarizePersistedMetric(analytics.zoneMetrics, 'charger_count'),
    [analytics.zoneMetrics]
  );
  const persistedHighGapCount = useMemo(
    () =>
      analytics.rankedCompleteZones.filter((z) =>
        isHighGapGaiScore(z.gai_score, z.calculation_status)
      ).length,
    [analytics.rankedCompleteZones]
  );

  const { nonSyntheticCount, syntheticCount, total: totalLiveStations } =
    backendData.stationSummary;

  const weightSum = weights.deficit + weights.ratio + weights.traffic + weights.grid || 1;
  const weightPct = (val: number) => Math.round((val / weightSum) * 100);

  // Zero duplicated pilot metrics on canonical zones:
  // - Real-Data Mode: canonical zones from /api/v1/zones joined by zone_code to persisted analytics run
  // - Demo Mode: 10 distinct illustrative pilot zones with explicit illustrative_pilot_demo provenance
  const zoneRows = useMemo(() => {
    if (demoMode) {
      return PUNE_ZONES.map((z) => {
        const gai = computeGaiScore(z, weights);
        const connectors = z.connectors.slow + z.connectors.fast + z.connectors.ultra;
        return {
          key: z.id,
          code: z.code,
          name: z.name,
          zoneType: z.areaType,
          sourceName: 'Local Pilot Fixture',
          isSynthetic: true as boolean | null,
          analyticsRunId: null as string | null,
          modelVersion: null as string | null,
          calculationStatus: 'complete' as string | null,
          dataStatus: 'synthetic' as string | null,
          analyticsIsSynthetic: true as boolean | null,
          sourceIds: null as string[] | null,
          sourceNames: ['Local Pilot Fixture'] as string[] | null,
          qaFlags: null as string[] | null,
          missingComponents: [] as string[],
          analyticsProvenance: 'illustrative_pilot_demo',
          analyticsProvenanceLabel: 'Illustrative Demo',
          evs: getZoneTotalEvs(z, 'All') as number | null,
          chargers: z.stations as number | null,
          evToChargerRatio: null as number | null,
          demand: getZoneDailyDemand(z, 'All') as number | null,
          supply: null as number | null,
          deficit: null as number | null,
          connectors: connectors as number | null,
          gai: gai as number | null,
          rank: null as number | null,
          tier: getGapTier(gai) as { label: string; color: string; badgeClass: string } | null,
        };
      })
        .sort((a, b) => (b.gai ?? 0) - (a.gai ?? 0))
        .map((row, idx) => ({ ...row, rank: idx + 1 }));
    }

    const rankByCode = new Map<string, number>();
    analytics.rankedCompleteZones.forEach((z, idx) => rankByCode.set(z.zone_code, idx + 1));

    const seen = new Set<string>();
    const rows: {
      key: string;
      code: string;
      name: string;
      zoneType: string;
      sourceName: string;
      isSynthetic: boolean | null;
      analyticsRunId: string | null;
      modelVersion: string | null;
      calculationStatus: string | null;
      dataStatus: string | null;
      analyticsIsSynthetic: boolean | null;
      sourceIds: string[] | null;
      sourceNames: string[] | null;
      qaFlags: string[] | null;
      missingComponents: string[];
      analyticsProvenance: string;
      analyticsProvenanceLabel: string;
      evs: number | null;
      chargers: number | null;
      evToChargerRatio: number | null;
      demand: number | null;
      supply: number | null;
      deficit: number | null;
      connectors: number | null;
      gai: number | null;
      rank: number | null;
      tier: { label: string; color: string; badgeClass: string } | null;
    }[] = [];

    const buildPersistedRow = (
      code: string,
      name: string,
      zoneType: string,
      sourceName: string,
      boundarySynthetic: boolean | null
    ) => {
      const m = hasAnalyticsRun ? analytics.zoneMetricsByCode[code] ?? null : null;
      const calcMeta = m ? getCalculationStatusMeta(m.calculation_status) : null;
      const dataMeta = m ? getAnalyticsDataStatusMeta(m.data_status) : null;
      const persistedTier = m ? getPersistedGaiTier(m.gai_score, m.calculation_status) : null;
      const completeScore =
        m && m.calculation_status === 'complete' && m.gai_score !== null ? m.gai_score : null;

      return {
        key: code,
        code,
        name,
        zoneType,
        sourceName,
        isSynthetic: boundarySynthetic,
        analyticsRunId: m && analytics.activeRun ? analytics.activeRun.run_id : null,
        modelVersion: m?.model_version ?? null,
        calculationStatus: m?.calculation_status ?? null,
        dataStatus: m?.data_status ?? null,
        analyticsIsSynthetic: m ? m.is_synthetic : null,
        sourceIds: m?.source_ids ?? null,
        sourceNames: m?.source_names ?? null,
        qaFlags: m?.qa_flags ?? null,
        missingComponents: m?.missing_components ?? [],
        analyticsProvenance: m
          ? isAnalyticsMock
            ? `isolated_contract_mock:${m.data_status}`
            : `persisted_run:${m.data_status}`
          : 'unavailable_no_active_run',
        analyticsProvenanceLabel:
          m && calcMeta && dataMeta
            ? `${isAnalyticsMock ? 'Mock · ' : ''}${dataMeta.shortLabel} (${calcMeta.shortLabel})${
                m.is_synthetic === true ? ' · Synthetic' : ''
              }`
            : 'Unavailable (No Active Run)',
        evs: m?.ev_count ?? null,
        chargers: m?.charger_count ?? null,
        evToChargerRatio: m?.ev_to_charger_ratio ?? null,
        demand: m?.demand_kwh_day ?? null,
        supply: m?.supply_kwh_day ?? null,
        deficit: m?.deficit_kwh_day ?? null,
        connectors: m?.charger_count ?? null,
        gai: completeScore,
        rank: rankByCode.get(code) ?? null,
        tier: persistedTier,
      };
    };

    if (hasLiveZones && backendData.zones) {
      for (const f of backendData.zones.features) {
        const code = f.properties.zone_code;
        seen.add(code);
        rows.push(
          buildPersistedRow(
            code,
            f.properties.zone_name,
            f.properties.zone_type,
            f.properties.source_name || 'Unavailable',
            Boolean(f.properties.is_synthetic)
          )
        );
      }
    }

    if (hasAnalyticsRun) {
      for (const m of analytics.zoneMetrics) {
        if (seen.has(m.zone_code)) continue;
        rows.push(buildPersistedRow(m.zone_code, m.zone_code, 'canonical_zone', 'Unavailable', null));
      }
    }

    return rows.sort((a, b) => a.code.localeCompare(b.code));
  }, [
    demoMode,
    hasLiveZones,
    backendData.zones,
    weights,
    hasAnalyticsRun,
    isAnalyticsMock,
    analytics.activeRun,
    analytics.zoneMetrics,
    analytics.zoneMetricsByCode,
    analytics.rankedCompleteZones,
  ]);

  const demoAggregates = useMemo(() => {
    const evs = PUNE_ZONES.reduce((acc, z) => acc + getZoneTotalEvs(z, 'All'), 0);
    const demand = PUNE_ZONES.reduce((acc, z) => acc + getZoneDailyDemand(z, 'All'), 0);
    const connectors = PUNE_ZONES.reduce(
      (acc, z) => acc + z.connectors.slow + z.connectors.fast + z.connectors.ultra,
      0
    );
    const highGap = zoneRows.filter(
      (r) => (r.gai ?? 0) >= GAI_CLASSIFICATION_THRESHOLDS.HIGH_MIN
    ).length;
    return { evs, demand, connectors, highGap };
  }, [zoneRows]);

  const markDownloaded = (key: string) => {
    setDownloadedKey(key);
    window.setTimeout(() => setDownloadedKey(null), 2200);
  };

  const exportStationsCsv = () => {
    setExportError(null);
    if (demoMode) {
      const header =
        'id,station_name,zone,charger_type,total_power_kw,connectors_count,reported_status,operator,source_name,is_synthetic,data_status,provenance_label,data_mode,effective_date,latitude,longitude\n';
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
          true,
          'illustrative_demo',
          'Illustrative Demo Fixture',
          'illustrative_demo',
          s.verifiedDate,
          s.lat,
          s.lng,
        ]
          .map(csvCell)
          .join(',')
      ).join('\n');
      downloadBlob(
        'evbharat_stations_illustrative_demo.csv',
        header + body,
        'text/csv;charset=utf-8;'
      );
      markDownloaded('stations-csv');
      return;
    }

    if (hasLiveStations && backendData.stations) {
      const header =
        'id,station_name,operator,total_power_kw,connectors_count,reported_status,qa_status,station_accessibility,access_classification,source_id,source_name,source_record_id,is_synthetic,data_status,provenance_category,provenance_label,data_mode,effective_date,latitude,longitude\n';
      const body = backendData.stations.features
        .map((f) => {
          const p = f.properties;
          const prov = classifyStationProvenance(p);
          const connectorsCount =
            Array.isArray(p.connectors) && p.connectors.length > 0 ? p.connectors.length : null;
          return [
            f.id,
            p.station_name,
            p.operator,
            p.total_power_kw,
            connectorsCount,
            p.reported_status,
            p.qa_status,
            p.station_accessibility,
            p.access_classification,
            p.source_id,
            p.source_name,
            p.source_record_id,
            p.is_synthetic,
            p.data_status,
            prov.category,
            prov.label,
            'real_data',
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

    setExportError(
      `Station Registry CSV unavailable: ${
        backendData.stationsError?.message ?? '/api/v1/stations is currently unavailable.'
      } Demo fixtures are never exported in Real-Data Mode.`
    );
  };

  const exportZonesCsv = () => {
    setExportError(null);
    if (!demoMode && isAnalyticsLoading) {
      setExportError(
        'Persisted analytics run is still loading. Wait for the active run to finish before exporting.'
      );
      return;
    }
    if (!demoMode && !hasLiveZones && !hasAnalyticsRun) {
      setExportError(
        `Zone Analysis CSV unavailable: ${
          backendData.zonesError?.message ?? '/api/v1/zones is currently unavailable.'
        } Demo fixtures are never exported in Real-Data Mode.`
      );
      return;
    }

    const header =
      'zone_code,zone_name,zone_type,data_mode,zone_source_name,zone_is_synthetic,analytics_run_id,model_version,calculation_status,data_status,analytics_is_synthetic,source_ids,source_names,qa_flags,missing_components,analytics_provenance,ev_count,charger_count,ev_to_charger_ratio,daily_demand_kwh,daily_supply_kwh,daily_deficit_kwh,weighted_gai_score,gai_rank,priority\n';
    const body = zoneRows
      .map((r) =>
        [
          r.code,
          r.name,
          r.zoneType,
          displayMode.csvDataMode,
          r.sourceName,
          r.isSynthetic,
          r.analyticsRunId,
          r.modelVersion,
          r.calculationStatus,
          r.dataStatus,
          r.analyticsIsSynthetic,
          r.sourceIds ? r.sourceIds.join('; ') : null,
          r.sourceNames ? r.sourceNames.join('; ') : null,
          r.qaFlags ? r.qaFlags.join('; ') : null,
          r.missingComponents.length > 0 ? r.missingComponents.join('; ') : null,
          r.analyticsProvenance,
          r.evs,
          r.chargers,
          r.evToChargerRatio,
          r.demand,
          r.supply,
          r.deficit,
          r.gai,
          r.rank !== null ? r.rank : 'Unranked',
          r.tier?.label ?? (r.calculationStatus ? 'Unranked' : 'Unavailable'),
        ]
          .map(csvCell)
          .join(',')
      )
      .join('\n');
    downloadBlob(
      demoMode
        ? 'evbharat_zone_analysis_illustrative_demo.csv'
        : isAnalyticsMock
        ? 'evbharat_zone_analysis_contract_mock.csv'
        : isSyntheticAnalytics
        ? 'evbharat_zone_analysis_synthetic_opt_in.csv'
        : 'evbharat_zone_analysis_real_data.csv',
      header + body,
      'text/csv;charset=utf-8;'
    );
    markDownloaded('zones-csv');
  };

  const exportSitesCsv = () => {
    setExportError(null);
    if (demoMode) {
      const header =
        'candidate_id,candidate_name,zone_id,site_type,capex_inr,capacity_kw,charger_count,data_mode,data_status,cost_basis,grid_feasibility,routing_method,scenario_budget_inr,scenario_max_travel_minutes,scenario_avg_speed_kmph,scenario_coverage_percentage\n';
      const body = SITE_RECOMMENDATIONS.map((s) =>
        [
          s.id,
          s.title,
          s.zoneName,
          s.suggestedCharger,
          Math.round(s.estCostLakh * 100000),
          s.connectors * 30,
          s.connectors,
          'illustrative_demo',
          'illustrative_pilot_demo',
          'illustrative_pilot_estimate',
          'Unavailable',
          'Unavailable',
          scenarioPayload.budget_inr,
          scenarioPayload.max_travel_minutes,
          scenarioPayload.avg_speed_kmph,
          'Unavailable',
        ]
          .map(csvCell)
          .join(',')
      ).join('\n');
      downloadBlob(
        'evbharat_site_recommendations_illustrative_demo.csv',
        header + body,
        'text/csv;charset=utf-8;'
      );
      markDownloaded('sites-csv');
      return;
    }

    if (isOptUpdating) {
      setExportError(
        'Scenario optimisation is still recalculating. Wait for the updated solve to finish so stale results are not exported.'
      );
      return;
    }

    if (hasLiveOpt && activeOpt) {
      const scenarioCoveragePct =
        typeof activeOpt.coverage_percentage === 'number' &&
        Number.isFinite(activeOpt.coverage_percentage)
          ? Number(activeOpt.coverage_percentage.toFixed(2))
          : 'Unavailable';
      const header =
        'candidate_id,candidate_name,zone_id,site_type,capex_inr,capacity_kw,charger_count,data_mode,analytics_run_id,include_synthetic,input_mode,data_status,cost_basis,grid_feasibility,routing_method,scenario_budget_inr,scenario_max_travel_minutes,scenario_avg_speed_kmph,scenario_coverage_percentage\n';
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
            displayMode.csvDataMode,
            activeOpt.analytics_run_id ?? scenarioPayload.analytics_run_id ?? null,
            Boolean(scenarioPayload.include_synthetic),
            activeOpt.input_mode ?? (scenarioPayload.include_synthetic ? 'illustrative_demo' : 'real_data'),
            c.data_status,
            c.cost_basis,
            c.grid_feasibility,
            activeOpt.routing_method ?? 'Unavailable',
            activeOpt.budget_inr ?? scenarioPayload.budget_inr,
            activeOpt.max_travel_minutes ?? scenarioPayload.max_travel_minutes,
            activeOpt.avg_speed_kmph ?? scenarioPayload.avg_speed_kmph,
            scenarioCoveragePct,
          ]
            .map(csvCell)
            .join(',')
        )
        .join('\n');
      downloadBlob(
        isSyntheticAnalytics
          ? 'evbharat_selected_candidates_synthetic_opt_in.csv'
          : 'evbharat_selected_candidates_live.csv',
        header + body,
        'text/csv;charset=utf-8;'
      );
      markDownloaded('sites-csv');
      return;
    }

    setExportError(
      !optGate.eligible && optGate.message
        ? `Site Recommendations CSV unavailable: ${optGate.message}`
        : `Site Recommendations CSV unavailable: ${
            backendData.optimisationError?.message ??
            '/api/v1/optimisation/run is currently unavailable.'
          } Demo fixtures are never exported in Real-Data Mode.`
    );
  };

  const handlePrintPdf = (key: string, title: string) => {
    setPrintReportTitle(title);
    markDownloaded(key);
    window.setTimeout(() => {
      window.print();
    }, 60);
  };

  const exportBackendGeoJson = async () => {
    setExportError(null);
    if (!exportSupport.supported) {
      setExportError(
        exportSupport.reason ??
          'Backend GeoJSON optimisation export is disabled until backend integration is available.'
      );
      return;
    }
    setExportingKey('backend-geojson');
    try {
      const res = await exportOptimisationGeoJsonResult(scenarioPayload);
      if (!res.ok) {
        setExportError(`GeoJSON export failed (${API_BASE_URL}): ${res.error.message}`);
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
    if (!exportSupport.supported) {
      setExportError(
        exportSupport.reason ??
          'Backend CSV optimisation export is disabled until backend integration is available.'
      );
      return;
    }
    setExportingKey('backend-csv');
    try {
      const res = await downloadOptimisationCsvResult(scenarioPayload);
      if (!res.ok) {
        setExportError(`CSV export failed (${API_BASE_URL}): ${res.error.message}`);
        return;
      }
      markDownloaded('backend-csv');
    } finally {
      setExportingKey(null);
    }
  };

  const stationCountDisplay = demoMode
    ? String(CHARGING_STATIONS.length)
    : hasLiveStations
    ? String(totalLiveStations)
    : 'N/A';
  const zoneCountDisplay = demoMode
    ? String(PUNE_ZONES.length)
    : hasLiveZones
    ? String(backendData.zones?.pagination?.total ?? backendData.zones?.features.length ?? 0)
    : hasAnalyticsRun
    ? String(analytics.zoneMetrics.length)
    : 'N/A';
  const siteCountDisplay = demoMode
    ? String(SITE_RECOMMENDATIONS.length)
    : isOptUpdating
    ? 'Updating…'
    : hasLiveOpt && activeOpt
    ? String(activeOpt.selected_candidates.length)
    : 'N/A';
  const highGapDisplay = demoMode
    ? String(demoAggregates.highGap)
    : isAnalyticsLoading
    ? 'Loading…'
    : hasAnalyticsRun && analytics.rankedCompleteZones.length > 0
    ? String(persistedHighGapCount)
    : 'N/A';

  const exportCards = [
    {
      key: 'backend-geojson',
      title: exportSupport.supported
        ? 'Demo-Only MCLP GeoJSON Export'
        : 'Backend MCLP GeoJSON Export',
      desc: exportSupport.supported
        ? `Illustrative Demo-only POST ${API_BASE_URL}/api/v1/exports/optimisation/geojson with include_synthetic=true (₹${budgetLakh} L / ${maxTravelMinutes} min / ${avgSpeedKmph} km/h). Not persisted-run recommendations.`
        : exportSupport.reason ??
          'Backend GeoJSON optimisation export is disabled until backend analytics export integration is available.',
      btnLabel: !exportSupport.supported
        ? 'Export Unavailable'
        : exportingKey === 'backend-geojson'
        ? 'Exporting...'
        : 'Export Demo GeoJSON',
      badge: exportSupport.supported ? 'Demo Only (Synthetic)' : 'Export Disabled',
      icon: Download,
      action: exportBackendGeoJson,
      disabled: !exportSupport.supported || isOptUpdating,
    },
    {
      key: 'backend-csv',
      title: exportSupport.supported
        ? 'Demo-Only MCLP CSV Export'
        : 'Backend MCLP CSV Export',
      desc: exportSupport.supported
        ? `Illustrative Demo-only POST ${API_BASE_URL}/api/v1/exports/optimisation/csv with include_synthetic=true (₹${budgetLakh} L / ${maxTravelMinutes} min / ${avgSpeedKmph} km/h). Not persisted-run recommendations.`
        : exportSupport.reason ??
          'Backend CSV optimisation export is disabled until backend analytics export integration is available.',
      btnLabel: !exportSupport.supported
        ? 'Export Unavailable'
        : exportingKey === 'backend-csv'
        ? 'Exporting...'
        : 'Export Demo CSV',
      badge: exportSupport.supported ? 'Demo Only (Synthetic)' : 'Export Disabled',
      icon: FileSpreadsheet,
      action: exportBackendCsv,
      disabled: !exportSupport.supported || isOptUpdating,
    },
    {
      key: 'stations-csv',
      title: 'Station Registry Export',
      desc: demoMode
        ? `Demo Mode — exports ${CHARGING_STATIONS.length} illustrative pilot station fixtures with explicit is_synthetic=true & demo provenance.`
        : hasLiveStations
        ? `Exports all ${totalLiveStations} live PostGIS station records (${nonSyntheticCount} non-synthetic + ${syntheticCount} synthetic) with provenance & explicit Unavailable fields.`
        : 'Stations endpoint unavailable — demo fixtures are never exported in Real-Data Mode.',
      btnLabel: 'Export Stations CSV',
      badge: demoMode
        ? 'Illustrative Demo'
        : hasLiveStations
        ? 'Live DB Data'
        : 'API Unavailable',
      icon: FileSpreadsheet,
      action: exportStationsCsv,
      disabled: !demoMode && !hasLiveStations,
    },
    {
      key: 'zones-csv',
      title: 'Zone Analysis Summary',
      desc: demoMode
        ? `All ${PUNE_ZONES.length} distinct illustrative demo zones with modeled demand, EV counts, connectors & Weighted GAI.`
        : isAnalyticsLoading
        ? 'Loading persisted analytics run — wait for zone metrics to finish before exporting.'
        : hasAnalyticsRun && analytics.activeRun
        ? `Exports ${zoneRows.length} zones joined to ${
            isAnalyticsMock ? 'Isolated Contract Mock' : 'persisted'
          } run ${analytics.activeRun.run_id.slice(0, 8)}… (${
            analytics.activeRun.calculation_status
          }) with full provenance, null preservation, and rank-only-complete rules.`
        : hasLiveZones
        ? `All ${zoneCountDisplay} canonical planning zones from /api/v1/zones with provenance and explicit Unavailable analytical columns (no active analytics run).`
        : 'Zones and persisted analytics unavailable — demo fixtures are never exported in Real-Data Mode.',
      btnLabel: isAnalyticsLoading ? 'Loading Run…' : 'Export Zones CSV',
      badge: demoMode
        ? 'Illustrative Demo'
        : isAnalyticsMock
        ? 'Contract Mock'
        : isSyntheticAnalytics
        ? 'Synthetic Opt-In'
        : hasAnalyticsRun
        ? 'Persisted Run'
        : hasLiveZones
        ? 'Live Canonical Zones'
        : 'API Unavailable',
      icon: FileSpreadsheet,
      action: exportZonesCsv,
      disabled: !demoMode && (isAnalyticsLoading || (!hasLiveZones && !hasAnalyticsRun)),
    },
    {
      key: 'sites-csv',
      title: 'Site Recommendations Shortlist',
      desc: demoMode
        ? 'Illustrative demo candidate hub shortlist with explicit demo provenance & scenario parameters.'
        : isOptUpdating
        ? 'Recalculating active scenario — wait for the updated solve so stale results are not exported.'
        : hasLiveOpt && activeOpt
        ? `Exports the ${siteCountDisplay} synced backend MCLP selected candidates (₹${budgetLakh} L / ${maxTravelMinutes} min / ${avgSpeedKmph} km/h · ${activeOpt.coverage_percentage.toFixed(1)}% coverage) with full analytics context.`
        : !optGate.eligible && optGate.message
        ? optGate.message
        : 'Optimisation endpoint unavailable — demo fixtures are never exported in Real-Data Mode.',
      btnLabel: isOptUpdating ? 'Recalculating…' : 'Export Sites CSV',
      badge: demoMode
        ? 'Illustrative Demo'
        : isOptUpdating
        ? 'Syncing Scenario'
        : hasLiveOpt
        ? isSyntheticAnalytics
          ? 'Synthetic MCLP'
          : 'Live MCLP'
        : !optGate.eligible
        ? 'Run Required'
        : 'API Unavailable',
      icon: Download,
      action: exportSitesCsv,
      disabled: !demoMode && (!hasLiveOpt || isOptUpdating),
    },
    {
      key: 'exec-pdf',
      title: 'Executive Summary Brief',
      desc: 'Printable policy brief preserving data mode, dynamic station counts, non-stale MCLP scenario, and Unavailable metrics.',
      btnLabel: 'Print / Save PDF',
      badge: 'Browser Print',
      icon: FileText,
      action: () =>
        handlePrintPdf('exec-pdf', `Executive Summary Brief (${displayMode.label})`),
      disabled: isOptUpdating,
    },
    {
      key: 'gap-pdf',
      title: 'Charging Gap Assessment Report',
      desc: 'Printable Weighted GAI & canonical zone report preserving provenance, weight configuration, and Unavailable values.',
      btnLabel: 'Print / Save PDF',
      badge: 'Browser Print',
      icon: Printer,
      action: () =>
        handlePrintPdf(
          'gap-pdf',
          `Charging Gap Assessment Report — Weighted GAI (${displayMode.label})`
        ),
      disabled: isOptUpdating,
    },
  ];

  return (
    <div className="space-y-5 print-report-root">
      {/* Navy Header Band */}
      <section
        className={`rounded-2xl border p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 shadow-md print-header-band print-avoid-break ${
          demoMode
            ? 'border-[#163469] bg-gradient-to-r from-[#0a1d42] via-[#102c5e] to-[#0c244f]'
            : displayMode.headerGradientClass
        }`}
      >
        {demoMode ? (
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-white">
              Reports &amp; Exports
            </h1>
          </div>
        ) : (
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-300">
                <FileText className="h-3.5 w-3.5" />
                Stage 4 · Audit-Ready Evidence Exports
              </div>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${displayMode.heroBadgeClass}`}
              >
                {displayMode.label}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-white mt-0.5">
              Reports, Backend Exports &amp; CSV / PDF Downloads
            </h1>
            <p className="text-xs sm:text-sm text-slate-200">
              CSV and PDF exports preserve analytical provenance, dynamic station counts, synced
              scenario parameters, and explicit <b>Unavailable</b> values.
            </p>
          </div>
        )}

        <div className="grid grid-cols-4 gap-2 text-center rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 backdrop-blur-sm">
          <div>
            <div className="text-sm font-extrabold text-white">{zoneCountDisplay}</div>
            <div className="text-[10px] text-slate-300">
              {demoMode ? 'Zones' : 'Canonical Zones'}
            </div>
          </div>
          <div>
            <div className="text-sm font-extrabold text-emerald-300">{stationCountDisplay}</div>
            <div className="text-[10px] text-slate-300">
              {demoMode ? 'Stations' : 'DB Stations'}
            </div>
          </div>
          <div>
            <div className="text-sm font-extrabold text-emerald-300">{siteCountDisplay}</div>
            <div className="text-[10px] text-slate-300">
              {demoMode ? 'Hubs' : 'MCLP Hubs'}
            </div>
          </div>
          <div>
            <div className="text-sm font-extrabold text-rose-300">{highGapDisplay}</div>
            <div className="text-[10px] text-slate-300">
              High Gap (GAI ≥ {GAI_CLASSIFICATION_THRESHOLDS.HIGH_MIN})
            </div>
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
              Synchronized across Sites, Maps, Overview, and Reports — updates immediately clear
              stale results until the new HiGHS solve completes on {API_BASE_URL}.
            </p>
          </div>
          <span className="font-mono text-[11px] text-slate-500">
            budget_inr={scenarioPayload.budget_inr.toLocaleString()} · travel={maxTravelMinutes}m ·
            speed={avgSpeedKmph}km/h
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

        {isOptUpdating ? (
          <div className="flex items-center gap-2 rounded-xl bg-sky-50 border border-sky-200 px-3 py-2 text-[11px] text-sky-900">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-600 shrink-0" />
            <span>
              Recalculating active scenario (₹{budgetLakh} L / {maxTravelMinutes}m / {avgSpeedKmph}{' '}
              km/h)… Previous run hidden to prevent stale results.
            </span>
          </div>
        ) : (
          hasLiveOpt &&
          activeOpt && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl bg-emerald-50/70 border border-emerald-200 px-3 py-2 text-[11px] text-emerald-950">
              <span>
                <b>Synced Run:</b> {activeOpt.selected_candidates.length} hubs selected
              </span>
              <span>·</span>
              <span>
                <b>Coverage:</b> {activeOpt.coverage_percentage.toFixed(1)}% (
                {activeOpt.covered_zone_ids.length} zones)
              </span>
              <span>·</span>
              <span>
                <b>Allocated:</b> ₹{(activeOpt.total_cost_inr / 100000).toFixed(1)} L
              </span>
              <span>·</span>
              <span className="font-mono">
                {activeOpt.routing_method ?? 'Unavailable'}
              </span>
            </div>
          )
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

      {/* Audit-Ready Report Metadata & Provenance Summary (included in PDF Print) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4 print-section">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3 print-avoid-break">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
              Printable Audit Brief · EV-Bharat Drishti (Pune District)
            </div>
            <h2 className="text-lg font-bold text-[#0b1f44] mt-0.5">{printReportTitle}</h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Data Mode:{' '}
              <b>
                {demoMode
                  ? 'Illustrative Demo Mode (Local Pilot Fixtures)'
                  : isAnalyticsMock
                  ? 'Isolated Contract Mock (Not Live Backend Analytics)'
                  : isSyntheticAnalytics
                  ? 'Synthetic Analytics (Opt-In · include_synthetic=true)'
                  : 'Real-Data Mode'}
              </b>{' '}
              · Last API Sync: <b>{backendData.lastSyncedAt ?? 'Unavailable'}</b>
              {!demoMode && hasAnalyticsRun && analytics.activeRun && (
                <>
                  {' '}
                  · Analytics Run:{' '}
                  <code className="font-mono font-semibold">{analytics.activeRun.run_id}</code> (
                  <b>{analytics.activeRun.calculation_status}</b> ·{' '}
                  <code className="font-mono">{analytics.activeRun.model_version}</code>)
                </>
              )}
            </p>
          </div>
          {!demoMode ? (
            <button
              type="button"
              onClick={() => onToggleDemoMode(true)}
              className="no-print inline-flex items-center gap-1.5 rounded-xl border border-purple-300 bg-purple-50 hover:bg-purple-100 px-3 py-1.5 text-xs font-bold text-purple-800 transition"
            >
              <FlaskConical className="h-3.5 w-3.5" />
              Switch to Demo Mode
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onToggleDemoMode(false)}
              className="no-print inline-flex items-center gap-1.5 rounded-xl bg-purple-700 hover:bg-purple-800 px-3 py-1.5 text-xs font-bold text-white transition"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Return to Real-Data Mode
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs print-kpi-grid print-avoid-break">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="text-[11px] font-semibold text-slate-500">Station Dataset</div>
            <div className="font-bold text-[#0b1f44] mt-0.5">
              {demoMode
                ? `${CHARGING_STATIONS.length} Pilot Fixtures (Demo)`
                : hasLiveStations
                ? `${nonSyntheticCount} non-synthetic + ${syntheticCount} synthetic = ${totalLiveStations} total`
                : 'Unavailable'}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="text-[11px] font-semibold text-slate-500">
              EV Counts &amp; Daily Demand
            </div>
            <div className="font-bold text-[#0b1f44] mt-0.5">
              {demoMode
                ? `${demoAggregates.evs.toLocaleString()} EVs · ${(demoAggregates.demand / 1000).toFixed(1)}k kWh/day (Demo)`
                : isAnalyticsLoading
                ? 'Loading…'
                : hasAnalyticsRun &&
                  (persistedEvSummary.sum !== null || persistedDemandSummary.sum !== null)
                ? `${formatAnalyticsNumber(persistedEvSummary.sum, {
                    maximumFractionDigits: 0,
                  })} EVs · ${
                    persistedDemandSummary.sum !== null
                      ? `${(persistedDemandSummary.sum / 1000).toFixed(1)}k kWh/day`
                      : 'N/A'
                  }${
                    persistedEvSummary.isPartial || persistedDemandSummary.isPartial
                      ? ' (Partial)'
                      : ''
                  }`
                : 'N/A'}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="text-[11px] font-semibold text-slate-500">
              {demoMode ? 'Connector Counts' : 'Persisted Zone Chargers'}
            </div>
            <div className="font-bold text-[#0b1f44] mt-0.5">
              {demoMode
                ? `${demoAggregates.connectors} ports (Demo)`
                : isAnalyticsLoading
                ? 'Loading…'
                : hasAnalyticsRun && persistedChargerSummary.sum !== null
                ? `${formatAnalyticsNumber(persistedChargerSummary.sum, {
                    maximumFractionDigits: 0,
                  })} chargers${
                    persistedChargerSummary.isPartial
                      ? ` (${persistedChargerSummary.reportedCount}/${persistedChargerSummary.totalCount} zones)`
                      : ''
                  }`
                : 'N/A'}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="text-[11px] font-semibold text-slate-500">Weighted GAI Weights</div>
            <div className="font-bold text-[#0b1f44] mt-0.5">
              {!demoMode && persistedWeights
                ? `${Math.round(persistedWeights.energy_deficit * 100)}% Deficit · ${Math.round(
                    persistedWeights.ev_to_charger_ratio * 100
                  )}% Ratio · ${Math.round(
                    persistedWeights.traffic_throughput * 100
                  )}% Traffic · ${Math.round(persistedWeights.grid_risk * 100)}% Grid (Provisional)`
                : `${weightPct(weights.deficit)}% Deficit · ${weightPct(weights.ratio)}% Ratio · ${weightPct(
                    weights.traffic
                  )}% Traffic · ${weightPct(weights.grid)}% Grid`}
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[11px] text-slate-700 leading-relaxed print-avoid-break">
          <b>Provenance Disclosure:</b>{' '}
          {demoMode
            ? 'This report was generated in Illustrative Demo Mode using static local Pune pilot fixtures (is_synthetic=true) for demonstration purposes only.'
            : hasAnalyticsRun && analytics.activeRun
            ? `This report includes ${
                isAnalyticsMock
                  ? 'Isolated Contract Mock analytics fixtures (NOT live backend analytics)'
                  : isSyntheticAnalytics
                  ? 'persisted synthetic analytics results (opt-in include_synthetic=true; not pure Real-Data Mode)'
                  : 'persisted backend analytics results'
              } from run_id ${analytics.activeRun.run_id} (model_version=${
                analytics.activeRun.model_version
              }, calculation_status=${analytics.activeRun.calculation_status}, completed_at=${
                analytics.activeRun.completed_at
              }). Null measurements, zero-charger null ratios, source provenance, and synthetic-data flags are preserved verbatim; only zones with calculation_status="complete" and non-null gai_score are ranked.`
            : 'This report was generated in Real-Data Mode. Station records and canonical planning zones come directly from the PostGIS backend (/api/v1/stations, /api/v1/zones). No persisted analytics run is currently active, so EV counts, daily demand, charger counts, and Weighted GAI scores are explicitly preserved as Unavailable.'}
        </div>

        {/* Active MCLP Scenario Candidates (Included in PDF Print) */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 print-keep-with-next">
            <h3 className="text-sm font-bold text-[#0b1f44]">
              Active MCLP Scenario (₹{budgetLakh} L · {maxTravelMinutes} min · {avgSpeedKmph} km/h)
            </h3>
            <span className="text-[11px] font-mono text-slate-500">
              {demoMode
                ? 'Mode: Illustrative Demo'
                : isOptUpdating
                ? 'Status: Recalculating…'
                : hasLiveOpt && activeOpt
                ? `Solver: ${activeOpt.solver_status} · Routing: ${activeOpt.routing_method ?? 'Unavailable'} · Coverage: ${activeOpt.coverage_percentage.toFixed(1)}%`
                : !optGate.eligible
                ? 'Status: Gated (Complete Run Required)'
                : 'Status: Unavailable'}
            </span>
          </div>

          {!demoMode && hasLiveOpt && activeOpt && activeOpt.selected_candidates.length > 0 ? (
            <div className="overflow-x-auto print-table-wrap">
              <table className="w-full text-left text-xs print-report-table print-mclp-table">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                    <th className="py-2 pr-3">Candidate ID</th>
                    <th className="py-2 pr-3">Site Name</th>
                    <th className="py-2 px-2">Zone</th>
                    <th className="py-2 px-2 text-right">Capex (₹ L)</th>
                    <th className="py-2 px-2 text-right">Power (kW)</th>
                    <th className="py-2 px-2">Provenance</th>
                    <th className="py-2 pl-2">Grid Feasibility</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeOpt.selected_candidates.map((c) => (
                    <tr key={c.candidate_id}>
                      <td className="py-2 pr-3 font-mono font-semibold text-[#0f2d63]">
                        {c.candidate_id}
                      </td>
                      <td className="py-2 pr-3 font-semibold text-[#0b1f44]">{c.candidate_name}</td>
                      <td className="py-2 px-2 font-mono text-slate-600">{c.zone_id}</td>
                      <td className="py-2 px-2 text-right font-mono text-emerald-700 font-semibold">
                        ₹{(c.capex_inr / 100000).toFixed(1)} L
                      </td>
                      <td className="py-2 px-2 text-right font-mono text-slate-700">
                        {c.capacity_kw} kW
                      </td>
                      <td className="py-2 px-2 font-mono text-[11px] text-purple-800">
                        {c.data_status || 'Unavailable'}
                      </td>
                      <td className="py-2 pl-2 font-mono text-[11px] text-amber-800">
                        {c.grid_feasibility || 'Unavailable'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-3 text-xs text-slate-600">
              {demoMode
                ? `Demo Mode active (${SITE_RECOMMENDATIONS.length} illustrative candidate hubs; switch to Real-Data Mode for live FastAPI MCLP output).`
                : isOptUpdating
                ? 'Recalculating live MCLP optimisation for the updated scenario parameters…'
                : hasLiveOpt && activeOpt
                ? '0 candidate hubs selected for this budget scenario.'
                : !optGate.eligible && optGate.message
                ? optGate.message
                : 'Live MCLP optimisation results: Unavailable.'}
            </div>
          )}
        </div>
      </section>

      {/* Zone-wise Analysis Summary Table (Included in PDF Print) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm print-section">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3 print-keep-with-next">
          <div>
            <h3 className="text-base font-bold text-[#0b1f44]">
              Zone-wise Analysis Summary (
              {demoMode
                ? 'Illustrative Demo Zones'
                : isAnalyticsMock && hasAnalyticsRun
                ? 'Isolated Contract Mock Run'
                : hasAnalyticsRun
                ? 'Persisted Analytics Run'
                : hasLiveZones
                ? 'Live Canonical Zones'
                : 'Zones Unavailable'}
              )
            </h3>
            <p className="text-xs text-slate-500">
              {demoMode
                ? 'Illustrative Demo Mode table reflecting current Weighted GAI weights across 10 distinct pilot zones (is_synthetic=true).'
                : hasAnalyticsRun && analytics.activeRun
                ? `Canonical zones joined by zone_code to ${
                    isAnalyticsMock ? 'Isolated Contract Mock' : 'persisted'
                  } run ${analytics.activeRun.run_id.slice(0, 8)}… (${
                    analytics.activeRun.calculation_status
                  }). Nulls stay Unavailable; incomplete/unavailable zones stay Unranked.`
                : hasLiveZones
                ? 'Canonical zones from /api/v1/zones. No active analytics run loaded — EV counts, daily demand, chargers, and Weighted GAI stay Unavailable.'
                : 'The /api/v1/zones endpoint is unavailable; demo fixtures are never substituted in Real-Data Mode.'}
            </p>
          </div>
          <button
            onClick={exportZonesCsv}
            disabled={!demoMode && (isAnalyticsLoading || (!hasLiveZones && !hasAnalyticsRun))}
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
          <div className="overflow-x-auto print-table-wrap">
            <table className="w-full text-left text-xs print-report-table print-zone-table">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                  <th className="py-2.5 pr-4">Code</th>
                  <th className="py-2.5 pr-4">Zone</th>
                  <th className="py-2.5 px-3">Boundary Provenance</th>
                  <th className="py-2.5 px-3">Analytics Provenance</th>
                  <th className="py-2.5 px-3 text-right">EVs</th>
                  <th className="py-2.5 px-3 text-right">Daily Demand (kWh)</th>
                  <th className="py-2.5 px-3 text-right">
                    {demoMode ? 'Connectors' : 'Chargers'}
                  </th>
                  <th className="py-2.5 px-3 text-right">Weighted GAI</th>
                  <th className="py-2.5 pl-3 text-right">Priority</th>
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
                      {r.isSynthetic !== null ? (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            r.isSynthetic
                              ? 'bg-purple-50 text-purple-800 border border-purple-200'
                              : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          }`}
                        >
                          {r.isSynthetic ? 'Synthetic Boundary' : 'Non-Synthetic'}
                        </span>
                      ) : (
                        <span className="text-slate-400 italic">Unavailable</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-[11px] text-slate-600">
                      {r.analyticsProvenanceLabel}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-700">
                      {r.evs !== null ? (
                        formatAnalyticsNumber(r.evs, { maximumFractionDigits: 0 })
                      ) : (
                        <span className="font-sans italic text-slate-400" title="Unavailable (null)">
                          N/A
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-[#0f2d63]">
                      {r.demand !== null ? (
                        formatAnalyticsNumber(r.demand, { maximumFractionDigits: 0 })
                      ) : (
                        <span className="font-sans font-normal italic text-slate-400" title="Unavailable (null)">
                          N/A
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-700">
                      {(demoMode ? r.connectors : r.chargers) !== null ? (
                        formatAnalyticsNumber(demoMode ? r.connectors : r.chargers, {
                          maximumFractionDigits: 0,
                        })
                      ) : (
                        <span className="font-sans italic text-slate-400" title="Unavailable (null)">
                          N/A
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-[#0b1f44]">
                      {r.gai !== null ? (
                        demoMode ? (
                          r.gai
                        ) : (
                          formatPersistedGaiScore(
                            r.gai,
                            r.calculationStatus as 'complete' | 'incomplete' | 'unavailable' | null
                          )
                        )
                      ) : (
                        <span className="font-sans font-normal italic text-slate-400" title="Unavailable (null)">
                          N/A
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pl-3 text-right">
                      {r.tier ? (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${r.tier.badgeClass}`}
                        >
                          {r.rank !== null ? `#${r.rank} · ` : ''}
                          {r.tier.label}
                        </span>
                      ) : (
                        <span className="text-slate-400 italic">
                          {r.calculationStatus ? 'Unranked' : 'N/A'}
                        </span>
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
        The Demo-Only MCLP GeoJSON/CSV exports call{' '}
        <span className="font-mono font-semibold">{API_BASE_URL}</span> exclusively in Demo Mode (
        <code>include_synthetic=true</code>) and are disabled for persisted-run recommendations
        until backend analytics export integration lands; Station Registry, Zone Analysis, Site
        Shortlist CSVs, and PDF briefs preserve data mode, provenance columns, and explicit{' '}
        <b>Unavailable</b> values.
      </div>
    </div>
  );
};
