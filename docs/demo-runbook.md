# EV-Bharat Drishti Demo Runbook

Run the local Pune District demonstration with the FastAPI backend, PostGIS,
and React/MapLibre web client. The frontend is implemented and runnable; its
production analytics workflow is not complete. This runbook separates
implemented behavior from pending engine integration.

Use this on a local development/demo machine only. Do not paste `.env`,
database URLs, passwords, or credential-bearing command output into logs or
reports. The instructions below do not require deleting databases, volumes,
or existing data.

## 1. Prerequisites and installation

Supported local setup:

- Windows PowerShell with Docker Desktop, or Linux/WSL2 with Docker Engine and
  Docker Compose v2.
- Python 3.13 (`pyproject.toml` requires `>=3.13,<3.14`).
- Node.js 26 LTS and its bundled npm for the frontend. The repository-root
  `.nvmrc` selects the tested release used by CI.
- Git and network access for the initial clone/dependency/image setup. An
  offline demonstration requires these artifacts to be present beforehand.

Clone the repository and create `.env` only if it does not already exist:

```powershell
git clone https://github.com/GridNexuss/ev-bharat-drishti.git
Set-Location ev-bharat-drishti
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

```bash
git clone https://github.com/GridNexuss/ev-bharat-drishti.git
cd ev-bharat-drishti
if [ ! -f .env ]; then cp .env.example .env; fi
```

Edit `.env` locally: replace the example password and keep
`POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, and `DATABASE_URL`
consistent. Do not overwrite an existing `.env` or commit it. The Compose file
publishes PostGIS on host-only `127.0.0.1:5432`; a host-run API should use that
address. If the API is run inside a Compose container, use `db:5432` because
loopback in that container does not refer to PostGIS.

Compose requires a non-empty `POSTGRES_PASSWORD`. Stop if the local `.env` is
missing it or still contains an unusable placeholder; set a local secret
without printing it in command output.

The Compose file is under `infra/`, so its inferred project directory may be
that folder. A root `.env` can then be missed and Compose reports
`POSTGRES_PASSWORD` missing even while PostGIS is already running. Use the
explicit root project directory and env-file shown in every command below.
PostGIS connectivity can continue through an existing container even when a
new Compose configuration invocation cannot resolve its environment file.

Install backend dependencies (skip environment recreation if the project
environment already exists):

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
```

```bash
python3.13 -m venv .venv
.venv/bin/python -m pip install -e ".[dev]"
```

Install frontend dependencies from the lockfile:

```powershell
Set-Location apps/web
npm ci
npm run typecheck
npm run build
Set-Location ../..
```

`npm run build` writes `apps/web/dist`; it is a build verification step, not
required for Vite development mode. The web package has no browser E2E test
script. Typecheck/build do not replace manual browser acceptance.

## 2. Read-only preflight

Run these from the repository root. They inspect versions/configuration and
migration state; they do not migrate or change database rows:

```powershell
.\.venv\Scripts\python.exe --version
.\.venv\Scripts\python.exe -m pip check
.\.venv\Scripts\python.exe -m alembic heads
.\.venv\Scripts\python.exe -m alembic current
docker compose --project-directory . --env-file .env -f infra/docker-compose.yml config --quiet
docker compose --project-directory . --env-file .env -f infra/docker-compose.yml --profile routing config --quiet
```

```bash
.venv/bin/python --version
.venv/bin/python -m pip check
.venv/bin/python -m alembic heads
.venv/bin/python -m alembic current
docker compose --project-directory . --env-file .env -f infra/docker-compose.yml config --quiet
docker compose --project-directory . --env-file .env -f infra/docker-compose.yml --profile routing config --quiet
```

The repository migration chain is
`1a1f8a5fd382` → `7c1a9d42e6b3`; `alembic heads` reports the current code head.
`alembic current` reads the database configured by `.env`. Confirm the
database target and current revision before considering a migration.

## 3. Start and verify Docker/PostGIS

Compose provides PostGIS and optional Valhalla; FastAPI and the frontend run as
host processes. Start only PostGIS first:

```powershell
docker compose --project-directory . --env-file .env -f infra/docker-compose.yml up -d db
docker compose --project-directory . --env-file .env -f infra/docker-compose.yml ps
docker inspect --format "{{.State.Health.Status}}" evbharat-postgis
docker exec evbharat-postgis pg_isready -U evbharat -d evbharat
```

```bash
docker compose --project-directory . --env-file .env -f infra/docker-compose.yml up -d db
docker compose --project-directory . --env-file .env -f infra/docker-compose.yml ps
docker inspect --format '{{.State.Health.Status}}' evbharat-postgis
docker exec evbharat-postgis pg_isready -U evbharat -d evbharat
```

Wait for the container health state to be `healthy` and `pg_isready` to accept
connections. If your local database/user differ from the example, use the
values configured in `.env` without printing them. Do not recreate the
container or remove `postgres_data` to resolve startup errors.

### Verify database identity, migration, and data (read-only)

Before any migration or ingestion, query the database identity and baseline in
a read-only transaction:

```powershell
docker exec evbharat-postgis psql -U evbharat -d evbharat -v ON_ERROR_STOP=1 -c "BEGIN TRANSACTION READ ONLY; SELECT current_database(); SELECT version_num FROM alembic_version; SELECT extversion FROM pg_extension WHERE extname = 'postgis'; SELECT COUNT(*) AS stations FROM stations; SELECT COUNT(*) AS zones FROM zones; SELECT COUNT(*) AS data_sources FROM data_sources; SELECT source_id, COUNT(*) AS station_rows FROM stations GROUP BY source_id ORDER BY source_id; ROLLBACK;"
```

Confirm `current_database()` is the intended local database before continuing.
Counts are local state, not fixed demo expectations; record what this machine
actually returns. No dataset is automatically downloaded or ingested by app
startup.

The Alembic head is `7c1a9d42e6b3`, including analytics persistence tables.
If `alembic current` is behind, stop and review the migration target and a
verified backup before applying the documented migration. `upgrade head` is a
database write; do not run it as a health check or against an unverified target:

```powershell
.\.venv\Scripts\python.exe -m alembic upgrade head
.\.venv\Scripts\python.exe -m alembic current
```

Use the actual installed path spelling `.venv\Scripts\python.exe` in
PowerShell; the commands above are shown from the repository root. Never use a
database reset, `downgrade`,
`docker compose --project-directory . --env-file .env -f infra/docker-compose.yml down -v`,
or volume deletion as a startup repair.

### Verify configured input files

The canonical real and synthetic-demo model-input JSON files are configured
independently. Relative overrides resolve from the repository root and there
is no cross-mode fallback:

```powershell
Test-Path data/model_inputs/pune_real_model_inputs.json
Test-Path data/model_inputs/pune_synthetic_demo_inputs.json
Test-Path data/candidates/pune_candidate_sites_sample.json
Test-Path data/sample/pune_pilot_zones.geojson
.\.venv\Scripts\python.exe -m pytest tests/unit/test_analytics_input_provider.py tests/unit/test_model_inputs.py -q
```

Use the repository's validated provider and API—not an ad hoc data edit—to
inspect inputs. Do not fill missing real fields with fixture values.

### Explicitly provision synthetic Pune pilot zones

Provisioning is an explicit database write. It is not performed by FastAPI
startup. Confirm the database identity, migration head, and PostGIS extension
using the read-only checks above before running the command. The fixture is an
internally maintained synthetic source registered as `UNVERIFIED`; it is not
an official or verified administrative boundary dataset and is valid only for
illustrative-demo use.

Run from the repository root after the schema migration is current:

```powershell
.\.venv\Scripts\python.exe -m scripts.provision_pune_pilot_zones
```

```bash
.venv/bin/python -m scripts.provision_pune_pilot_zones
```

The command validates or inserts `SRC-PILOT-BOUNDARY-01` without overwriting
conflicting source metadata, then provisions the ten canonical zones with that
source ID. Repeated runs do not create duplicate zones. Existing matching
fixture zones with NULL source IDs receive the source provenance while their
PostGIS geometries are preserved. Conflicting zone identity, provenance, or
geometry causes the command to stop for review. Unrelated zone rows are not
deleted or updated.

Verify the registered source and exactly ten canonical-zone provenance rows:

```powershell
docker exec evbharat-postgis psql -U evbharat -d evbharat -v ON_ERROR_STOP=1 -c "BEGIN TRANSACTION READ ONLY; SELECT source_id, source_name, access_classification, official_url, retrieval_date FROM data_sources WHERE source_id = 'SRC-PILOT-BOUNDARY-01'; SELECT COUNT(*) AS canonical_zone_count FROM zones WHERE zone_code IN ('PNQ-PAZ-01','PNQ-PAZ-02','PNQ-PAZ-03','PNQ-PAZ-04','PNQ-PAZ-05','PNQ-PAZ-06','PNQ-PAZ-07','PNQ-PAZ-08','PNQ-PAZ-09','PNQ-PAZ-10'); SELECT zone_code, source_id, source_name, is_synthetic, properties->>'data_status' AS data_status, properties->>'is_synthetic' AS property_is_synthetic FROM zones WHERE zone_code IN ('PNQ-PAZ-01','PNQ-PAZ-02','PNQ-PAZ-03','PNQ-PAZ-04','PNQ-PAZ-05','PNQ-PAZ-06','PNQ-PAZ-07','PNQ-PAZ-08','PNQ-PAZ-09','PNQ-PAZ-10') ORDER BY zone_code; ROLLBACK;"
```

```bash
docker exec evbharat-postgis psql -U evbharat -d evbharat -v ON_ERROR_STOP=1 -c "BEGIN TRANSACTION READ ONLY; SELECT source_id, source_name, access_classification, official_url, retrieval_date FROM data_sources WHERE source_id = 'SRC-PILOT-BOUNDARY-01'; SELECT COUNT(*) AS canonical_zone_count FROM zones WHERE zone_code IN ('PNQ-PAZ-01','PNQ-PAZ-02','PNQ-PAZ-03','PNQ-PAZ-04','PNQ-PAZ-05','PNQ-PAZ-06','PNQ-PAZ-07','PNQ-PAZ-08','PNQ-PAZ-09','PNQ-PAZ-10'); SELECT zone_code, source_id, source_name, is_synthetic, properties->>'data_status' AS data_status, properties->>'is_synthetic' AS property_is_synthetic FROM zones WHERE zone_code IN ('PNQ-PAZ-01','PNQ-PAZ-02','PNQ-PAZ-03','PNQ-PAZ-04','PNQ-PAZ-05','PNQ-PAZ-06','PNQ-PAZ-07','PNQ-PAZ-08','PNQ-PAZ-09','PNQ-PAZ-10') ORDER BY zone_code; ROLLBACK;"
```

Confirm there are ten rows, every `source_id` is
`SRC-PILOT-BOUNDARY-01`, every row and its properties say `is_synthetic=true`,
and `data_status` is `synthetic_pilot_boundary`. Confirm the source is
`UNVERIFIED` and has no external URL. Do not use these zones for `real_data`
optimization.

## 4. Start backend and optional Valhalla

Start Valhalla only if the image and prepared graph are already available. Its
setup, source snapshot provenance, health check and volume guidance are in
[the Valhalla README](../infra/valhalla/README.md).

```powershell
docker compose --project-directory . --env-file .env -f infra/docker-compose.yml --profile routing up -d valhalla
Invoke-RestMethod -Uri "http://127.0.0.1:8002/status"
$env:VALHALLA_URL = "http://127.0.0.1:8002"
```

```bash
docker compose --project-directory . --env-file .env -f infra/docker-compose.yml --profile routing up -d valhalla
curl --fail http://127.0.0.1:8002/status
export VALHALLA_URL=http://127.0.0.1:8002
```

Set `VALHALLA_URL` in the same process environment before importing/starting
FastAPI. The `.env` example documents it, but this routing module reads the
process environment at import time. If Valhalla is unavailable, clear/unset
the variable and restart the API; optimization may use its Haversine circuity
estimate, which must be labelled as an estimate.

Start FastAPI in another terminal from the repository root:

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir services/api --reload --reload-dir services/api
```

```bash
.venv/bin/python -m uvicorn app.main:app --app-dir services/api --reload --reload-dir services/api
```

The API listens on `http://127.0.0.1:8000`. Keep this terminal open. Do not
start a second API process on the same port.

## 5. Verify API connectivity and datasets

Use a second terminal for read-only requests:

```powershell
Invoke-RestMethod -Uri "http://127.0.0.1:8000/"
Invoke-RestMethod -Uri "http://127.0.0.1:8000/health"
Invoke-RestMethod -Uri "http://127.0.0.1:8000/api/v1/stations?limit=1"
Invoke-RestMethod -Uri "http://127.0.0.1:8000/api/v1/zones?limit=1"
$openapi = Invoke-RestMethod -Uri "http://127.0.0.1:8000/openapi.json"
$openapi.paths.PSObject.Properties.Name | Sort-Object
```

`/health` runs `SELECT 1`; it returns 503 if the configured database is
unavailable. The list endpoints return FeatureCollections with pagination
totals. Read actual totals from these responses and the read-only SQL check;
do not assume counts from another laptop or old snapshot.

Check that stations expose source, QA, access, status, effective/fetched dates,
`data_status`, and `is_synthetic`, and that zones use canonical zone codes and
valid EPSG:4326 geometries. Public responses do not include `raw_payload`.
Unknown values remain null/unknown. Do not change records to make the demo
match an old screenshot.

CORS allows `http://localhost:5173` and `http://127.0.0.1:5173` by default.
If the browser reports CORS failure, compare its exact origin with
`CORS_ALLOWED_ORIGINS` in the local configuration; do not use a wildcard.

### Implemented backend behavior

- Station and zone list/detail APIs read PostGIS records.
- Optimization runs the SciPy/HiGHS MCLP over committed sample candidates and
  zone weights. The sample inputs are synthetic and are not validated siting
  recommendations.
- Optimization GeoJSON and CSV exports rerun the same optimization pipeline
  and include candidate provenance/scenario metadata.
- Analytics persistence and GET retrieval routes are registered. They return
  stored snapshots and do not calculate metrics.

### Analytics mode behavior and limits

- `POST /api/v1/analytics/runs` uses the registered production adapter and
  persists a validated real or explicitly opted-in illustrative run. Missing or
  invalid input configuration returns sanitized 503; current real-data gaps
  return persisted null/unavailable metrics rather than demo substitutions.
- The engine calculation path and provider integration are implemented. The
  demo fixture produces labelled illustrative results; the committed real
  dataset still lacks verified demand, traffic, grid-risk and eligible supply
  measurements, so its GAI outputs are unavailable.
- The web client currently retrieves persisted analytics by run ID and reads
  zone metrics, but it does not create/submit analytics runs yet.
- In Real-Data Mode, the optimization candidate fixture is still explicitly
  synthetic demo input; visible recommendations must carry that label.

The committed real-input dataset is explicitly partial: it has zero VAHAN
EV-registration demand rows; all ten zone EV counts, charger counts and
installed-power totals are null; traffic and grid-risk measurements are
unavailable. The station catalog does not establish eligible charging supply.
Therefore no verified real demand, supply, deficit or GAI measurement is
available from this dataset. Synthetic charts, station examples, candidate
sites and optimization results are illustrative only and must not be described
as measured Pune infrastructure or recommendations.

## 6. Start and use the frontend

In another terminal:

```powershell
Set-Location apps/web
npm ci
npm run typecheck
npm run dev -- --host 127.0.0.1
```

```bash
cd apps/web
npm ci
npm run typecheck
npm run dev -- --host 127.0.0.1
```

Open the Vite URL shown in the terminal, normally
`http://127.0.0.1:5173`. The client defaults to API base
`http://127.0.0.1:8000`; configure `VITE_API_BASE_URL` before starting Vite only
if needed. The UI provides Real-Data and explicitly labelled Illustrative Demo
modes, a MapLibre map/layer controls, optimization scenarios, report exports,
and stored analytics reads. It is a functional frontend shell, not a production
analytics experience. Browser E2E automation is not configured; perform the
manual demo walkthrough below.

### Compiled frontend for the finale

For the finale demonstration, serve the compiled `dist` files with Python's
standard-library static server instead of leaving Vite's development server
running. Build while online and on a trusted checkout; Vite is still used by
the build command, but the resulting browser session has no Vite HMR/dev server.
The API base URL is embedded at build time and must remain loopback-only.

PowerShell:

```powershell
Set-Location apps/web
$env:VITE_API_BASE_URL = "http://127.0.0.1:8000"
npm run build
python -m http.server 5173 --bind 127.0.0.1 --directory dist
```

Bash:

```bash
cd apps/web
VITE_API_BASE_URL=http://127.0.0.1:8000 npm run build
python3 -m http.server 5173 --bind 127.0.0.1 --directory dist
```

Open `http://127.0.0.1:5173`. Keep FastAPI at `127.0.0.1:8000` and Postgres
at `127.0.0.1:5432`; the committed Compose ports already bind to loopback.
Do not change any service host binding to `0.0.0.0` or a LAN address. The
default API CORS allowlist includes `http://127.0.0.1:5173`. Stop the static
server with `Ctrl+C` after the demo. See
[`security-triage-step99-7-4.md`](security-triage-step99-7-4.md) for the
frontend toolchain exposure and mitigation limits.

## 7. Demo modes and limits

### Real-Data Mode

Station and zone views use the API/PostGIS response. The UI preserves source,
QA, synthetic and unknown-value labels. Real demand/GAI values remain
unavailable unless a valid persisted analytics result is supplied. The API
does not silently substitute synthetic demo metrics.

### Illustrative Demo Mode

Demo charts, candidate/zone examples and MapLibre visualization use clearly
labelled in-repository synthetic fixtures. They illustrate interaction and
workflow only; do not describe them as measured Pune demand, verified station
supply, grid feasibility or investment advice.

### Optimization and routing

The current MCLP uses its committed candidate/zone fixtures, not GAI output.
`valhalla_road_network` means a Valhalla road matrix was used;
`haversine_circuity_estimate` is an estimated fallback, not routed travel time.
Report the response's actual routing method; do not claim live traffic.

## 8. Offline demonstration readiness

The web app includes a local offline coordinate-grid basemap and bundled demo
fixtures. Before a disconnected demo, install Python and npm dependencies, pull
the needed Docker images, prepare the PostGIS database, and prepare the
Valhalla graph if road routing is required. The offline grid avoids external
map tiles; OpenStreetMap/Esri basemaps require network access.

With the compiled frontend static server running, choose the offline basemap
and Illustrative Demo Mode. The static demo view can continue to show local
fixtures without an external API, but database-backed stations/zones, API
optimization, exports, and analytics retrieval still require the local
backend and appropriate database. When those services are unavailable, the
client must show the unavailable state rather than claim real data or
calculated metrics. FastAPI Swagger UI may load assets from jsDelivr; for
offline API inspection use `/openapi.json` and direct local requests.

## 9. Common errors and troubleshooting

| Symptom | Checks and safe action |
|---|---|
| Docker command cannot reach engine | Confirm Docker Desktop/Linux engine is running and the current shell can access Docker. Agent sandbox sessions may be denied access to the Docker named pipe even when Docker works on the host; verify from a permitted host terminal. Do not recreate containers or volumes as a first step. |
| PostGIS unhealthy / `pg_isready` fails | Check `docker compose --project-directory . --env-file .env -f infra/docker-compose.yml logs db`, container health, `.env` consistency, port 5432 use, and disk space. Start only `db` after correcting the cause. Keep `postgres_data`. |
| Alembic cannot connect / revision mismatch | Check `alembic current`, database identity, and `DATABASE_URL` locally. Take and verify a backup before any required migration. Do not run downgrade/reset. |
| API returns 503 | Check `/health`, target DB host (host API uses `127.0.0.1`; container API uses `db`), PostGIS health, and required optimization files. Avoid logging URL values. |
| Optimization route returns 503 | Confirm committed candidate and zone fixture paths exist and validate. This result is synthetic-demo optimization, not production recommendations. |
| Valhalla times out | Check `docker compose --project-directory . --env-file .env -f infra/docker-compose.yml --profile routing ps`, `/status`, routing volume and `VALHALLA_URL`. Clear/unset the process variable and restart FastAPI to use the estimate fallback. |
| Frontend cannot start | For development, in `apps/web`, confirm Node/npm, run `npm ci`, `npm run typecheck`, then `npm run dev -- --host 127.0.0.1`. For the finale, build and use the compiled static-server instructions above. Check that port 5173 is free. |
| Browser API/CORS errors | Confirm API is at `127.0.0.1:8000`, browser origin is one of the two configured CORS origins, and `VITE_API_BASE_URL` is correct. Inspect sanitized HTTP status, not credentials. |
| Analytics POST returns 503 | Check that configured analytics input files exist and validate. A real run may return 201 with unavailable/null metrics when real measurements are missing. Do not substitute demo values or present synthetic results as real. |
| Analytics values are null/unavailable | Preserve that state. Check run ID and provenance; do not replace with zero or demo metrics in Real-Data Mode. Current real inputs lack VAHAN demand, traffic, grid-risk and established eligible charging-supply measurements. |

## 10. Safe shutdown and restart

Stop the frontend and FastAPI with `Ctrl+C` in their own terminals. Stop only
Compose services started for the demo:

```powershell
docker compose --project-directory . --env-file .env -f infra/docker-compose.yml --profile routing stop valhalla
docker compose --project-directory . --env-file .env -f infra/docker-compose.yml stop db
```

```bash
docker compose --project-directory . --env-file .env -f infra/docker-compose.yml --profile routing stop valhalla
docker compose --project-directory . --env-file .env -f infra/docker-compose.yml stop db
```

This preserves the `postgres_data` and `valhalla_tiles` volumes. For restart,
start `db`, wait for health/`pg_isready`, verify DB identity and migration state,
then start FastAPI, optional Valhalla, and Vite. Do not use
`docker compose --project-directory . --env-file .env -f infra/docker-compose.yml down -v`,
remove named volumes, or rerun migrations blindly.

## 11. Backup laptop setup

Prepare the backup laptop before the event:

1. Install Python 3.13, Docker Compose v2, Node.js/npm, and Git. Clone the
   approved repository revision; verify its commit and run backend `pip check`
   plus web `npm ci`/`npm run typecheck` while online.
2. Create that laptop's `.env` locally from its own approved credentials. Never
   copy the primary laptop's `.env`, credentials, Docker volumes, or
   `node_modules` folder.
3. If a database snapshot is needed, create a PostgreSQL custom-format dump
   outside the repository, copy it over approved encrypted storage, and verify
   the SHA-256 on both machines. Do not rely on copying a live Docker volume.
4. Restore only into a uniquely named disposable/local database after checking
   the archive and confirming `SELECT current_database()`. Point the backup
   laptop's local configuration at that database only after review. Never
   overwrite a database on the primary laptop as part of setup.
5. Verify Compose health, Alembic state, `GET /health`, `/openapi.json`, the
   frontend typecheck, and an offline Demo Mode walkthrough. A missing/invalid
   backup or dependency is a stop condition; keep the original machine intact.

For a protected local dump directory, keep files outside the repository and
OneDrive, restrict OS account access, record a checksum, and test
`pg_restore --list`. Restore validation is a separate database-writing task;
do not run it against the primary development database during normal demo setup.

## 12. Release readiness references

- [Backend setup and development guide](development-guide.md)
- [Frontend API handoff](frontend-api-handoff.md)
- [Analytics integration contract](analytics-integration-contract.md)
- [End-to-end acceptance plan](end-to-end-acceptance-plan.md)
- [Valhalla setup/provenance guide](../infra/valhalla/README.md)

The end-to-end acceptance plan distinguishes the passed backend analytics
acceptance from scenarios awaiting complete real measurement datasets and
browser POST-to-retrieval acceptance. Do not claim full MVP release readiness
until its acceptance gate passes on the release candidate.
