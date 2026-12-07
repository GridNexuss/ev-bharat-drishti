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
  Layers,
  MapPin,
  Navigation,
  Radio,
  Route,
  ShieldAlert,
  Sparkles,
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
  fetchRecommendedHubsGeoJson,
  fetchStationsGeoJson,
  fetchZonesGeoJson,
} from '../services/api';
import {
  GeoJSONFeatureCollection,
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
}

type BasemapMode = 'osm' | 'navy' | 'satellite';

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

function buildBasemapStyle(mode: BasemapMode): maplibregl.StyleSpecification {
  const tileUrl =
    mode === 'satellite'
      ? 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
      : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const attribution =
    mode === 'satellite' ? '&copy; Esri World Imagery' : '&copy; OpenStreetMap contributors';

  return {
    version: 8,
    sources: {
      basemap: {
        type: 'raster',
        tiles: [tileUrl],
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

export const MapsView: React.FC<MapsViewProps> = ({
  selectedVehicle,
  selectedZoneId,
  onSelectZone,
  onNavigateTab,
  focusSiteId,
  onClearFocusSite,
  weights,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const [mapReady, setMapReady] = useState(false);

  const [basemap, setBasemap] = useState<BasemapMode>('osm');
  const [visibleLayers, setVisibleLayers] = useState({
    stations: true,
    demand: true,
    gap: true,
    proposed: true,
    corridors: true,
    catchments: false,
  });
  const [simulatedHubIds, setSimulatedHubIds] = useState<string[]>([]);
  const [legendOpen, setLegendOpen] = useState(true);

  // Live FastAPI integration state (auto-falls back to local Pune pilot data when offline)
  const [apiZones, setApiZones] = useState<GeoJSONFeatureCollection<ZoneFeature> | null>(null);
  const [apiStations, setApiStations] = useState<GeoJSONFeatureCollection<StationFeature> | null>(
    null
  );
  const [apiHubs, setApiHubs] = useState<RecommendedHubsCollection | null>(null);

  useEffect(() => {
    let active = true;
    const defaultOptPayload = {
      budget_inr: 25000000,
      max_travel_minutes: 15.0,
      avg_speed_kmph: 25.0,
    };

    Promise.all([
      fetchZonesGeoJson(),
      fetchStationsGeoJson(),
      fetchRecommendedHubsGeoJson(defaultOptPayload),
    ]).then(([zonesRes, stationsRes, hubsRes]) => {
      if (!active) return;
      if (zonesRes?.features?.length) setApiZones(zonesRes);
      if (stationsRes?.features?.length) setApiStations(stationsRes);
      if (hubsRes?.features?.length) setApiHubs(hubsRes);
    });

    return () => {
      active = false;
    };
  }, []);

  const isBackendConnected = Boolean(apiZones || apiStations || apiHubs);
  const routingMethod = apiHubs?.metadata?.routing_method ?? 'haversine_circuity_estimate';

  const filteredProposedSites = useMemo(
    () =>
      SITE_RECOMMENDATIONS.filter(
        (site) => selectedVehicle === 'All' || site.vehicleFocus.includes(selectedVehicle)
      ),
    [selectedVehicle]
  );

  const stationCount = apiStations?.features?.length ?? CHARGING_STATIONS.length;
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

  const selectedZone = useMemo(
    () => PUNE_ZONES.find((z) => z.id === selectedZoneId) ?? PUNE_ZONES[2],
    [selectedZoneId]
  );

  const selectedZoneGai = useMemo(() => {
    const base = computeGaiScore(selectedZone, weights);
    const addedInZone = simulatedHubIds.filter((id) => {
      const site = SITE_RECOMMENDATIONS.find((s) => s.id === id);
      return site?.zoneId === selectedZone.id;
    }).length;
    return Math.max(12, base - addedInZone * 11);
  }, [selectedZone, weights, simulatedHubIds]);

  const toggleLayer = (key: keyof typeof visibleLayers) => {
    setVisibleLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleSimulatedHub = (siteId: string) => {
    setSimulatedHubIds((prev) =>
      prev.includes(siteId) ? prev.filter((id) => id !== siteId) : [...prev, siteId]
    );
  };

  // Initialize MapLibre GL Map
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: buildBasemapStyle('osm'),
      center: [73.88, 18.58],
      zoom: 9.8,
      attributionControl: { compact: true },
    });

    map.on('load', () => {
      setMapReady(true);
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

  // Switch Basemap raster source smoothly
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const container = map.getContainer();
    if (basemap === 'navy') {
      container.classList.add('navy-maplibre-tiles');
    } else {
      container.classList.remove('navy-maplibre-tiles');
    }

    const tileUrl =
      basemap === 'satellite'
        ? 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
        : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

    const src = map.getSource('basemap') as maplibregl.RasterTileSource | undefined;
    if (src && typeof src.setTiles === 'function') {
      src.setTiles([tileUrl]);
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

    // 2. Pilot Zones (prefer live /api/v1/zones polygons if connected; else pilot circles)
    const zonesFc: GeoJSON.FeatureCollection = apiZones
      ? {
          type: 'FeatureCollection',
          features: apiZones.features.map((f, idx) => {
            const matchedZone = PUNE_ZONES[idx % PUNE_ZONES.length];
            const gai = computeGaiScore(matchedZone, weights);
            const tier = getGapTier(gai);
            const isSelected = matchedZone.id === selectedZoneId;
            return {
              type: 'Feature',
              id: f.id,
              geometry: f.geometry as GeoJSON.Geometry,
              properties: {
                zoneId: matchedZone.id,
                zoneCode: f.properties.zone_code,
                zoneName: f.properties.zone_name,
                gai,
                tierLabel: tier.label,
                color: tier.color,
                strokeColor: isSelected ? '#059669' : tier.color,
                strokeWidth: isSelected ? 3 : 1.6,
                fillOpacity: isSelected ? 0.28 : 0.14,
              },
            };
          }),
        }
      : {
          type: 'FeatureCollection',
          features: PUNE_ZONES.map((zone) => {
            const baseGai = computeGaiScore(zone, weights);
            const addedInZone = simulatedHubIds.filter(
              (id) => SITE_RECOMMENDATIONS.find((s) => s.id === id)?.zoneId === zone.id
            ).length;
            const gai = Math.max(12, baseGai - addedInZone * 11);
            const tier = getGapTier(gai);
            const isSelected = zone.id === selectedZoneId;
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
                gai,
                tierLabel: tier.label,
                color: tier.color,
                strokeColor: isSelected ? '#059669' : tier.color,
                strokeWidth: isSelected ? 3 : 1.6,
                fillOpacity: isSelected ? 0.26 : 0.13,
              },
            };
          }),
        };

    // 3. Demand Heat Polygons
    const maxDemandForScale = selectedVehicle === 'All' ? 25000 : 9000;
    const demandFc: GeoJSON.FeatureCollection = {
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
    };

    // 4. Catchment Rings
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
            fillOpacity: isSim ? 0.16 : 0.08,
          },
        };
      }),
    };

    // 5. Existing Charging Stations (live /api/v1/stations or pilot fallback)
    const stationsFc: GeoJSON.FeatureCollection = apiStations
      ? {
          type: 'FeatureCollection',
          features: apiStations.features.map((f) => {
            const status = f.properties.reported_status || 'Operational';
            const statusColor =
              status.toLowerCase().includes('oper') || status === 'active'
                ? '#059669'
                : status.toLowerCase().includes('plan')
                ? '#d97706'
                : '#0284c7';
            return {
              type: 'Feature',
              id: String(f.id),
              geometry: f.geometry,
              properties: {
                id: String(f.id),
                name: f.properties.station_name,
                zoneName: 'Pune District',
                operator: f.properties.operator || 'Public Operator',
                chargerType: (f.properties.total_power_kw ?? 0) >= 60 ? 'Fast/Ultra (DC)' : 'AC/DC',
                powerKw: f.properties.total_power_kw ?? 30,
                connectors: Array.isArray(f.properties.connectors)
                  ? f.properties.connectors.length || 2
                  : 2,
                status,
                access: f.properties.access || 'yes',
                source: f.properties.source_name || 'FastAPI / OSM',
                statusColor,
                radius: (f.properties.total_power_kw ?? 0) >= 60 ? 7.5 : 6,
              },
            };
          }),
        }
      : {
          type: 'FeatureCollection',
          features: CHARGING_STATIONS.map((stn) => {
            const statusColor =
              stn.status === 'Operational'
                ? '#059669'
                : stn.status === 'Partially Operational'
                ? '#0284c7'
                : stn.status === 'Planned'
                ? '#d97706'
                : '#e11d48';
            return {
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
                powerKw: stn.powerKw,
                connectors: stn.connectors,
                status: stn.status,
                access: 'yes',
                source: `${stn.mergedSourcesCount} feeds`,
                statusColor,
                radius: stn.chargerType === 'Ultra (DC)' ? 7.5 : 6,
              },
            };
          }),
        };

    return { corridorsFc, zonesFc, demandFc, catchmentsFc, stationsFc };
  }, [apiZones, apiStations, weights, selectedZoneId, selectedVehicle, simulatedHubIds, filteredProposedSites]);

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
        popupRef.current = new maplibregl.Popup({ offset: 12, maxWidth: '270px' })
          .setLngLat(coords)
          .setHTML(`
            <div style="min-width:220px;font-family:Inter,sans-serif;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
                <span style="font-size:10px;font-weight:700;padding:2px 7px;border-radius:999px;background:${p.statusColor}18;color:${p.statusColor};border:1px solid ${p.statusColor}44;">
                  ${p.status}
                </span>
                <span style="font-size:10px;color:#64748b;font-family:monospace;">${p.id}</span>
              </div>
              <div style="font-size:13px;font-weight:700;color:#0b1f44;margin-bottom:4px;">${p.name}</div>
              <div style="font-size:11px;color:#475569;margin-bottom:8px;">${p.zoneName} · ${p.operator}</div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:11px;background:#f8fafc;padding:8px;border-radius:8px;border:1px solid #e2e8f0;margin-bottom:6px;">
                <div><span style="color:#64748b;">Type:</span> <b style="color:#0b1f44;">${p.chargerType}</b></div>
                <div><span style="color:#64748b;">Power:</span> <b style="color:#0f2d63;">${p.powerKw} kW</b></div>
                <div><span style="color:#64748b;">Ports:</span> <b style="color:#0b1f44;">${p.connectors}</b></div>
                <div><span style="color:#64748b;">Access:</span> <b style="color:#059669;">access=${p.access}</b></div>
              </div>
              <div style="font-size:10px;color:#64748b;line-height:1.35;">
                Note: <b>access=yes</b> indicates public access, not confirmed live operational capacity.
              </div>
            </div>
          `)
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
      PUNE_ZONES.forEach((zone) => {
        const baseGai = computeGaiScore(zone, weights);
        const addedInZone = simulatedHubIds.filter(
          (id) => SITE_RECOMMENDATIONS.find((s) => s.id === id)?.zoneId === zone.id
        ).length;
        const gai = Math.max(12, baseGai - addedInZone * 11);
        const zTier = getGapTier(gai);
        const isSelected = zone.id === selectedZoneId;

        const el = document.createElement('button');
        el.type = 'button';
        el.style.cssText = `
          display:inline-flex;align-items:center;gap:5px;
          padding:3px 8px;border-radius:9999px;cursor:pointer;
          background:${isSelected ? '#059669' : 'rgba(10,29,66,0.92)'};
          border:1px solid ${isSelected ? '#a7f3d0' : zTier.color};
          color:#ffffff;font-size:11px;font-weight:700;
          white-space:nowrap;box-shadow:0 4px 12px rgba(10,29,66,0.28);
        `;
        el.innerHTML = `
          <span style="width:7px;height:7px;border-radius:9999px;background:${zTier.color};display:inline-block;"></span>
          <span>${zone.shortName}</span>
          <span style="color:${isSelected ? '#d1fae5' : '#cbd5e1'};font-weight:600;">${gai}</span>
        `;
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          onSelectZone(zone.id);
        });

        const marker = new maplibregl.Marker({ element: el })
          .setLngLat([zone.lng, zone.lat])
          .addTo(map);
        markersRef.current.push(marker);
      });
    }

    if (visibleLayers.proposed) {
      filteredProposedSites.forEach((site) => {
        const isSim = simulatedHubIds.includes(site.id);
        const pinColor = isSim ? '#059669' : site.priority === 'High' ? '#d97706' : '#0284c7';

        const el = document.createElement('div');
        el.style.cssText =
          'position:relative;width:20px;height:20px;display:flex;align-items:center;justify-content:center;cursor:pointer;';
        el.innerHTML = `
          ${
            site.priority === 'High' && !isSim
              ? `<span class="pulse-marker" style="position:absolute;inset:-4px;border-radius:9999px;border:2px solid #d97706;"></span>`
              : ''
          }
          <div style="
            width:13px;height:13px;transform:rotate(45deg);
            background:${pinColor};border:2px solid #ffffff;border-radius:3px;
            box-shadow:0 2px 10px rgba(10,29,66,0.45);
          "></div>
        `;

        const popup = new maplibregl.Popup({ offset: 14, maxWidth: '285px' }).setHTML(`
          <div style="min-width:240px;font-family:Inter,sans-serif;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
              <span style="font-size:10px;font-weight:700;padding:2px 7px;border-radius:999px;background:${pinColor}18;color:${pinColor};border:1px solid ${pinColor}44;">
                ${isSim ? 'Simulated Active Hub' : `${site.priority} Priority Candidate`}
              </span>
              <span style="font-size:10px;color:#64748b;font-family:monospace;">${site.id}</span>
            </div>
            <div style="font-size:13px;font-weight:700;color:#0b1f44;margin-bottom:3px;">${site.title}</div>
            <div style="font-size:11px;color:#475569;margin-bottom:8px;">${site.zoneName} · ${site.catchmentMins}-min road catchment</div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:11px;background:#f8fafc;padding:8px;border-radius:8px;border:1px solid #e2e8f0;margin-bottom:8px;">
              <div><span style="color:#64748b;">Demand:</span> <b style="color:#0f2d63;">${site.estDemandKwh.toLocaleString()} kWh</b></div>
              <div><span style="color:#64748b;">Capex:</span> <b style="color:#0b1f44;">₹${site.estCostLakh} L</b></div>
              <div><span style="color:#64748b;">Spec:</span> <b style="color:#0b1f44;">${site.suggestedCharger}</b></div>
              <div><span style="color:#64748b;">Ports:</span> <b style="color:#059669;">${site.connectors} bays</b></div>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:8px;font-size:9.5px;font-family:monospace;">
              <span style="padding:2px 6px;border-radius:6px;background:#fef3c7;color:#92400e;border:1px solid #fde68a;">data_status: synthetic_demo</span>
              <span style="padding:2px 6px;border-radius:6px;background:#f1f5f9;color:#334155;border:1px solid #cbd5e1;">grid_feasibility: unknown</span>
              <span style="padding:2px 6px;border-radius:6px;background:#ecfdf5;color:#065f46;border:1px solid #a7f3d0;">routing: ${routingMethod}</span>
              <span style="padding:2px 6px;border-radius:6px;background:#eff6ff;color:#1e3a8a;border:1px solid #bfdbfe;">cost_basis: assumption_pm_edrive_fast_hub_benchmark</span>
            </div>
            <div style="display:flex;gap:6px;">
              <button data-sim-site="${site.id}" style="flex:1;padding:6px 8px;border-radius:8px;font-size:11px;font-weight:600;cursor:pointer;border:none;background:${
                isSim ? '#e11d48' : '#059669'
              };color:#ffffff;">
                ${isSim ? 'Remove Simulation' : 'Simulate Hub Here'}
              </button>
              <button data-goto-sites="true" style="padding:6px 10px;border-radius:8px;font-size:11px;font-weight:600;cursor:pointer;border:1px solid #cbd5e1;background:#0a1d42;color:#ffffff;">
                Details
              </button>
            </div>
          </div>
        `);

        const marker = new maplibregl.Marker({ element: el })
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
    simulatedHubIds,
    filteredProposedSites,
    routingMethod,
    onSelectZone,
  ]);

  // Smooth flyTo when Quick Zone Jump or Focus Site changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    if (focusSiteId) {
      const site = SITE_RECOMMENDATIONS.find((s) => s.id === focusSiteId);
      if (site) {
        map.flyTo({ center: [site.lng, site.lat], zoom: 12.5, duration: 850 });
        onSelectZone(site.zoneId);
        onClearFocusSite();
        return;
      }
    }

    const z = PUNE_ZONES.find((zone) => zone.id === selectedZoneId);
    if (z) {
      map.flyTo({ center: [z.lng, z.lat], zoom: 10.8, duration: 650 });
    }
  }, [selectedZoneId, focusSiteId, mapReady, onClearFocusSite, onSelectZone]);

  const handleZoom = (delta: number) => {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({ zoom: map.getZoom() + delta, duration: 220 });
  };

  const handleResetView = () => {
    const map = mapRef.current;
    if (!map) return;
    map.flyTo({ center: [73.88, 18.58], zoom: 9.8, duration: 650 });
  };

  const tier = getGapTier(selectedZoneGai);
  const zoneEvs = getZoneTotalEvs(selectedZone, selectedVehicle);
  const zoneDemand = getZoneDailyDemand(selectedZone, selectedVehicle);
  const totalConnectors =
    selectedZone.connectors.slow + selectedZone.connectors.fast + selectedZone.connectors.ultra;

  const zoneProposedSites = SITE_RECOMMENDATIONS.filter((s) => s.zoneId === selectedZone.id);

  return (
    <div className="space-y-4">
      {/* Compact Navy Blue Command Segment Banner */}
      <section className="relative rounded-2xl border border-[#163469] bg-gradient-to-r from-[#0a1d42] via-[#102c5e] to-[#0c244f] px-4 py-3.5 sm:px-5 sm:py-4 shadow-md">
        <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-emerald-400/10 blur-3xl overflow-hidden" />
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-3 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-200">
                <Radio className="h-3 w-3 animate-pulse text-emerald-400" />
                Live MapLibre GIS · Pune District
              </div>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-mono font-semibold ${
                  isBackendConnected
                    ? 'border-emerald-400/40 bg-emerald-500/20 text-emerald-200'
                    : 'border-white/20 bg-white/10 text-slate-200'
                }`}
              >
                {isBackendConnected ? 'FastAPI Connected' : 'Pilot Fallback Data'}
              </span>
              <DataInfoTooltip compact align="left" />
            </div>
            <h1 className="text-lg sm:text-2xl font-bold tracking-tight text-white">
              Pune Charging Infrastructure &amp; Gap Map
            </h1>
            <p className="text-xs text-slate-200 max-w-2xl">
              10 pilot zones (PNQ-PAZ-01..10), MapLibre vector layers, road corridors &amp; MCLP candidate hubs. Click any zone or diamond pin to inspect or simulate capacity.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Basemap Switcher */}
            <div className="flex items-center rounded-xl border border-white/20 bg-white/10 p-1">
              {(
                [
                  { id: 'osm', label: 'Street' },
                  { id: 'navy', label: 'Navy' },
                  { id: 'satellite', label: 'Satellite' },
                ] as const
              ).map((b) => (
                <button
                  key={b.id}
                  onClick={() => setBasemap(b.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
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
              {visibleLayers.catchments ? 'Catchments: ON' : '10/20m Catchments'}
            </button>

            <button
              onClick={() => onNavigateTab('overview')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white px-3.5 py-2 text-xs font-bold transition-all shadow-md"
            >
              Overview &amp; KPIs
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Required Provenance & Assumption Badges Strip */}
        <div className="mt-3 pt-2.5 border-t border-white/15 flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
          <span className="rounded-md bg-white/10 border border-white/20 px-2 py-0.5 text-emerald-200">
            routing_method: {routingMethod}
          </span>
          <span className="rounded-md bg-amber-500/20 border border-amber-300/35 px-2 py-0.5 text-amber-100">
            data_status: synthetic_demo
          </span>
          <span className="rounded-md bg-white/10 border border-white/20 px-2 py-0.5 text-slate-200">
            cost_basis: assumption_pm_edrive_fast_hub_benchmark
          </span>
          <span className="rounded-md bg-white/10 border border-white/20 px-2 py-0.5 text-slate-200">
            grid_feasibility: unknown
          </span>
        </div>
      </section>

      {/* Main Split: Interactive Hero Map + Right Zone Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Map Column (Hero Focus) */}
        <div className="xl:col-span-8 flex flex-col gap-3">
          <div className="relative h-[540px] sm:h-[630px] rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-md">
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
                Existing ({stationCount})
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

            {/* Top-Right Map Layer Control Panel */}
            <div className="hidden sm:block absolute top-3 right-3 z-10 w-52 rounded-xl border border-slate-200 bg-white/95 backdrop-blur-md p-3 shadow-lg">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#0a1d42] mb-2.5">
                <Layers className="h-3.5 w-3.5 text-emerald-600" />
                Map Layers
              </div>
              <div className="space-y-1.5">
                {(
                  [
                    { key: 'stations', label: 'Existing Stations', dot: '#059669' },
                    { key: 'proposed', label: 'Proposed Hubs', dot: '#d97706' },
                    { key: 'gap', label: 'GAI Gap Zones', dot: '#e11d48' },
                    { key: 'demand', label: 'Demand Heat', dot: '#0284c7' },
                    { key: 'corridors', label: 'Road Corridors', dot: '#0f2d63' },
                    { key: 'catchments', label: 'Catchment Rings', dot: '#7c3aed' },
                  ] as const
                ).map((item) => {
                  const active = visibleLayers[item.key];
                  return (
                    <button
                      key={item.key}
                      onClick={() => toggleLayer(item.key)}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium transition ${
                        active
                          ? 'bg-emerald-50 text-[#0b1f44] border border-emerald-200 font-semibold'
                          : 'bg-slate-50 text-slate-500 border border-transparent hover:text-[#0b1f44]'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span
                          className="w-2.5 h-2.5 rounded-full"
                          style={{ backgroundColor: item.dot, opacity: active ? 1 : 0.35 }}
                        />
                        {item.label}
                      </span>
                      <span
                        className={`text-[10px] font-bold ${
                          active ? 'text-emerald-700' : 'text-slate-400'
                        }`}
                      >
                        {active ? 'ON' : 'OFF'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Bottom-Left Clear Categorized Map Legend */}
            <div className="absolute bottom-3 left-3 z-10 max-w-[calc(100%-1.5rem)] sm:max-w-md rounded-xl border border-slate-200 bg-white/95 backdrop-blur-md shadow-lg text-[11px] text-slate-700">
              <button
                type="button"
                onClick={() => setLegendOpen((v) => !v)}
                className="w-full flex items-center justify-between gap-3 px-3.5 py-2 text-left font-bold uppercase tracking-wider text-[#0a1d42]"
              >
                <span>Map Legend</span>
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
                        <span>Partial</span>
                        <span className="w-2.5 h-2.5 rounded-full bg-amber-500 border border-white shadow-sm shrink-0 ml-1" />
                        <span>Planned</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full bg-rose-500 border border-white shadow-sm shrink-0" />
                        <span>Maintenance</span>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="text-[10px] font-bold uppercase text-slate-500">
                        Proposed &amp; Gap Tiers
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rotate-45 bg-amber-400 border border-slate-800 inline-block shrink-0" />
                        <span>Proposed MCLP Hub</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rotate-45 bg-emerald-500 border border-slate-800 inline-block shrink-0" />
                        <span>Simulated Active Hub</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full border-2 border-rose-500 bg-rose-500/20 shrink-0" />
                        <span>High ≥70</span>
                        <span className="w-2.5 h-2.5 rounded-full border-2 border-amber-500 bg-amber-500/20 shrink-0 ml-1" />
                        <span>Mod</span>
                        <span className="w-2.5 h-2.5 rounded-full border-2 border-emerald-500 bg-emerald-500/20 shrink-0 ml-1" />
                        <span>Low</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1.5 border-t border-slate-200 text-[10px] text-slate-600">
                    <span className="flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-sky-500/40 border border-sky-600" />
                      Demand Heat Glow
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="w-4 h-0.5 bg-[#0f2d63] inline-block" />
                      Expressway / Hwy
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="w-4 h-0.5 border-t-2 border-dashed border-violet-500 inline-block" />
                      Industrial Corridor
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Active Simulation Toast inside Map */}
            {simulatedHubIds.length > 0 && (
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
                Quick Zone Jump (10 Pilot Analysis Zones)
              </span>
              <span className="text-[11px] text-slate-500">
                Filter: <strong className="text-emerald-700">{selectedVehicle}</strong>
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {PUNE_ZONES.map((z) => {
                const gai = computeGaiScore(z, weights);
                const zTier = getGapTier(gai);
                const active = z.id === selectedZoneId;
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
              })}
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
                    {selectedZone.code} · {selectedZone.areaType}
                  </span>
                  <h2 className="text-lg font-bold text-[#0b1f44] mt-0.5">{selectedZone.name}</h2>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full text-xs font-bold shrink-0 ${tier.badgeClass}`}
                >
                  GAI {selectedZoneGai}/100
                </span>
              </div>

              {/* Metrics Grid */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] text-slate-500">EV Fleet ({selectedVehicle})</div>
                  <div className="text-lg font-bold text-[#0b1f44] mt-0.5">
                    {zoneEvs.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] text-slate-500">Daily Demand</div>
                  <div className="text-lg font-bold text-[#0f2d63] mt-0.5">
                    {zoneDemand.toLocaleString()}{' '}
                    <span className="text-xs font-normal text-slate-500">kWh</span>
                  </div>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
                  <div className="text-[11px] text-emerald-800">Public Stations</div>
                  <div className="text-lg font-bold text-emerald-700 mt-0.5">
                    {selectedZone.stations}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] text-slate-500">Area / Pop.</div>
                  <div className="text-lg font-bold text-[#0b1f44] mt-0.5">
                    {selectedZone.areaKm2} km²{' '}
                    <span className="text-xs text-slate-500 font-normal">
                      · {selectedZone.populationM}M
                    </span>
                  </div>
                </div>
              </div>

              {/* Charger Mix Bar */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#0b1f44] flex items-center gap-1.5">
                    <Zap className="h-3.5 w-3.5 text-emerald-600" />
                    Connector Mix ({totalConnectors} ports)
                  </span>
                  <span className="text-[11px] text-slate-500">Slow / Fast / Ultra</span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-slate-200 overflow-hidden flex">
                  <div
                    style={{ width: `${(selectedZone.connectors.slow / totalConnectors) * 100}%` }}
                    className="bg-emerald-500"
                    title={`Slow AC: ${selectedZone.connectors.slow}`}
                  />
                  <div
                    style={{ width: `${(selectedZone.connectors.fast / totalConnectors) * 100}%` }}
                    className="bg-[#0f2d63]"
                    title={`Fast DC: ${selectedZone.connectors.fast}`}
                  />
                  <div
                    style={{ width: `${(selectedZone.connectors.ultra / totalConnectors) * 100}%` }}
                    className="bg-sky-500"
                    title={`Ultra DC: ${selectedZone.connectors.ultra}`}
                  />
                </div>
                <div className="flex justify-between text-[11px] text-slate-600 font-medium">
                  <span>Slow: {selectedZone.connectors.slow}</span>
                  <span>Fast: {selectedZone.connectors.fast}</span>
                  <span>Ultra: {selectedZone.connectors.ultra}</span>
                </div>
              </div>

              {/* Corridors & Summary */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-[#0b1f44] flex items-center gap-1.5">
                  <Route className="h-3.5 w-3.5 text-[#0f2d63]" />
                  Key Corridors
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {selectedZone.corridors.map((c) => (
                    <span
                      key={c}
                      className="rounded-lg bg-[#0a1d42]/5 border border-[#0a1d42]/15 px-2 py-0.5 text-[11px] font-medium text-[#0a1d42]"
                    >
                      {c}
                    </span>
                  ))}
                </div>
                <p className="text-xs leading-relaxed text-slate-600 pt-1">
                  {selectedZone.summary}
                </p>
              </div>

              {/* Candidate Sites in this Zone */}
              {zoneProposedSites.length > 0 && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 space-y-2">
                  <div className="text-xs font-bold text-emerald-900 flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 text-emerald-600" />
                    Proposed Hub in {selectedZone.shortName}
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
                            {site.suggestedCharger} · ₹{site.estCostLakh}L · +{site.estDemandKwh}{' '}
                            kWh
                          </div>
                        </div>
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
