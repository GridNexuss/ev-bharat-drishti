import { StationFeatureProperties, ZoneFeature } from '../types/api';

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
      label: 'Synthetic Record',
      shortLabel: 'Synthetic',
      badgeClass: 'bg-purple-50 text-purple-800 border border-purple-200',
      description:
        'Synthetic or sample seed record (is_synthetic=true); not a field-verified charger.',
    };
  }

  const hasUnverifiedSignals =
    props.qa_status === 'needs_review' ||
    props.qa_status === 'rejected' ||
    props.access_classification === 'UNVERIFIED' ||
    (props.reported_status ?? 'unknown').toLowerCase() === 'unknown' ||
    props.total_power_kw === null ||
    props.total_power_kw === undefined;

  if (hasUnverifiedSignals) {
    return {
      category: 'unverified_source',
      label: 'Non-Synthetic · Partial/Unverified Specs',
      shortLabel: 'Non-Synthetic (Partial)',
      badgeClass: 'bg-amber-50 text-amber-800 border border-amber-200',
      description:
        'Real external source record (is_synthetic=false) with unknown/unverified power, status, or QA flags preserved as-is.',
    };
  }

  return {
    category: 'actual_source',
    label: 'Non-Synthetic (Verified)',
    shortLabel: 'Non-Synthetic',
    badgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
    description: 'Non-synthetic external source record (is_synthetic=false) with verified attributes.',
  };
}

/**
 * Compute approximate centroid [lng, lat] for a Polygon or MultiPolygon GeoJSON feature.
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

/**
 * Format a CSV cell value while preserving explicit 'Unavailable' for missing/null values.
 */
export function formatUnavailableCsvValue(
  value: string | number | boolean | null | undefined
): string {
  if (value === null || value === undefined || value === '') return 'Unavailable';
  return String(value);
}
