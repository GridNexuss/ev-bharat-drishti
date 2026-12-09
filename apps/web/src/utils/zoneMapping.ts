import { PUNE_ZONES, ZoneData } from '../data/puneData';
import { StationFeatureProperties, ZoneFeature } from '../types/api';

/**
 * Canonical PostGIS planning zone code (PNQ-PAZ-01..10) to illustrative local pilot zone ID.
 * Note: Canonical zones cover core Pune urban/corridor belts, while local illustrative pilot
 * data includes broader district archetypes (e.g. Baramati, Shirur, Purandar). Where a direct
 * geographic counterpart exists, we map it explicitly rather than falling back by array index.
 */
export const CANONICAL_TO_PILOT_ZONE_ID: Record<string, string> = {
  'PNQ-PAZ-01': 'hinjawadi',
  'PNQ-PAZ-02': 'hinjawadi',
  'PNQ-PAZ-03': 'pcmc-core',
  'PNQ-PAZ-04': 'pmc-core',
  'PNQ-PAZ-05': 'pmc-core',
  'PNQ-PAZ-06': 'pune-east',
  'PNQ-PAZ-07': 'pune-east',
  'PNQ-PAZ-08': 'pmc-core',
  'PNQ-PAZ-09': 'chakan-midc',
  'PNQ-PAZ-10': 'lonavala-khandala',
};

export const PILOT_TO_CANONICAL_ZONE_CODE: Record<string, string> = {
  hinjawadi: 'PNQ-PAZ-01',
  'pcmc-core': 'PNQ-PAZ-03',
  'pmc-core': 'PNQ-PAZ-04',
  'pune-east': 'PNQ-PAZ-07',
  'chakan-midc': 'PNQ-PAZ-09',
  'talegaon-urse': 'PNQ-PAZ-09',
  'lonavala-khandala': 'PNQ-PAZ-10',
};

export function findPilotZoneForCanonicalCode(zoneCode: string): ZoneData | undefined {
  const normalized = zoneCode.trim().toUpperCase();
  const mappedId = CANONICAL_TO_PILOT_ZONE_ID[normalized];
  if (mappedId) {
    return PUNE_ZONES.find((z) => z.id === mappedId);
  }
  return PUNE_ZONES.find(
    (z) => z.code.toUpperCase() === normalized || z.id.toUpperCase() === normalized
  );
}

export function findCanonicalZoneForPilotId(
  pilotId: string,
  apiZones: ZoneFeature[]
): ZoneFeature | undefined {
  const canonicalCode = PILOT_TO_CANONICAL_ZONE_CODE[pilotId];
  if (canonicalCode) {
    const matched = apiZones.find(
      (z) => z.properties.zone_code.toUpperCase() === canonicalCode
    );
    if (matched) return matched;
  }
  return apiZones.find(
    (z) => z.properties.zone_code.toLowerCase() === pilotId.toLowerCase()
  );
}

export type ProvenanceCategory = 'actual_source' | 'unverified_source' | 'synthetic';

export interface ProvenanceBadgeInfo {
  category: ProvenanceCategory;
  label: string;
  shortLabel: string;
  badgeClass: string;
  description: string;
}

/**
 * Classify a station record cleanly into Actual Source, Unverified Source, or Synthetic
 * based on backend provenance fields (`is_synthetic`, `qa_status`, `access_classification`,
 * `data_status`, `total_power_kw`, `reported_status`).
 */
export function classifyStationProvenance(props: StationFeatureProperties): ProvenanceBadgeInfo {
  if (props.is_synthetic || props.data_status === 'synthetic_demo') {
    return {
      category: 'synthetic',
      label: 'Synthetic Sample',
      shortLabel: 'Synthetic',
      badgeClass: 'bg-purple-50 text-purple-800 border border-purple-200',
      description: 'Synthetic or demo fixture record (is_synthetic=true); not a field-verified charger.',
    };
  }

  const hasUnverifiedSignals =
    props.qa_status === 'needs_review' ||
    props.qa_status === 'rejected' ||
    props.access_classification === 'UNVERIFIED' ||
    props.reported_status.toLowerCase() === 'unknown' ||
    props.total_power_kw === null ||
    props.total_power_kw === undefined;

  if (hasUnverifiedSignals) {
    return {
      category: 'unverified_source',
      label: 'Actual Source · Partial/Unverified Specs',
      shortLabel: 'Actual (Unverified)',
      badgeClass: 'bg-amber-50 text-amber-800 border border-amber-200',
      description:
        'Real external source record (e.g. OSM, is_synthetic=false) with unknown/unverified power, status, or QA flags preserved as-is.',
    };
  }

  return {
    category: 'actual_source',
    label: 'Actual Source (Verified)',
    shortLabel: 'Actual Source',
    badgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
    description: 'Actual external source record (is_synthetic=false) with verified attributes.',
  };
}

/**
 * Compute rough point-in-bbox / centroid helper for a Polygon or MultiPolygon GeoJSON feature.
 */
export function getZoneFeatureCentroid(feature: ZoneFeature): [number, number] | null {
  const ring =
    feature.geometry.type === 'Polygon'
      ? (feature.geometry.coordinates[0] as number[][] | undefined)
      : (feature.geometry.coordinates[0]?.[0] as number[][] | undefined);
  if (!ring || ring.length === 0) return null;
  let sumLng = 0;
  let sumLat = 0;
  let count = 0;
  for (const pt of ring) {
    if (Array.isArray(pt) && pt.length >= 2) {
      sumLng += pt[0];
      sumLat += pt[1];
      count += 1;
    }
  }
  if (count === 0) return null;
  return [sumLng / count, sumLat / count];
}

export function formatOptionalValue(
  value: string | number | null | undefined,
  suffix = ''
): string {
  if (value === null || value === undefined || value === '') return 'Unavailable';
  return suffix ? `${value}${suffix}` : String(value);
}
