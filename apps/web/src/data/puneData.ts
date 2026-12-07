export type VehicleCategory = 'All' | 'E-2W' | 'E-3W' | 'E-4W' | 'E-Bus';

export type TabId = 'maps' | 'overview' | 'demand' | 'gai' | 'sites' | 'data' | 'reports';

export interface ZoneData {
  id: string;
  code: string;
  name: string;
  shortName: string;
  areaType: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  areaKm2: number;
  populationM: number;
  evs: {
    'E-2W': number;
    'E-3W': number;
    'E-4W': number;
    'E-Bus': number;
  };
  dailyDemandKwh: {
    'E-2W': number;
    'E-3W': number;
    'E-4W': number;
    'E-Bus': number;
  };
  stations: number;
  connectors: {
    slow: number;
    fast: number;
    ultra: number;
  };
  // Normalized 0-100 sub-indicators for GAI Stage 2
  gaiComponents: {
    energyDeficit: number; // 35%
    evChargerRatio: number; // 25%
    roadTraffic: number; // 25%
    gridConstraint: number; // 15%
  };
  summary: string;
  corridors: string[];
}

export interface ChargingStation {
  id: string;
  name: string;
  zoneId: string;
  zoneName: string;
  lat: number;
  lng: number;
  chargerType: 'Slow (AC)' | 'Fast (DC)' | 'Ultra (DC)';
  powerKw: number;
  connectors: number;
  status: 'Operational' | 'Partially Operational' | 'Planned' | 'Under Maintenance';
  operator: string;
  source: string;
  verifiedDate: string;
  mergedSourcesCount: number;
  clusterEpsM: number;
  utmCoord: string;
}

export interface SiteRecommendation {
  id: string;
  title: string;
  zoneId: string;
  zoneName: string;
  lat: number;
  lng: number;
  priority: 'High' | 'Moderate' | 'Low';
  estDemandKwh: number;
  suggestedCharger: 'Slow (AC)' | 'Fast (DC)' | 'Ultra (DC)';
  connectors: number;
  nearbyStations: number;
  estCostLakh: number;
  vehicleFocus: ('E-2W' | 'E-3W' | 'E-4W' | 'E-Bus')[];
  siteType: string;
  catchmentMins: number;
  reason: string;
}

export interface CorridorPath {
  id: string;
  name: string;
  type: 'Expressway' | 'Highway' | 'Industrial';
  points: [number, number][];
}

export interface GalleryImage {
  id: string;
  src: string;
  title: string;
  zoneTag: string;
  segment: string;
  caption: string;
  metric: string;
}

export const OVERVIEW_IMAGES: GalleryImage[] = [
  {
    id: 'img-hinjawadi',
    src: '/images/hinjawadi_fast_hub.jpg',
    title: 'IT Corridor DC Fast Plaza',
    zoneTag: 'Hinjawadi Phase 2',
    segment: 'E-4W · 60–120 kW',
    caption:
      'High-throughput commuter hub designed for office-park peaks, fleet cabs, and NH-48 expressway connectors.',
    metric: '15,800 kWh/day zone demand',
  },
  {
    id: 'img-neighbourhood',
    src: '/images/neighbourhood_2w3w_hub.jpg',
    title: 'Neighbourhood 2W / 3W Smart Hub',
    zoneTag: 'PMC & PCMC Core',
    segment: 'E-2W / E-3W · 3.3–30 kW',
    caption:
      'Dense urban kerbside and market-edge charging bollards serving delivery riders and shared e-autos without private parking.',
    metric: '56,910 E-2W & E-3W district fleet',
  },
  {
    id: 'img-expressway',
    src: '/images/expressway_corridor_hub.jpg',
    title: 'Mumbai–Pune Expressway Oasis',
    zoneTag: 'Lonavala & Talegaon–Urse',
    segment: 'Corridor Ultra-DC · ≥120 kW',
    caption:
      '20-minute highway travel-time catchment plazas bridging the 94.5 km expressway where 5 operating + 8 planned chargers exist.',
    metric: '20-min corridor catchment',
  },
  {
    id: 'img-ebus',
    src: '/images/ebus_depot_hub.jpg',
    title: 'PMPML E-Bus Depot Gantry',
    zoneTag: 'Hadapsar & Nigdi Depots',
    segment: 'E-Bus · 207 kWh/bus/day',
    caption:
      'Dedicated depot overnight & terminal top-up infrastructure modeled separately from public car/two-wheeler loads.',
    metric: '970 E-Buses modeled',
  },
];

export const PUNE_ZONES: ZoneData[] = [
  {
    id: 'pmc-core',
    code: 'Z01',
    name: 'PMC Core',
    shortName: 'PMC Core',
    areaType: 'Dense urban',
    lat: 18.5204,
    lng: 73.8567,
    radiusMeters: 4800,
    areaKm2: 145,
    populationM: 2.15,
    evs: { 'E-2W': 11420, 'E-3W': 4180, 'E-4W': 2410, 'E-Bus': 410 },
    dailyDemandKwh: { 'E-2W': 6420, 'E-3W': 8450, 'E-4W': 6210, 'E-Bus': 3520 },
    stations: 52,
    connectors: { slow: 98, fast: 42, ultra: 14 },
    gaiComponents: { energyDeficit: 32, evChargerRatio: 38, roadTraffic: 54, gridConstraint: 28 },
    summary:
      'Highest absolute EV density in Pune District; relatively stronger station coverage in commercial wards, though residential kerbside 2W gaps persist.',
    corridors: ['JM Road / FC Road', 'Swargate–Katraj', 'Shivajinagar Hub'],
  },
  {
    id: 'pcmc-core',
    code: 'Z02',
    name: 'PCMC Core',
    shortName: 'PCMC Core',
    areaType: 'Dense urban',
    lat: 18.6298,
    lng: 73.7997,
    radiusMeters: 4600,
    areaKm2: 118,
    populationM: 1.72,
    evs: { 'E-2W': 8960, 'E-3W': 3310, 'E-4W': 1760, 'E-Bus': 290 },
    dailyDemandKwh: { 'E-2W': 4880, 'E-3W': 6340, 'E-4W': 4390, 'E-Bus': 2490 },
    stations: 41,
    connectors: { slow: 74, fast: 34, ultra: 10 },
    gaiComponents: { energyDeficit: 44, evChargerRatio: 46, roadTraffic: 58, gridConstraint: 34 },
    summary:
      'Rapid industrial-residential growth across Pimpri, Chinchwad & Nigdi; rising E-3W freight and depot needs require mid-power shared hubs.',
    corridors: ['Old Mumbai–Pune Hwy', 'Spine Road', 'Bhosari MIDC Link'],
  },
  {
    id: 'hinjawadi',
    code: 'Z03',
    name: 'Hinjawadi IT Park',
    shortName: 'Hinjawadi',
    areaType: 'Commuter hub',
    lat: 18.5913,
    lng: 73.7389,
    radiusMeters: 3800,
    areaKm2: 72,
    populationM: 0.42,
    evs: { 'E-2W': 5620, 'E-3W': 1420, 'E-4W': 2750, 'E-Bus': 80 },
    dailyDemandKwh: { 'E-2W': 3120, 'E-3W': 3280, 'E-4W': 8480, 'E-Bus': 920 },
    stations: 18,
    connectors: { slow: 22, fast: 24, ultra: 8 },
    gaiComponents: { energyDeficit: 78, evChargerRatio: 74, roadTraffic: 82, gridConstraint: 52 },
    summary:
      'Major IT hub with concentrated commute-time E-4W & cab demand across Phases 1–3 and high peak queue pressure near Wakad flyover.',
    corridors: ['NH-48 Wakad Bypass', 'Phase 1–3 Spine', 'Maan–Sus Road'],
  },
  {
    id: 'baramati',
    code: 'Z04',
    name: 'Baramati Agro-Industrial',
    shortName: 'Baramati',
    areaType: 'Rural / industrial edge',
    lat: 18.1518,
    lng: 74.5768,
    radiusMeters: 5200,
    areaKm2: 192,
    populationM: 0.31,
    evs: { 'E-2W': 1840, 'E-3W': 960, 'E-4W': 320, 'E-Bus': 20 },
    dailyDemandKwh: { 'E-2W': 910, 'E-3W': 1880, 'E-4W': 780, 'E-Bus': 180 },
    stations: 5,
    connectors: { slow: 8, fast: 4, ultra: 0 },
    gaiComponents: { energyDeficit: 88, evChargerRatio: 84, roadTraffic: 71, gridConstraint: 82 },
    summary:
      'Severe public charging shortage across MH-42 eastern belt; feeder headroom upgrades and agro-logistics 3W/4W hubs needed.',
    corridors: ['Baramati–Indapur Rd', 'MIDC Ring', 'Patas Link'],
  },
  {
    id: 'chakan-midc',
    code: 'Z05',
    name: 'Chakan MIDC',
    shortName: 'Chakan MIDC',
    areaType: 'Industrial belt',
    lat: 18.7606,
    lng: 73.8636,
    radiusMeters: 4400,
    areaKm2: 112,
    populationM: 0.36,
    evs: { 'E-2W': 3210, 'E-3W': 1940, 'E-4W': 680, 'E-Bus': 40 },
    dailyDemandKwh: { 'E-2W': 1760, 'E-3W': 4120, 'E-4W': 1720, 'E-Bus': 380 },
    stations: 9,
    connectors: { slow: 12, fast: 8, ultra: 2 },
    gaiComponents: { energyDeficit: 82, evChargerRatio: 79, roadTraffic: 76, gridConstraint: 64 },
    summary:
      'Automotive & logistics manufacturing belt with heavy shift-worker 2W and goods-carrier 3W demand along NH-60.',
    corridors: ['NH-60 Nashik Hwy', 'Talegaon–Chakan Rd', 'MIDC Phase II'],
  },
  {
    id: 'pune-east',
    code: 'Z06',
    name: 'Pune East (Hadapsar–Kharadi)',
    shortName: 'Pune East',
    areaType: 'Growth suburb',
    lat: 18.5326,
    lng: 73.9372,
    radiusMeters: 4400,
    areaKm2: 96,
    populationM: 0.94,
    evs: { 'E-2W': 5240, 'E-3W': 1680, 'E-4W': 1140, 'E-Bus': 90 },
    dailyDemandKwh: { 'E-2W': 2940, 'E-3W': 3520, 'E-4W': 3120, 'E-Bus': 820 },
    stations: 28,
    connectors: { slow: 46, fast: 28, ultra: 8 },
    gaiComponents: { energyDeficit: 56, evChargerRatio: 52, roadTraffic: 70, gridConstraint: 42 },
    summary:
      'Fast-expanding IT and residential corridor (EON IT Park, Magarpatta, Wagholi) with strong growth along Pune–Solapur & Nagar roads.',
    corridors: ['Pune–Nagar Rd', 'Pune–Solapur NH-65', 'Kharadi Bypass'],
  },
  {
    id: 'shirur-ranjangaon',
    code: 'Z07',
    name: 'Shirur–Ranjangaon MIDC',
    shortName: 'Shirur',
    areaType: 'Industrial belt',
    lat: 18.7812,
    lng: 74.2654,
    radiusMeters: 4800,
    areaKm2: 138,
    populationM: 0.24,
    evs: { 'E-2W': 1790, 'E-3W': 910, 'E-4W': 310, 'E-Bus': 15 },
    dailyDemandKwh: { 'E-2W': 890, 'E-3W': 1760, 'E-4W': 790, 'E-Bus': 140 },
    stations: 4,
    connectors: { slow: 6, fast: 4, ultra: 0 },
    gaiComponents: { energyDeficit: 90, evChargerRatio: 86, roadTraffic: 80, gridConstraint: 78 },
    summary:
      'Major industrial corridor on Pune–Ahmednagar Highway with minimal public charging infrastructure relative to logistics throughput.',
    corridors: ['SH-27 Ahmednagar Hwy', 'Ranjangaon MIDC Gate'],
  },
  {
    id: 'talegaon-urse',
    code: 'Z08',
    name: 'Talegaon & Urse',
    shortName: 'Talegaon',
    areaType: 'Expressway gateway',
    lat: 18.7351,
    lng: 73.6758,
    radiusMeters: 3900,
    areaKm2: 88,
    populationM: 0.28,
    evs: { 'E-2W': 1680, 'E-3W': 580, 'E-4W': 440, 'E-Bus': 15 },
    dailyDemandKwh: { 'E-2W': 840, 'E-3W': 1020, 'E-4W': 1480, 'E-Bus': 150 },
    stations: 14,
    connectors: { slow: 18, fast: 16, ultra: 8 },
    gaiComponents: { energyDeficit: 58, evChargerRatio: 54, roadTraffic: 84, gridConstraint: 46 },
    summary:
      'Critical expressway toll & industrial logistics gateway linking Pune metro to Mumbai–Pune Expressway and Chakan belt.',
    corridors: ['Mumbai–Pune Expy', 'Urse Toll Plaza', 'Talegaon MIDC'],
  },
  {
    id: 'purandar-saswad',
    code: 'Z09',
    name: 'Purandar–Saswad',
    shortName: 'Purandar',
    areaType: 'Peri-urban',
    lat: 18.3435,
    lng: 74.0315,
    radiusMeters: 4600,
    areaKm2: 156,
    populationM: 0.19,
    evs: { 'E-2W': 890, 'E-3W': 390, 'E-4W': 105, 'E-Bus': 5 },
    dailyDemandKwh: { 'E-2W': 540, 'E-3W': 860, 'E-4W': 420, 'E-Bus': 80 },
    stations: 2,
    connectors: { slow: 4, fast: 2, ultra: 0 },
    gaiComponents: { energyDeficit: 92, evChargerRatio: 88, roadTraffic: 78, gridConstraint: 86 },
    summary:
      'Highest GAI score in the pilot: virtually no fast charging and significant feeder constraints despite growing peri-urban spillover.',
    corridors: ['Saswad–Jejuri Rd', 'Dive Ghat Corridor'],
  },
  {
    id: 'lonavala-khandala',
    code: 'Z10',
    name: 'Lonavala–Khandala',
    shortName: 'Lonavala',
    areaType: 'Highway / tourism',
    lat: 18.7557,
    lng: 73.4091,
    radiusMeters: 3700,
    areaKm2: 84,
    populationM: 0.16,
    evs: { 'E-2W': 680, 'E-3W': 210, 'E-4W': 715, 'E-Bus': 5 },
    dailyDemandKwh: { 'E-2W': 360, 'E-3W': 390, 'E-4W': 2940, 'E-Bus': 90 },
    stations: 22,
    connectors: { slow: 26, fast: 24, ultra: 18 },
    gaiComponents: { energyDeficit: 36, evChargerRatio: 32, roadTraffic: 74, gridConstraint: 30 },
    summary:
      'High weekend & intercity E-4W transit load along the Ghat section; well-supported by highway DC stations though peak holiday queues occur.',
    corridors: ['Mumbai–Pune Expy Ghat', 'Old NH-48 Lonavala'],
  },
];

export const CHARGING_STATIONS: ChargingStation[] = [
  {
    id: 'STN-001',
    name: 'Tata Power — Hinjawadi Phase 1',
    zoneId: 'hinjawadi',
    zoneName: 'Hinjawadi IT Park',
    lat: 18.5919,
    lng: 73.7392,
    chargerType: 'Fast (DC)',
    powerKw: 60,
    connectors: 4,
    status: 'Operational',
    operator: 'Tata Power EZ Charge',
    source: 'BEE EV Yatra + OSM',
    verifiedDate: '2026-10-18',
    mergedSourcesCount: 3,
    clusterEpsM: 42,
    utmCoord: '366850E 2056120N',
  },
  {
    id: 'STN-002',
    name: 'Statiq — Xion Mall Wakad',
    zoneId: 'hinjawadi',
    zoneName: 'Hinjawadi IT Park',
    lat: 18.5974,
    lng: 73.7581,
    chargerType: 'Ultra (DC)',
    powerKw: 120,
    connectors: 6,
    status: 'Operational',
    operator: 'Statiq',
    source: 'OCPI Operator Feed',
    verifiedDate: '2026-11-02',
    mergedSourcesCount: 2,
    clusterEpsM: 28,
    utmCoord: '368845E 2056710N',
  },
  {
    id: 'STN-003',
    name: 'MSEDCL Sub-Centre — Shivajinagar',
    zoneId: 'pmc-core',
    zoneName: 'PMC Core',
    lat: 18.5308,
    lng: 73.8475,
    chargerType: 'Fast (DC)',
    powerKw: 50,
    connectors: 4,
    status: 'Operational',
    operator: 'MSEDCL / Mahavitaran',
    source: 'MSEDCL + BEE EV Yatra',
    verifiedDate: '2026-10-25',
    mergedSourcesCount: 2,
    clusterEpsM: 19,
    utmCoord: '378250E 2049290N',
  },
  {
    id: 'STN-004',
    name: 'Tata Power — Pavillion Mall SB Road',
    zoneId: 'pmc-core',
    zoneName: 'PMC Core',
    lat: 18.5343,
    lng: 73.8297,
    chargerType: 'Fast (DC)',
    powerKw: 60,
    connectors: 4,
    status: 'Operational',
    operator: 'Tata Power EZ Charge',
    source: 'BEE EV Yatra',
    verifiedDate: '2026-10-12',
    mergedSourcesCount: 3,
    clusterEpsM: 31,
    utmCoord: '376370E 2049685N',
  },
  {
    id: 'STN-005',
    name: 'Ather Grid — Kothrud Paud Rd',
    zoneId: 'pmc-core',
    zoneName: 'PMC Core',
    lat: 18.5074,
    lng: 73.8077,
    chargerType: 'Slow (AC)',
    powerKw: 7.4,
    connectors: 6,
    status: 'Operational',
    operator: 'Ather Energy',
    source: 'Operator Feed + OSM',
    verifiedDate: '2026-11-04',
    mergedSourcesCount: 2,
    clusterEpsM: 15,
    utmCoord: '374030E 2046720N',
  },
  {
    id: 'STN-006',
    name: 'Tata Power — Elpro City Square PCMC',
    zoneId: 'pcmc-core',
    zoneName: 'PCMC Core',
    lat: 18.6305,
    lng: 73.7882,
    chargerType: 'Fast (DC)',
    powerKw: 60,
    connectors: 4,
    status: 'Operational',
    operator: 'Tata Power EZ Charge',
    source: 'BEE EV Yatra + OSM',
    verifiedDate: '2026-10-29',
    mergedSourcesCount: 2,
    clusterEpsM: 25,
    utmCoord: '372055E 2060355N',
  },
  {
    id: 'STN-007',
    name: 'PMPML Nigdi Depot Charger Bay',
    zoneId: 'pcmc-core',
    zoneName: 'PCMC Core',
    lat: 18.6512,
    lng: 73.7679,
    chargerType: 'Ultra (DC)',
    powerKw: 180,
    connectors: 8,
    status: 'Partially Operational',
    operator: 'PMPML / Olectra',
    source: 'PMPML Depot List',
    verifiedDate: '2026-09-30',
    mergedSourcesCount: 1,
    clusterEpsM: 0,
    utmCoord: '369925E 2062660N',
  },
  {
    id: 'STN-008',
    name: 'Zeon Charging — EON IT Park Kharadi',
    zoneId: 'pune-east',
    zoneName: 'Pune East (Hadapsar–Kharadi)',
    lat: 18.5515,
    lng: 73.9522,
    chargerType: 'Ultra (DC)',
    powerKw: 120,
    connectors: 6,
    status: 'Operational',
    operator: 'Zeon Charging',
    source: 'OCPI Operator Feed',
    verifiedDate: '2026-11-01',
    mergedSourcesCount: 3,
    clusterEpsM: 34,
    utmCoord: '389330E 2051520N',
  },
  {
    id: 'STN-009',
    name: 'Tata Power — Seasons Mall Magarpatta',
    zoneId: 'pune-east',
    zoneName: 'Pune East (Hadapsar–Kharadi)',
    lat: 18.5196,
    lng: 73.9312,
    chargerType: 'Fast (DC)',
    powerKw: 50,
    connectors: 4,
    status: 'Operational',
    operator: 'Tata Power EZ Charge',
    source: 'BEE EV Yatra',
    verifiedDate: '2026-10-19',
    mergedSourcesCount: 2,
    clusterEpsM: 22,
    utmCoord: '387095E 2048000N',
  },
  {
    id: 'STN-010',
    name: 'IOCL e-Charge — Chakan NH-60',
    zoneId: 'chakan-midc',
    zoneName: 'Chakan MIDC',
    lat: 18.7582,
    lng: 73.8548,
    chargerType: 'Fast (DC)',
    powerKw: 30,
    connectors: 2,
    status: 'Under Maintenance',
    operator: 'IOCL',
    source: 'OMC Registry + OSM',
    verifiedDate: '2026-10-08',
    mergedSourcesCount: 2,
    clusterEpsM: 18,
    utmCoord: '379160E 2074450N',
  },
  {
    id: 'STN-011',
    name: 'BPCL — Ranjangaon MIDC Fuel Hub',
    zoneId: 'shirur-ranjangaon',
    zoneName: 'Shirur–Ranjangaon MIDC',
    lat: 18.7746,
    lng: 74.2528,
    chargerType: 'Fast (DC)',
    powerKw: 30,
    connectors: 2,
    status: 'Partially Operational',
    operator: 'BPCL eDrive',
    source: 'OMC Registry',
    verifiedDate: '2026-10-14',
    mergedSourcesCount: 1,
    clusterEpsM: 0,
    utmCoord: '421150E 2076110N',
  },
  {
    id: 'STN-012',
    name: 'MSRDC Expressway Plaza — Urse',
    zoneId: 'talegaon-urse',
    zoneName: 'Talegaon & Urse',
    lat: 18.7248,
    lng: 73.6584,
    chargerType: 'Ultra (DC)',
    powerKw: 120,
    connectors: 6,
    status: 'Operational',
    operator: 'Tata Power / MSRDC',
    source: 'MSRDC + BEE EV Yatra',
    verifiedDate: '2026-11-05',
    mergedSourcesCount: 3,
    clusterEpsM: 44,
    utmCoord: '358420E 2070910N',
  },
  {
    id: 'STN-013',
    name: 'Tata Power — Khalapur / Lonavala Food Mall',
    zoneId: 'lonavala-khandala',
    zoneName: 'Lonavala–Khandala',
    lat: 18.7579,
    lng: 73.3948,
    chargerType: 'Ultra (DC)',
    powerKw: 150,
    connectors: 8,
    status: 'Operational',
    operator: 'Tata Power EZ Charge',
    source: 'MSRDC + OCPI Feed',
    verifiedDate: '2026-11-06',
    mergedSourcesCount: 3,
    clusterEpsM: 39,
    utmCoord: '330640E 2074740N',
  },
  {
    id: 'STN-014',
    name: 'MSEDCL — Baramati MIDC Feeder',
    zoneId: 'baramati',
    zoneName: 'Baramati Agro-Industrial',
    lat: 18.1742,
    lng: 74.5911,
    chargerType: 'Slow (AC)',
    powerKw: 11,
    connectors: 2,
    status: 'Operational',
    operator: 'MSEDCL',
    source: 'MSEDCL Sub-Centre',
    verifiedDate: '2026-09-21',
    mergedSourcesCount: 1,
    clusterEpsM: 0,
    utmCoord: '456720E 2009650N',
  },
  {
    id: 'STN-015',
    name: 'HPCL — Saswad Market Junction',
    zoneId: 'purandar-saswad',
    zoneName: 'Purandar–Saswad',
    lat: 18.3468,
    lng: 74.0342,
    chargerType: 'Slow (AC)',
    powerKw: 7.4,
    connectors: 2,
    status: 'Planned',
    operator: 'HPCL e-Charge',
    source: 'OMC Registry',
    verifiedDate: '2026-10-27',
    mergedSourcesCount: 1,
    clusterEpsM: 0,
    utmCoord: '397920E 2028850N',
  },
  {
    id: 'STN-016',
    name: 'Tata Power — Phoenix Marketcity Viman Nagar',
    zoneId: 'pune-east',
    zoneName: 'Pune East (Hadapsar–Kharadi)',
    lat: 18.5621,
    lng: 73.9167,
    chargerType: 'Fast (DC)',
    powerKw: 60,
    connectors: 4,
    status: 'Operational',
    operator: 'Tata Power EZ Charge',
    source: 'BEE EV Yatra + OSM',
    verifiedDate: '2026-11-03',
    mergedSourcesCount: 3,
    clusterEpsM: 27,
    utmCoord: '385590E 2052710N',
  },
];

export const SITE_RECOMMENDATIONS: SiteRecommendation[] = [
  {
    id: 'REC-001',
    title: 'Hinjawadi Phase 2 Junction',
    zoneId: 'hinjawadi',
    zoneName: 'Hinjawadi IT Park',
    lat: 18.5902,
    lng: 73.7198,
    priority: 'High',
    estDemandKwh: 4200,
    suggestedCharger: 'Ultra (DC)',
    connectors: 8,
    nearbyStations: 2,
    estCostLakh: 85,
    vehicleFocus: ['E-4W', 'E-2W'],
    siteType: 'Park & Ride / IT Campus Edge',
    catchmentMins: 10,
    reason:
      'Acute evening peak deficit for corporate shuttle cabs and commuter E-4W fleets; covers 38% of Phase 2–3 unmet demand within 10-min OSRM travel time.',
  },
  {
    id: 'REC-002',
    title: 'Chakan MIDC Gate 6 Hub',
    zoneId: 'chakan-midc',
    zoneName: 'Chakan MIDC',
    lat: 18.7591,
    lng: 73.8351,
    priority: 'High',
    estDemandKwh: 3100,
    suggestedCharger: 'Fast (DC)',
    connectors: 6,
    nearbyStations: 1,
    estCostLakh: 54,
    vehicleFocus: ['E-3W', 'E-2W'],
    siteType: 'Industrial Fuel Outlet + Bay',
    catchmentMins: 15,
    reason:
      'High density of industrial E-3W goods carriers and 2W factory shift workers with existing NH-60 charger frequently under maintenance.',
  },
  {
    id: 'REC-003',
    title: 'Baramati–Solapur Highway Stretch',
    zoneId: 'baramati',
    zoneName: 'Baramati Agro-Industrial',
    lat: 18.1652,
    lng: 74.5582,
    priority: 'High',
    estDemandKwh: 2650,
    suggestedCharger: 'Fast (DC)',
    connectors: 4,
    nearbyStations: 1,
    estCostLakh: 48,
    vehicleFocus: ['E-3W', 'E-4W'],
    siteType: 'MSEDCL Sub-Centre Co-Location',
    catchmentMins: 20,
    reason:
      'Bridges critical 65 km charging blind spot in eastern Pune District; co-locating at MSEDCL 33/11 kV sub-centre reduces grid connection cost.',
  },
  {
    id: 'REC-004',
    title: 'Ranjangaon MIDC Entry Plaza',
    zoneId: 'shirur-ranjangaon',
    zoneName: 'Shirur–Ranjangaon MIDC',
    lat: 18.7798,
    lng: 74.2412,
    priority: 'High',
    estDemandKwh: 2480,
    suggestedCharger: 'Fast (DC)',
    connectors: 6,
    nearbyStations: 1,
    estCostLakh: 52,
    vehicleFocus: ['E-3W', 'E-4W'],
    siteType: 'SH-27 Highway Plaza',
    catchmentMins: 20,
    reason:
      'GAI 85/100 zone; industrial corridor traffic on Ahmednagar Road has only one partially operational 30 kW unit within 20 minutes.',
  },
  {
    id: 'REC-005',
    title: 'Saswad MSRTC / Market Bay',
    zoneId: 'purandar-saswad',
    zoneName: 'Purandar–Saswad',
    lat: 18.3422,
    lng: 74.0278,
    priority: 'High',
    estDemandKwh: 1640,
    suggestedCharger: 'Fast (DC)',
    connectors: 4,
    nearbyStations: 0,
    estCostLakh: 38,
    vehicleFocus: ['E-2W', 'E-3W', 'E-4W'],
    siteType: 'Transit Stand & Market Hub',
    catchmentMins: 15,
    reason:
      'Highest GAI zone (88/100) with zero active fast chargers; captures Dive Ghat commuter overflow and rural-urban market autos.',
  },
  {
    id: 'REC-006',
    title: 'Wagholi Kesnand Phata',
    zoneId: 'pune-east',
    zoneName: 'Pune East (Hadapsar–Kharadi)',
    lat: 18.5792,
    lng: 73.9788,
    priority: 'Moderate',
    estDemandKwh: 2950,
    suggestedCharger: 'Fast (DC)',
    connectors: 6,
    nearbyStations: 2,
    estCostLakh: 49,
    vehicleFocus: ['E-2W', 'E-4W'],
    siteType: 'Growth Suburb Fuel Outlet',
    catchmentMins: 10,
    reason:
      'Rapid residential tower growth beyond Kharadi creates unmet evening E-2W & E-4W demand before Ahmednagar highway exit.',
  },
  {
    id: 'REC-007',
    title: 'Bhosari MIDC Sector 7',
    zoneId: 'pcmc-core',
    zoneName: 'PCMC Core',
    lat: 18.6472,
    lng: 73.8384,
    priority: 'Moderate',
    estDemandKwh: 2210,
    suggestedCharger: 'Fast (DC)',
    connectors: 4,
    nearbyStations: 3,
    estCostLakh: 42,
    vehicleFocus: ['E-3W', 'E-2W'],
    siteType: 'Industrial Cluster Pocket',
    catchmentMins: 10,
    reason:
      'Dense MSME freight auto activity requires 15–30 kW shared fast hubs to cut mid-shift downtime.',
  },
  {
    id: 'REC-008',
    title: 'Urse Toll Approach North',
    zoneId: 'talegaon-urse',
    zoneName: 'Talegaon & Urse',
    lat: 18.7389,
    lng: 73.6682,
    priority: 'Moderate',
    estDemandKwh: 2140,
    suggestedCharger: 'Ultra (DC)',
    connectors: 4,
    nearbyStations: 2,
    estCostLakh: 62,
    vehicleFocus: ['E-4W', 'E-Bus'],
    siteType: 'Expressway Toll Buffer',
    catchmentMins: 20,
    reason:
      'Relieves weekend expressway queues and supports intercity electric buses ascending towards Lonavala Ghat.',
  },
  {
    id: 'REC-009',
    title: 'Katraj PMPML Terminal Micro-Hub',
    zoneId: 'pmc-core',
    zoneName: 'PMC Core',
    lat: 18.4575,
    lng: 73.8675,
    priority: 'Moderate',
    estDemandKwh: 1890,
    suggestedCharger: 'Slow (AC)',
    connectors: 10,
    nearbyStations: 4,
    estCostLakh: 26,
    vehicleFocus: ['E-2W', 'E-3W'],
    siteType: 'PMPML Transit Edge / Kerbside',
    catchmentMins: 10,
    reason:
      'Affordable 3.3–7.4 kW AC bays for dense southern apartment clusters lacking dedicated basement EV wiring.',
  },
  {
    id: 'REC-010',
    title: 'Lonavala Old NH-48 Market Lot',
    zoneId: 'lonavala-khandala',
    zoneName: 'Lonavala–Khandala',
    lat: 18.7512,
    lng: 73.4065,
    priority: 'Low',
    estDemandKwh: 1320,
    suggestedCharger: 'Slow (AC)',
    connectors: 8,
    nearbyStations: 5,
    estCostLakh: 31,
    vehicleFocus: ['E-2W', 'E-4W'],
    siteType: 'Municipal Tourist Parking',
    catchmentMins: 10,
    reason:
      'Provides destination AC top-up for weekend visitors parked for 3–5 hours, reducing pressure on expressway ultra-fast bays.',
  },
];

export const ROAD_CORRIDORS: CorridorPath[] = [
  {
    id: 'cor-expy',
    name: 'Mumbai–Pune Expressway (94.5 km)',
    type: 'Expressway',
    points: [
      [18.758, 73.385],
      [18.742, 73.515],
      [18.725, 73.658],
      [18.672, 73.732],
      [18.602, 73.745],
    ],
  },
  {
    id: 'cor-nh48',
    name: 'NH-48 Western Bypass',
    type: 'Highway',
    points: [
      [18.655, 73.745],
      [18.591, 73.739],
      [18.515, 73.778],
      [18.457, 73.858],
    ],
  },
  {
    id: 'cor-nh60',
    name: 'NH-60 Pune–Nashik (Chakan Belt)',
    type: 'Industrial',
    points: [
      [18.531, 73.848],
      [18.635, 73.835],
      [18.761, 73.863],
    ],
  },
  {
    id: 'cor-sh27',
    name: 'Pune–Ahmednagar Hwy (Kharadi–Shirur)',
    type: 'Industrial',
    points: [
      [18.552, 73.937],
      [18.582, 73.982],
      [18.675, 74.115],
      [18.781, 74.265],
    ],
  },
  {
    id: 'cor-solapur',
    name: 'NH-65 Pune–Solapur / Baramati Link',
    type: 'Highway',
    points: [
      [18.519, 73.931],
      [18.488, 74.112],
      [18.395, 74.342],
      [18.152, 74.577],
    ],
  },
  {
    id: 'cor-saswad',
    name: 'Dive Ghat–Saswad Corridor',
    type: 'Highway',
    points: [
      [18.496, 73.938],
      [18.415, 73.982],
      [18.344, 74.032],
    ],
  },
];

export const MONTHLY_TREND = [
  { month: 'Jan', evs: 46200, demandKwh: 56400 },
  { month: 'Feb', evs: 48400, demandKwh: 59100 },
  { month: 'Mar', evs: 50900, demandKwh: 62500 },
  { month: 'Apr', evs: 53100, demandKwh: 65800 },
  { month: 'May', evs: 55600, demandKwh: 69100 },
  { month: 'Jun', evs: 57900, demandKwh: 72400 },
  { month: 'Jul', evs: 60200, demandKwh: 75200 },
  { month: 'Aug', evs: 62500, demandKwh: 78600 },
  { month: 'Sep', evs: 64900, demandKwh: 81900 },
  { month: 'Oct', evs: 67510, demandKwh: 85400 },
];

export const STAGE1_ASSUMPTIONS = [
  {
    segment: 'E-2W' as const,
    label: '2-Wheelers (Scooters & Delivery)',
    kmPerDay: 30,
    kwhPerKm: 0.033,
    publicSharePct: 15,
    estKwhPerVehDay: 0.149,
    infraNeed: 'Neighbourhood AC points (~3.3–7.4 kW)',
  },
  {
    segment: 'E-3W' as const,
    label: '3-Wheelers (Passenger & Cargo Autos)',
    kmPerDay: 90,
    kwhPerKm: 0.061,
    publicSharePct: 50,
    estKwhPerVehDay: 2.75,
    infraNeed: 'Shared fast hubs (15–30 kW) near markets & MIDCs',
  },
  {
    segment: 'E-4W' as const,
    label: '4-Wheelers (Cars, Cabs & SUVs)',
    kmPerDay: 40,
    kwhPerKm: 0.123,
    publicSharePct: 35,
    estKwhPerVehDay: 1.72,
    infraNeed: 'DC fast charging (60–120 kW) at IT parks & corridors',
  },
  {
    segment: 'E-Bus' as const,
    label: 'E-Buses (PMPML Transit Fleet)',
    kmPerDay: 180,
    kwhPerKm: 1.15,
    publicSharePct: 100,
    estKwhPerVehDay: 207,
    infraNeed: 'Dedicated depot charging (180+ kW) & terminal top-ups',
  },
];

export const PDF_EVIDENCE_HIGHLIGHTS = [
  {
    value: '37,808',
    label: 'Pune RTO EVs (FY 2025–26)',
    sub: 'Up ~3.0x from 12,737 in FY 2024–25 [8]',
  },
  {
    value: '17.4%',
    label: 'Festive EV Share',
    sub: '2,420 of 13,889 regs (Oct–Nov 2026) [9]',
  },
  {
    value: '4,166',
    label: 'Maharashtra Public Stations',
    sub: '2,961 Slow + 1,205 Fast (Dec 2025) [7]',
  },
  {
    value: '5 + 8',
    label: 'Mumbai–Pune Expy Chargers',
    sub: 'Operating + planned on 94.5 km corridor [15]',
  },
];

export const DATA_SOURCES_PIPELINE = [
  {
    source: 'VAHAN 4 (MoRTH)',
    contributes: 'EV registrations by RTO & vehicle class (MH-12, MH-61, MH-14, MH-42)',
    status: 'Conditional',
    nextStep: 'Use permitted aggregate exports; track MH-12 to MH-61 transition.',
  },
  {
    source: 'BEE EV Yatra',
    contributes: 'Public charger directory & rated kW metadata',
    status: 'Conditional',
    nextStep: 'Confirm bulk-use terms & deduplicate via 50m DBSCAN (UTM 43N).',
  },
  {
    source: 'OpenStreetMap (Overpass)',
    contributes: 'Roads, fuel outlets, toll plazas & community charging tags',
    status: 'Open (ODbL)',
    nextStep: 'Provide attribution & follow share-alike obligations.',
  },
  {
    source: 'OGD Platform India',
    contributes: 'Supplementary public socio-economic & ward datasets',
    status: 'Open',
    nextStep: 'Verify dataset-level licence terms per extract.',
  },
  {
    source: 'Operator Feeds (OCPI)',
    contributes: 'Live connector availability, power & session utilisation',
    status: 'Restricted',
    nextStep: 'Use under signed operator data-sharing / OCPI feed.',
  },
  {
    source: 'MSEDCL / DISCOM',
    contributes: 'Substation 33/11 kV & feeder headroom constraints',
    status: 'Restricted',
    nextStep: 'Formal MoU for Pune Circle sub-centre capacity.',
  },
  {
    source: 'PMPML Fleet & Depots',
    contributes: 'Depot locations, e-bus fleet (~490–620) & kWh/km logs',
    status: 'To Verify',
    nextStep: 'Reconcile fleet count before locking depot model inputs.',
  },
];

export interface DatasetMetadata {
  pilotVersion: string;
  lastUpdated: string;
  lastUpdatedIso: string;
  dedupMethod: string;
  crs: string;
  sources: { name: string; scope: string; access: string }[];
  methodologyNote: string;
}

export const DATASET_METADATA: DatasetMetadata = {
  pilotVersion: 'Pune Pilot v1.0',
  lastUpdated: 'Nov 6, 2026',
  lastUpdatedIso: '2026-11-06',
  dedupMethod: '50m DBSCAN (EPSG:32643 / UTM 43N)',
  crs: 'EPSG:4326 (WGS84)',
  sources: [
    { name: 'VAHAN 4 (MoRTH)', scope: 'EV registrations (MH-12, MH-61, MH-14, MH-42)', access: 'Aggregate' },
    { name: 'BEE EV Yatra & OMC', scope: 'Public charger directory & rated kW', access: 'Directory' },
    { name: 'OpenStreetMap (Overpass)', scope: 'Corridors, fuel outlets & toll plazas', access: 'Open (ODbL)' },
    { name: 'OCPI Operator Feeds', scope: 'Tata Power, Statiq, Zeon, Ather connector status', access: 'Partner' },
    { name: 'MSEDCL & PMPML', scope: '33/11 kV feeder constraints & bus depot baselines', access: 'Utility' },
    { name: 'MSRDC Corridor Audit', scope: 'Mumbai–Pune Expressway charger counts', access: 'Public Report' },
  ],
  methodologyNote:
    'Combines sourced Maharashtra/Pune figures with illustrative pilot zone allocations pending live VAHAN & MSEDCL API sync.',
};

export function computeGaiScore(
  zone: ZoneData,
  weights: { deficit: number; ratio: number; traffic: number; grid: number },
  includeGrid = true
): number {
  const rawW = includeGrid
    ? weights
    : { deficit: weights.deficit, ratio: weights.ratio, traffic: weights.traffic, grid: 0 };
  const sum = rawW.deficit + rawW.ratio + rawW.traffic + rawW.grid || 1;
  const score =
    (rawW.deficit / sum) * zone.gaiComponents.energyDeficit +
    (rawW.ratio / sum) * zone.gaiComponents.evChargerRatio +
    (rawW.traffic / sum) * zone.gaiComponents.roadTraffic +
    (rawW.grid / sum) * zone.gaiComponents.gridConstraint;
  return Math.round(score);
}

export function getZoneTotalEvs(zone: ZoneData, vehicle: VehicleCategory): number {
  if (vehicle === 'All') {
    return zone.evs['E-2W'] + zone.evs['E-3W'] + zone.evs['E-4W'] + zone.evs['E-Bus'];
  }
  return zone.evs[vehicle];
}

export function getZoneDailyDemand(zone: ZoneData, vehicle: VehicleCategory): number {
  if (vehicle === 'All') {
    return (
      zone.dailyDemandKwh['E-2W'] +
      zone.dailyDemandKwh['E-3W'] +
      zone.dailyDemandKwh['E-4W'] +
      zone.dailyDemandKwh['E-Bus']
    );
  }
  return zone.dailyDemandKwh[vehicle];
}

export function getGapTier(gai: number): { label: 'High Gap' | 'Moderate Gap' | 'Low Gap'; color: string; badgeClass: string } {
  if (gai >= 70) {
    return {
      label: 'High Gap',
      color: '#e11d48',
      badgeClass: 'bg-rose-50 text-rose-700 border border-rose-200',
    };
  }
  if (gai >= 50) {
    return {
      label: 'Moderate Gap',
      color: '#d97706',
      badgeClass: 'bg-amber-50 text-amber-800 border border-amber-200',
    };
  }
  return {
    label: 'Low Gap',
    color: '#059669',
    badgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
  };
}
