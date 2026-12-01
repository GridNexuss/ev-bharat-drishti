import { useMemo, useState } from 'react';
import { MapContainer, TileLayer, CircleMarker, Popup, Polyline, Tooltip as LTooltip } from 'react-leaflet';
import L from 'leaflet';
import { Layers, MapPin, Zap, AlertTriangle, Factory, Route, Lightbulb, X } from 'lucide-react';
import PageHeader from '@/components/PageHeader';
import SampleNotice from '@/components/SampleNotice';
import { zones, stations, recommendations, PUNE_CENTER, type Zone } from '@/data/sampleData';

type LayerKey = 'existing' | 'demand' | 'gap' | 'proposed' | 'roads';

const LAYERS: { key: LayerKey; label: string; icon: typeof Zap; color: string }[] = [
  { key: 'existing', label: 'Existing Charging Stations', icon: Zap, color: '#10b981' },
  { key: 'demand', label: 'EV Demand Heatmap', icon: MapPin, color: '#2dd4bf' },
  { key: 'gap', label: 'Charging Gap Heatmap', icon: AlertTriangle, color: '#ef4444' },
  { key: 'proposed', label: 'Proposed Locations', icon: Lightbulb, color: '#f59e0b' },
  { key: 'roads', label: 'Road Network', icon: Route, color: '#1f754d' },
];

const gaiColor = (g: number) => (g >= 75 ? '#ef4444' : g >= 55 ? '#f59e0b' : '#10b981');

// Major highway polylines (illustrative approximations)
const ROADS: [number, number][][] = [
  // Mumbai-Pune Expressway / NH-48 (approx)
  [[18.98, 73.48], [18.9, 73.6], [18.8, 73.7], [18.75, 73.74], [18.7, 73.78], [18.63, 73.8]],
  // Pune-Ahmednagar / NH-60 (approx east)
  [[18.52, 73.85], [18.57, 73.95], [18.6, 74.05], [18.65, 74.2], [18.74, 74.38], [18.82, 74.5]],
  // Pune-Solapur / NH-65 (approx southeast)
  [[18.5, 73.88], [18.45, 74.0], [18.35, 74.2], [18.25, 74.45], [18.21, 74.6]],
  // Pune-Nashik / NH-60 north
  [[18.6, 73.82], [18.7, 73.85], [18.77, 73.86], [18.85, 73.88], [18.95, 73.9]],
  // Pune-Bangalore / NH-48 south
  [[18.5, 73.85], [18.4, 73.82], [18.32, 73.8], [18.2, 73.78]],
];

function makeIcon(color: string, glyph: string) {
  return L.divIcon({
    className: '',
    html: `<div class="evb-marker" style="background:${color};width:28px;height:28px">${glyph}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
  });
}

export default function MapPage() {
  const [active, setActive] = useState<Record<LayerKey, boolean>>({
    existing: true,
    demand: true,
    gap: false,
    proposed: true,
    roads: true,
  });
  const [selectedZone, setSelectedZone] = useState<Zone | null>(null);

  const toggle = (k: LayerKey) => setActive((p) => ({ ...p, [k]: !p[k] }));

  const legendItems = useMemo(
    () => [
      { label: 'Operational Station', color: '#10b981' },
      { label: 'Proposed Station', color: '#f59e0b' },
      { label: 'Demand Hotspot', color: '#2dd4bf' },
      { label: 'High Gap Zone', color: '#ef4444' },
      { label: 'Moderate Gap Zone', color: '#f59e0b' },
      { label: 'Low Gap Zone', color: '#10b981' },
    ],
    [],
  );

  return (
    <div className="space-y-4 animate-fade-in">
      <PageHeader
        title="Charging Infrastructure Map"
        subtitle="Interactive view of Pune District — existing stations, demand, gaps & proposed sites"
        icon={MapPin}
      />
      <SampleNotice />

      <div className="relative grid grid-cols-1 gap-4 xl:grid-cols-4">
        {/* Map */}
        <div className="xl:col-span-3">
          <div className="relative h-[600px] overflow-hidden rounded-2xl border border-white/60 shadow-glow">
            <MapContainer center={PUNE_CENTER} zoom={10} scrollWheelZoom className="h-full w-full">
              <TileLayer
                attribution='&copy; OpenStreetMap contributors &copy; CARTO'
                url="https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png"
              />

              {/* Road network */}
              {active.roads &&
                ROADS.map((r, i) => (
                  <Polyline key={i} positions={r} pathOptions={{ color: '#1f754d', weight: 3, opacity: 0.55 }} />
                ))}

              {/* Demand / gap heat circles per zone */}
              {zones.map((z) => (
                <CircleMarker
                  key={`d-${z.id}`}
                  center={z.center}
                  radius={Math.max(10, Math.min(34, z.dailyDemandKWh / 700))}
                  pathOptions={{
                    color: active.gap ? gaiColor(z.gai) : '#2dd4bf',
                    fillColor: active.gap ? gaiColor(z.gai) : '#2dd4bf',
                    fillOpacity: active.demand || active.gap ? 0.28 : 0,
                    weight: 1,
                  }}
                  eventHandlers={{ click: () => setSelectedZone(z) }}
                >
                  <LTooltip>{active.gap ? `${z.shortName} — GAI ${z.gai}` : `${z.shortName} — ${z.dailyDemandKWh} kWh/day`}</LTooltip>
                </CircleMarker>
              ))}

              {/* Zone center markers (industrial / labels) */}
              {zones.filter((z) => z.industrial).map((z) => (
                <CircleMarker
                  key={`ind-${z.id}`}
                  center={z.center}
                  radius={6}
                  pathOptions={{ color: '#174a33', fillColor: '#174a33', fillOpacity: 0.9, weight: 2 }}
                >
                  <Popup>
                    <strong>{z.name}</strong><br />Industrial zone
                  </Popup>
                </CircleMarker>
              ))}

              {/* Existing stations */}
              {active.existing &&
                stations
                  .filter((s) => s.status !== 'Planned')
                  .map((s) => (
                    <CircleMarker
                      key={s.id}
                      center={[s.lat, s.lng]}
                      radius={8}
                      pathOptions={{ color: '#fff', fillColor: '#10b981', fillOpacity: 1, weight: 2.5 }}
                    >
                      <Popup>
                        <div className="space-y-0.5">
                          <p className="font-bold text-forest-800">{s.name}</p>
                          <p className="text-forest-600">{s.chargerType} · {s.powerKW} kW</p>
                          <p className="text-forest-500">{s.connectors} connectors · {s.status}</p>
                          <p className="text-forest-400">{s.operator}</p>
                        </div>
                      </Popup>
                    </CircleMarker>
                  ))}

              {/* Proposed / recommended */}
              {active.proposed &&
                recommendations.map((r) => (
                  <CircleMarker
                    key={r.id}
                    center={[r.lat, r.lng]}
                    radius={9}
                    pathOptions={{ color: '#fff', fillColor: '#f59e0b', fillOpacity: 1, weight: 2.5 }}
                  >
                    <Popup>
                      <div className="space-y-0.5">
                        <p className="font-bold text-forest-800">★ {r.name}</p>
                        <p className="text-forest-600">Proposed: {r.suggestedCharger}</p>
                        <p className="text-forest-500">{r.estimatedDemandKWh} kWh/day demand</p>
                        <p className="text-amber-600 font-semibold">{r.gapSeverity} gap</p>
                      </div>
                    </Popup>
                  </CircleMarker>
                ))}
            </MapContainer>

            {/* Legend overlay */}
            <div className="absolute bottom-4 left-4 z-[1000] rounded-xl border border-white/60 bg-white/90 p-3 backdrop-blur-xl shadow-card">
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-forest-600">Legend</p>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                {legendItems.map((l) => (
                  <div key={l.label} className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: l.color }} />
                    <span className="text-[11px] text-forest-700">{l.label}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Layer panel */}
            <div className="absolute right-4 top-4 z-[1000] w-56 rounded-xl border border-white/60 bg-white/90 p-3 backdrop-blur-xl shadow-card">
              <p className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-forest-600">
                <Layers className="h-3.5 w-3.5" /> Map Layers
              </p>
              <div className="space-y-1">
                {LAYERS.map((l) => (
                  <button
                    key={l.key}
                    onClick={() => toggle(l.key)}
                    className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-semibold transition ${
                      active[l.key] ? 'bg-emerald-50 text-emerald-700' : 'text-forest-500 hover:bg-forest-50'
                    }`}
                  >
                    <span className="h-3 w-3 rounded-full ring-2 ring-white" style={{ background: active[l.key] ? l.color : '#d1d5db' }} />
                    <l.icon className="h-3.5 w-3.5" />
                    {l.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Zone inspector */}
        <div className="space-y-4">
          <div className="glass-panel p-5">
            <p className="text-sm font-bold text-forest-900">Zone Inspector</p>
            <p className="text-xs text-forest-500">{selectedZone ? selectedZone.name : 'Select a zone on the map'}</p>
            {!selectedZone && (
              <div className="mt-4 grid place-items-center rounded-xl border border-dashed border-forest-200 bg-forest-50/40 p-6 text-center">
                <MapPin className="h-8 w-8 text-forest-300" />
                <p className="mt-2 text-xs text-forest-500">Click any heatmap circle to inspect a zone's EV demand, supply, and gap score.</p>
              </div>
            )}
            {selectedZone && (
              <div className="mt-4 space-y-3 animate-fade-in">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-forest-500">Gap Assessment Index</span>
                  <span className="rounded-full px-2.5 py-0.5 text-sm font-extrabold text-white" style={{ background: gaiColor(selectedZone.gai) }}>{selectedZone.gai}/100</span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <Stat label="EV Registrations" value={selectedZone.evRegistrations.toLocaleString()} />
                  <Stat label="Daily Demand" value={`${selectedZone.dailyDemandKWh.toLocaleString()} kWh`} />
                  <Stat label="Public Stations" value={selectedZone.publicStations} />
                  <Stat label="Connectors" value={selectedZone.totalConnectors} />
                  <Stat label="Area" value={`${selectedZone.area} km²`} />
                  <Stat label="Population" value={(selectedZone.population / 1e6).toFixed(2) + 'M'} />
                </div>
                <div className="rounded-xl bg-forest-50/60 p-3">
                  <p className="text-[11px] font-semibold uppercase text-forest-500">Charger mix</p>
                  <div className="mt-2 flex h-2.5 overflow-hidden rounded-full">
                    <span style={{ width: `${(selectedZone.chargersByType.slow / selectedZone.totalConnectors) * 100}%` }} className="bg-forest-500" />
                    <span style={{ width: `${(selectedZone.chargersByType.fast / selectedZone.totalConnectors) * 100}%` }} className="bg-emerald-500" />
                    <span style={{ width: `${(selectedZone.chargersByType.ultra / selectedZone.totalConnectors) * 100}%` }} className="bg-mint-400" />
                  </div>
                  <div className="mt-2 flex justify-between text-[10px] text-forest-500">
                    <span>Slow {selectedZone.chargersByType.slow}</span>
                    <span>Fast {selectedZone.chargersByType.fast}</span>
                    <span>Ultra {selectedZone.chargersByType.ultra}</span>
                  </div>
                </div>
                <p className="text-xs text-forest-600">{selectedZone.description}</p>
                <button onClick={() => setSelectedZone(null)} className="flex w-full items-center justify-center gap-1 rounded-lg bg-forest-50 py-2 text-xs font-bold text-forest-600 hover:bg-forest-100">
                  <X className="h-3.5 w-3.5" /> Clear selection
                </button>
              </div>
            )}
          </div>

          <div className="glass-panel p-5">
            <p className="text-sm font-bold text-forest-900">Quick Zone Jump</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {zones.map((z) => (
                <button
                  key={z.id}
                  onClick={() => setSelectedZone(z)}
                  className="rounded-lg border border-forest-100 bg-white px-2 py-1.5 text-left text-[11px] font-semibold text-forest-700 transition hover:border-emerald-300 hover:bg-emerald-50"
                >
                  <span className="flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full" style={{ background: gaiColor(z.gai) }} />
                    {z.shortName}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg bg-forest-50/60 p-2.5">
      <p className="text-[10px] uppercase text-forest-400">{label}</p>
      <p className="text-sm font-bold text-forest-800">{value}</p>
    </div>
  );
}
