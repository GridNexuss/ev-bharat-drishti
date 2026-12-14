import type * as GeoJSON from 'geojson';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';

maplibregl.setWorkerUrl(maplibreWorkerUrl);
import {
  Activity,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Compass,
  Crosshair,
  Filter,
  FlaskConical,
  Layers,
  MapPin,
  Navigation,
  Radio,
  Route,
  Search,
  ShieldAlert,
  Sparkles,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import { DataInfoTooltip } from './DataInfoTooltip';
import {
  CHARGING_STATIONS,
  PUNE_ZONES,
  ROAD_CORRIDORS,
  SITE_RECOMMENDATIONS,
  TabId,
  VehicleCategory,
  computeGaiScore,
  getGapTier,
  getZoneDailyDemand,
  getZoneTotalEvs,
} from '../data/puneData';
import {
  API_BASE_URL,
  fetchStationsGeoJson,
  fetchZonesGeoJson,
} from '../services/api';
import { BackendDataState } from '../hooks/useBackendData';
import {
  filterZoneMetricsForMode,
  formatExactGaiScore,
} from '../utils/analyticsProvenance';
import {
  classifyStationProvenance,
  getZoneFeatureCentroid,
} from '../utils/zoneMapping';
import {
  GAI_CLASSIFICATION_THRESHOLDS,
  formatPersistedGaiScore,
  getAnalyticsDataStatusMeta,
  getEffectiveDisplayMode,
  getPersistedGaiTier,
  getZoneAnalyticsForMap,
} from '../utils/analyticsDisplay';
import {
  GeoJSONFeatureCollection,
  MCLPResult,
  RecommendedHubsCollection,
  StationFeature,
  ZoneFeature,
} from '../types/api';

interface MapsViewProps {
  selectedVehicle: VehicleCategory;
  selectedZoneId: string;
  onSelectZone: (zoneId: string) => void;
  onNavigateTab: (tab: TabId) => void;
  focusSiteId: string | null;
  onClearFocusSite: () => void;
  weights: { deficit: number; ratio: number; traffic: number; grid: number };
  backendData?: BackendDataState;
  activeOptimisation?: MCLPResult | null;
  demoMode?: boolean;
  onToggleDemoMode?: (enabled: boolean) => void;
}

type BasemapMode = 'osm' | 'navy' | 'satellite' | 'offline';
type StationFilterMode = 'all' | 'public_access' | 'fast_dc' | 'unknown_specs';

interface NormalizedProposedHub {
  id: string;
  title: string;
  zoneId: string;
  zoneName: string;
  siteType: string;
  lat: number;
  lng: number;
  capexLakh: number;
  capacityKw: number;
  connectors: number;
  catchmentMins: number;
  dataStatus: string;
  costBasis: string;
  gridFeasibility: string;
  isMclpSelected: boolean;
  priority: 'High' | 'Medium';
  vehicleFocus: VehicleCategory[];
}

const OFFLINE_GRID_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <rect width="256" height="256" fill="#f1f5f9"/>
  <path d="M 64 0 L 64 256 M 128 0 L 128 256 M 192 0 L 192 256 M 0 64 L 256 64 M 0 128 L 256 128 M 0 192 L 256 192" stroke="#e2e8f0" stroke-width="1"/>
  <path d="M 256 0 L 0 0 0 256" fill="none" stroke="#cbd5e1" stroke-width="1.5"/>
  <text x="12" y="20" fill="#94a3b8" font-family="monospace" font-size="9">OFFLINE VECTOR GRID · PUNE</text>
</svg>`;

const OFFLINE_GRID_DATA_URL = `data:image/svg+xml;utf8,${encodeURIComponent(OFFLINE_GRID_SVG)}`;

/** Build an approximate GeoJSON polygon circle around [lng, lat] in meters. */
function makeCirclePolygon(lng: number, lat: number, radiusMeters: number, steps = 40): number[][] {
  const coords: number[][] = [];
  const latRad = (lat * Math.PI) / 180;
  const degLat = radiusMeters / 111320;
  const degLng = radiusMeters / (111320 * Math.cos(latRad));
  for (let i = 0; i <= steps; i++) {
    const theta = (i / steps) * 2 * Math.PI;
    coords.push([lng + degLng * Math.cos(theta), lat + degLat * Math.sin(theta)]);
  }
  return coords;
}

function getTileUrlForMode(mode: BasemapMode): string {
  if (mode === 'offline') return OFFLINE_GRID_DATA_URL;
  if (mode === 'satellite') {
    return 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
  }
  return 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
}

function buildBasemapStyle(mode: BasemapMode): maplibregl.StyleSpecification {
  const attribution =
    mode === 'offline'
      ? 'Offline Coordinate Grid'
      : mode === 'satellite'
      ? '&copy; Esri World Imagery'
      : '&copy; OpenStreetMap contributors';

  return {
    version: 8,
    sources: {
      basemap: {
        type: 'raster',
        tiles: [getTileUrlForMode(mode)],
        tileSize: 256,
        attribution,
      },
    },
    layers: [
      {
        id: 'basemap-tiles',
        type: 'raster',
        source: 'basemap',
        minzoom: 0,
        maxzoom: 19,
      },
    ],
  };
}

function formatRoutingLabel(method?: string | null): string {
  if (!method) return 'Unavailable';
  if (method.toLowerCase().includes('valhalla')) return 'Valhalla Road Network';
  if (method.toLowerCase().includes('haversine')) return 'Haversine Circuity Estimate';
  return method;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  styleText?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (styleText) node.style.cssText = styleText;
  if (text !== undefined) node.textContent = text;
  return node;
}

function buildStationPopupNode(p: Record<string, string | number>): HTMLElement {
  const root = el('div', 'min-width:230px;font-family:Inter,sans-serif;');

  const topRow = el(
    'div',
    'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;'
  );
  const statusColor = String(p.statusColor || '#0284c7');
  const badge = el(
    'span',
    `font-size:10px;font-weight:700;padding:2px 7px;border-radius:999px;background:${statusColor}18;color:${statusColor};border:1px solid ${statusColor}44;`,
    `status: ${String(p.status ?? 'unknown')}`
  );
  const idTag = el(
    'span',
    'font-size:10px;color:#64748b;font-family:monospace;',
    `#${String(p.id ?? '')}`
  );
  topRow.append(badge, idTag);

  const title = el(
    'div',
    'font-size:13px;font-weight:700;color:#0b1f44;margin-bottom:4px;',
    String(p.name ?? 'Unnamed Station')
  );

  const sub = el('div', 'font-size:11px;color:#475569;margin-bottom:8px;');
  sub.append(document.createTextNode(`${String(p.zoneName ?? 'Pune District')} · Operator: `));
  sub.append(el('b', undefined, String(p.operator ?? 'unknown')));

  const grid = el(
    'div',
    'display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:11px;background:#f8fafc;padding:8px;border-radius:8px;border:1px solid #e2e8f0;margin-bottom:6px;'
  );
  const cells: Array<[string, string, string]> = [
    ['Type:', String(p.chargerType ?? 'unknown'), '#0b1f44'],
    ['Power:', String(p.powerKwLabel ?? 'unknown'), '#0f2d63'],
    ['Ports:', String(p.connectorsLabel ?? 'unknown'), '#0b1f44'],
    ['QA:', String(p.qaStatus ?? 'unknown'), '#059669'],
    ['Access:', `access=${String(p.access ?? 'unknown')}`, '#0b1f44'],
    ['Data Status:', String(p.dataStatus ?? 'unknown'), '#0b1f44'],
  ];
  for (const [label, val, color] of cells) {
    const cell = el('div');
    cell.append(el('span', 'color:#64748b;', `${label} `));
    cell.append(el('b', `color:${color};`, val));
    grid.append(cell);
  }

  const provBox = el(
    'div',
    'font-size:10px;color:#334155;background:#f1f5f9;border:1px solid #e2e8f0;border-radius:6px;padding:4px 6px;margin-bottom:5px;'
  );
  provBox.append(document.createTextNode('Provenance: '));
  provBox.append(el('b', undefined, String(p.source ?? 'unknown')));

  const note = el(
    'div',
    'font-size:10px;color:#64748b;line-height:1.35;',
    'Note: access=yes indicates public access, not confirmed operational charging capacity; unknown fields and data_status provenance are preserved as-is.'
  );

  root.append(topRow, title, sub, grid, provBox, note);
  return root;
}

function buildProposedHubPopupNode(
  site: NormalizedProposedHub,
  isSim: boolean,
  pinColor: string,
  routingLabel: string,
  allowSimulation: boolean
): HTMLElement {
  const root = el('div', 'min-width:245px;font-family:Inter,sans-serif;');

  const topRow = el(
    'div',
    'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;'
  );
  const badge = el(
    'span',
    `font-size:10px;font-weight:700;padding:2px 7px;border-radius:999px;background:${pinColor}18;color:${pinColor};border:1px solid ${pinColor}44;`,
    isSim ? 'Simulated Active Hub' : 'MCLP Selected Candidate'
  );
  const idTag = el('span', 'font-size:10px;color:#64748b;font-family:monospace;', site.id);
  topRow.append(badge, idTag);

  const title = el(
    'div',
    'font-size:13px;font-weight:700;color:#0b1f44;margin-bottom:3px;',
    site.title
  );
  const sub = el(
    'div',
    'font-size:11px;color:#475569;margin-bottom:8px;',
    `${site.zoneName} · ${site.catchmentMins}-min illustrative buffer (not road-network isochrone)`
  );

  const grid = el(
    'div',
    'display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:11px;background:#f8fafc;padding:8px;border-radius:8px;border:1px solid #e2e8f0;margin-bottom:8px;'
  );
  const cells: Array<[string, string, string]> = [
    ['Capacity:', `${site.capacityKw} kW`, '#0f2d63'],
    ['Capex:', `₹${site.capexLakh} L`, '#0b1f44'],
    ['Type:', site.siteType, '#0b1f44'],
    ['Chargers:', `${site.connectors} bays`, '#059669'],
  ];
  for (const [label, val, color] of cells) {
    const cell = el('div');
    cell.append(el('span', 'color:#64748b;', `${label} `));
    cell.append(el('b', `color:${color};`, val));
    grid.append(cell);
  }

  const metaBox = el(
    'div',
    'font-size:10px;color:#334155;background:#f1f5f9;border:1px solid #e2e8f0;border-radius:6px;padding:5px 6px;margin-bottom:8px;line-height:1.4;'
  );
  metaBox.append(document.createTextNode('Routing: '));
  metaBox.append(el('b', undefined, routingLabel));
  metaBox.append(document.createElement('br'));
  metaBox.append(document.createTextNode('Data Status: '));
  metaBox.append(el('b', undefined, site.dataStatus));
  metaBox.append(document.createTextNode(' · Grid Feasibility: '));
  metaBox.append(el('b', undefined, site.gridFeasibility));

  const btnRow = el('div', 'display:flex;gap:6px;');
  if (allowSimulation) {
    const simBtn = el(
      'button',
      `flex:1;padding:6px 8px;border-radius:8px;font-size:11px;font-weight:600;cursor:pointer;border:none;background:${
        isSim ? '#e11d48' : '#059669'
      };color:#ffffff;`,
      isSim ? 'Remove Simulation' : 'Simulate Hub Here'
    );
    simBtn.type = 'button';
    simBtn.dataset.simSite = site.id;
    btnRow.append(simBtn);
  }

  const detailsBtn = el(
    'button',
    `${allowSimulation ? '' : 'flex:1;'}padding:6px 10px;border-radius:8px;font-size:11px;font-weight:600;cursor:pointer;border:1px solid #cbd5e1;background:#0a1d42;color:#ffffff;`,
    'Details'
  );
  detailsBtn.type = 'button';
  detailsBtn.dataset.gotoSites = 'true';

  btnRow.append(detailsBtn);
  root.append(topRow, title, sub, grid, metaBox, btnRow);
  return root;
}

export const MapsView: React.FC<MapsViewProps> = ({
  selectedVehicle,
  selectedZoneId,
  onSelectZone,
  onNavigateTab,
  focusSiteId,
  onClearFocusSite,
  weights,
  backendData,
  activeOptimisation,
  demoMode = false,
  onToggleDemoMode,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const tileErrorCountRef = useRef<number>(0);
  const [mapReady, setMapReady] = useState(false);

  const [basemap, setBasemap] = useState<BasemapMode>(() =>
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'osm'
  );
  const [offlineFallbackActive, setOfflineFallbackActive] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [stationFilter, setStationFilter] = useState<StationFilterMode>('all');
  const [visibleLayers, setVisibleLayers] = useState({
    stations: true,
    demand: true,
    gap: true,
    proposed: true,
    corridors: true,
    catchments: true,
  });
  const [simulatedHubIds, setSimulatedHubIds] = useState<string[]>([]);
  const [legendOpen, setLegendOpen] = useState(true);
  const [mapSearchQuery, setMapSearchQuery] = useState('');
  const [mapSearchOpen, setMapSearchOpen] = useState(false);
  const [focusedSearchLabel, setFocusedSearchLabel] = useState<string | null>(null);
  const mapSearchRef = useRef<HTMLDivElement | null>(null);
  const skipNextZoneFlyRef = useRef(false);

  useEffect(() => {
    const handleOutsideSearch = (e: MouseEvent) => {
      if (mapSearchRef.current && !mapSearchRef.current.contains(e.target as Node)) {
        setMapSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideSearch);
    return () => document.removeEventListener('mousedown', handleOutsideSearch);
  }, []);

  // Live FastAPI integration state distinguishing empty API results, partial failures, and offline fixture fallback
  const [apiZones, setApiZones] = useState<GeoJSONFeatureCollection<ZoneFeature> | null>(null);
  const [apiStations, setApiStations] = useState<GeoJSONFeatureCollection<StationFeature> | null>(
    null
  );
  const [apiOptimisation, setApiOptimisation] = useState<MCLPResult | null>(null);
  const [apiHubs, setApiHubs] = useState<RecommendedHubsCollection | null>(null);
  const [apiLoading, setApiLoading] = useState<boolean>(true);
  const [apiStatusMode, setApiStatusMode] = useState<
    'loading' | 'live' | 'live_empty' | 'partial_failure' | 'offline_fallback'
  >('loading');
  const [apiNotice, setApiNotice] = useState<string | null>(null);

  useEffect(() => {
    const handleOffline = () => {
      setOfflineFallbackActive(true);
      setBasemap('offline');
    };
    const handleOnline = () => {
      setOfflineFallbackActive(false);
      tileErrorCountRef.current = 0;
      setBasemap((prev) => (prev === 'offline' ? 'osm' : prev));
    };
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, []);

  const isDemoMode = Boolean(demoMode);
  const optGateEligible = backendData ? backendData.optimisationGate.eligible : false;
  const isOptUpdating = !isDemoMode && Boolean(backendData?.optimisationLoading);

  useEffect(() => {
    if (!isDemoMode) {
      setSimulatedHubIds([]);
    }
  }, [isDemoMode]);

  useEffect(() => {
    // Reuse shared App-level backend state when provided to avoid duplicate API requests
    if (backendData) {
      const sharedOpt =
        isDemoMode || !backendData.optimisationGate.eligible || backendData.optimisationLoading
          ? null
          : activeOptimisation ?? backendData.activeOptimisation;
      setApiZones(backendData.zones);
      setApiStations(backendData.stations);
      setApiOptimisation(sharedOpt);
      // Never retain stale GeoJSON hubs when shared backendData controls optimisation state
      setApiHubs(null);
      setApiLoading(backendData.loading);
      if (backendData.loading) {
        setApiStatusMode('loading');
        setApiNotice(null);
      } else {
        const failedEndpoints: string[] = [];
        if (!backendData.zones) failedEndpoints.push('/zones');
        if (!backendData.stations) failedEndpoints.push('/stations');
        if (
          backendData.optimisationGate.eligible &&
          !sharedOpt &&
          !backendData.optimisationLoading
        ) {
          failedEndpoints.push('/optimisation/run');
        }

        const expectedCount = backendData.optimisationGate.eligible ? 3 : 2;
        if (failedEndpoints.length === expectedCount && !backendData.isApiReachable) {
          setApiStatusMode('offline_fallback');
          setApiNotice(
            backendData.stationsError?.message ??
              `FastAPI unreachable (${API_BASE_URL}) — live datasets are Unavailable in Real-Data Mode`
          );
        } else if (failedEndpoints.length > 0) {
          setApiStatusMode('partial_failure');
          setApiNotice(
            backendData.optimisationError?.message ??
              backendData.stationsError?.message ??
              backendData.zonesError?.message ??
              `Partial API failure (${failedEndpoints.join(', ')}) — showing available live endpoints without substituting demo fixtures`
          );
        } else {
          const zCount = backendData.zones?.features?.length ?? 0;
          const sCount = backendData.stations?.features?.length ?? 0;
          if (zCount === 0 || sCount === 0) {
            setApiStatusMode('live_empty');
            setApiNotice(`API connected with empty dataset (${sCount} stations, ${zCount} zones)`);
          } else {
            setApiStatusMode('live');
            setApiNotice(null);
          }
        }
      }
      return;
    }

    let active = true;
    setApiLoading(true);
    setApiStatusMode('loading');
    setApiNotice(null);
    // Standalone mode has no active analytics run: gate MCLP recommendations and exports
    setApiOptimisation(null);
    setApiHubs(null);

    Promise.all([fetchZonesGeoJson(), fetchStationsGeoJson()])
      .then(([zonesRes, stationsRes]) => {
        if (!active) return;

        // Preserve live responses even when feature arrays are empty (do not overwrite with pilot fixtures)
        setApiZones(zonesRes);
        setApiStations(stationsRes);

        const failedEndpoints: string[] = [];
        if (!zonesRes) failedEndpoints.push('/zones');
        if (!stationsRes) failedEndpoints.push('/stations');

        if (failedEndpoints.length === 2) {
          setApiStatusMode('offline_fallback');
          setApiNotice(
            `FastAPI unreachable (${API_BASE_URL}) — live datasets are Unavailable in Real-Data Mode`
          );
        } else if (failedEndpoints.length > 0) {
          setApiStatusMode('partial_failure');
          setApiNotice(
            `Partial API failure (${failedEndpoints.join(', ')}) — showing available live endpoints`
          );
        } else {
          const zCount = zonesRes?.features?.length ?? 0;
          const sCount = stationsRes?.features?.length ?? 0;
          if (zCount === 0 || sCount === 0) {
            setApiStatusMode('live_empty');
            setApiNotice(`API connected with empty dataset (${sCount} stations, ${zCount} zones)`);
          } else {
            setApiStatusMode('live');
            setApiNotice(null);
          }
        }
      })
      .finally(() => {
        if (active) setApiLoading(false);
      });

    return () => {
      active = false;
    };
  }, [backendData, activeOptimisation, isDemoMode]);

  const effectiveOptimisation =
    isDemoMode || isOptUpdating || (backendData && !optGateEligible)
      ? null
      : activeOptimisation ?? apiOptimisation;
  const activeTravelMinutes =
    effectiveOptimisation?.max_travel_minutes ??
    backendData?.scenario.maxTravelMinutes ??
    apiHubs?.metadata?.max_travel_minutes ??
    15;
  const activeBudgetLakh =
    effectiveOptimisation?.budget_inr !== undefined
      ? Math.round(effectiveOptimisation.budget_inr / 100000)
      : backendData?.scenario.budgetLakh ?? 250;
  const rawRoutingMethod = isDemoMode
    ? 'Road Estimate'
    : isOptUpdating
    ? 'Recalculating…'
    : effectiveOptimisation?.routing_method ?? apiHubs?.metadata?.routing_method ?? null;
  const routingLabel = isDemoMode
    ? 'Road Estimate'
    : isOptUpdating
    ? 'Recalculating…'
    : formatRoutingLabel(rawRoutingMethod);
  const coveredZoneCodes = useMemo(
    () =>
      new Set(
        isDemoMode || isOptUpdating
          ? []
          : effectiveOptimisation?.covered_zone_ids ?? apiHubs?.metadata?.covered_zone_ids ?? []
      ),
    [isDemoMode, isOptUpdating, effectiveOptimisation, apiHubs]
  );

  const canonicalZoneNameByCode = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of apiZones?.features ?? []) {
      map.set(f.properties.zone_code, f.properties.zone_name);
    }
    return map;
  }, [apiZones]);

  const analyticsRunId = backendData?.analyticsRunId ?? null;
  const analyticsRun = backendData?.analyticsRun ?? null;
  const rawZoneMetricsByCode = backendData?.zoneMetricsByCode ?? {};
  const effectiveDisplayMode = useMemo(
    () =>
      backendData?.displayMode ??
      getEffectiveDisplayMode({
        demoMode: isDemoMode,
        analyticsSourceMode: 'live',
        isSyntheticRun: false,
      }),
    [backendData?.displayMode, isDemoMode]
  );
  const isAnalyticsMock = !isDemoMode && effectiveDisplayMode.id === 'contract_mock';
  const isSyntheticAnalytics = !isDemoMode && effectiveDisplayMode.id === 'synthetic_analytics';

  // Strict mode isolation + render-time run_id coupling:
  // - Real-Data Mode (!isDemoMode): requires effective_include_synthetic_inputs === false and row is_synthetic === false.
  // - Illustrative Demo Mode (isDemoMode): allows persisted synthetic runs (effective_include_synthetic_inputs === true)
  //   while never leaking synthetic rows into Real-Data Mode.
  const { isRunEligible: isRunEligibleForActiveMode, zoneMetricsByCode: activeModeZoneMetricsByCode } =
    useMemo(
      () =>
        filterZoneMetricsForMode({
          isDemoMode,
          isSyntheticAnalyticsMode: isSyntheticAnalytics,
          analyticsRunId,
          analyticsRun,
          rawZoneMetricsByCode,
        }),
      [isDemoMode, isSyntheticAnalytics, analyticsRunId, analyticsRun, rawZoneMetricsByCode]
    );

  // Persisted runs (both Real-Data Mode and persisted synthetic runs in Demo Mode) MUST use canonical
  // PostGIS geometries (apiZones) keyed by canonical zone_code — never legacy Z01..Z10 pilot circles.
  const useStaticDemoFixtures = isDemoMode && !isRunEligibleForActiveMode;

  // Use live non-stale MCLP candidates in Real-Data Mode (including 0 sites); pilot fixtures strictly in Demo Mode
  const allProposedHubs = useMemo<NormalizedProposedHub[]>(() => {
    if (useStaticDemoFixtures) {
      return SITE_RECOMMENDATIONS.map((site) => ({
        id: site.id,
        title: site.title,
        zoneId: site.zoneId,
        zoneName: site.zoneName,
        siteType: site.suggestedCharger,
        lat: site.lat,
        lng: site.lng,
        capexLakh: site.estCostLakh,
        capacityKw: site.connectors * 30,
        connectors: site.connectors,
        catchmentMins: site.catchmentMins,
        dataStatus: 'illustrative_demo',
        costBasis: 'assumption_pm_edrive_fast_hub_benchmark',
        gridFeasibility: 'unknown',
        isMclpSelected: true,
        priority: site.priority === 'High' ? 'High' : 'Medium',
        vehicleFocus: site.vehicleFocus,
      }));
    }

    if (isOptUpdating) {
      return [];
    }

    const hasLiveOptimisationResponse = Boolean(effectiveOptimisation || apiHubs);
    if (!hasLiveOptimisationResponse) {
      return [];
    }

    const apiCandidates =
      effectiveOptimisation?.selected_candidates ??
      (apiHubs?.features ?? []).map((f) => f.properties);

    // Never substitute sample recommendations when live optimization returns zero selected sites
    if (apiCandidates.length === 0) {
      return [];
    }

    return apiCandidates.map((cand, idx) => ({
      id: cand.candidate_id,
      title: cand.candidate_name || cand.candidate_id,
      zoneId: cand.zone_id,
      zoneName: canonicalZoneNameByCode.get(cand.zone_id) ?? cand.zone_id,
      siteType: cand.site_type || 'fast_hub',
      lat: cand.latitude,
      lng: cand.longitude,
      capexLakh: Number((cand.capex_inr / 100000).toFixed(1)),
      capacityKw: cand.capacity_kw,
      connectors: cand.charger_count,
      catchmentMins: activeTravelMinutes,
      dataStatus: cand.data_status || 'synthetic_demo',
      costBasis: cand.cost_basis || 'assumption_pm_edrive_fast_hub_benchmark',
      gridFeasibility: cand.grid_feasibility || 'unknown',
      isMclpSelected: cand.is_selected ?? true,
      priority: idx < 3 ? 'High' : 'Medium',
      vehicleFocus: ['E-2W', 'E-3W', 'E-4W', 'E-Bus'] as VehicleCategory[],
    }));
  }, [
    isDemoMode,
    isOptUpdating,
    effectiveOptimisation,
    apiHubs,
    activeTravelMinutes,
    canonicalZoneNameByCode,
  , useStaticDemoFixtures]);

  const filteredProposedSites = useMemo(
    () =>
      allProposedHubs.filter(
        (site) => selectedVehicle === 'All' || site.vehicleFocus.includes(selectedVehicle)
      ),
    [allProposedHubs, selectedVehicle]
  );

  // Normalize & filter existing stations (live PostGIS stations in Real-Data Mode; pilot fixtures strictly in Demo Mode)
  const normalizedStations = useMemo(() => {
    const rawList = isDemoMode
      ? CHARGING_STATIONS.map((stn) => {
          const statusColor =
            stn.status === 'Operational'
              ? '#059669'
              : stn.status === 'Partially Operational'
              ? '#0284c7'
              : stn.status === 'Planned'
              ? '#d97706'
              : '#e11d48';
          return {
            id: stn.id,
            lng: stn.lng,
            lat: stn.lat,
            name: stn.name,
            zoneName: stn.zoneName,
            operator: stn.operator,
            chargerType: stn.chargerType,
            powerKwLabel: `${stn.powerKw} kW`,
            powerKwNum: stn.powerKw,
            connectorsLabel: String(stn.connectors),
            status: stn.status,
            access: 'yes',
            qaStatus: 'pilot_fixture',
            source: `Illustrative Demo Fixture (${stn.mergedSourcesCount} feeds)`,
            provenanceLabel: 'Demo Fixture (Synthetic)',
            dataStatus: 'illustrative_demo',
            isSynthetic: true,
            statusColor,
            radius: stn.chargerType === 'Ultra (DC)' ? 7.5 : 6,
          };
        })
      : apiStations
      ? apiStations.features.map((f) => {
          const prov = classifyStationProvenance(f.properties);
          const powerKw = f.properties.total_power_kw ?? null;
          const status = f.properties.reported_status || 'unknown';
          const access = f.properties.station_accessibility || f.properties.access || 'unknown';
          const operator = f.properties.operator || 'Unavailable';
          const qaStatus = f.properties.qa_status || 'unknown';
          const sourceName = f.properties.source_name || 'FastAPI / OSM';
          const sourceRecordId = f.properties.source_record_id || String(f.id);
          const isSynthetic = Boolean(f.properties.is_synthetic);
          const dataStatus =
            f.properties.data_status || (isSynthetic ? 'synthetic_demo' : 'sourced_osm');
          const connectorCount = Array.isArray(f.properties.connectors)
            ? f.properties.connectors.length
            : 0;

          const statusLower = status.toLowerCase();
          const statusColor = isSynthetic
            ? '#9333ea'
            : statusLower.includes('oper') || statusLower === 'active'
            ? '#059669'
            : statusLower.includes('plan')
            ? '#d97706'
            : statusLower === 'unknown'
            ? '#0284c7'
            : '#64748b';

          return {
            id: String(f.id),
            lng: f.geometry.coordinates[0],
            lat: f.geometry.coordinates[1],
            name: f.properties.station_name || 'Unnamed Station (OSM)',
            zoneName: 'Pune District',
            operator,
            chargerType:
              powerKw === null ? 'Unavailable' : powerKw >= 50 ? 'Fast/Ultra (DC)' : 'AC / Standard',
            powerKwLabel: powerKw === null ? 'Unavailable' : `${powerKw} kW`,
            powerKwNum: powerKw,
            connectorsLabel: connectorCount > 0 ? String(connectorCount) : 'Unavailable',
            status,
            access,
            qaStatus,
            source: `${sourceName} (${sourceRecordId})`,
            provenanceLabel: prov.shortLabel,
            dataStatus,
            isSynthetic,
            statusColor,
            radius: powerKw !== null && powerKw >= 50 ? 7.5 : 6,
          };
        })
      : [];

    return rawList.filter((s) => {
      if (stationFilter === 'public_access') return s.access === 'yes';
      if (stationFilter === 'fast_dc') return s.powerKwNum !== null && s.powerKwNum >= 50;
      if (stationFilter === 'unknown_specs') {
        return (
          s.powerKwNum === null ||
          s.status.toLowerCase() === 'unknown' ||
          s.operator.toLowerCase() === 'unknown' ||
          s.operator.toLowerCase() === 'unavailable'
        );
      }
      return true;
    });
  }, [apiStations, stationFilter, isDemoMode]);

  const dynamicStationBreakdown = useMemo(() => {
    const features = apiStations?.features ?? [];
    let nonSynthetic = 0;
    let synthetic = 0;
    for (const f of features) {
      if (f.properties.is_synthetic) synthetic += 1;
      else nonSynthetic += 1;
    }
    return {
      nonSynthetic,
      synthetic,
      total: apiStations?.pagination?.total ?? features.length,
    };
  }, [apiStations]);

  const totalAvailableStations = isDemoMode
    ? CHARGING_STATIONS.length
    : dynamicStationBreakdown.total;
  const stationCount = normalizedStations.length;
  const filteredProposedCount = filteredProposedSites.length;

  const stationViewMode: 'both' | 'existing' | 'proposed' | 'none' =
    visibleLayers.stations && visibleLayers.proposed
      ? 'both'
      : visibleLayers.stations
      ? 'existing'
      : visibleLayers.proposed
      ? 'proposed'
      : 'none';

  const setStationViewMode = (mode: 'both' | 'existing' | 'proposed') => {
    setVisibleLayers((prev) => ({
      ...prev,
      stations: mode === 'both' || mode === 'existing',
      proposed: mode === 'both' || mode === 'proposed',
    }));
  };

  const matchedPilotZone = useMemo(
    () =>
      useStaticDemoFixtures
        ? PUNE_ZONES.find(
            (z) =>
              z.id.toLowerCase() === selectedZoneId.toLowerCase() ||
              z.code.toLowerCase() === selectedZoneId.toLowerCase()
          ) ?? PUNE_ZONES[0]
        : null,
    [useStaticDemoFixtures, selectedZoneId]
  );

  const selectedApiZoneMeta = useMemo(() => {
    if (useStaticDemoFixtures || !apiZones?.features?.length) return null;
    return (
      apiZones.features.find(
        (f) => f.properties.zone_code.toLowerCase() === selectedZoneId.toLowerCase()
      ) ??
      apiZones.features[0] ??
      null
    );
  }, [useStaticDemoFixtures, apiZones, selectedZoneId]);

  const zoneMetricsByCode = useMemo(
    () => (useStaticDemoFixtures ? {} : activeModeZoneMetricsByCode),
    [useStaticDemoFixtures, activeModeZoneMetricsByCode]
  );

  const hasPersistedSyntheticRun =
    isRunEligibleForActiveMode && (isDemoMode || isSyntheticAnalytics);
  const isRunCurrent = isRunEligibleForActiveMode;

  const rankedCompleteZones = useMemo(
    () => (!isRunCurrent ? [] : backendData?.analytics.rankedCompleteZones ?? []),
    [isRunCurrent, backendData?.analytics.rankedCompleteZones]
  );

  const hasPersistedGaiScores = useMemo(
    () =>
      Object.values(zoneMetricsByCode).some(
        (m) =>
          m.calculation_status === 'complete' &&
          typeof m.gai_score === 'number' &&
          Number.isFinite(m.gai_score)
      ),
    [zoneMetricsByCode]
  );

  const hasPersistedDemandData = useMemo(
    () =>
      Object.values(zoneMetricsByCode).some(
        (m) => typeof m.demand_kwh_day === 'number' && Number.isFinite(m.demand_kwh_day)
      ),
    [zoneMetricsByCode]
  );

  const selectedPersistedMetric = useMemo(() => {
    if (useStaticDemoFixtures) return null;
    const canonicalCode = selectedApiZoneMeta?.properties.zone_code ?? selectedZoneId;
    return zoneMetricsByCode[canonicalCode] ?? null;
  }, [useStaticDemoFixtures, selectedApiZoneMeta, selectedZoneId, zoneMetricsByCode]);

  const selectedZoneGai = useMemo<number | null>(() => {
    if (useStaticDemoFixtures) {
      if (!matchedPilotZone) return null;
      const base = computeGaiScore(matchedPilotZone, weights);
      const addedInZone = simulatedHubIds.filter((id) => {
        const site = allProposedHubs.find((s) => s.id === id);
        return site?.zoneId === matchedPilotZone.id;
      }).length;
      return Math.max(12, Math.round(base - addedInZone * 11));
    }
    if (
      selectedPersistedMetric &&
      selectedPersistedMetric.calculation_status === 'complete' &&
      typeof selectedPersistedMetric.gai_score === 'number' &&
      Number.isFinite(selectedPersistedMetric.gai_score)
    ) {
      return selectedPersistedMetric.gai_score;
    }
    return null;
  }, [
    useStaticDemoFixtures,
    matchedPilotZone,
    weights,
    simulatedHubIds,
    allProposedHubs,
    selectedPersistedMetric,
  ]);

  const toggleLayer = (key: keyof typeof visibleLayers) => {
    setVisibleLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleSimulatedHub = (siteId: string) => {
    setSimulatedHubIds((prev) =>
      prev.includes(siteId) ? prev.filter((id) => id !== siteId) : [...prev, siteId]
    );
  };

  // Initialize MapLibre GL Map with automatic offline tile error fallback
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const initialMode: BasemapMode =
      typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'osm';

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: buildBasemapStyle(initialMode),
      center: [73.88, 18.58],
      zoom: 9.8,
      attributionControl: { compact: true },
    });

    map.on('load', () => {
      setMapReady(true);
    });

    map.on('error', (e) => {
      const msg = String((e as { error?: { message?: string } })?.error?.message ?? '');
      if (
        msg.includes('Failed to fetch') ||
        msg.includes('NetworkError') ||
        msg.includes('tile') ||
        (typeof navigator !== 'undefined' && !navigator.onLine)
      ) {
        tileErrorCountRef.current += 1;
        if (tileErrorCountRef.current >= 2) {
          setOfflineFallbackActive(true);
          setBasemap('offline');
        }
      }
    });

    // Delegate popup button actions cleanly
    const container = map.getContainer();
    const handlePopupClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const simBtn = target?.closest('[data-sim-site]') as HTMLElement | null;
      if (simBtn) {
        const siteId = simBtn.getAttribute('data-sim-site');
        if (siteId) {
          setSimulatedHubIds((prev) =>
            prev.includes(siteId) ? prev.filter((x) => x !== siteId) : [...prev, siteId]
          );
        }
      }
      const goBtn = target?.closest('[data-goto-sites]') as HTMLElement | null;
      if (goBtn) {
        onNavigateTab('sites');
      }
    };
    container.addEventListener('click', handlePopupClick);

    mapRef.current = map;

    return () => {
      container.removeEventListener('click', handlePopupClick);
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      popupRef.current?.remove();
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
  }, [onNavigateTab]);

  // Switch Basemap raster source smoothly (including offline SVG grid fallback)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const container = map.getContainer();
    if (basemap === 'navy') {
      container.classList.add('navy-maplibre-tiles');
    } else {
      container.classList.remove('navy-maplibre-tiles');
    }

    const src = map.getSource('basemap') as maplibregl.RasterTileSource | undefined;
    if (src && typeof src.setTiles === 'function') {
      src.setTiles([getTileUrlForMode(basemap)]);
    }
  }, [basemap, mapReady]);

  // Build GeoJSON feature collections for MapLibre layers
  const geoJsonData = useMemo(() => {
    // 1. Road Corridors
    const corridorsFc: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: ROAD_CORRIDORS.map((c) => ({
        type: 'Feature',
        id: c.id,
        geometry: {
          type: 'LineString',
          coordinates: c.points.map(([lat, lng]) => [lng, lat]),
        },
        properties: {
          name: c.name,
          corridorType: c.type,
          color:
            c.type === 'Expressway'
              ? '#0f2d63'
              : c.type === 'Industrial'
              ? '#7c3aed'
              : '#059669',
          width: c.type === 'Expressway' ? 3.5 : 2.4,
        },
      })),
    };

    // 2. Planning Zones (canonical PostGIS /api/v1/zones for Real-Data Mode and persisted runs; static fixtures only when Demo Mode has no persisted run)
    const zonesFc: GeoJSON.FeatureCollection = useStaticDemoFixtures
      ? {
          type: 'FeatureCollection',
          features: PUNE_ZONES.map((zone) => {
            const gai = Math.max(
              12,
              computeGaiScore(zone, weights) -
                simulatedHubIds.filter(
                  (id) => allProposedHubs.find((s) => s.id === id)?.zoneId === zone.id
                ).length *
                  11
            );
            const tier = getGapTier(gai);
            const isSelected = zone.id === (matchedPilotZone?.id ?? selectedZoneId);
            return {
              type: 'Feature',
              id: zone.id,
              geometry: {
                type: 'Polygon',
                coordinates: [makeCirclePolygon(zone.lng, zone.lat, zone.radiusMeters)],
              },
              properties: {
                zoneId: zone.id,
                zoneCode: zone.code,
                zoneName: zone.name,
                sourceName: 'Illustrative Demo Fixture',
                isSynthetic: true,
                isMclpCovered: false,
                gai,
                tierLabel: tier.label,
                color: tier.color,
                strokeColor: isSelected ? '#059669' : tier.color,
                strokeWidth: isSelected ? 3 : 1.6,
                fillOpacity: isSelected ? 0.26 : 0.13,
              },
            };
          }),
        }
      : apiZones
      ? {
          type: 'FeatureCollection',
          features: apiZones.features.map((f) => {
            const zoneCode = f.properties.zone_code;
            const zoneVm = getZoneAnalyticsForMap(zoneCode, zoneMetricsByCode, rankedCompleteZones);
            const gai: number | null = zoneVm.gaiScore;
            const tier = zoneVm.tier ?? { label: 'Unavailable', color: '#64748b' };
            const isSelected =
              zoneCode.toLowerCase() ===
              (selectedApiZoneMeta?.properties.zone_code ?? selectedZoneId).toLowerCase();
            const isMclpCovered = !isDemoMode && coveredZoneCodes.has(zoneCode);
            return {
              type: 'Feature',
              id: f.id,
              geometry: f.geometry as GeoJSON.Geometry,
              properties: {
                zoneId: zoneCode,
                zoneCode,
                zoneName: f.properties.zone_name,
                sourceName: hasPersistedSyntheticRun
                  ? isSyntheticAnalytics
                    ? 'Synthetic Analytics (Opt-In)'
                    : 'Persisted Synthetic Demo Run'
                  : f.properties.source_name || 'PostGIS / Synthetic Pilot',
                isSynthetic: Boolean(f.properties.is_synthetic ?? true),
                isMclpCovered,
                gai,
                tierLabel: tier.label,
                color: isMclpCovered && !isSelected ? '#059669' : tier.color,
                strokeColor: isSelected ? '#059669' : isMclpCovered ? '#047857' : tier.color,
                strokeWidth: isSelected ? 3.2 : isMclpCovered ? 2.2 : 1.6,
                fillOpacity: isSelected ? 0.28 : isMclpCovered ? 0.18 : 0.12,
              },
            };
          }),
        }
      : { type: 'FeatureCollection', features: [] };

    // 3. Demand Heat Polygons (static Demo Mode fixtures without a persisted run, or canonical API zones when persisted demand_kwh_day exists)
    const maxDemandForScale = selectedVehicle === 'All' ? 25000 : 9000;
    const demandFc: GeoJSON.FeatureCollection = useStaticDemoFixtures
      ? {
          type: 'FeatureCollection',
          features: PUNE_ZONES.map((zone) => {
            const demand = getZoneDailyDemand(zone, selectedVehicle);
            const normalized = Math.min(1, demand / maxDemandForScale);
            return {
              type: 'Feature',
              id: `demand-${zone.id}`,
              geometry: {
                type: 'Polygon',
                coordinates: [makeCirclePolygon(zone.lng, zone.lat, 1500 + normalized * 3400, 32)],
              },
              properties: {
                fillOpacity: 0.12 + normalized * 0.18,
              },
            };
          }),
        }
      : apiZones && hasPersistedDemandData
      ? {
          type: 'FeatureCollection',
          features: apiZones.features.flatMap((f) => {
            const m = zoneMetricsByCode[f.properties.zone_code];
            if (!m || typeof m.demand_kwh_day !== 'number' || !Number.isFinite(m.demand_kwh_day)) {
              return [];
            }
            const normalized = Math.min(1, m.demand_kwh_day / 25000);
            return [
              {
                type: 'Feature' as const,
                id: `demand-${f.properties.zone_code}`,
                geometry: f.geometry as GeoJSON.Geometry,
                properties: {
                  fillOpacity: 0.12 + normalized * 0.18,
                },
              },
            ];
          }),
        }
      : { type: 'FeatureCollection', features: [] };

    // 4. MCLP Coverage / Catchment Rings (15-min road/circuity coverage around proposed hubs)
    const catchmentsFc: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: filteredProposedSites.map((site) => {
        const isSim = simulatedHubIds.includes(site.id);
        const catchmentMeters =
          site.catchmentMins <= 10 ? 3200 : site.catchmentMins <= 15 ? 4800 : 6800;
        return {
          type: 'Feature',
          id: `catch-${site.id}`,
          geometry: {
            type: 'Polygon',
            coordinates: [makeCirclePolygon(site.lng, site.lat, catchmentMeters, 32)],
          },
          properties: {
            color: isSim ? '#059669' : '#d97706',
            fillOpacity: isSim ? 0.18 : 0.1,
          },
        };
      }),
    };

    // 5. Existing Charging Stations (filtered live /api/v1/stations or pilot fallback)
    const stationsFc: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: normalizedStations.map((stn) => ({
        type: 'Feature',
        id: stn.id,
        geometry: {
          type: 'Point',
          coordinates: [stn.lng, stn.lat],
        },
        properties: {
          id: stn.id,
          name: stn.name,
          zoneName: stn.zoneName,
          operator: stn.operator,
          chargerType: stn.chargerType,
          powerKwLabel: stn.powerKwLabel,
          connectorsLabel: stn.connectorsLabel,
          status: stn.status,
          access: stn.access,
          qaStatus: stn.qaStatus,
          source: stn.source,
          dataStatus: stn.dataStatus,
          isSynthetic: stn.provenanceLabel,
          statusColor: stn.statusColor,
          radius: stn.radius,
        },
      })),
    };

    return { corridorsFc, zonesFc, demandFc, catchmentsFc, stationsFc };
  }, [
    apiZones,
    weights,
    selectedZoneId,
    selectedApiZoneMeta,
    matchedPilotZone,
    selectedVehicle,
    simulatedHubIds,
    allProposedHubs,
    filteredProposedSites,
    normalizedStations,
    coveredZoneCodes,
    isDemoMode,
    useStaticDemoFixtures,
    zoneMetricsByCode,
    hasPersistedSyntheticRun,
    rankedCompleteZones,
    hasPersistedDemandData,
  ]);

  // Add / update MapLibre vector sources & layers + interactive markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const upsertSource = (id: string, data: GeoJSON.FeatureCollection) => {
      const existing = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
      if (existing) {
        existing.setData(data);
      } else {
        map.addSource(id, { type: 'geojson', data });
      }
    };

    upsertSource('zones', geoJsonData.zonesFc);
    upsertSource('demand', geoJsonData.demandFc);
    upsertSource('catchments', geoJsonData.catchmentsFc);
    upsertSource('corridors', geoJsonData.corridorsFc);
    upsertSource('stations', geoJsonData.stationsFc);

    if (!map.getLayer('zones-fill')) {
      map.addLayer({
        id: 'zones-fill',
        type: 'fill',
        source: 'zones',
        paint: {
          'fill-color': ['get', 'color'],
          'fill-opacity': ['get', 'fillOpacity'],
        },
      });
      map.addLayer({
        id: 'zones-outline',
        type: 'line',
        source: 'zones',
        paint: {
          'line-color': ['get', 'strokeColor'],
          'line-width': ['get', 'strokeWidth'],
        },
      });

      map.on('click', 'zones-fill', (e) => {
        const zId = e.features?.[0]?.properties?.zoneId as string | undefined;
        if (zId) onSelectZone(zId);
      });
      map.on('mouseenter', 'zones-fill', () => {
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', 'zones-fill', () => {
        map.getCanvas().style.cursor = '';
      });
    }

    if (!map.getLayer('demand-fill')) {
      map.addLayer({
        id: 'demand-fill',
        type: 'fill',
        source: 'demand',
        paint: {
          'fill-color': '#0284c7',
          'fill-opacity': ['get', 'fillOpacity'],
        },
      });
    }

    if (!map.getLayer('catchments-fill')) {
      map.addLayer({
        id: 'catchments-fill',
        type: 'fill',
        source: 'catchments',
        paint: {
          'fill-color': ['get', 'color'],
          'fill-opacity': ['get', 'fillOpacity'],
        },
      });
      map.addLayer({
        id: 'catchments-outline',
        type: 'line',
        source: 'catchments',
        paint: {
          'line-color': ['get', 'color'],
          'line-width': 1.5,
          'line-dasharray': [4, 4],
        },
      });
    }

    if (!map.getLayer('corridors-line')) {
      map.addLayer({
        id: 'corridors-line',
        type: 'line',
        source: 'corridors',
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['get', 'width'],
          'line-opacity': 0.8,
        },
      });
    }

    if (!map.getLayer('stations-circle')) {
      map.addLayer({
        id: 'stations-circle',
        type: 'circle',
        source: 'stations',
        paint: {
          'circle-radius': ['get', 'radius'],
          'circle-color': ['get', 'statusColor'],
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2,
          'circle-opacity': 0.95,
        },
      });

      map.on('click', 'stations-circle', (e) => {
        const feat = e.features?.[0];
        if (!feat || feat.geometry.type !== 'Point') return;
        const p = feat.properties as Record<string, string | number>;
        const coords = feat.geometry.coordinates as [number, number];
        popupRef.current?.remove();
        popupRef.current = new maplibregl.Popup({ offset: 12, maxWidth: '285px' })
          .setLngLat(coords)
          .setDOMContent(buildStationPopupNode(p))
          .addTo(map);
      });
      map.on('mouseenter', 'stations-circle', () => {
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', 'stations-circle', () => {
        map.getCanvas().style.cursor = '';
      });
    }

    // Sync layer visibility
    const setVis = (layerId: string, show: boolean) => {
      if (map.getLayer(layerId)) {
        map.setLayoutProperty(layerId, 'visibility', show ? 'visible' : 'none');
      }
    };
    setVis('zones-fill', visibleLayers.gap);
    setVis('zones-outline', visibleLayers.gap);
    setVis('demand-fill', visibleLayers.demand);
    setVis('catchments-fill', visibleLayers.catchments);
    setVis('catchments-outline', visibleLayers.catchments);
    setVis('corridors-line', visibleLayers.corridors);
    setVis('stations-circle', visibleLayers.stations);

    // Rebuild interactive HTML markers (zone pills + proposed MCLP diamond pins)
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    if (visibleLayers.gap) {
      if (useStaticDemoFixtures) {
        PUNE_ZONES.forEach((zone) => {
          const gai = Math.max(
            12,
            computeGaiScore(zone, weights) -
              simulatedHubIds.filter(
                (id) => allProposedHubs.find((s) => s.id === id)?.zoneId === zone.id
              ).length *
                11
          );
          const zTier = getGapTier(gai);
          const isSelected = zone.id === (matchedPilotZone?.id ?? selectedZoneId);

          const pillBtn = el(
            'button',
            `display:inline-flex;align-items:center;gap:5px;padding:3px 8px;border-radius:9999px;cursor:pointer;background:${
              isSelected ? '#059669' : 'rgba(10,29,66,0.92)'
            };border:1px solid ${isSelected ? '#a7f3d0' : zTier.color};color:#ffffff;font-size:11px;font-weight:700;white-space:nowrap;box-shadow:0 4px 12px rgba(10,29,66,0.28);`
          );
          pillBtn.type = 'button';
          pillBtn.append(
            el(
              'span',
              `width:7px;height:7px;border-radius:9999px;background:${zTier.color};display:inline-block;`
            ),
            el('span', undefined, zone.shortName),
            el(
              'span',
              `color:${isSelected ? '#d1fae5' : '#cbd5e1'};font-weight:600;`,
              String(gai)
            )
          );
          pillBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            onSelectZone(zone.id);
          });

          const marker = new maplibregl.Marker({ element: pillBtn })
            .setLngLat([zone.lng, zone.lat])
            .addTo(map);
          markersRef.current.push(marker);
        });
      } else if (apiZones?.features?.length) {
        apiZones.features.forEach((feat) => {
          const centroid = getZoneFeatureCentroid(feat);
          if (!centroid) return;
          const zoneCode = feat.properties.zone_code;
          const zoneVm = getZoneAnalyticsForMap(zoneCode, zoneMetricsByCode, rankedCompleteZones);
          const persistedGai = zoneVm.gaiScore;
          const gaiTier = zoneVm.tier;
          const isSelected =
            zoneCode.toLowerCase() ===
            (selectedApiZoneMeta?.properties.zone_code ?? selectedZoneId).toLowerCase();
          const isCovered = coveredZoneCodes.has(zoneCode);
          const dotColor = gaiTier ? gaiTier.color : isCovered ? '#059669' : '#64748b';
          const borderColor = isSelected
            ? '#a7f3d0'
            : gaiTier
            ? gaiTier.color
            : isCovered
            ? '#34d399'
            : '#64748b';

          const pillBtn = el(
            'button',
            `display:inline-flex;align-items:center;gap:5px;padding:3px 8px;border-radius:9999px;cursor:pointer;background:${
              isSelected ? '#059669' : 'rgba(10,29,66,0.92)'
            };border:1px solid ${borderColor};color:#ffffff;font-size:11px;font-weight:700;white-space:nowrap;box-shadow:0 4px 12px rgba(10,29,66,0.28);`
          );
          pillBtn.type = 'button';
          pillBtn.append(
            el(
              'span',
              `width:7px;height:7px;border-radius:9999px;background:${dotColor};display:inline-block;`
            ),
            el('span', undefined, zoneCode),
            el(
              'span',
              `color:${isSelected ? '#d1fae5' : '#cbd5e1'};font-weight:600;`,
              persistedGai !== null
                ? `GAI: ${formatExactGaiScore(persistedGai)}`
                : 'GAI: N/A'
            )
          );
          pillBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            onSelectZone(zoneCode);
          });

          const marker = new maplibregl.Marker({ element: pillBtn })
            .setLngLat(centroid)
            .addTo(map);
          markersRef.current.push(marker);
        });
      }
    }

    if (visibleLayers.proposed) {
      filteredProposedSites.forEach((site) => {
        const isSim = isDemoMode && simulatedHubIds.includes(site.id);
        const pinColor = isSim ? '#059669' : site.priority === 'High' ? '#d97706' : '#0284c7';

        const markerNode = el(
          'div',
          'position:relative;width:20px;height:20px;display:flex;align-items:center;justify-content:center;cursor:pointer;'
        );
        if (site.priority === 'High' && !isSim) {
          const pulse = el(
            'span',
            'position:absolute;inset:-4px;border-radius:9999px;border:2px solid #d97706;'
          );
          pulse.className = 'pulse-marker';
          markerNode.append(pulse);
        }
        markerNode.append(
          el(
            'div',
            `width:13px;height:13px;transform:rotate(45deg);background:${pinColor};border:2px solid #ffffff;border-radius:3px;box-shadow:0 2px 10px rgba(10,29,66,0.45);`
          )
        );

        const popup = new maplibregl.Popup({ offset: 14, maxWidth: '295px' }).setDOMContent(
          buildProposedHubPopupNode(site, isSim, pinColor, routingLabel, isDemoMode && !hasPersistedSyntheticRun)
        );

        const marker = new maplibregl.Marker({ element: markerNode })
          .setLngLat([site.lng, site.lat])
          .setPopup(popup)
          .addTo(map);
        markersRef.current.push(marker);
      });
    }
  }, [
    mapReady,
    geoJsonData,
    visibleLayers,
    weights,
    selectedZoneId,
    selectedApiZoneMeta,
    matchedPilotZone,
    simulatedHubIds,
    allProposedHubs,
    filteredProposedSites,
    coveredZoneCodes,
    routingLabel,
    onSelectZone,
    apiZones,
    isDemoMode,
    useStaticDemoFixtures,
    zoneMetricsByCode,
    hasPersistedSyntheticRun,
    rankedCompleteZones,
  ]);

  // Smooth flyTo when Quick Zone Jump or Focus Site changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    if (focusSiteId) {
      const site = allProposedHubs.find((s) => s.id === focusSiteId);
      if (site) {
        map.flyTo({ center: [site.lng, site.lat], zoom: 12.5, duration: 850 });
        onSelectZone(site.zoneId);
        onClearFocusSite();
        return;
      }
    }

    if (skipNextZoneFlyRef.current) {
      skipNextZoneFlyRef.current = false;
      return;
    }

    if (useStaticDemoFixtures) {
      const z = PUNE_ZONES.find((zone) => zone.id === selectedZoneId);
      if (z) {
        map.flyTo({ center: [z.lng, z.lat], zoom: 10.8, duration: 650 });
      }
      return;
    }

    const apiZone = apiZones?.features.find(
      (f) => f.properties.zone_code.toLowerCase() === selectedZoneId.toLowerCase()
    );
    if (apiZone) {
      const centroid = getZoneFeatureCentroid(apiZone);
      if (centroid) {
        map.flyTo({ center: centroid, zoom: 11.2, duration: 650 });
      }
    }
  }, [
    selectedZoneId,
    focusSiteId,
    mapReady,
    allProposedHubs,
    onClearFocusSite,
    onSelectZone,
    useStaticDemoFixtures,
    apiZones,
  ]);

  const handleZoom = (delta: number) => {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({ zoom: map.getZoom() + delta, duration: 220 });
  };

  const handleResetView = () => {
    const map = mapRef.current;
    setFocusedSearchLabel(null);
    if (!map) return;
    map.flyTo({ center: [73.88, 18.58], zoom: 9.8, duration: 650 });
  };

  type MapSearchItem = {
    key: string;
    kind: 'proposed' | 'zone' | 'station';
    title: string;
    subtitle: string;
    lat: number;
    lng: number;
    zoom: number;
    zoneId?: string;
    searchText: string;
  };

  const mapSearchCatalog = useMemo<MapSearchItem[]>(() => {
    const items: MapSearchItem[] = [];

    for (const site of allProposedHubs) {
      items.push({
        key: `proposed-${site.id}`,
        kind: 'proposed',
        title: site.title,
        subtitle: `${site.zoneName} · ${site.capacityKw} kW · ₹${site.capexLakh}L`,
        lat: site.lat,
        lng: site.lng,
        zoom: 13,
        zoneId: site.zoneId,
        searchText: `${site.title} ${site.zoneName} ${site.siteType} ${site.id}`.toLowerCase(),
      });
    }

    if (useStaticDemoFixtures) {
      for (const z of PUNE_ZONES) {
        items.push({
          key: `zone-${z.id}`,
          kind: 'zone',
          title: z.name,
          subtitle: `${z.shortName} · ${z.areaType}`,
          lat: z.lat,
          lng: z.lng,
          zoom: 11.2,
          zoneId: z.id,
          searchText: `${z.name} ${z.shortName} ${z.areaType} ${z.corridors.join(' ')}`.toLowerCase(),
        });
      }
    } else if (apiZones) {
      for (const f of apiZones.features) {
        const centroid = getZoneFeatureCentroid(f);
        if (!centroid) continue;
        items.push({
          key: `zone-${f.properties.zone_code}`,
          kind: 'zone',
          title: f.properties.zone_name,
          subtitle: `${f.properties.zone_code} · ${f.properties.zone_type}`,
          lat: centroid[1],
          lng: centroid[0],
          zoom: 11.2,
          zoneId: f.properties.zone_code,
          searchText: `${f.properties.zone_name} ${f.properties.zone_code} ${f.properties.zone_type}`.toLowerCase(),
        });
      }
    }

    for (const stn of normalizedStations) {
      items.push({
        key: `station-${stn.id}`,
        kind: 'station',
        title: stn.name,
        subtitle: `${stn.operator} · ${stn.zoneName} · ${stn.powerKwLabel}`,
        lat: stn.lat,
        lng: stn.lng,
        zoom: 13.5,
        searchText: `${stn.name} ${stn.operator} ${stn.zoneName} ${stn.chargerType}`.toLowerCase(),
      });
    }

    return items;
  }, [allProposedHubs, useStaticDemoFixtures, apiZones, normalizedStations]);

  const mapSearchResults = useMemo(() => {
    const q = mapSearchQuery.trim().toLowerCase();
    if (!q) {
      return mapSearchCatalog.filter((item) => item.kind === 'proposed').slice(0, 6);
    }
    return mapSearchCatalog.filter((item) => item.searchText.includes(q)).slice(0, 8);
  }, [mapSearchCatalog, mapSearchQuery]);

  const handleSelectMapSearchItem = (item: MapSearchItem) => {
    setMapSearchQuery(item.title);
    setMapSearchOpen(false);
    setFocusedSearchLabel(item.title);

    if (item.kind === 'proposed') {
      setVisibleLayers((prev) => (prev.proposed ? prev : { ...prev, proposed: true }));
      if (stationViewMode === 'existing') setStationViewMode('both');
      if (item.zoneId) {
        skipNextZoneFlyRef.current = true;
        onSelectZone(item.zoneId);
      }
    } else if (item.kind === 'station') {
      setVisibleLayers((prev) => (prev.stations ? prev : { ...prev, stations: true }));
      if (stationViewMode === 'proposed') setStationViewMode('both');
    } else if (item.kind === 'zone' && item.zoneId) {
      skipNextZoneFlyRef.current = true;
      onSelectZone(item.zoneId);
    }

    const map = mapRef.current;
    if (map) {
      map.flyTo({ center: [item.lng, item.lat], zoom: item.zoom, duration: 850 });
    }
  };

  const selectedZoneVm = useMemo(() => {
    if (isDemoMode) return null;
    const canonicalCode =
      selectedApiZoneMeta?.properties.zone_code ?? matchedPilotZone?.code ?? selectedZoneId;
    return getZoneAnalyticsForMap(canonicalCode, zoneMetricsByCode, rankedCompleteZones);
  }, [
    isDemoMode,
    selectedApiZoneMeta,
    matchedPilotZone,
    selectedZoneId,
    zoneMetricsByCode,
    rankedCompleteZones,
  ]);

  const tier = isDemoMode
    ? selectedZoneGai !== null
      ? getGapTier(selectedZoneGai)
      : {
          label: 'Unavailable',
          color: '#64748b',
          badgeClass: 'bg-slate-100 text-slate-700 border border-slate-200',
        }
    : getPersistedGaiTier(
        selectedPersistedMetric?.gai_score,
        selectedPersistedMetric?.calculation_status
      ) ?? {
        label: selectedPersistedMetric ? 'Unranked' : 'Unavailable',
        color: '#64748b',
        badgeClass: 'bg-slate-100 text-slate-700 border border-slate-200',
      };
  const demoZone = useStaticDemoFixtures ? matchedPilotZone : null;
  const zoneEvs = demoZone
    ? getZoneTotalEvs(demoZone, selectedVehicle)
    : selectedPersistedMetric?.ev_count ?? null;
  const zoneDemand = demoZone
    ? getZoneDailyDemand(demoZone, selectedVehicle)
    : selectedPersistedMetric?.demand_kwh_day ?? null;
  const totalConnectors = demoZone
    ? demoZone.connectors.slow + demoZone.connectors.fast + demoZone.connectors.ultra
    : typeof selectedPersistedMetric?.charger_count === 'number'
    ? selectedPersistedMetric.charger_count
    : null;

  const zoneExtraProps = selectedApiZoneMeta?.properties.properties as
    | Record<string, unknown>
    | undefined;
  const apiZoneAreaKm2 =
    typeof zoneExtraProps?.area_km2 === 'number' && Number.isFinite(zoneExtraProps.area_km2)
      ? zoneExtraProps.area_km2
      : null;
  const apiZonePopulation =
    typeof zoneExtraProps?.population === 'number' && Number.isFinite(zoneExtraProps.population)
      ? zoneExtraProps.population
      : null;

  const activeZoneCode = demoZone
    ? demoZone.code
    : selectedApiZoneMeta?.properties.zone_code ?? 'N/A';
  const activeZoneLabel = demoZone
    ? demoZone.shortName
    : selectedApiZoneMeta?.properties.zone_name ?? 'Unavailable';

  const zoneProposedSites = allProposedHubs.filter(
    (s) =>
      (demoZone && s.zoneId.toLowerCase() === demoZone.id.toLowerCase()) ||
      (!useStaticDemoFixtures &&
        selectedApiZoneMeta &&
        s.zoneId.toLowerCase() === selectedApiZoneMeta.properties.zone_code.toLowerCase())
  );

  return (
    <div className="space-y-4">
      {/* Compact Navy Blue Command Segment Banner */}
      <section
        className={`relative rounded-2xl border px-4 py-3 sm:px-5 shadow-md ${
          isDemoMode
            ? 'border-[#163469] bg-gradient-to-r from-[#0a1d42] via-[#102c5e] to-[#0c244f]'
            : effectiveDisplayMode.headerGradientClass
        }`}
      >
        <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-emerald-400/10 blur-3xl overflow-hidden" />
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          {isDemoMode ? (
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-lg sm:text-xl font-bold tracking-tight text-white">
                Pune Charging Map
              </h1>
              {(offlineFallbackActive || basemap === 'offline') && (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/40 bg-amber-500/20 px-2.5 py-0.5 text-[10px] font-semibold text-amber-200">
                  <WifiOff className="h-3 w-3" />
                  Offline Grid
                </span>
              )}
            </div>
          ) : (
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-3 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-200">
                  <Radio className="h-3 w-3 animate-pulse text-emerald-400" />
                  {isAnalyticsMock
                    ? 'Isolated Contract Mock · Spatial Analytics View'
                    : isSyntheticAnalytics
                    ? 'Synthetic Analytics (Opt-In) · Pune District'
                    : 'Live Spatial Planning · Pune District'}
                </div>
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${effectiveDisplayMode.heroBadgeClass}`}
                >
                  {effectiveDisplayMode.label}
                </span>
                <span className="inline-flex items-center rounded-full border border-white/20 bg-white/10 px-2.5 py-0.5 text-[10px] font-medium text-slate-200">
                  {apiLoading
                    ? `Syncing FastAPI (${API_BASE_URL})...`
                    : apiStatusMode === 'live'
                    ? `API Live · ${dynamicStationBreakdown.nonSynthetic}+${dynamicStationBreakdown.synthetic}=${dynamicStationBreakdown.total} Stations · ${
                        apiZones?.features?.length ?? 0
                      } Zones`
                    : apiStatusMode === 'live_empty'
                    ? `API Live (Empty) · ${dynamicStationBreakdown.total} Stations · ${
                        apiZones?.features?.length ?? 0
                      } Zones`
                    : apiStatusMode === 'partial_failure'
                    ? `API Partial · ${dynamicStationBreakdown.total} Stations · ${
                        apiZones?.features?.length ?? 0
                      } Zones`
                    : `API Offline · ${effectiveDisplayMode.label}`}
                </span>
                <span className="inline-flex items-center rounded-full border border-sky-300/30 bg-sky-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-sky-200">
                  Routing: {routingLabel}
                </span>
                {(offlineFallbackActive || basemap === 'offline') && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/40 bg-amber-500/20 px-2.5 py-0.5 text-[10px] font-semibold text-amber-200">
                    <WifiOff className="h-3 w-3" />
                    Offline Map Grid
                  </span>
                )}
                <DataInfoTooltip compact align="left" demoMode={isDemoMode} backendData={backendData} />
              </div>
              <h1 className="text-lg sm:text-2xl font-bold tracking-tight text-white">
                Pune Charging Infrastructure &amp; Gap Map
              </h1>
              <p className="text-xs text-slate-200 max-w-2xl">
                10 planning zones (PNQ-PAZ-01..10), PostGIS/OSM existing stations, road corridors &amp;{' '}
                {optGateEligible
                  ? 'analytics-coupled MCLP proposed hubs.'
                  : 'MCLP hubs (gated until a complete persisted analytics run is active).'}
              </p>
              {apiNotice && <p className="text-[11px] text-amber-200">{apiNotice}</p>}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {/* Basemap Switcher (including Offline Grid Fallback) */}
            <div className="flex items-center rounded-xl border border-white/20 bg-white/10 p-1">
              {(
                [
                  { id: 'osm', label: 'Street' },
                  { id: 'navy', label: 'Navy' },
                  { id: 'satellite', label: 'Satellite' },
                  { id: 'offline', label: 'Offline Grid' },
                ] as const
              ).map((b) => (
                <button
                  key={b.id}
                  onClick={() => setBasemap(b.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                    basemap === b.id
                      ? 'bg-emerald-500 text-white shadow-sm'
                      : 'text-slate-200 hover:text-white'
                  }`}
                >
                  {b.label}
                </button>
              ))}
            </div>

            <button
              onClick={() => toggleLayer('catchments')}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-all ${
                visibleLayers.catchments
                  ? 'border-emerald-300 bg-emerald-500/25 text-white'
                  : 'border-white/20 bg-white/10 text-slate-100 hover:bg-white/20'
              }`}
            >
              <Compass className="h-3.5 w-3.5" />
              {visibleLayers.catchments ? 'Coverage: ON' : 'Coverage: OFF'}
            </button>

            <button
              onClick={() => onNavigateTab('overview')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white px-3.5 py-2 text-xs font-bold transition-all shadow-md"
            >
              Overview
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </section>

      {/* Main Split: Interactive Hero Map + Right Zone Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Map Column (Hero Focus) */}
        <div className="xl:col-span-8 flex flex-col gap-3">
          {/* Interactive Map Site Search Bar */}
          <div ref={mapSearchRef} className="relative z-20">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (mapSearchResults.length > 0) {
                  handleSelectMapSearchItem(mapSearchResults[0]);
                }
              }}
              className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3.5 py-2 shadow-sm focus-within:border-emerald-500 focus-within:ring-2 focus-within:ring-emerald-500/15 transition"
            >
              <Search className="h-4 w-4 text-emerald-600 shrink-0" />
              <input
                type="text"
                value={mapSearchQuery}
                onFocus={() => setMapSearchOpen(true)}
                onChange={(e) => {
                  setMapSearchQuery(e.target.value);
                  setMapSearchOpen(true);
                  if (!e.target.value.trim()) setFocusedSearchLabel(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setMapSearchOpen(false);
                }}
                aria-label="Search sites, zones, or stations on map"
                placeholder="Search a proposed site, zone, or charging station (e.g., Hinjawadi, Chakan, Baramati)…"
                className="w-full bg-transparent text-xs sm:text-sm text-[#0b1f44] placeholder-slate-400 focus:outline-none"
              />
              {focusedSearchLabel && (
                <span className="hidden sm:inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 whitespace-nowrap shrink-0">
                  <MapPin className="h-3 w-3 text-emerald-600" />
                  Located
                </span>
              )}
              {mapSearchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setMapSearchQuery('');
                    setFocusedSearchLabel(null);
                    setMapSearchOpen(false);
                  }}
                  aria-label="Clear map search"
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </form>

            {mapSearchOpen && (
              <div
                role="listbox"
                aria-label="Map site search suggestions"
                className="absolute left-0 right-0 mt-1.5 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl max-h-72 overflow-y-auto"
              >
                <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {mapSearchQuery.trim()
                    ? `Matching Sites & Locations (${mapSearchResults.length})`
                    : 'Proposed Sites'}
                </div>
                {mapSearchResults.length === 0 ? (
                  <div className="px-3 py-4 text-center text-xs text-slate-500">
                    No matching sites, zones, or stations found for &ldquo;{mapSearchQuery}&rdquo;.
                  </div>
                ) : (
                  mapSearchResults.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      role="option"
                      onClick={() => handleSelectMapSearchItem(item)}
                      className="w-full flex items-center justify-between gap-3 rounded-xl px-3 py-2 text-left hover:bg-slate-50 transition"
                    >
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-semibold text-[#0b1f44] truncate">
                          {item.title}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">{item.subtitle}</div>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          item.kind === 'proposed'
                            ? 'bg-amber-50 text-amber-800 border border-amber-200'
                            : item.kind === 'zone'
                            ? 'bg-slate-100 text-[#0f2d63] border border-slate-200'
                            : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        }`}
                      >
                        {item.kind === 'proposed'
                          ? 'Proposed Site'
                          : item.kind === 'zone'
                          ? 'Zone'
                          : 'Station'}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          <div className="relative h-[540px] sm:h-[630px] rounded-2xl border border-slate-200 bg-slate-100 overflow-hidden shadow-md">
            <div ref={mapContainerRef} className="w-full h-full z-0" />

            {/* Top-Left Zoom & Reset Controls */}
            <div className="absolute top-3 left-3 z-10 flex flex-col gap-1.5">
              <button
                onClick={() => handleZoom(1)}
                aria-label="Zoom in"
                className="w-9 h-9 rounded-xl bg-white/95 border border-slate-200 text-[#0b1f44] hover:bg-[#0a1d42] hover:text-white flex items-center justify-center text-base font-bold backdrop-blur-md shadow-md transition"
              >
                +
              </button>
              <button
                onClick={() => handleZoom(-1)}
                aria-label="Zoom out"
                className="w-9 h-9 rounded-xl bg-white/95 border border-slate-200 text-[#0b1f44] hover:bg-[#0a1d42] hover:text-white flex items-center justify-center text-base font-bold backdrop-blur-md shadow-md transition"
              >
                −
              </button>
              <button
                onClick={handleResetView}
                title="Reset to Pune District"
                className="w-9 h-9 rounded-xl bg-white/95 border border-slate-200 text-emerald-700 hover:bg-emerald-600 hover:text-white flex items-center justify-center backdrop-blur-md shadow-md transition"
              >
                <Crosshair className="h-4 w-4" />
              </button>
            </div>

            {/* Top-Center Quick Toggle: Existing vs Proposed Stations */}
            <div
              role="group"
              aria-label="Toggle existing versus proposed stations"
              className="absolute top-3 left-1/2 -translate-x-1/2 z-10 flex items-center rounded-xl border border-slate-200 bg-white/95 backdrop-blur-md p-1 shadow-lg"
            >
              <button
                type="button"
                onClick={() => setStationViewMode('both')}
                className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-[11px] font-bold transition whitespace-nowrap ${
                  stationViewMode === 'both'
                    ? 'bg-[#0a1d42] text-white shadow-sm'
                    : 'text-[#0b1f44] hover:bg-slate-100'
                }`}
              >
                All ({stationCount + filteredProposedCount})
              </button>
              <button
                type="button"
                onClick={() => setStationViewMode('existing')}
                className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-[11px] font-bold transition whitespace-nowrap ${
                  stationViewMode === 'existing'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-[#0b1f44] hover:bg-slate-100'
                }`}
              >
                <span className="w-2 h-2 rounded-full bg-emerald-500 border border-white" />
                Existing ({stationCount}/{totalAvailableStations})
              </button>
              <button
                type="button"
                onClick={() => setStationViewMode('proposed')}
                className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-[11px] font-bold transition whitespace-nowrap ${
                  stationViewMode === 'proposed'
                    ? 'bg-amber-500 text-white shadow-sm'
                    : 'text-[#0b1f44] hover:bg-slate-100'
                }`}
              >
                <span className="w-2 h-2 rotate-45 bg-amber-400 border border-slate-800 inline-block" />
                Proposed ({filteredProposedCount})
              </button>
            </div>

            {/* Top-Right Map Layer & Station Filter Panel */}
            <div className="hidden sm:block absolute top-3 right-3 z-10 w-56 rounded-xl border border-slate-200 bg-white/95 backdrop-blur-md p-3 shadow-lg space-y-3">
              <div>
                <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#0a1d42] mb-2">
                  <Layers className="h-3.5 w-3.5 text-emerald-600" />
                  Map Layers
                </div>
                <div className="space-y-1.5">
                  {(
                    [
                      { key: 'stations', label: 'Existing Stations', dot: '#059669' },
                      { key: 'proposed', label: 'Proposed Hubs', dot: '#d97706' },
                      { key: 'catchments', label: 'Coverage Areas', dot: '#7c3aed' },
                      {
                        key: 'gap',
                        label: useStaticDemoFixtures
                          ? 'Planning Zones'
                          : hasPersistedGaiScores
                          ? 'Planning Zones (Weighted GAI)'
                          : 'Planning Zones (Weighted GAI: Unavailable)',
                        dot: '#e11d48',
                      },
                      {
                        key: 'demand',
                        label: useStaticDemoFixtures
                          ? 'Demand Heat'
                          : hasPersistedDemandData
                          ? 'Demand Heat (Persisted Run)'
                          : 'Demand Heat (Unavailable)',
                        dot: '#0284c7',
                        disabled: !useStaticDemoFixtures && !hasPersistedDemandData,
                      },
                      { key: 'corridors', label: 'Road Corridors', dot: '#0f2d63', disabled: false },
                    ] as const
                  ).map((item) => {
                    const isDisabled = Boolean('disabled' in item && item.disabled);
                    const active = !isDisabled && visibleLayers[item.key];
                    return (
                      <button
                        key={item.key}
                        type="button"
                        disabled={isDisabled}
                        title={
                          isDisabled
                            ? 'Disabled in Real-Data Mode until a persisted analytics run provides zone demand_kwh_day.'
                            : undefined
                        }
                        onClick={() => {
                          if (!isDisabled) toggleLayer(item.key);
                        }}
                        className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium transition ${
                          isDisabled
                            ? 'bg-slate-100 text-slate-400 border border-slate-200/70 cursor-not-allowed opacity-75'
                            : active
                            ? 'bg-emerald-50 text-[#0b1f44] border border-emerald-200 font-semibold'
                            : 'bg-slate-50 text-slate-500 border border-transparent hover:text-[#0b1f44]'
                        }`}
                      >
                        <span className="flex items-center gap-2 text-left">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: item.dot, opacity: active ? 1 : 0.35 }}
                          />
                          {item.label}
                        </span>
                        <span
                          className={`text-[10px] font-bold shrink-0 ${
                            isDisabled
                              ? 'text-slate-400'
                              : active
                              ? 'text-emerald-700'
                              : 'text-slate-400'
                          }`}
                        >
                          {isDisabled ? 'N/A' : active ? 'ON' : 'OFF'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Station Filter Controls */}
              <div className="pt-2 border-t border-slate-200">
                <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#0a1d42] mb-1.5">
                  <Filter className="h-3.5 w-3.5 text-emerald-600" />
                  Station Filter
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'public_access', label: 'access=yes' },
                      { id: 'fast_dc', label: 'Fast ≥50kW' },
                      { id: 'unknown_specs', label: 'Unknowns' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setStationFilter(f.id)}
                      className={`px-2 py-1 rounded-md text-[10px] font-semibold border transition ${
                        stationFilter === f.id
                          ? 'bg-[#0a1d42] text-white border-[#0a1d42]'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-emerald-400'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Bottom-Left Clear Categorized Map Legend */}
            <div className="absolute bottom-3 left-3 z-10 max-w-[calc(100%-1.5rem)] sm:max-w-md rounded-xl border border-slate-200 bg-white/95 backdrop-blur-md shadow-lg text-[11px] text-slate-700">
              <button
                type="button"
                onClick={() => setLegendOpen((v) => !v)}
                className="w-full flex items-center justify-between gap-3 px-3.5 py-2 text-left font-bold uppercase tracking-wider text-[#0a1d42]"
              >
                <span>{isDemoMode ? 'Map Legend' : 'Map Legend & Provenance'}</span>
                {legendOpen ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronUp className="h-3.5 w-3.5" />
                )}
              </button>

              {legendOpen && (
                <div className="px-3.5 pb-3 pt-1 border-t border-slate-200 space-y-2">
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                    <div className="space-y-1">
                      <div className="text-[10px] font-bold uppercase text-slate-500">
                        Existing Stations
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 border border-white shadow-sm shrink-0" />
                        <span>Operational</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full bg-sky-500 border border-white shadow-sm shrink-0" />
                        <span>Unknown / Partial</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full bg-amber-500 border border-white shadow-sm shrink-0" />
                        <span>Planned</span>
                      </div>
                      {!isDemoMode && (
                        <div className="flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-full bg-purple-600 border border-white shadow-sm shrink-0" />
                          <span>Synthetic Sample</span>
                        </div>
                      )}
                    </div>

                    <div className="space-y-1">
                      <div className="text-[10px] font-bold uppercase text-slate-500">
                        Proposed &amp; Coverage
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rotate-45 bg-amber-400 border border-slate-800 inline-block shrink-0" />
                        <span>
                          {isDemoMode
                            ? 'Proposed Hub'
                            : effectiveOptimisation
                            ? `MCLP Hub (${effectiveOptimisation.input_mode ?? 'selected'})`
                            : 'MCLP Hub (gated on run)'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full border border-dashed border-amber-600 bg-amber-500/20 shrink-0" />
                        <span>
                          {isDemoMode
                            ? `${activeTravelMinutes}m Coverage Radius`
                            : `${activeTravelMinutes}m Illustrative Buffer (non-isochrone)`}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full border-2 border-rose-500 bg-rose-500/20 shrink-0" />
                        <span>High ≥{GAI_CLASSIFICATION_THRESHOLDS.HIGH_MIN}</span>
                        <span className="w-2.5 h-2.5 rounded-full border-2 border-amber-500 bg-amber-500/20 shrink-0 ml-1" />
                        <span>
                          Mod {GAI_CLASSIFICATION_THRESHOLDS.MODERATE_MIN}–
                          {GAI_CLASSIFICATION_THRESHOLDS.HIGH_MIN - 1}
                        </span>
                        <span className="w-2.5 h-2.5 rounded-full border-2 border-emerald-500 bg-emerald-500/20 shrink-0 ml-1" />
                        <span>Low &lt;{GAI_CLASSIFICATION_THRESHOLDS.MODERATE_MIN}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-200 text-[10px] text-slate-600">
                    <span>Routing: <b>{routingLabel}</b></span>
                    {isOptUpdating ? (
                      <span className="text-sky-700 font-semibold">
                        Recalculating ₹{backendData?.scenario.budgetLakh ?? activeBudgetLakh}L/
                        {backendData?.scenario.maxTravelMinutes ?? activeTravelMinutes}m…
                      </span>
                    ) : (
                      effectiveOptimisation && (
                        <span>
                          Scenario ₹{activeBudgetLakh}L/{activeTravelMinutes}m · Coverage:{' '}
                          <b>{effectiveOptimisation.coverage_percentage.toFixed(1)}%</b>
                        </span>
                      )
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Active Simulation Toast inside Map (Demo Mode only) */}
            {isDemoMode && !hasPersistedSyntheticRun && simulatedHubIds.length > 0 && (
              <div className="absolute bottom-3 right-3 z-10 flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-white/95 backdrop-blur-md px-3.5 py-2 text-xs text-emerald-900 shadow-lg">
                <Sparkles className="h-4 w-4 text-emerald-600 shrink-0" />
                <span>
                  <b>{simulatedHubIds.length}</b> hub{simulatedHubIds.length > 1 ? 's' : ''} simulated
                </span>
                <button
                  onClick={() => setSimulatedHubIds([])}
                  className="ml-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100"
                >
                  Clear
                </button>
              </div>
            )}
          </div>

          {/* Quick Zone Jump Bar */}
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
            <div className="flex items-center justify-between mb-2.5">
              <span className="text-xs font-bold uppercase tracking-wider text-[#0a1d42] flex items-center gap-1.5">
                <Navigation className="h-3.5 w-3.5 text-emerald-600" />
                {useStaticDemoFixtures
                  ? `Zones (${PUNE_ZONES.length})`
                  : `Quick Zone Jump (${apiZones?.features.length ?? 0} Canonical Zones)`}
              </span>
              <span className="text-[11px] text-slate-500">
                {useStaticDemoFixtures ? (
                  <>
                    Filter: <strong className="text-emerald-700">{selectedVehicle}</strong>
                  </>
                ) : (
                  <span>
                    {hasPersistedGaiScores
                      ? isAnalyticsMock
                        ? 'Weighted GAI: Isolated Contract Mock'
                        : isSyntheticAnalytics
                        ? 'Weighted GAI: Synthetic Analytics (Opt-In)'
                        : 'Weighted GAI: Persisted Run'
                      : `Weighted GAI: Unavailable (${effectiveDisplayMode.label})`}
                  </span>
                )}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {useStaticDemoFixtures ? (
                PUNE_ZONES.map((z) => {
                  const gai = computeGaiScore(z, weights);
                  const zTier = getGapTier(gai);
                  const active = z.id === (matchedPilotZone?.id ?? selectedZoneId);
                  return (
                    <button
                      key={z.id}
                      onClick={() => onSelectZone(z.id)}
                      className={`inline-flex items-center gap-2 rounded-xl px-3 py-1.5 text-xs font-semibold transition-all border ${
                        active
                          ? 'bg-[#0a1d42] border-[#0a1d42] text-white shadow-sm'
                          : 'bg-slate-50 border-slate-200 text-[#0b1f44] hover:border-emerald-400 hover:bg-emerald-50/50'
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: zTier.color }}
                      />
                      <span>{z.shortName}</span>
                      <span
                        className={`font-mono text-[10px] ${
                          active ? 'text-emerald-300' : 'text-slate-500'
                        }`}
                      >
                        {gai}
                      </span>
                    </button>
                  );
                })
              ) : apiZones?.features?.length ? (
                apiZones.features.map((f) => {
                  const code = f.properties.zone_code;
                  const zoneVm = getZoneAnalyticsForMap(
                    code,
                    zoneMetricsByCode,
                    rankedCompleteZones
                  );
                  const persistedGai = zoneVm.gaiScore;
                  const zTier = zoneVm.tier;
                  const active =
                    code.toLowerCase() ===
                    (selectedApiZoneMeta?.properties.zone_code ?? selectedZoneId).toLowerCase();
                  const isCovered = coveredZoneCodes.has(code);
                  const dotColor = zTier ? zTier.color : isCovered ? '#059669' : '#64748b';
                  return (
                    <button
                      key={code}
                      onClick={() => onSelectZone(code)}
                      className={`inline-flex items-center gap-2 rounded-xl px-3 py-1.5 text-xs font-semibold transition-all border ${
                        active
                          ? 'bg-[#0a1d42] border-[#0a1d42] text-white shadow-sm'
                          : 'bg-slate-50 border-slate-200 text-[#0b1f44] hover:border-emerald-400 hover:bg-emerald-50/50'
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: dotColor }}
                      />
                      <span className="font-mono text-[11px]">{code}</span>
                      <span className="truncate max-w-[140px]">{f.properties.zone_name}</span>
                      <span
                        className={`font-mono text-[10px] ${
                          active
                            ? 'text-emerald-300'
                            : persistedGai !== null
                            ? 'text-slate-700 font-bold'
                            : 'text-slate-400'
                        }`}
                      >
                        {persistedGai !== null
                          ? formatExactGaiScore(persistedGai)
                          : 'N/A'}
                      </span>
                    </button>
                  );
                })
              ) : (
                <span className="text-xs text-slate-500">
                  Canonical planning zones unavailable from backend API.
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Right Zone Inspector Column */}
        <div className="xl:col-span-4 flex flex-col gap-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm flex-1 flex flex-col justify-between gap-4">
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="text-[11px] font-mono font-semibold text-emerald-700 uppercase tracking-wider">
                    {activeZoneCode} ·{' '}
                    {demoZone
                      ? demoZone.areaType
                      : selectedApiZoneMeta?.properties.zone_type ?? 'Unavailable'}
                  </span>
                  <h2 className="text-lg font-bold text-[#0b1f44] mt-0.5">
                    {demoZone
                      ? demoZone.name
                      : selectedApiZoneMeta?.properties.zone_name ?? 'Zone Unavailable'}
                  </h2>
                  {!isDemoMode && (
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      Source:{' '}
                      <b>
                        {hasPersistedSyntheticRun
                          ? 'Persisted Synthetic Demo Run'
                          : selectedApiZoneMeta?.properties.source_name ?? 'Unavailable'}
                      </b>{' '}
                      · Label:{' '}
                      <b>
                        {selectedApiZoneMeta
                          ? selectedApiZoneMeta.properties.is_synthetic === false
                            ? 'non_synthetic'
                            : 'synthetic_demo'
                          : 'Unavailable'}
                      </b>
                    </div>
                  )}
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full text-xs font-bold shrink-0 ${tier.badgeClass}`}
                >
                  {selectedZoneGai !== null
                    ? isDemoMode
                      ? `GAI ${formatExactGaiScore(selectedZoneGai)}/100`
                      : `Weighted GAI ${formatPersistedGaiScore(
                          selectedZoneGai,
                          selectedPersistedMetric?.calculation_status
                        )}/100${
                          selectedZoneVm?.rank ? ` · #${selectedZoneVm.rank}` : ''
                        }`
                    : selectedPersistedMetric
                    ? 'Weighted GAI: Unranked (N/A)'
                    : 'Weighted GAI: Unavailable'}
                </span>
              </div>

              {/* Metrics Grid */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] text-slate-500">EV Fleet ({selectedVehicle})</div>
                  <div className="text-lg font-bold text-[#0b1f44] mt-0.5">
                    {zoneEvs !== null ? zoneEvs.toLocaleString() : 'N/A'}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] text-slate-500">Daily Demand</div>
                  <div className="text-lg font-bold text-[#0f2d63] mt-0.5">
                    {zoneDemand !== null ? (
                      <>
                        {zoneDemand.toLocaleString()}{' '}
                        <span className="text-xs font-normal text-slate-500">kWh</span>
                      </>
                    ) : (
                      'N/A'
                    )}
                  </div>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
                  <div className="text-[11px] text-emerald-800">
                    {isDemoMode ? 'Stations' : 'MCLP Coverage'}
                  </div>
                  <div className="text-sm font-bold text-emerald-700 mt-0.5">
                    {isDemoMode
                      ? `${demoZone?.stations ?? 0} active`
                      : isOptUpdating
                      ? 'Updating…'
                      : effectiveOptimisation
                      ? coveredZoneCodes.has(activeZoneCode)
                        ? `Covered (≤${activeTravelMinutes}m)`
                        : 'Uncovered Gap'
                      : backendData && !optGateEligible
                      ? 'Gated (Complete Run Required)'
                      : 'Unavailable'}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] text-slate-500">Area / Pop.</div>
                  <div className="text-lg font-bold text-[#0b1f44] mt-0.5">
                    {demoZone ? (
                      <>
                        {demoZone.areaKm2} km²{' '}
                        <span className="text-xs text-slate-500 font-normal">
                          · {demoZone.populationM}M
                        </span>
                      </>
                    ) : apiZoneAreaKm2 !== null || apiZonePopulation !== null ? (
                      <>
                        {apiZoneAreaKm2 !== null ? `${apiZoneAreaKm2} km²` : 'Area N/A'}{' '}
                        {apiZonePopulation !== null && (
                          <span className="text-xs text-slate-500 font-normal">
                            · {(apiZonePopulation / 1_000_000).toFixed(2)}M
                          </span>
                        )}
                      </>
                    ) : (
                      'N/A'
                    )}
                  </div>
                </div>
              </div>

              {/* Charger Mix Bar */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#0b1f44] flex items-center gap-1.5">
                    <Zap className="h-3.5 w-3.5 text-emerald-600" />
                    Connector Mix (
                    {totalConnectors !== null
                      ? `${totalConnectors} ${demoZone ? 'ports' : 'chargers'}`
                      : 'Unavailable'}
                    )
                  </span>
                  <span className="text-[11px] text-slate-500">Slow / Fast / Ultra</span>
                </div>
                {demoZone && totalConnectors ? (
                  <>
                    <div className="h-2.5 w-full rounded-full bg-slate-200 overflow-hidden flex">
                      <div
                        style={{ width: `${(demoZone.connectors.slow / totalConnectors) * 100}%` }}
                        className="bg-emerald-500"
                        title={`Slow AC: ${demoZone.connectors.slow}`}
                      />
                      <div
                        style={{ width: `${(demoZone.connectors.fast / totalConnectors) * 100}%` }}
                        className="bg-[#0f2d63]"
                        title={`Fast DC: ${demoZone.connectors.fast}`}
                      />
                      <div
                        style={{ width: `${(demoZone.connectors.ultra / totalConnectors) * 100}%` }}
                        className="bg-sky-500"
                        title={`Ultra DC: ${demoZone.connectors.ultra}`}
                      />
                    </div>
                    <div className="flex justify-between text-[11px] text-slate-600 font-medium">
                      <span>Slow: {demoZone.connectors.slow}</span>
                      <span>Fast: {demoZone.connectors.fast}</span>
                      <span>Ultra: {demoZone.connectors.ultra}</span>
                    </div>
                  </>
                ) : totalConnectors !== null ? (
                  <div className="text-xs text-slate-600">
                    Total persisted chargers: <b>{totalConnectors}</b> (Slow / Fast / Ultra port split unavailable).
                  </div>
                ) : (
                  <div className="text-xs text-slate-500">Connector breakdown unavailable for this zone.</div>
                )}
              </div>

              {/* Corridors & Summary */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-[#0b1f44] flex items-center gap-1.5">
                  <Route className="h-3.5 w-3.5 text-[#0f2d63]" />
                  Key Corridors
                </div>
                {demoZone ? (
                  <>
                    <div className="flex flex-wrap gap-1.5">
                      {demoZone.corridors.map((c) => (
                        <span
                          key={c}
                          className="rounded-lg bg-[#0a1d42]/5 border border-[#0a1d42]/15 px-2 py-0.5 text-[11px] font-medium text-[#0a1d42]"
                        >
                          {c}
                        </span>
                      ))}
                    </div>
                    <p className="text-xs leading-relaxed text-slate-600 pt-1">
                      {demoZone.summary}
                    </p>
                  </>
                ) : (
                  <div className="space-y-2">
                    {selectedPersistedMetric && analyticsRunId && isRunCurrent ? (
                      <div
                        className={`rounded-lg border p-2.5 text-[11px] text-slate-700 space-y-1 ${
                          isAnalyticsMock ||
                          isSyntheticAnalytics ||
                          selectedPersistedMetric.is_synthetic === true ||
                          selectedPersistedMetric.data_status === 'synthetic'
                            ? 'border-purple-300 bg-purple-50/70'
                            : 'border-sky-200 bg-sky-50/70'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5 font-semibold text-[#0b1f44]">
                          <span>
                            {isAnalyticsMock
                              ? 'Contract Mock Run: '
                              : isSyntheticAnalytics
                              ? 'Synthetic Analytics Run (Opt-In): '
                              : 'Persisted Analytics Run: '}
                            <span className="font-mono">{analyticsRunId}</span>
                          </span>
                          <span
                            className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold ${
                              getAnalyticsDataStatusMeta(selectedPersistedMetric.data_status)
                                .badgeClass
                            }`}
                          >
                            {getAnalyticsDataStatusMeta(selectedPersistedMetric.data_status).shortLabel}
                          </span>
                        </div>
                        <div>
                          Status: <b>{selectedPersistedMetric.calculation_status}</b> · Data:{' '}
                          <b>{selectedPersistedMetric.data_status}</b> · Synthetic:{' '}
                          <b>
                            {selectedPersistedMetric.is_synthetic === null
                              ? 'unknown'
                              : String(selectedPersistedMetric.is_synthetic)}
                          </b>{' '}
                          · Model: <span className="font-mono">{selectedPersistedMetric.model_version}</span>
                        </div>
                        {selectedPersistedMetric.missing_components.length > 0 && (
                          <div className="text-amber-800">
                            Missing GAI components:{' '}
                            {selectedPersistedMetric.missing_components.join(', ')}
                          </div>
                        )}
                        {(selectedPersistedMetric.supply_kwh_day !== null ||
                          selectedPersistedMetric.deficit_kwh_day !== null ||
                          selectedPersistedMetric.ev_to_charger_ratio !== null ||
                          (selectedPersistedMetric.charger_count === 0 &&
                            selectedPersistedMetric.ev_to_charger_ratio === null) ||
                          selectedPersistedMetric.traffic_throughput !== null ||
                          selectedPersistedMetric.grid_risk !== null) && (
                          <div className="text-slate-700 pt-0.5">
                            {selectedPersistedMetric.supply_kwh_day !== null && (
                              <span>
                                Supply: <b>{selectedPersistedMetric.supply_kwh_day.toLocaleString()} kWh</b> ·{' '}
                              </span>
                            )}
                            {selectedPersistedMetric.deficit_kwh_day !== null && (
                              <span>
                                Deficit: <b>{selectedPersistedMetric.deficit_kwh_day.toLocaleString()} kWh</b> ·{' '}
                              </span>
                            )}
                            {selectedPersistedMetric.ev_to_charger_ratio !== null ? (
                              <span>
                                EV/Charger: <b>{selectedPersistedMetric.ev_to_charger_ratio.toFixed(2)}</b> ·{' '}
                              </span>
                            ) : (
                              selectedPersistedMetric.charger_count === 0 && (
                                <span>
                                  EV/Charger: <b>N/A (0 chg)</b> ·{' '}
                                </span>
                              )
                            )}
                            {selectedPersistedMetric.traffic_throughput !== null && (
                              <span>
                                Traffic: <b>{selectedPersistedMetric.traffic_throughput.toLocaleString()}</b> ·{' '}
                              </span>
                            )}
                            {selectedPersistedMetric.grid_risk !== null && (
                              <span>
                                Grid Risk: <b>{selectedPersistedMetric.grid_risk}</b>
                              </span>
                            )}
                          </div>
                        )}
                        {selectedPersistedMetric.qa_flags &&
                          selectedPersistedMetric.qa_flags.length > 0 && (
                            <div className="text-slate-600">
                              QA flags: {selectedPersistedMetric.qa_flags.join(', ')}
                            </div>
                          )}
                      </div>
                    ) : (
                      <p className="text-xs leading-relaxed text-slate-500">
                        EV fleet, daily demand, connector counts, Weighted GAI, and corridor summaries
                        are <b>Unavailable</b> until a persisted backend analytics{' '}
                        <code className="font-mono text-[11px]">run_id</code> is loaded.
                      </p>
                    )}
                    {onToggleDemoMode && (
                      <button
                        type="button"
                        onClick={() => onToggleDemoMode(true)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-purple-300 bg-purple-50 hover:bg-purple-100 px-2.5 py-1 text-[11px] font-bold text-purple-800 transition"
                      >
                        <FlaskConical className="h-3 w-3" />
                        Switch to Illustrative Demo Mode
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Candidate Sites in this Zone */}
              {zoneProposedSites.length > 0 && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 space-y-2">
                  <div className="text-xs font-bold text-emerald-900 flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 text-emerald-600" />
                    Proposed MCLP Hub in {activeZoneLabel}
                  </div>
                  {zoneProposedSites.map((site) => {
                    const isSim = simulatedHubIds.includes(site.id);
                    return (
                      <div
                        key={site.id}
                        className="flex items-center justify-between gap-2 text-xs bg-white border border-emerald-100 rounded-lg p-2.5 shadow-sm"
                      >
                        <div>
                          <div className="font-semibold text-[#0b1f44]">{site.title}</div>
                          <div className="text-[11px] text-slate-500">
                            {site.capacityKw} kW · ₹{site.capexLakh}L
                            {!isDemoMode && ` · ${site.dataStatus}`}
                          </div>
                        </div>
                        {isDemoMode && !hasPersistedSyntheticRun ? (
                          <button
                            onClick={() => toggleSimulatedHub(site.id)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
                              isSim
                                ? 'bg-emerald-600 text-white'
                                : 'bg-[#0a1d42]/10 text-[#0a1d42] border border-[#0a1d42]/20 hover:bg-[#0a1d42] hover:text-white'
                            }`}
                          >
                            {isSim ? 'Active' : 'Simulate'}
                          </button>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Selected
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Action Footer Buttons */}
            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100">
              <button
                onClick={() => onNavigateTab('gai')}
                className="flex items-center justify-center gap-1.5 rounded-xl bg-[#0a1d42] py-2.5 text-xs font-semibold text-white hover:bg-[#102c5e] transition shadow-sm"
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                Open in GAI
              </button>
              <button
                onClick={() => onNavigateTab('sites')}
                className="flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 transition shadow-sm"
              >
                <Activity className="h-3.5 w-3.5" />
                Site Optimizer
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
