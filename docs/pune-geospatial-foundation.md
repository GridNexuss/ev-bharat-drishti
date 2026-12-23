# Pune Administrative Boundary Foundation

## Scope and repository contents

The acquisition script stores the district and subdistrict snapshot under
`data/raw/osm/pune-administrative-boundaries/`, which is ignored by Git. The
snapshot acquired on 2026-12-22 is local-only; this branch adds the acquisition
code, controlled tests, and this assessment, not the boundary dataset. The
tracked `data/processed/pune_osm_stations_raw.geojson` 38-feature station
baseline and the ten synthetic pilot-zone polygons are unchanged.

Run the acquisition from the repository root with:

```powershell
python -m scripts.acquire_pune_admin_boundaries
```

The script stores the Overpass relation catalog, Nominatim GeoJSON responses,
normalized GeoJSON, validation report, and provenance manifest locally. It
respects Nominatim's one-request-per-second use policy. No database is read or
written.

## Sources, identifiers, and reuse

The district geometry is OSM relation `1986140` (`boundary=administrative`,
`admin_level=5`, Wikidata `Q1797336`). The snapshot includes 14 distinct
`admin_level=6` subdistrict relation geometries returned within the district.
The India OSM administrative-boundary convention maps level 5 to district and
level 6 to subdistrict (taluka/tehsil).

OSM data is available under ODbL 1.0. Attribute it as **© OpenStreetMap
contributors**, link to the OSM copyright page, and preserve ODbL share-alike
obligations when publicly distributing an adapted database. The manifest stores
relation IDs, names, Wikidata IDs, admin levels, edit metadata, retrieval time,
query text, source endpoints, and SHA-256 hashes for the raw and normalized
responses. LGD codes are null because none were supplied by the OSM source.

The District Pune government Tahsils page currently lists 16 names, including
Pimpri-Chinchwad and Loni Kalbhor. The OSM extract has no matching level-6
relations for those two names. Its other 14 names match after the documented
spelling variants. This discrepancy is a coverage/identifier limitation even
though the 14 polygon union covers the OSM district geometry. OSM relation IDs
are not LGD codes, and source-reported geometry is not a legal boundary.

Survey of India lists a Maharashtra Administrative Boundary Database shapefile
through taluk level (product `OVSF/1M/8`, listed at ₹0); its FAQ says this
product is available through Quick Access without login. The portal also
describes the national and state products as including district and taluk
boundaries. That authoritative shapefile was not acquired into this workspace,
so its geometry, identifiers, version and reuse terms have not been checked.
Acquire and reconcile it (or a Maharashtra land-records geometry) against the
current LGD taluka list before production use.

## Validation results

For the local snapshot, Shapely/GEOS validation found 15 valid, non-empty
Polygon geometries: one district and 14 subdistricts. The GeoJSON coordinates
are longitude/latitude in OGC:CRS84. The district relation identity and every
subdistrict relation's level and source identifier were checked. No LGD code
was inferred.

The 14 subdistrict geometries form a complete partition of the OSM district
geometry in the extracted snapshot: computed district coverage is 1.0, gap and
outside fractions are 0, and the planar overlap fraction is approximately
`2.3e-15` (floating-point tolerance). These ratios are topology QA in geographic
coordinates, not surveyed area measurements. The independent name-list check
fails completeness because the official page lists two additional names.

## Planning-zone assessment

The administrative polygons are a plausible full-district coarse zoning basis
after authoritative source reconciliation. They are not a direct replacement
for the ten synthetic pilot polygons: the administrative count differs, the
source lists conflict, and talukas do not preserve the pilot's corridor/market
focus. The current synthetic polygons are valid, cover about 2.74% of the OSM
district geometry, and overlap by about 0.043% of district area. This limited
coverage is consistent with their stated pilot-demo purpose, not a full-district
partition.

Keep the synthetic demo fixtures and historical baselines unchanged. Do not
enable these local OSM boundaries as production planning zones until the
Pimpri-Chinchwad/Loni Kalbhor discrepancy and LGD identifiers are reconciled
against an authoritative boundary source.

## References

- [OpenStreetMap Pune District relation](https://www.openstreetmap.org/relation/1986140)
- [OpenStreetMap India administrative-boundary levels](https://wiki.openstreetmap.org/wiki/India/Administrative_Boundaries)
- [OpenStreetMap copyright and ODbL](https://www.openstreetmap.org/copyright)
- [District Pune Tahsils list](https://pune.gov.in/en/tahsils/)
- [Survey of India administrative-boundary product overview](https://onlinemaps.surveyofindia.gov.in/AboutPortal.aspx)
- [Survey of India digital products catalogue](https://onlinemaps.surveyofindia.gov.in/Digital_Products.aspx)
- [Survey of India download FAQ](https://onlinemaps.surveyofindia.gov.in/FAQs.aspx)
- [Survey of India geospatial guidelines](https://onlinemaps.surveyofindia.gov.in/GeospatialGuidelines.aspx)
