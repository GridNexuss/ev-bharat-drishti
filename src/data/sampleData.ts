// Illustrative sample data for EV-Bharat Drishti — Pune District pilot.
// All values are clearly illustrative and not verified real-world measurements.

export type VehicleCategory = 'E-2W' | 'E-3W' | 'E-4W' | 'E-Bus';

export type Zone = {
  id: string;
  name: string;
  shortName: string;
  center: [number, number];
  area: number; // km²
  population: number;
  evRegistrations: number;
  registrationsByCategory: Record<VehicleCategory, number>;
  dailyDemandKWh: number;
  publicStations: number;
  totalConnectors: number;
  chargersByType: { slow: number; fast: number; ultra: number };
  gai: number;
  gaiComponents: {
    energyDeficit: number; // 35%
    evToCharger: number; // 25%
    roadTraffic: number; // 25%
    gridConstraint: number; // 15%
  };
  industrial: boolean;
  hasHighway: boolean;
  description: string;
};

export const GAI_WEIGHTS = {
  energyDeficit: 35,
  evToCharger: 25,
  roadTraffic: 25,
  gridConstraint: 15,
};

export const zones: Zone[] = [
  {
    id: 'pmc-core',
    name: 'PMC Core',
    shortName: 'PMC Core',
    center: [18.5196, 73.8553],
    area: 244,
    population: 3125000,
    evRegistrations: 18420,
    registrationsByCategory: { 'E-2W': 11200, 'E-3W': 4100, 'E-4W': 2820, 'E-Bus': 300 },
    dailyDemandKWh: 24600,
    publicStations: 64,
    totalConnectors: 188,
    chargersByType: { slow: 98, fast: 72, ultra: 18 },
    gai: 42,
    gaiComponents: { energyDeficit: 38, evToCharger: 46, roadTraffic: 48, gridConstraint: 30 },
    industrial: false,
    hasHighway: true,
    description: 'Dense urban core of Pune Municipal Corporation with mixed commercial and residential demand.',
  },
  {
    id: 'pcmc-core',
    name: 'PCMC Core',
    shortName: 'PCMC Core',
    center: [18.6297, 73.7997],
    area: 186,
    population: 1729000,
    evRegistrations: 12680,
    registrationsByCategory: { 'E-2W': 7400, 'E-3W': 3200, 'E-4W': 1950, 'E-Bus': 130 },
    dailyDemandKWh: 17400,
    publicStations: 41,
    totalConnectors: 121,
    chargersByType: { slow: 62, fast: 46, ultra: 13 },
    gai: 51,
    gaiComponents: { energyDeficit: 54, evToCharger: 50, roadTraffic: 47, gridConstraint: 52 },
    industrial: false,
    hasHighway: true,
    description: 'Pimpri-Chinchwad urban core — high commuting density and growing EV adoption.',
  },
  {
    id: 'hinjawadi',
    name: 'Hinjawadi IT Park',
    shortName: 'Hinjawadi',
    center: [18.5912, 73.7389],
    area: 72,
    population: 420000,
    evRegistrations: 9870,
    registrationsByCategory: { 'E-2W': 6100, 'E-3W': 1500, 'E-4W': 2200, 'E-Bus': 70 },
    dailyDemandKWh: 15800,
    publicStations: 18,
    totalConnectors: 54,
    chargersByType: { slow: 22, fast: 24, ultra: 8 },
    gai: 74,
    gaiComponents: { energyDeficit: 82, evToCharger: 78, roadTraffic: 66, gridConstraint: 58 },
    industrial: false,
    hasHighway: true,
    description: 'Major IT hub with concentrated commute-time demand and limited overnight charging.',
  },
  {
    id: 'baramati',
    name: 'Baramati Agro-Industrial',
    shortName: 'Baramati',
    center: [18.2096, 74.6056],
    area: 1380,
    population: 510000,
    evRegistrations: 2340,
    registrationsByCategory: { 'E-2W': 1500, 'E-3W': 620, 'E-4W': 210, 'E-Bus': 10 },
    dailyDemandKWh: 3100,
    publicStations: 6,
    totalConnectors: 16,
    chargersByType: { slow: 11, fast: 4, ultra: 1 },
    gai: 83,
    gaiComponents: { energyDeficit: 88, evToCharger: 84, roadTraffic: 72, gridConstraint: 80 },
    industrial: true,
    hasHighway: true,
    description: 'Agro-industrial belt with long inter-city trips and very sparse charging supply.',
  },
  {
    id: 'chakan-midc',
    name: 'Chakan MIDC',
    shortName: 'Chakan MIDC',
    center: [18.7732, 73.8536],
    area: 96,
    population: 280000,
    evRegistrations: 5120,
    registrationsByCategory: { 'E-2W': 2900, 'E-3W': 1400, 'E-4W': 780, 'E-Bus': 40 },
    dailyDemandKWh: 7200,
    publicStations: 12,
    totalConnectors: 34,
    chargersByType: { slow: 16, fast: 14, ultra: 4 },
    gai: 78,
    gaiComponents: { energyDeficit: 84, evToCharger: 80, roadTraffic: 70, gridConstraint: 72 },
    industrial: true,
    hasHighway: true,
    description: 'Industrial corridor with heavy goods movement and emerging electric freight demand.',
  },
  {
    id: 'pune-east',
    name: 'Pune East (Hadapsar–Kharadi)',
    shortName: 'Pune East',
    center: [18.5505, 73.9337],
    area: 118,
    population: 980000,
    evRegistrations: 8960,
    registrationsByCategory: { 'E-2W': 5400, 'E-3W': 2100, 'E-4W': 1380, 'E-Bus': 80 },
    dailyDemandKWh: 12900,
    publicStations: 27,
    totalConnectors: 79,
    chargersByType: { slow: 42, fast: 30, ultra: 7 },
    gai: 58,
    gaiComponents: { energyDeficit: 62, evToCharger: 56, roadTraffic: 58, gridConstraint: 54 },
    industrial: false,
    hasHighway: true,
    description: 'Rapidly growing eastern corridor linking IT parks with residential expansion.',
  },
  {
    id: 'shirur-ranjangaon',
    name: 'Shirur–Ranjangaon MIDC',
    shortName: 'Shirur',
    center: [18.8248, 74.3793],
    area: 640,
    population: 320000,
    evRegistrations: 1680,
    registrationsByCategory: { 'E-2W': 1050, 'E-3W': 480, 'E-4W': 140, 'E-Bus': 10 },
    dailyDemandKWh: 2400,
    publicStations: 4,
    totalConnectors: 11,
    chargersByType: { slow: 7, fast: 3, ultra: 1 },
    gai: 86,
    gaiComponents: { energyDeficit: 90, evToCharger: 86, roadTraffic: 74, gridConstraint: 84 },
    industrial: true,
    hasHighway: true,
    description: 'Industrial cluster on NH-75 with long-distance commuting and minimal charging.',
  },
  {
    id: 'talegaon-urse',
    name: 'Talegaon–Urse',
    shortName: 'Talegaon',
    center: [18.7417, 73.675],
    area: 210,
    population: 410000,
    evRegistrations: 4250,
    registrationsByCategory: { 'E-2W': 2600, 'E-3W': 1100, 'E-4W': 520, 'E-Bus': 30 },
    dailyDemandKWh: 5900,
    publicStations: 9,
    totalConnectors: 26,
    chargersByType: { slow: 14, fast: 9, ultra: 3 },
    gai: 69,
    gaiComponents: { energyDeficit: 74, evToCharger: 68, roadTraffic: 62, gridConstraint: 70 },
    industrial: true,
    hasHighway: true,
    description: 'Industrial-residential belt on the Mumbai-Pune expressway corridor.',
  },
  {
    id: 'purandar-saswad',
    name: 'Purandar–Saswad',
    shortName: 'Purandar',
    center: [18.3189, 74.0931],
    area: 870,
    population: 260000,
    evRegistrations: 1390,
    registrationsByCategory: { 'E-2W': 880, 'E-3W': 420, 'E-4W': 86, 'E-Bus': 4 },
    dailyDemandKWh: 1900,
    publicStations: 3,
    totalConnectors: 8,
    chargersByType: { slow: 5, fast: 2, ultra: 1 },
    gai: 88,
    gaiComponents: { energyDeficit: 92, evToCharger: 88, roadTraffic: 78, gridConstraint: 86 },
    industrial: false,
    hasHighway: false,
    description: 'Rural-urban fringe with emerging farm-to-city EV use and near-zero public charging.',
  },
  {
    id: 'lonavala-khandala',
    name: 'Lonavala–Khandala',
    shortName: 'Lonavala',
    center: [18.7546, 73.4062],
    area: 150,
    population: 180000,
    evRegistrations: 2780,
    registrationsByCategory: { 'E-2W': 1700, 'E-3W': 620, 'E-4W': 450, 'E-Bus': 10 },
    dailyDemandKWh: 4200,
    publicStations: 11,
    totalConnectors: 31,
    chargersByType: { slow: 18, fast: 10, ultra: 3 },
    gai: 63,
    gaiComponents: { energyDeficit: 66, evToCharger: 60, roadTraffic: 72, gridConstraint: 48 },
    industrial: false,
    hasHighway: true,
    description: 'Tourism and transit corridor on the expressway with high seasonal highway demand.',
  },
];

export type ChargerType = 'Slow (AC)' | 'Fast (DC)' | 'Ultra (DC)';
export type StationStatus = 'Operational' | 'Partially Operational' | 'Planned' | 'Under Maintenance';

export type Station = {
  id: string;
  name: string;
  zoneId: string;
  zoneName: string;
  address: string;
  lat: number;
  lng: number;
  chargerType: ChargerType;
  powerKW: number;
  connectors: number;
  status: StationStatus;
  operator: string;
  dataSource: string;
  lastVerified: string;
  proposed?: boolean;
};

export const stations: Station[] = [
  { id: 'ST-001', name: 'Deccan Gymkhana CS', zoneId: 'pmc-core', zoneName: 'PMC Core', address: 'Laxmi Rd, Deccan, Pune', lat: 18.5196, lng: 73.8553, chargerType: 'Fast (DC)', powerKW: 50, connectors: 3, status: 'Operational', operator: 'Tata Power', dataSource: 'VAHAN (sample)', lastVerified: '2026-10-12' },
  { id: 'ST-002', name: 'FC Road Hub', zoneId: 'pmc-core', zoneName: 'PMC Core', address: 'Fergusson College Rd', lat: 18.5342, lng: 73.8418, chargerType: 'Slow (AC)', powerKW: 7, connectors: 4, status: 'Operational', operator: 'Magenta', dataSource: 'BEE (sample)', lastVerified: '2026-10-08' },
  { id: 'ST-003', name: 'Kothrud Metro CS', zoneId: 'pmc-core', zoneName: 'PMC Core', address: 'Kothrud, Pune', lat: 18.5074, lng: 73.8077, chargerType: 'Fast (DC)', powerKW: 60, connectors: 2, status: 'Partially Operational', operator: 'Tata Power', dataSource: 'VAHAN (sample)', lastVerified: '2026-09-30' },
  { id: 'ST-004', name: 'Hadapsar CS', zoneId: 'pune-east', zoneName: 'Pune East', address: 'Solapur Rd, Hadapsar', lat: 18.5089, lng: 73.9259, chargerType: 'Fast (DC)', powerKW: 50, connectors: 3, status: 'Operational', operator: 'ChargeZone', dataSource: 'BEE (sample)', lastVerified: '2026-10-15' },
  { id: 'ST-005', name: 'Kharadi IT Hub', zoneId: 'pune-east', zoneName: 'Pune East', address: 'Kharadi, Pune', lat: 18.559, lng: 73.945, chargerType: 'Ultra (DC)', powerKW: 120, connectors: 2, status: 'Operational', operator: 'Tata Power', dataSource: 'VAHAN (sample)', lastVerified: '2026-10-18' },
  { id: 'ST-006', name: 'Hinjawadi Phase 1 CS', zoneId: 'hinjawadi', zoneName: 'Hinjawadi', address: 'Hinjawadi Phase 1', lat: 18.5912, lng: 73.7389, chargerType: 'Fast (DC)', powerKW: 50, connectors: 2, status: 'Operational', operator: 'Magenta', dataSource: 'BEE (sample)', lastVerified: '2026-10-05' },
  { id: 'ST-007', name: 'Pimpri Main CS', zoneId: 'pcmc-core', zoneName: 'PCMC Core', address: 'Pimpri, PCMC', lat: 18.6297, lng: 73.7997, chargerType: 'Slow (AC)', powerKW: 7, connectors: 5, status: 'Operational', operator: 'Tata Power', dataSource: 'VAHAN (sample)', lastVerified: '2026-10-11' },
  { id: 'ST-008', name: 'Chakan MIDC CS', zoneId: 'chakan-midc', zoneName: 'Chakan MIDC', address: 'Chakan Industrial Area', lat: 18.7732, lng: 73.8536, chargerType: 'Fast (DC)', powerKW: 50, connectors: 2, status: 'Under Maintenance', operator: 'ChargeZone', dataSource: 'BEE (sample)', lastVerified: '2026-09-20' },
  { id: 'ST-009', name: 'Talegaon Highway CS', zoneId: 'talegaon-urse', zoneName: 'Talegaon', address: 'Talegaon, NH-48', lat: 18.7417, lng: 73.675, chargerType: 'Fast (DC)', powerKW: 60, connectors: 2, status: 'Operational', operator: 'Tata Power', dataSource: 'VAHAN (sample)', lastVerified: '2026-10-14' },
  { id: 'ST-010', name: 'Lonavala Exit CS', zoneId: 'lonavala-khandala', zoneName: 'Lonavala', address: 'Lonavala, E-way Exit', lat: 18.7546, lng: 73.4062, chargerType: 'Ultra (DC)', powerKW: 120, connectors: 2, status: 'Operational', operator: 'ChargeZone', dataSource: 'BEE (sample)', lastVerified: '2026-10-16' },
  { id: 'ST-011', name: 'Baramati Town CS', zoneId: 'baramati', zoneName: 'Baramati', address: 'Baramati, ST Stand', lat: 18.2096, lng: 74.6056, chargerType: 'Slow (AC)', powerKW: 7, connectors: 3, status: 'Operational', operator: 'Magenta', dataSource: 'BEE (sample)', lastVerified: '2026-09-28' },
  { id: 'ST-012', name: 'Saswad Junction CS', zoneId: 'purandar-saswad', zoneName: 'Purandar', address: 'Saswad, SH-64', lat: 18.3189, lng: 74.0931, chargerType: 'Slow (AC)', powerKW: 7, connectors: 2, status: 'Planned', operator: 'Tata Power', dataSource: 'VAHAN (sample)', lastVerified: '2026-10-02' },
  { id: 'ST-013', name: 'Shirur MIDC CS', zoneId: 'shirur-ranjangaon', zoneName: 'Shirur', address: 'Ranjangaon MIDC', lat: 18.8248, lng: 74.3793, chargerType: 'Slow (AC)', powerKW: 7, connectors: 2, status: 'Planned', operator: 'ChargeZone', dataSource: 'BEE (sample)', lastVerified: '2026-09-25' },
  { id: 'ST-014', name: 'Magarpatta City CS', zoneId: 'pune-east', zoneName: 'Pune East', address: 'Magarpatta City', lat: 18.5166, lng: 73.9286, chargerType: 'Fast (DC)', powerKW: 50, connectors: 3, status: 'Operational', operator: 'Tata Power', dataSource: 'VAHAN (sample)', lastVerified: '2026-10-09' },
  { id: 'ST-015', name: 'Baner-Balewadi CS', zoneId: 'pmc-core', zoneName: 'PMC Core', address: 'Baner, Pune', lat: 18.559, lng: 73.7722, chargerType: 'Fast (DC)', powerKW: 60, connectors: 2, status: 'Operational', operator: 'Magenta', dataSource: 'BEE (sample)', lastVerified: '2026-10-13' },
  { id: 'ST-016', name: 'Wakad CS', zoneId: 'pcmc-core', zoneName: 'PCMC Core', address: 'Wakad, PCMC', lat: 18.5983, lng: 73.7683, chargerType: 'Slow (AC)', powerKW: 7, connectors: 4, status: 'Operational', operator: 'Tata Power', dataSource: 'VAHAN (sample)', lastVerified: '2026-10-07' },
];

export type Recommendation = {
  id: string;
  name: string;
  zoneId: string;
  zoneName: string;
  lat: number;
  lng: number;
  estimatedDemandKWh: number;
  currentAvailability: number;
  gapSeverity: 'High' | 'Moderate' | 'Low';
  suggestedCharger: ChargerType;
  suggestedConnectors: number;
  estimatedCostLakh: number;
  reason: string;
  vehicleFocus: VehicleCategory;
};

export const recommendations: Recommendation[] = [
  { id: 'REC-001', name: 'Hinjawadi Phase 2 Junction', zoneId: 'hinjawadi', zoneName: 'Hinjawadi', lat: 18.583, lng: 73.725, estimatedDemandKWh: 4200, currentAvailability: 2, gapSeverity: 'High', suggestedCharger: 'Ultra (DC)', suggestedConnectors: 4, estimatedCostLakh: 85, reason: 'Concentrated IT commute demand with only 18 stations for ~9,800 EVs; peak-hour queues observed.', vehicleFocus: 'E-2W' },
  { id: 'REC-002', name: 'Chakan MIDC Gate 6', zoneId: 'chakan-midc', zoneName: 'Chakan MIDC', lat: 18.781, lng: 73.862, estimatedDemandKWh: 3100, currentAvailability: 1, gapSeverity: 'High', suggestedCharger: 'Fast (DC)', suggestedConnectors: 3, estimatedCostLakh: 55, reason: 'Industrial freight corridor with growing electric 3W/4W fleet and long dwell times.', vehicleFocus: 'E-3W' },
  { id: 'REC-003', name: 'Baramati-Solapur Highway Stretch', zoneId: 'baramati', zoneName: 'Baramati', lat: 18.23, lng: 74.62, estimatedDemandKWh: 1800, currentAvailability: 0, gapSeverity: 'High', suggestedCharger: 'Fast (DC)', suggestedConnectors: 2, estimatedCostLakh: 48, reason: 'Long inter-city trips with zero fast chargers in a 40 km radius; supports highway e-mobility.', vehicleFocus: 'E-4W' },
  { id: 'REC-004', name: 'Ranjangaon MIDC Entry', zoneId: 'shirur-ranjangaon', zoneName: 'Shirur', lat: 18.84, lng: 74.39, estimatedDemandKWh: 1400, currentAvailability: 0, gapSeverity: 'High', suggestedCharger: 'Fast (DC)', suggestedConnectors: 2, estimatedCostLakh: 45, reason: 'Industrial cluster on NH-75 with no public fast charging within 30 km.', vehicleFocus: 'E-3W' },
  { id: 'REC-005', name: 'Saswad-Surat Phatak', zoneId: 'purandar-saswad', zoneName: 'Purandar', lat: 18.34, lng: 74.1, estimatedDemandKWh: 900, currentAvailability: 0, gapSeverity: 'High', suggestedCharger: 'Slow (AC)', suggestedConnectors: 3, estimatedCostLakh: 22, reason: 'Rural-urban fringe with emerging EV 2W/3W adoption and no charging infrastructure.', vehicleFocus: 'E-2W' },
  { id: 'REC-006', name: 'Kharadi-Mundhwa Bridge Link', zoneId: 'pune-east', zoneName: 'Pune East', lat: 18.547, lng: 73.935, estimatedDemandKWh: 2600, currentAvailability: 1, gapSeverity: 'Moderate', suggestedCharger: 'Fast (DC)', suggestedConnectors: 2, estimatedCostLakh: 42, reason: 'Residential expansion around Kharadi underserved relative to IT-park demand.', vehicleFocus: 'E-4W' },
  { id: 'REC-007', name: 'Talegaon Expressway Plaza', zoneId: 'talegaon-urse', zoneName: 'Talegaon', lat: 18.76, lng: 73.66, estimatedDemandKWh: 2100, currentAvailability: 1, gapSeverity: 'Moderate', suggestedCharger: 'Ultra (DC)', suggestedConnectors: 2, estimatedCostLakh: 78, reason: 'Expressway corridor with high transit volume; ultra-fast charging suits short dwell times.', vehicleFocus: 'E-4W' },
  { id: 'REC-008', name: 'Lonavala Tourist Hub', zoneId: 'lonavala-khandala', zoneName: 'Lonavala', lat: 18.75, lng: 73.41, estimatedDemandKWh: 2400, currentAvailability: 1, gapSeverity: 'Moderate', suggestedCharger: 'Fast (DC)', suggestedConnectors: 3, estimatedCostLakh: 50, reason: 'Seasonal tourism peaks overload existing capacity; supplementary fast chargers needed.', vehicleFocus: 'E-4W' },
  { id: 'REC-009', name: 'PCMC Bhosari Industrial', zoneId: 'pcmc-core', zoneName: 'PCMC Core', lat: 18.63, lng: 73.85, estimatedDemandKWh: 2800, currentAvailability: 2, gapSeverity: 'Moderate', suggestedCharger: 'Fast (DC)', suggestedConnectors: 2, estimatedCostLakh: 44, reason: 'Industrial belt with shift-based commute; evening demand not met by current slow chargers.', vehicleFocus: 'E-3W' },
  { id: 'REC-010', name: 'PMC Core Bund Garden', zoneId: 'pmc-core', zoneName: 'PMC Core', lat: 18.53, lng: 73.88, estimatedDemandKWh: 1900, currentAvailability: 3, gapSeverity: 'Low', suggestedCharger: 'Slow (AC)', suggestedConnectors: 2, estimatedCostLakh: 18, reason: 'Mature urban coverage but kerbside slow charging for 2W remains sparse.', vehicleFocus: 'E-2W' },
];

// KPI summary (illustrative)
export const kpis = {
  totalEVRegistrations: 67510,
  publicStations: 195,
  dailyDemandKWh: 85400,
  underservedZones: 6,
  recommendedSites: 10,
  totalConnectors: 568,
  fastChargers: 212,
  trends: {
    ev: { value: 14.2, up: true },
    stations: { value: 8.5, up: true },
    demand: { value: 19.8, up: true },
    underserved: { value: 4.0, up: false },
    recommended: { value: 0, up: true },
  },
};

// Monthly demand trend (illustrative)
export const monthlyTrend = [
  { month: 'Jan', demand: 52000, registrations: 41000 },
  { month: 'Feb', demand: 56000, registrations: 43500 },
  { month: 'Mar', demand: 61000, registrations: 46200 },
  { month: 'Apr', demand: 65000, registrations: 48900 },
  { month: 'May', demand: 70000, registrations: 52300 },
  { month: 'Jun', demand: 73000, registrations: 55100 },
  { month: 'Jul', demand: 76000, registrations: 58400 },
  { month: 'Aug', demand: 79000, registrations: 61200 },
  { month: 'Sep', demand: 82000, registrations: 64100 },
  { month: 'Oct', demand: 85400, registrations: 67510 },
];

// Vehicle category distribution (illustrative, district-wide)
export const vehicleDistribution = [
  { name: 'E-2W', value: 41330, color: '#10b981' },
  { name: 'E-3W', value: 15580, color: '#2dd4bf' },
  { name: 'E-4W', value: 9630, color: '#1f754d' },
  { name: 'E-Bus', value: 970, color: '#52ad7d' },
];

export const zoneDemandByCategory = zones.map((z) => ({
  zone: z.shortName,
  'E-2W': z.registrationsByCategory['E-2W'],
  'E-3W': z.registrationsByCategory['E-3W'],
  'E-4W': z.registrationsByCategory['E-4W'],
  'E-Bus': z.registrationsByCategory['E-Bus'],
}));

// Pune District center and bounds for the map
export const PUNE_CENTER: [number, number] = [18.55, 73.82];
