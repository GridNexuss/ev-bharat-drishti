import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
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

interface MapsViewProps {
  selectedVehicle: VehicleCategory;
  selectedZoneId: string;
  onSelectZone: (zoneId: string) => void;
  onNavigateTab: (tab: TabId) => void;
  focusSiteId: string | null;
  onClearFocusSite: () => void;
  weights: { deficit: number; ratio: number; traffic: number; grid: number };
}

type BasemapMode = 'navy' | 'osm' | 'satellite';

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
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const layersRef = useRef<{
    stations: L.LayerGroup;
    demand: L.LayerGroup;
    gap: L.LayerGroup;
    proposed: L.LayerGroup;
    corridors: L.LayerGroup;
    catchments: L.LayerGroup;
  } | null>(null);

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

  const filteredProposedCount = useMemo(
    () =>
      SITE_RECOMMENDATIONS.filter(
        (site) => selectedVehicle === 'All' || site.vehicleFocus.includes(selectedVehicle)
      ).length,
    [selectedVehicle]
  );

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

  // Initialize Leaflet Map
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [18.58, 73.88],
      zoom: 10,
      zoomControl: false,
      attributionControl: true,
    });

    const layers = {
      corridors: L.layerGroup().addTo(map),
      catchments: L.layerGroup(),
      gap: L.layerGroup().addTo(map),
      demand: L.layerGroup().addTo(map),
      stations: L.layerGroup().addTo(map),
      proposed: L.layerGroup().addTo(map),
    };

    mapRef.current = map;
    layersRef.current = layers;

    // Handle popup custom button clicks via window event delegation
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

    return () => {
      container.removeEventListener('click', handlePopupClick);
      map.remove();
      mapRef.current = null;
      layersRef.current = null;
    };
  }, [onNavigateTab]);

  // Basemap switching (OSM & Esri — zero API-key watermark!)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }

    const container = map.getContainer();
    if (basemap === 'navy') {
      container.classList.add('navy-osm-tiles');
      tileLayerRef.current = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap contributors',
      }).addTo(map);
    } else if (basemap === 'osm') {
      container.classList.remove('navy-osm-tiles');
      tileLayerRef.current = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap contributors',
      }).addTo(map);
    } else {
      container.classList.remove('navy-osm-tiles');
      tileLayerRef.current = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          maxZoom: 18,
          attribution: '&copy; Esri World Imagery',
        }
      ).addTo(map);
    }
  }, [basemap]);

  // Sync Layer visibility
  useEffect(() => {
    const map = mapRef.current;
    const layers = layersRef.current;
    if (!map || !layers) return;

    (Object.keys(visibleLayers) as (keyof typeof visibleLayers)[]).forEach((key) => {
      const layer = layers[key];
      if (visibleLayers[key]) {
        if (!map.hasLayer(layer)) map.addLayer(layer);
      } else {
        if (map.hasLayer(layer)) map.removeLayer(layer);
      }
    });
  }, [visibleLayers]);

  // Populate vector layers when vehicle filter, weights, selected zone, or simulated hubs change
  useEffect(() => {
    const layers = layersRef.current;
    if (!layers) return;

    layers.corridors.clearLayers();
    layers.catchments.clearLayers();
    layers.gap.clearLayers();
    layers.demand.clearLayers();
    layers.stations.clearLayers();
    layers.proposed.clearLayers();

    // 1. Road Corridors
    ROAD_CORRIDORS.forEach((corridor) => {
      const color =
        corridor.type === 'Expressway'
          ? '#38bdf8'
          : corridor.type === 'Industrial'
          ? '#a78bfa'
          : '#2dd4bf';

      L.polyline(corridor.points, {
        color,
        weight: corridor.type === 'Expressway' ? 4 : 2.8,
        opacity: 0.78,
        dashArray: corridor.type === 'Industrial' ? '7 6' : undefined,
      })
        .bindTooltip(`${corridor.name} (${corridor.type})`, { sticky: true })
        .addTo(layers.corridors);
    });

    // 2. Zone Gap & Demand Bubbles
    PUNE_ZONES.forEach((zone) => {
      const baseGai = computeGaiScore(zone, weights);
      const addedInZone = simulatedHubIds.filter(
        (id) => SITE_RECOMMENDATIONS.find((s) => s.id === id)?.zoneId === zone.id
      ).length;
      const gai = Math.max(12, baseGai - addedInZone * 11);
      const tier = getGapTier(gai);
      const isSelected = zone.id === selectedZoneId;
      const evCount = getZoneTotalEvs(zone, selectedVehicle);
      const demand = getZoneDailyDemand(zone, selectedVehicle);

      // GAI Zone Ring
      const gapCircle = L.circle([zone.lat, zone.lng], {
        radius: zone.radiusMeters,
        color: isSelected ? '#38bdf8' : tier.color,
        weight: isSelected ? 3 : 1.6,
        fillColor: tier.color,
        fillOpacity: isSelected ? 0.24 : 0.14,
      });

      gapCircle.on('click', () => {
        onSelectZone(zone.id);
      });

      gapCircle
        .bindTooltip(
          `<div style="font-size:12px;"><strong>${zone.name}</strong><br/>GAI: <b>${gai}/100</b> (${tier.label})<br/>Demand: ${demand.toLocaleString()} kWh/day</div>`,
          { direction: 'top' }
        )
        .addTo(layers.gap);

      // Demand Heatmap Glow Circle
      const maxDemandForScale = selectedVehicle === 'All' ? 25000 : 9000;
      const normalized = Math.min(1, demand / maxDemandForScale);
      L.circle([zone.lat, zone.lng], {
        radius: 1500 + normalized * 3400,
        color: '#22d3ee',
        weight: 1,
        opacity: 0.45,
        fillColor: '#06b6d4',
        fillOpacity: 0.18 + normalized * 0.22,
        interactive: false,
      }).addTo(layers.demand);

      // Zone Center Badge Marker
      const labelHtml = `
        <div style="
          display:inline-flex;align-items:center;gap:5px;
          padding:3px 8px;border-radius:9999px;
          background:${isSelected ? '#059669' : 'rgba(10,29,66,0.92)'};
          border:1px solid ${isSelected ? '#a7f3d0' : tier.color};
          color:#ffffff;font-size:11px;font-weight:700;
          white-space:nowrap;box-shadow:0 4px 12px rgba(10,29,66,0.28);
        ">
          <span style="width:7px;height:7px;border-radius:9999px;background:${tier.color};display:inline-block;"></span>
          <span>${zone.shortName}</span>
          <span style="color:${isSelected ? '#d1fae5' : '#cbd5e1'};font-weight:600;">${gai}</span>
        </div>
      `;

      const badgeMarker = L.marker([zone.lat, zone.lng], {
        icon: L.divIcon({
          html: labelHtml,
          className: '',
          iconSize: [110, 24],
          iconAnchor: [55, 12],
        }),
      });
      badgeMarker.on('click', () => onSelectZone(zone.id));
      badgeMarker.bindTooltip(`${zone.name}: ${evCount.toLocaleString()} EVs`);
      badgeMarker.addTo(layers.gap);
    });

    // 3. Existing Charging Stations
    CHARGING_STATIONS.forEach((stn) => {
      const statusColor =
        stn.status === 'Operational'
          ? '#10b981'
          : stn.status === 'Partially Operational'
          ? '#38bdf8'
          : stn.status === 'Planned'
          ? '#f59e0b'
          : '#f43f5e';

      const marker = L.circleMarker([stn.lat, stn.lng], {
        radius: stn.chargerType === 'Ultra (DC)' ? 7.5 : 6,
        color: '#040c1b',
        weight: 2,
        fillColor: statusColor,
        fillOpacity: 0.95,
      });

      marker.bindPopup(`
        <div style="min-width:220px;font-family:Inter,sans-serif;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
            <span style="font-size:10px;font-weight:700;padding:2px 7px;border-radius:999px;background:${statusColor}18;color:${statusColor};border:1px solid ${statusColor}44;">
              ${stn.status}
            </span>
            <span style="font-size:10px;color:#64748b;font-family:monospace;">${stn.id}</span>
          </div>
          <div style="font-size:13px;font-weight:700;color:#0b1f44;margin-bottom:4px;">${stn.name}</div>
          <div style="font-size:11px;color:#475569;margin-bottom:8px;">${stn.zoneName} · ${stn.operator}</div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:11px;background:#f8fafc;padding:8px;border-radius:8px;border:1px solid #e2e8f0;">
            <div><span style="color:#64748b;">Type:</span> <b style="color:#0b1f44;">${stn.chargerType}</b></div>
            <div><span style="color:#64748b;">Power:</span> <b style="color:#0f2d63;">${stn.powerKw} kW</b></div>
            <div><span style="color:#64748b;">Ports:</span> <b style="color:#0b1f44;">${stn.connectors}</b></div>
            <div><span style="color:#64748b;">Merged:</span> <b style="color:#059669;">${stn.mergedSourcesCount} feeds</b></div>
          </div>
        </div>
      `);
      marker.addTo(layers.stations);
    });

    // 4. Proposed MCLP Sites & Travel-Time Catchments
    SITE_RECOMMENDATIONS.forEach((site) => {
      if (selectedVehicle !== 'All' && !site.vehicleFocus.includes(selectedVehicle)) {
        return;
      }
      const isSim = simulatedHubIds.includes(site.id);
      const pinColor = isSim ? '#10b981' : site.priority === 'High' ? '#f59e0b' : '#38bdf8';

      // Travel-time catchment ring (10 min ~ 3.2km, 20 min ~ 6.8km)
      const catchmentMeters = site.catchmentMins <= 10 ? 3200 : site.catchmentMins <= 15 ? 4800 : 6800;
      L.circle([site.lat, site.lng], {
        radius: catchmentMeters,
        color: isSim ? '#10b981' : '#f59e0b',
        weight: isSim ? 2 : 1.3,
        dashArray: '5 5',
        fillColor: isSim ? '#10b981' : '#f59e0b',
        fillOpacity: isSim ? 0.14 : 0.06,
        interactive: false,
      }).addTo(layers.catchments);

      const diamondIcon = L.divIcon({
        html: `
          <div style="position:relative;width:20px;height:20px;display:flex;align-items:center;justify-content:center;">
            ${
              site.priority === 'High' && !isSim
                ? `<span class="pulse-marker" style="position:absolute;inset:-4px;border-radius:9999px;border:2px solid #f59e0b;"></span>`
                : ''
            }
            <div style="
              width:13px;height:13px;transform:rotate(45deg);
              background:${pinColor};border:2px solid #040c1b;border-radius:3px;
              box-shadow:0 0 12px ${pinColor};
            "></div>
          </div>
        `,
        className: '',
        iconSize: [20, 20],
        iconAnchor: [10, 10],
      });

      const marker = L.marker([site.lat, site.lng], { icon: diamondIcon });
      marker.bindPopup(`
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
      marker.addTo(layers.proposed);
    });
  }, [selectedVehicle, selectedZoneId, weights, simulatedHubIds, onSelectZone]);

  // Smooth flyTo when Quick Zone Jump or Focus Site changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (focusSiteId) {
      const site = SITE_RECOMMENDATIONS.find((s) => s.id === focusSiteId);
      if (site) {
        map.flyTo([site.lat, site.lng], 13, { duration: 0.9 });
        onSelectZone(site.zoneId);
        onClearFocusSite();
        return;
      }
    }

    const z = PUNE_ZONES.find((zone) => zone.id === selectedZoneId);
    if (z) {
      map.flyTo([z.lat, z.lng], 11, { duration: 0.7 });
    }
  }, [selectedZoneId, focusSiteId, onClearFocusSite, onSelectZone]);

  const handleZoom = (delta: number) => {
    const map = mapRef.current;
    if (!map) return;
    map.setZoom(map.getZoom() + delta);
  };

  const handleResetView = () => {
    const map = mapRef.current;
    if (!map) return;
    map.flyTo([18.58, 73.88], 10, { duration: 0.7 });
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
                Live Spatial Planning · Pune District
              </div>
              <DataInfoTooltip compact align="left" />
            </div>
            <h1 className="text-lg sm:text-2xl font-bold tracking-tight text-white">
              Pune Charging Infrastructure &amp; Gap Map
            </h1>
            <p className="text-xs text-slate-200 max-w-2xl">
              10 pilot zones, 50m DBSCAN-merged stations, road corridors &amp; MCLP candidate hubs. Click any zone or diamond pin to inspect or simulate capacity.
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
      </section>

      {/* Main Split: Interactive Hero Map + Right Zone Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Map Column (Hero Focus) */}
        <div className="xl:col-span-8 flex flex-col gap-3">
          <div className="relative h-[540px] sm:h-[630px] rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-md">
            <div ref={mapContainerRef} className="w-full h-full z-0" />

            {/* Top-Left Zoom & Reset Controls */}
            <div className="absolute top-3 left-3 z-[400] flex flex-col gap-1.5">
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
              className="absolute top-3 left-1/2 -translate-x-1/2 z-[400] flex items-center rounded-xl border border-slate-200 bg-white/95 backdrop-blur-md p-1 shadow-lg"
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
                All ({CHARGING_STATIONS.length + filteredProposedCount})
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
                Existing ({CHARGING_STATIONS.length})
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
            <div className="hidden sm:block absolute top-3 right-3 z-[400] w-52 rounded-xl border border-slate-200 bg-white/95 backdrop-blur-md p-3 shadow-lg">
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
                      <span className={`text-[10px] font-bold ${active ? 'text-emerald-700' : 'text-slate-400'}`}>
                        {active ? 'ON' : 'OFF'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Bottom-Left Clear Categorized Map Legend */}
            <div className="absolute bottom-3 left-3 z-[400] max-w-[calc(100%-1.5rem)] sm:max-w-md rounded-xl border border-slate-200 bg-white/95 backdrop-blur-md shadow-lg text-[11px] text-slate-700">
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
                      <span className="w-2.5 h-2.5 rounded-full bg-cyan-500/40 border border-cyan-600" />
                      Demand Heat Glow
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="w-4 h-0.5 bg-sky-500 inline-block" />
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
              <div className="absolute bottom-3 right-3 z-[400] flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-white/95 backdrop-blur-md px-3.5 py-2 text-xs text-emerald-900 shadow-lg">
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
                    <span className={`font-mono text-[10px] ${active ? 'text-emerald-300' : 'text-slate-500'}`}>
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
                <span className={`px-2.5 py-1 rounded-full text-xs font-bold shrink-0 ${tier.badgeClass}`}>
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
                    {zoneDemand.toLocaleString()} <span className="text-xs font-normal text-slate-500">kWh</span>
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
                            {site.suggestedCharger} · ₹{site.estCostLakh}L · +{site.estDemandKwh} kWh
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
