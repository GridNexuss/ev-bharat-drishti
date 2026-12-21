# EV-Bharat Drishti

**A Pune-focused spatial decision-support prototype for public EV charging infrastructure planning.**

EV-Bharat Drishti brings together source-aware station and zone data, configurable demand and supply calculations, a Gap Assessment Index (GAI), and budget-constrained charger-site optimisation. It is a research and demonstration project: synthetic examples and provisional assumptions are clearly labelled, and the current real-input set does not support verified Pune demand or GAI measurements.

## Problem and objectives

EV charging plans need to consider where vehicles may need energy, what public charging supply is available, and which candidate sites could improve coverage under a budget. This project provides a software workflow for exploring those questions while preserving source provenance and unavailable values.

The current pilot uses ten canonical Pune analysis-zone identifiers (PNQ-PAZ-01 through PNQ-PAZ-10). The project aims to:

- Maintain auditable station and planning-zone records.
- Estimate daily public charging demand when required input data and assumptions are supplied.
- Calculate comparable zone-level gap indicators when all required components are available.
- Select candidate sites using a budget-constrained optimisation model.
- Compare road-network travel times with a documented distance-based estimate.
- Expose data, analytics, optimisation, and export APIs with provenance.

These outputs are planning aids, not charger approvals, grid feasibility findings, or investment recommendations.

## Implemented capabilities

- **ETL and provenance:** station normalization, coordinate and quality checks, duplicate review, source registration, zone mapping, spatial station assignment, and PostGIS loading utilities.
- **Analytics engine:** demand, station-supply, deficit, and GAI calculations with explicit missing-data handling and scenario inputs.
- **Analytics API:** mode-aware input selection, a registered production adapter, schema validation, and atomic persistence of run snapshots and zone metrics. Stored runs can be retrieved without recalculation.
- **MCLP optimisation:** a SciPy/HiGHS mixed-integer solver for budgeted coverage of zones by candidate sites.
- **GAI-to-MCLP integration:** when given an analytics_run_id, the optimisation path validates a persisted, complete run and uses its zone GAI scores directly as MCLP priority weights.
- **Routing:** optional Valhalla road-network matrices, with an explicitly named Haversine/circuity estimate fallback.
- **Exports:** the optimization API can return GeoJSON or CSV for the explicit illustrative-demo candidate fixture. These site exports run the standalone demo path; they are not exports of persisted-run MCLP recommendations.
- **Frontend:** React/Vite/MapLibre views for maps, overview, demand, GAI, sites, data, and reports. In the live/API view, `AnalyticsRunBar` and `useAnalyticsRun` create runs, load persisted runs and their zone metrics, and pass an active compatible run to MCLP. Synthetic input and the separate Contract Mock are explicit opt-ins; failed live requests do not silently switch to mock data.

Implementation does not imply that required real measurements or site feasibility evidence are available. See [Current status](#current-implementation-status).

## Architecture

```mermaid
flowchart LR
    subgraph Inputs
        RI[Real analytical input file]
        DI[Separate synthetic demo input file]
        DB[(PostgreSQL / PostGIS<br/>stations and canonical zones)]
        CS[Versioned candidate-site dataset]
    end

    ETL[ETL validation, provenance,<br/>zone mapping and station assignment]
    API[FastAPI endpoints and orchestration]
    PROVIDER[Mode-aware analytics input provider]
    ENGINE[Demand, supply, deficit<br/>and GAI engine]
    PERSIST[(Analytics run and<br/>zone-metric snapshots)]
    MCLP[Routing matrix and<br/>SciPy / HiGHS MCLP]
    EXPORT[API result, GeoJSON and CSV]
    WEB[React / Vite / MapLibre UI]

    RI --> PROVIDER
    DI --> PROVIDER
    DB --> ETL --> DB
    DB --> PROVIDER
    API --> PROVIDER --> ENGINE --> API
    API --> PERSIST
    PERSIST -->|validated stored run_id and GAI scores| MCLP
    DB -->|canonical geography| MCLP
    CS --> MCLP
    MCLP --> EXPORT
    EXPORT --> API
    API <--> WEB
```

The API selects and validates one analytics mode, calls the existing engine through its registered adapter, validates the response, and persists it. The integrated optimisation flow retrieves a stored run, validates its status and provenance, then supplies its GAI scores to MCLP. It does not recalculate GAI. Standalone optimisation remains available only for the explicitly selected legacy demo flow.

In the live/API browser view, `AnalyticsRunBar` and `useAnalyticsRun` support analytics run creation, persisted-run retrieval, and run-specific zone metrics; the Sites view passes a compatible active run to MCLP. Synthetic analytics inputs require explicit opt-in, Contract Mock is a separate analytics fixture that does not enable MCLP recommendations, and failed live requests do not silently fall back.

Anas reported that Step A3 + A4 manual acceptance was completed in Chrome against [`main` commit d165b53](https://github.com/GridNexuss/ev-bharat-drishti/commit/d165b53c22e0762987a39573361c3dca0d216dde): all seven dashboard pages, Real Data Mode null preservation, Synthetic Demo Mode, persisted analytics creation and retrieval, MCLP integration, GIS rendering, client-side CSV export, and no synthetic leakage during mode switching were verified. No P0/P1 defects were reported. Detailed numerical validation and offline acceptance remain pending; automated browser E2E coverage and production certification are not established.

## Technology stack

| Area | Technologies |
|---|---|
| Backend API | Python 3.13, FastAPI, Pydantic, Uvicorn |
| Analytics and optimisation | NumPy, SciPy HiGHS MILP solver |
| Persistence and spatial data | PostgreSQL 16, PostGIS, SQLAlchemy, GeoAlchemy2, Alembic |
| ETL and input formats | Python, JSON, GeoJSON, CSV |
| Frontend | React 18, TypeScript, Vite, MapLibre GL |
| Local services | Docker Compose; optional Valhalla 3.9.3 routing service |
| Quality checks | pytest, Ruff; GitHub Actions also type-checks, tests, and builds the frontend |

## Analytics methodology

### EV demand estimation

The implemented demand function calculates daily public charging energy by zone and vehicle category:

```text
daily demand = vehicle count × daily vehicle kilometres × energy per kilometre × selected public-charging factor
```

The current engine selects exactly one public-charging factor for each vehicle category through `public_factor_kind`: `public_share` or `public_dependency_ratio`. It calculates daily category demand as `vehicle_count × vmt_km_day × energy_kwh_km × selected_public_factor` (vehicles × km/vehicle/day × kWh/km × a unitless factor), then aggregates the required vehicle categories for a zone only when their required inputs are available. The two public factors are not multiplied together. The production analytics provider currently selects `public_share`. This single-factor method was finalized in [PR #53](https://github.com/GridNexuss/ev-bharat-drishti/pull/53) and is documented in the [analytics integration contract](docs/analytics-integration-contract.md). The earlier two-factor product was superseded and is not the current approved contract. The denominator for `public_dependency_ratio` is not documented, and no verified dependency-ratio values are configured. The checked-in factor values are provisional assumptions, not Pune-calibrated measurements.

The committed real analytical input file has no verified VAHAN vehicle counts by pilot zone. Therefore it does not currently produce real Pune demand estimates.

### Charging supply estimation

For an eligible station, the supply model calculates:

```text
daily supply (kWh) = rated power (kW) × operating hours per day × utilisation factor
```

Operating hours and utilisation are explicit scenario assumptions. Supply eligibility also depends on station QA, operational status, valid power, provenance, and zone assignment. Partial supply evidence is retained for audit but is not treated as complete supply for deficit/GAI calculation.

The committed station input metadata records 38 OpenStreetMap-derived records, with no populated power ratings and no known operational statuses. This is not a verified operational charger inventory, so real eligible supply totals are unavailable.

### Energy deficit

For a zone with both demand and supply:

```text
energy deficit = max(0, demand − supply)
```

If demand or supply is missing, the deficit remains null. A missing value is not interpreted as zero.

### Gap Assessment Index

The implemented GAI combines four normalized indicators, oriented so higher values mean greater infrastructure inadequacy:

| Component | Current weight | Input |
|---|---:|---|
| Energy deficit | 35% | Demand minus eligible supply |
| EV-to-operational-charger ratio | 25% | EV count divided by nonzero operational charger count |
| Traffic throughput | 25% | A consistently defined, sourced traffic measure |
| Grid risk | 15% | A sourced value on a 0–1 scale |

Component values are min-max normalized across the full ten-zone pilot before a requested output-zone filter is applied. Equal available values receive a neutral normalized value of 0.5. Missing components remain missing; weights are not redistributed. A zone receives no final GAI score unless all four components are available.

These weights and calibration are provisional. The real input file currently lacks verified demand, traffic, grid-risk, and eligible supply measurements, so real-mode GAI scores are unavailable. The synthetic demo can produce illustrative scores, which remain synthetic.

### Synthetic demo reference outputs

The [frozen ten-zone synthetic baseline](docs/mvp-data-validation-checklist.md) has total public charging demand of **174,988.53 kWh/day** and total energy deficit of **150,250.53 kWh/day**. Its GAI ranking is retained here as a reproducibility reference only. These are outputs from synthetic fixtures and provisional assumptions, not verified measurements of Pune.

| Rank | Zone code | Demand (kWh/day) | Deficit (kWh/day) | GAI (0–100) |
|---:|---|---:|---:|---:|
| 1 | `PNQ-PAZ-08` | 18,625.81 | 16,315.81 | 76.01 |
| 2 | `PNQ-PAZ-01` | 23,008.36 | 19,480.36 | 74.91 |
| 3 | `PNQ-PAZ-04` | 16,982.36 | 14,882.36 | 73.78 |
| 4 | `PNQ-PAZ-03` | 19,173.63 | 16,149.63 | 71.65 |
| 5 | `PNQ-PAZ-07` | 19,721.45 | 16,445.45 | 63.23 |
| 6 | `PNQ-PAZ-06` | 17,764.77 | 15,454.77 | 57.28 |
| 7 | `PNQ-PAZ-09` | 13,147.63 | 11,383.63 | 53.53 |
| 8 | `PNQ-PAZ-05` | 15,886.72 | 14,752.72 | 52.28 |
| 9 | `PNQ-PAZ-02` | 20,817.08 | 17,037.08 | 42.50 |
| 10 | `PNQ-PAZ-10` | 9,860.72 | 8,348.72 | 16.87 |

### MCLP optimisation

The solver selects candidate hubs under an INR capital budget to maximize the total priority weight of covered zones. Candidate costs constrain site selection; a binary coverage matrix marks whether a candidate can reach a zone within the requested travel-time threshold. The implementation uses SciPy's HiGHS mixed-integer solver. This is deterministic operations research, not a trained machine-learning model.

For integrated runs, MCLP requires an analytics_run_id identifying a persisted, validated analytics result. Every canonical zone must have a complete, finite GAI score; the score is passed directly as priority_weight. The current candidate fixture is explicitly synthetic. A real candidate dataset is not configured, so strict real-data optimisation fails closed.

### Routing and accessibility

When Valhalla is reachable and configured, the service uses its road-network travel-time matrix. Otherwise, the fallback estimates travel time from Haversine distance, a circuity factor, and average speed. The fallback is an estimate, not road routing. The response and exports identify which routing method was used.

## Data sources, provenance, and synthetic safeguards

The repository distinguishes input mode, source access classification, data status, and synthetic status. A source listed in the catalogue does not mean that its dataset is loaded, current, licensed for every use, or independently verified. Unknown measurements stay null, and synthetic data is not silently substituted into real mode.

| Asset or source | Current status and use |
|---|---|
| Pune pilot boundaries | Ten internally maintained synthetic polygons. Source SRC-PILOT-BOUNDARY-01 is classified **UNVERIFIED**; it is not an official administrative boundary and is not valid real-data geography. |
| Candidate-site fixture | data/candidates/pune_candidate_sites_sample.json is labelled synthetic_demo; costs are assumption-based and grid feasibility is unknown. |
| OpenStreetMap station extract | Catalogue classification is OPEN with ODbL attribution requirements. The committed extract has unknown operational status and no populated power ratings; records are not field-verified. |
| VAHAN, BEE EV-Yatra, MSEDCL/DISCOM and operator sources | Listed with conditional or restricted access where applicable; availability in the catalogue does not imply permission or an integrated feed. |
| Real model inputs | A real-mode input file exists, but required zone demand, traffic, and grid-risk series are missing; the planning boundaries are still synthetic. |

Analytics mode selection is explicit: omitted/false `include_synthetic` selects `real_data`; explicit true selects `illustrative_demo`. The frontend also has an explicitly selected Illustrative Demo Mode that displays bundled synthetic UI fixtures, an `include_synthetic` control for analytics API runs, and a separate Contract Mock source for isolated analytics contract fixtures. These are labelled modes; neither live API errors nor unavailable real inputs trigger a silent fixture fallback. The real and demo analytical input files are independent. Candidate and geography provenance are validated as well. With current assets, strict real-data optimisation cannot proceed because no genuine real candidate dataset is configured and the planning polygons are synthetic. The current export service is demo-only and rejects real-data requests; real-data exports require a supported real-mode export path as well as validated assets.

Boundary provisioning is a deliberate database operation, not API startup behavior. After checking the target database and migration state, the synthetic pilot source and zones can be provisioned with:

```powershell
.\.venv\Scripts\python.exe -m scripts.provision_pune_pilot_zones
```

```bash
.venv/bin/python -m scripts.provision_pune_pilot_zones
```

The command preserves existing matching geometries, repairs matching legacy rows with null source IDs, and refuses conflicting source or zone metadata. Review the [demo runbook](docs/demo-runbook.md) before running it; do not use the pilot fixture as real-data geography.

## Repository structure

```text
services/
  analytics/          Demand, supply, GAI, routing and MCLP calculations
  api/app/            FastAPI routes, schemas, persistence and orchestration
  etl/                Source catalogue, validation, mapping, assignment and loading
scripts/              Explicit ingestion, correction, provisioning and pilot workflows
apps/web/             React, TypeScript, Vite and MapLibre frontend
data/
  model_inputs/       Separate real-mode and synthetic-demo analytics inputs
  sample/             Synthetic pilot zones and sample station inputs
  candidates/         Synthetic demo candidate-site fixture
  processed/          Generated pilot analysis artifacts
infra/                PostGIS and optional Valhalla Docker Compose services
alembic/              Database migrations
tests/                Unit, API, pipeline and opt-in PostGIS integration tests
docs/                 Contracts, runbooks and development guidance
```

## Prerequisites

- Git
- Python **3.13** (the project requires >=3.13,<3.14)
- Docker with Docker Compose v2 for the local PostGIS service
- Node.js 26 LTS and its bundled npm for the frontend (`.nvmrc` pins the tested release)

Valhalla is optional. Without a reachable routing service, optimisation uses the labelled Haversine/circuity estimate.

## Installation

Clone the repository and create a local environment file without overwriting an existing one. Review .env locally and set a development-only database password that matches DATABASE_URL; do not commit it.

**Windows PowerShell**

```powershell
git clone https://github.com/GridNexuss/ev-bharat-drishti.git
Set-Location ev-bharat-drishti
if (-not (Test-Path .env)) { Copy-Item .env.example .env }

py -3.13 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip setuptools wheel
python -m pip install -e ".[dev]"
```

**Linux / WSL2**

```bash
git clone https://github.com/GridNexuss/ev-bharat-drishti.git
cd ev-bharat-drishti
if [ ! -f .env ]; then cp .env.example .env; fi

python3.13 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip setuptools wheel
python -m pip install -e ".[dev]"
```

## Database setup and migrations

Configure the root .env for local development. Keep POSTGRES_DB, POSTGRES_USER, POSTGRES_PASSWORD, and DATABASE_URL consistent. The Compose service publishes PostGIS on 127.0.0.1:5432 and stores its data in the named postgres_data volume.

Start PostGIS from the repository root:

```powershell
docker compose --project-directory . --env-file .env -f infra/docker-compose.yml up -d db
python -m alembic upgrade head
python -m alembic current
```

```bash
docker compose --project-directory . --env-file .env -f infra/docker-compose.yml up -d db
python -m alembic upgrade head
python -m alembic current
```

Review the configured database target before applying migrations. Migrations create the schema; they do not automatically seed the synthetic pilot boundaries or other application data. Never run provisioning or migrations against a database you have not identified.

## Run the backend and frontend

Start the backend from the repository root with the virtual environment active:

```powershell
python -m uvicorn app.main:app --app-dir services/api --reload --reload-dir services/api
```

```bash
python -m uvicorn app.main:app --app-dir services/api --reload --reload-dir services/api
```

The API listens at http://127.0.0.1:8000. Interactive API documentation is at http://127.0.0.1:8000/docs. Database-backed endpoints need the configured PostGIS database.

In a second terminal, install and start the web app:

```powershell
Set-Location apps/web
npm ci
npm run dev -- --host 127.0.0.1
```

```bash
cd apps/web
npm ci
npm run dev -- --host 127.0.0.1
```

Vite serves the frontend at http://127.0.0.1:5173. The API client defaults to http://127.0.0.1:8000; set VITE_API_BASE_URL at frontend build/dev time to use another API URL. The backend CORS defaults include localhost and 127.0.0.1 on port 5173.

## Offline demonstration

An offline walkthrough is possible only after the repository, Python and npm dependencies, required Docker images, and any needed local database/routing assets have been prepared while connected. The web client includes an offline coordinate-grid basemap and bundled synthetic fixtures; select that basemap and the top-level Illustrative Demo Mode to display the local pilot example without external map tiles. OpenStreetMap and satellite basemaps require network access. Contract Mock is an explicitly selected analytics-only fixture source; it does not provide the backend, database-backed reads, live analytics, optimisation, exports, or external map tiles. API-backed workflows still need the local services and assets required by each endpoint. See the [demo runbook](docs/demo-runbook.md) for offline preparation and limits.

## API overview

The API prefix for application resources is /api/v1. The registered routes include:

| Method | Path | Purpose |
|---|---|---|
| GET | / | Service metadata |
| GET | /health | Database connectivity check |
| GET | /api/v1/stations | Filtered, paginated station GeoJSON |
| GET | /api/v1/stations/{station_id} | Station detail |
| GET | /api/v1/zones | Filtered, paginated zone GeoJSON |
| GET | /api/v1/zones/{zone_code} | Zone detail |
| POST | /api/v1/analytics/runs | Calculate, validate and persist a mode-selected analytics run |
| GET | /api/v1/analytics/runs/{run_id} | Retrieve a stored run snapshot |
| GET | /api/v1/zones/metrics?run_id={uuid} | Retrieve paginated persisted zone metrics |
| POST | /api/v1/optimisation/run | Run standalone demo MCLP or optimise from a validated stored analytics run |
| POST | /api/v1/exports/optimisation/geojson | Export selected demo sites as GeoJSON |
| POST | /api/v1/exports/optimisation/csv | Export selected demo sites as CSV |

Analytics requests default to real-data mode; set include_synthetic: true to opt into illustrative demo inputs. Optimisation requests also default to real-data mode. Integrated MCLP requests supply analytics_run_id; the engine is not recalculated by optimisation. Standalone MCLP and the current export service support the explicit demo fixture path. Real-data optimisation is fail-closed until validated real candidate and geography assets are configured. Real-data exports are not implemented and the current export service rejects real-data mode.

See /docs or the [API contract](docs/api-contract.md) and [analytics integration contract](docs/analytics-integration-contract.md) for schemas, filters, error behavior, provenance and persistence details.

## Testing and CI

Run the backend test suite and lint from the repository root:

```powershell
python -m pytest
python -m ruff check .
git diff --check
```

```bash
python -m pytest
python -m ruff check .
git diff --check
```

The PostGIS integration tests are opt-in locally through ANALYTICS_PERSISTENCE_TEST_URL and require permission to create and drop only their strictly named disposable test database. The GitHub Actions workflow provisions PostGIS and supplies that URL. Do not point the variable at a development or demo database. Frontend checks run from apps/web:

```sh
npm test
npm run typecheck
npm run build
```

## Current implementation status

| Capability | Status |
|---|---|
| FastAPI station, zone, analytics, optimisation and export routes | Implemented; route and schema tests are present |
| Analytics engine and provider-to-engine adapter | Implemented and registered; results are validated and persisted |
| Persisted analytics retrieval | Implemented; GET returns snapshots without recalculation |
| Synthetic Pune boundary provisioning | Implemented as an explicit, repeatable command; source remains UNVERIFIED |
| Synthetic demo analytics and MCLP | Implemented for illustrative use; inputs and outputs remain synthetic |
| Demand and supply formulas | Implemented; parameters are provisional and real input coverage is incomplete |
| Real-data demand and GAI measurements | Unavailable with committed inputs; nulls are preserved |
| Integrated real-data MCLP | Fail-closed; no validated real candidate dataset is configured, and available planning boundaries are synthetic |
| Real-data optimisation exports | Current export path is demo-only and fails closed for real-data requests; real export support is not implemented |
| Frontend analytics workflow | Implemented in `AnalyticsRunBar`/`useAnalyticsRun`: live POST run creation, persisted run and run-specific metrics retrieval, explicit synthetic-input opt-in, isolated Contract Mock, and handoff of an active compatible run to MCLP. Automated browser E2E coverage is not established. |
| Step A3 + A4 backend/frontend checks (main d165b53) | Reported complete: 623 backend tests passed, 2 skipped; 23 frontend tests passed; Ruff, TypeScript, and production build passed. |
| Manual browser acceptance | Reported complete in Chrome across all seven dashboard pages, including real-mode null preservation, synthetic demo mode, persisted-run creation/retrieval, MCLP, GIS rendering, client-side CSV export, and mode-switch isolation; no P0/P1 defects were reported. |
| Detailed numerical validation | Pending. |
| Offline acceptance | Pending. |
| Automated browser E2E coverage | Not established. |
| Production certification, deployment, and measured model accuracy | Not established by this repository |

## Limitations and roadmap

- Obtain and validate permitted zone-level EV registrations, traffic, grid-risk, and operational charging-supply inputs.
- Configure genuine, provenance-validated real candidate sites and authoritative planning boundaries before enabling real-data MCLP or exports.
- Calibrate demand parameters, operating assumptions, GAI weights, and thresholds against reviewed local evidence.
- Keep grid feasibility unknown until suitable utility evidence is available.
- Complete detailed numerical validation of demand, supply, GAI rankings, and MCLP outputs against approved calculations and reviewed inputs.
- Complete offline acceptance.
- Automated browser E2E coverage is not established.
- Production certification and production deployment are not established.
- Resolve analytics run lifecycle, retention, and operational deployment requirements.
- Review dataset terms and project licensing before external redistribution.

## Team and acknowledgements

EV-Bharat Drishti is associated with **Team GridNexus** and the **Techfest IIT Bombay EV Infra Map India** challenge. The project uses OpenStreetMap-derived material under the applicable ODbL attribution and share-alike requirements; see the source catalogue and Valhalla documentation for the relevant provenance notes.

## Further documentation

- [AI tool, data, and third-party use disclosure](docs/AI-TOOL-DISCLOSURE.md) (confirm the listed open items with Team GridNexus before competition submission)
- [Backend development guide](docs/development-guide.md)
- [Demo runbook and synthetic boundary provisioning](docs/demo-runbook.md)
- [API contract](docs/api-contract.md)
- [Analytics integration contract](docs/analytics-integration-contract.md)
- [Frontend API handoff](docs/frontend-api-handoff.md)
- [Data validation checklist](docs/mvp-data-validation-checklist.md)
- [Source register](services/etl/sources/source_register.yaml)
- [Optional Valhalla setup and routing data provenance](infra/valhalla/README.md)
- [License status](LICENSE)

The repository's LICENSE currently says "License to be determined"; it does not grant an open-source licence.
