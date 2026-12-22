# Pune District OpenStreetMap Charging Data Acquisition

## Boundary and reuse terms

The acquisition extent is the OpenStreetMap administrative relation
[`1986140` (Pune District)](https://www.openstreetmap.org/relation/1986140).
The pipeline validates its `boundary=administrative`, `admin_level=5`,
`official_name=Pune District` (or `name=Pune`) and `wikidata=Q1797336` tags
before querying stations. India's OSM administrative-boundary guidance maps
`admin_level=5` to district level
([OSM India administrative boundaries](https://wiki.openstreetmap.org/wiki/India/Administrative_Boundaries)).

This is a community-maintained OSM boundary used as a reproducible data
filter, not a legal or survey boundary. The District Pune government website
identifies Pune as a district but does not establish a reuse licence for a
machine-readable boundary polygon. Use an authorised Survey of India or
Maharashtra government boundary instead if a legally authoritative geometry is
required.

OpenStreetMap data is available under the Open Database License (ODbL) 1.0.
Retain attribution as **© OpenStreetMap contributors** and link to the
[OSM copyright and licence page](https://www.openstreetmap.org/copyright).
ODbL permits reuse with attribution and includes share-alike obligations for
public distribution of an adapted database. The OSM licence does not establish
that a charging station is open to the public or operational.

## Reproducible acquisition

From the repository root, run:

```powershell
python -m scripts.acquire_osm_pune_charging_stations
```

The script sends one Overpass query against relation `1986140`, maps that
relation to an Overpass area, and selects OSM nodes, ways and relations tagged
`amenity=charging_station` or `man_made=charge_point` within the area. The
query, endpoint, returned boundary tags, extraction timestamp and SHA-256
digests are retained in each snapshot manifest. The raw response includes the
boundary relation geometry and its OSM version/timestamp, plus Overpass'
source-base timestamp, so each snapshot can be tied to the exact returned
boundary revision.

Each snapshot is written to a new timestamped directory under
`data/raw/osm/pune-district/`, already ignored by `.gitignore`. The writer
refuses to overwrite an existing output directory. It writes the raw Overpass
response, a GeoJSON export, a data-quality report and a provenance manifest.
If `--output-dir` is provided, it must resolve beneath this ignored local
storage root.
No database connection or ingestion routine is used. The historical
`data/processed/pune_osm_stations_raw.geojson` 38-record baseline is not read
as input or overwritten by this pipeline.

The new source identifier is `SRC-OSM-PUNE-DISTRICT-01`, distinct from the
historical `SRC-OSM-01` baseline. Each exported record retains its OSM type and
ID, an `OSM-{TYPE}-{id}` source-record identifier, direct OSM element URL,
attribution, licence, raw tags and extraction timestamp. Unknown name,
operator, physical access, status, connector, power and coordinate values stay
null. `effective_date` stays null because an OSM extraction time is not an
effective date for the mapped station facts.

Deduplication uses the OSM element type and ID. The report records candidate
count, unique records, duplicate IDs removed, node/way/relation counts and
missing name, operator, access, status, connector and coordinate counts. The
pipeline does not infer operational status, public access or charger power.
Coordinates from ways and relations use Overpass' returned center point and
are retained as such; they are not represented as surveyed charger locations.

## Controlled fixture checks

```powershell
python -m pytest -q tests/unit/test_osm_pune_acquisition.py
```

These tests use a controlled Overpass response fixture. They do not call
Overpass, load the database, or use or alter the historical 38-record baseline.
