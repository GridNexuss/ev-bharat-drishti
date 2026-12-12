# EV-Bharat Drishti

**Spatial EV Infrastructure Planning Engine**

EV-Bharat Drishti is a spatial decision-support project for planning public EV
charging infrastructure in India. Its long-term objectives are to maintain an
auditable charger registry, assess spatial coverage, and support evidence-based
site selection. The project is an MVP and research prototype; planned analyses
must not be mistaken for verified policy or investment recommendations.

## Supported local development environments

The backend requires **Python 3.13** (`>=3.13,<3.14`); Python 3.14 is not
officially supported. Local development is supported from Windows PowerShell
with Docker Desktop, or from Linux/WSL2 with Docker Engine and the Docker Compose
v2 plugin. For WSL2, either enable Docker Desktop integration for the chosen
distribution or configure a Linux Docker Engine that `docker compose` can reach.

From the repository root, create a local environment and install development
dependencies:

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\Activate.ps1
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
python -m pip install -e ".[dev]"
```

```bash
python3.13 -m venv .venv
source .venv/bin/activate
if [ ! -f .env ]; then cp .env.example .env; fi
python -m pip install -e ".[dev]"
```

Review `.env` locally before starting services; do not overwrite an existing
file or commit credentials. Start PostGIS, run migrations, and launch the API
using the [backend setup guide](docs/development-guide.md). Database-backed
endpoints return HTTP 503 when PostGIS/database connectivity is unavailable.
Valhalla is optional; the optimisation pipeline supports a Haversine estimate
when road routing is unavailable. See the setup guide for routing configuration
and current API provenance fields.

## Project objectives

The proposed product aims to:

- Consolidate public charger records with source, access, date, and QA provenance.
- Estimate public charging demand from vehicle-segment activity and assumptions.
- Identify potential charging gaps using a Gap Assessment Index (GAI).
- Select candidate sites with a budget-constrained Maximal Covering Location
  Problem (MCLP).
- Compare straight-line estimates with road-network accessibility.
- Provide budget scenarios and shareable spatial exports.

The repository implements station and zone API/ETL foundations, Pune-pilot
MCLP optimisation, GeoJSON/CSV exports, analytics persistence/read APIs, and a
registered analytics POST adapter. The backend engine/provider path passed
isolated PostGIS real/demo acceptance. Real-mode measurements remain null or
unavailable because the committed dataset lacks verified demand, traffic,
grid-risk, and eligible charging supply. A React/Vite/MapLibre frontend exists
with partial API integration; browser analytics run creation and end-to-end
acceptance remain pending.

| Status label | Meaning here |
|---|---|
| Implemented | Backend routes, database schema, ETL functions, optimisation, and exports exist. |
| Locally verified | Startup, API responses, exports, and optional Valhalla routing were exercised in the documented local setup; this is not production certification. |
| Synthetic/sample | Pilot zone and candidate fixtures are explicitly synthetic; station fixture is sample-only. |
| Provisional | Proposed GAI weights, analytics schemas, and source-access assumptions are not validated calculations or permissions. |
| Integrated UI | React, Vite, and MapLibre client with station/zone, optimization, export, and persisted analytics read helpers. Browser-level end-to-end acceptance remains pending. |
| Pending integration | Analytics run creation in the frontend, complete reviewed real-data refresh, and product approval of provisional GAI calibration. |

## Pune District pilot

The pilot scope is Pune District, Maharashtra, including urban neighborhoods,
industrial areas, and the Mumbai-Pune corridor. The tracked zone fixture contains
ten canonical `PNQ-PAZ` examples explicitly labelled
`synthetic_pilot_boundary`; the candidate-site fixture is labelled
`synthetic_demo`. The station fixture is a sample and is not a verified current
charger inventory. These files support software demonstrations only.

## Planned demand and GAI methodology

The proposed demand model is intended to estimate public charging need by
vehicle segment:

```text
Estimated demand = sum over segments of:
registered EVs x daily kilometres x energy per kilometre x public-charging share
```

The activity and charging-share assumptions require calibration and the demand
model is not currently implemented.

The following weights are a planning proposal, not an implemented or validated
model:

| Component | Proposed weight | Intended signal |
|---|---:|---|
| Public-energy deficit | 35% | Estimated unmet public charging demand |
| EV-to-charger ratio | 25% | Relative charging scarcity |
| Traffic | 25% | Road and transit activity |
| Grid risk | 15% | Substation distance or capacity constraints |

Weights, thresholds, source availability, normalization, and validation against
observed utilization remain to be agreed and tested. The registered analytics
read routes can return already-stored metrics, but no production engine
calculates GAI. The MCLP consumes `priority_weight` values from its input zone
data; it does not calculate GAI component scores.

The committed real-input dataset is partial: it contains no VAHAN
EV-registration demand rows, no populated traffic or grid-risk values, and
null EV counts, charger counts, and installed-power totals for all ten zones.
The station catalog does not establish that records are current or eligible
as analytical supply. Verified real demand, eligible supply, deficit, and GAI
measurements are unavailable. Synthetic demo inputs and MCLP outputs are
illustrative only; they must not be described as verified Pune measurements or
deployment recommendations.

## System architecture and implementation status

```text
Reviewed CSV / GeoJSON
        |
        v
Python import -> normalization, QA and duplicate review -> PostgreSQL / PostGIS
                                                           |
                                                           v
                                                  FastAPI stations / zones

Synthetic Pune candidate + zone inputs
        |
        v
Optional Valhalla road matrix (Haversine fallback)
        |
        v
SciPy / HiGHS budget-constrained MCLP -> API result, GeoJSON and CSV
```

The current backend stack is Python 3.13, FastAPI/Pydantic served with Uvicorn,
SQLAlchemy/GeoAlchemy2, Alembic, PostgreSQL/PostGIS, NumPy, and SciPy's HiGHS
mixed-integer solver. Pandas is declared in the dependency manifest but is not
currently part of the described optimisation pipeline. Optional local routing
uses the pinned Valhalla 3.9.3 container. When routing is unavailable, the
optimiser can use a Haversine-based estimate; that estimate is not road routing.
`apps/web` contains a React/Vite/MapLibre application. Its API client supports
station/zone reads, optimization, exports, and persisted analytics retrieval.
The browser client does not yet create or hand off analytics runs; the backend
POST route is registered and passed isolated PostGIS real/demo acceptance. See
[`docs/demo-runbook.md`](docs/demo-runbook.md) for startup and limitations.

The API registers root and health routes, station and zone list/detail routes,
optimisation, optimization GeoJSON/CSV exports, analytics persistence/read
routes, and the registered analytics POST production adapter. The committed
real dataset lacks demand, traffic, grid-risk, and eligible charging supply
measurements, so real-mode analytics preserve unavailable values as null. See
[`docs/analytics-integration-contract.md`](docs/analytics-integration-contract.md)
for current analytics behavior and remaining data/frontend dependencies. The
[API contract](docs/api-contract.md) labels its older analytics examples as
historical synthetic fixtures.

## Data sources and provenance

The `data_sources` schema and ETL modules can retain source URLs, access
classification, retrieval/effective dates, raw payloads, and QA results.
Presence of a source name in a fixture does not establish that its contents are
current, authorized, or independently verified.

The candidate source catalog in
[source_register.yaml](services/etl/sources/source_register.yaml) records
proposed source identifiers and access/provenance notes. It is not a live feed,
does not automatically register rows in PostGIS, and does not grant data access.

| Potential source | Access/provenance status | Intended use |
|---|---|---|
| VAHAN 4 dashboard | Conditional; access and terms require confirmation | EV registrations by RTO and vehicle class |
| BEE EV Yatra | Conditional; source records require reconciliation | Public charger directory |
| OpenStreetMap / Geofabrik | Open data subject to ODbL attribution | Road network and points of interest |
| OGD Platform India | Dataset-specific; licence varies | Supplementary spatial and mobility data |
| CEA / Ministry of Power | Dataset-specific | Grid statistics and policy context |
| MSEDCL / DISCOM | Restricted unless permission is granted | Feeder headroom and grid constraints |
| Charging-operator feeds | Restricted unless terms permit access | Charger records and availability |
| PM Gati Shakti | Unverified access for this project | Logistics and freight layers |
| ICAT / ARAI | Unverified access for this project | Duty-cycle and model validation |
| PMPML | Unverified access for this project | Depot, bus, and operations data |

The optional Valhalla graph was built from a dated Geofabrik Western Zone OSM
snapshot; its checksum, retrieval details, and ODbL attribution are recorded in
the [Valhalla setup guide](infra/valhalla/README.md). This verifies the routing
dataset provenance only; it does not verify charger records, current traffic,
or site/grid feasibility. Confirm source terms and record provenance before
loading or redistributing other data.

## Scalability roadmap

This is an aspirational sequence, contingent on validated data, permissions,
and independent evaluation:

1. Validate the synthetic Pune pilot workflow against authorized local data.
2. Expand to Maharashtra districts and RTO regions.
3. Assess priority freight and highway corridors.
4. Evaluate coverage across India's States and Union Territories.

## Startup and contribution

- [Backend setup and development guide](docs/development-guide.md)
- [MVP demo runbook](docs/demo-runbook.md)
- [API contract](docs/api-contract.md)
- [Optional Valhalla setup and provenance](infra/valhalla/README.md)

The project is associated with **GridNexus** (Team ID `TM-65D8DD15DAF`),
**Techfest 2026-27, IIT Bombay**, Challenge 1: EV Infra Map India. The listed
institution is Hindi Seva Mandal's Shri Sant Gadge Baba College of Engineering
and Technology, Bhusawal.

## Licensing

A [`LICENSE` file](LICENSE) is present but currently says "License to be
determined." It does not grant an open-source licence. Do not assume the code
or datasets may be redistributed; data can also have separate source terms.
