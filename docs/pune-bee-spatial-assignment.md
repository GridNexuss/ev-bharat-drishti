# Local Pune BEE Catalogue and Census Alignment

## Local data and reproducibility

The BEE point catalogue, the acquired Pune District/subdistrict polygons, the
zone-assigned BEE records, and the Census population extract stay under ignored
`data/raw/`. The repository contains only acquisition/processing code, tests,
source documentation, and this method note. The BEE catalogue's bulk reuse
terms remain unverified, so its exact assignment and duplicate counts are
stored only in the local `data/raw/bee/derived/*/validation.json` report.

Run the deterministic local operations after acquiring the inputs:

```powershell
python -m scripts.assign_bee_pune_planning_zones
python -m scripts.acquire_pune_census_population --download
```

The spatial assignment uses Shapely `covers` in `OGC:CRS84` (longitude,
latitude). Each BEE row is preserved. A point covered by one subdistrict is
assigned; a point covered by none is unmatched; a point covered by multiple
subdistrict polygons is boundary-ambiguous and has no assigned zone. The
report separately records duplicate catalogue row keys and duplicate
coordinate pairs. Identical coordinates are not collapsed because they may
represent separate connectors, chargers, or catalogue entries.

The local validation report records the input hashes, row counts, unmatched
and ambiguous points, duplicate groups/excess rows, and per-zone counts. These
are catalogue rows, not verified unique locations or operational chargers.
They do not replace the historical 38-record OSM baseline.

## Census population source and compatibility

The local population source is ORGI's *Basic Population Figures of
India/State/District/Sub-District/Village - 2011* PCA workbook, downloaded from
the [Census Digital Library record](https://censusindia.gov.in/nada/index.php/catalog/42559).
The [OGD Maharashtra PCA catalogue entry](https://www.data.gov.in/catalog/villagetown-wise-primary-census-abstract-2011-maharashtra)
identifies ORGI as contributor and marks the resource as released under NDSAP;
the OGD platform states that published datasets are licensed under the
[Government Open Data License - India](https://www.data.gov.in/Godl). Attribution
to the Office of the Registrar General & Census Commissioner, India is retained
in the local extract and manifest.

The reference year is **2011**. The extract retains Census subdistrict codes,
names, total/rural/urban persons, and total households. Its local output is
`data/raw/census/derived/pune-subdistrict-population-2011.json`; the manifest
records the source and boundary hashes. Fourteen Census subdistrict names map
one-to-one by normalized name to the 14 provisional OSM zones. Census codes are
not LGD codes. The name match is useful for demographic context, but does not
verify that the present OSM polygons exactly reproduce 2011 Census boundaries
or that the areas remained unchanged. Treat population-to-zone joins as
provisional until geometry and administrative history are reconciled.

The VAHAN exports remain RTO-level observations and do not contain zone-level
counts. A tested, assumption-labelled allocation/scenario helper is documented
in [`pune-demand-estimation-methodology.md`](pune-demand-estimation-methodology.md),
but no authoritative RTO-to-Census-unit crosswalk or active-stock series is
available here. Therefore this branch produces no real zone registration or
active-fleet estimate; unsupported values remain null and reported counts stay
unallocated until the required inputs are reviewed.
