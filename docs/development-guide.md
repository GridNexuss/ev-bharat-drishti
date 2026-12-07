# Backend Setup and Development Guide

This guide covers the implemented backend MVP on Windows PowerShell and
Linux/WSL2. Run commands from the repository root unless noted otherwise.

## Prerequisites

- Git
- **Python 3.13**. `pyproject.toml` requires `>=3.13,<3.14`; Python 3.14 is
  not officially supported.
- Docker with Docker Compose v2.
- Windows PowerShell 5.1 or later on Windows; a POSIX-compatible shell such as
  Bash on Linux/WSL2.

On Windows, install Docker Desktop and confirm its Linux container engine is
running. In WSL2, either enable Docker Desktop's integration for the Linux
distribution you use, or install/configure Docker Engine and the Compose v2
plugin inside that Linux environment. The `docker` CLI must reach a healthy
engine from the same shell where you run the commands below. On native Linux,
configure Docker Engine and Compose v2 and ensure your user can access the
daemon.

Verify Python and Docker before proceeding:

```powershell
py -3.13 --version
docker version
docker compose version
```

```bash
python3.13 --version
docker version
docker compose version
```

Node.js is not needed for the current backend. `apps/web` has no frontend
dependencies, scripts, or runnable UI yet.

## Clone and configure

```powershell
git clone https://github.com/GridNexuss/ev-bharat-drishti.git
Set-Location ev-bharat-drishti
if (-not (Test-Path .env)) {
    Copy-Item .env.example .env
}
```

```bash
git clone https://github.com/GridNexuss/ev-bharat-drishti.git
cd ev-bharat-drishti
if [ ! -f .env ]; then
    cp .env.example .env
fi
```

`.env` is local-only and must not be committed or shared. Review it locally:
set a development password and keep `POSTGRES_DB`, `POSTGRES_USER`,
`POSTGRES_PASSWORD`, and `DATABASE_URL` consistent. Do not replace an existing
`.env` automatically.

Create and activate the project environment, then install the declared
development dependencies:

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip setuptools wheel
python -m pip install -e ".[dev]"
```

```bash
python3.13 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip setuptools wheel
python -m pip install -e ".[dev]"
```

If PowerShell blocks activation, allow scripts for this process only and retry:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\.venv\Scripts\Activate.ps1
```

Verify the active Python environment, dependency consistency, and both Compose
configurations without printing environment values:

```powershell
python --version
python -m pip check
docker compose --env-file .env -f infra/docker-compose.yml config --quiet
docker compose --env-file .env -f infra/docker-compose.yml --profile routing config --quiet
```

```bash
python --version
python -m pip check
docker compose --env-file .env -f infra/docker-compose.yml config --quiet
docker compose --env-file .env -f infra/docker-compose.yml --profile routing config --quiet
```

## PostgreSQL, PostGIS, and migrations

Start only the PostGIS service:

```powershell
docker compose --env-file .env -f infra/docker-compose.yml up -d db
docker compose --env-file .env -f infra/docker-compose.yml ps
docker exec evbharat-postgis pg_isready -U evbharat -d evbharat
```

The Compose service uses the `postgis/postgis:16-3.7` image and preserves its
database in the named `postgres_data` volume. Adjust the readiness command's
user and database if you changed the example values in `.env`.
PostGIS is required for database-backed endpoints. If the database is missing
or cannot be reached, those endpoints return HTTP 503; start and verify `db`
before relying on them.

The initial Alembic migration creates the application tables and enables
PostGIS. Run it from the repository root after the database is healthy:

```powershell
python -m alembic upgrade head
python -m alembic current
```

`upgrade head` changes the database selected by `DATABASE_URL`; verify that
target before running it. It does not create the PostgreSQL database itself:
Compose creates the configured database when initializing a new data volume.

## Optional Valhalla routing

Valhalla is an optional Compose service under the `routing` profile. The image,
dataset provenance, graph preparation, health checks, and safe volume handling
are documented in [infra/valhalla/README.md](../infra/valhalla/README.md).
Do not download the PBF into the repository or remove the persistent routing
volume when stopping the service.

Once Valhalla is prepared, start it independently:

```powershell
docker compose --env-file .env -f infra/docker-compose.yml --profile routing up -d valhalla
Invoke-RestMethod -Uri "http://localhost:8002/status"
$env:VALHALLA_URL = "http://localhost:8002"
```

```bash
docker compose --env-file .env -f infra/docker-compose.yml --profile routing up -d valhalla
curl --fail http://localhost:8002/status
export VALHALLA_URL=http://localhost:8002
```

`VALHALLA_URL` is read from the process environment when the routing module is
imported; a `.env` entry alone does not set it. If Valhalla is not running, leave
the variable unset (clear an inherited value with
`Remove-Item Env:VALHALLA_URL -ErrorAction SilentlyContinue` in PowerShell or
`unset VALHALLA_URL` in Bash) and the routing integration can use its Haversine
fallback. That fallback is an estimate, not road-network routing.

## Start the API

Start the server from the repository root with the virtual environment active:

```powershell
python -m uvicorn app.main:app --app-dir services/api --reload --reload-dir services/api
```

The local API listens on `http://127.0.0.1:8000`. Keep the terminal open and
stop the server with `Ctrl+C`.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/` | Service name, version, and docs path |
| `GET` | `/health` | Database-backed health check |
| `GET` | `/docs` | Swagger UI |
| `GET` | `/openapi.json` | Registered routes and schemas |
| `GET` | `/api/v1/stations` | Paginated station GeoJSON |
| `GET` | `/api/v1/zones` | Paginated zone GeoJSON |
| `POST` | `/api/v1/optimisation/run` | Run the Pune pilot optimisation |
| `POST` | `/api/v1/exports/optimisation/geojson` | Download optimisation results as GeoJSON |
| `POST` | `/api/v1/exports/optimisation/csv` | Download optimisation results as CSV |

Station and zone detail routes are also registered. See
[api-contract.md](api-contract.md) for filters, payloads, and response schemas.
Analytics routes remain planned and are not registered.

Check the service and database:

```powershell
Invoke-RestMethod -Uri "http://127.0.0.1:8000/"
Invoke-RestMethod -Uri "http://127.0.0.1:8000/health"
```

`/health` runs `SELECT 1`; it returns HTTP 503 when the configured database is
unavailable. The CORS defaults permit `http://localhost:5173` and
`http://127.0.0.1:5173`; configure `CORS_ALLOWED_ORIGINS` as a JSON string
array if the local browser origin differs. Wildcard origins are rejected.

## Data status and ingestion

The tracked pilot inputs are for development and demonstration only:

- `data/sample/pune_pilot_zones.geojson` labels its boundaries
  `synthetic_pilot_boundary`.
- `data/candidates/pune_candidate_sites_sample.json` labels sites
  `synthetic_demo`.
- `data/sample/pune_stations_sample.json` is a sample file, not a verified
  current charger inventory.
- Existing optimisation outputs are illustrative when produced from these
  inputs. Confirm upstream provenance, access terms, freshness, and QA before
  using any real records for planning.

There is no standalone ingestion CLI or automatic source download. The
implemented station workflow is `ingest_stations_csv` or
`ingest_stations_geojson` → `run_station_qa_pipeline` →
`load_stations_to_postgis`. Zone GeoJSON can be loaded with
`load_zones_to_postgis`. These functions are in
[station_importer.py](../services/etl/ingestion/station_importer.py),
[qa_checks.py](../services/etl/validation/qa_checks.py), and
[postgis_loader.py](../services/etl/loading/postgis_loader.py).
The repository-relative
[source catalog](../services/etl/sources/source_register.yaml) is a reference;
it is not automatically imported into the `data_sources` table and does not
grant permission to use a listed source.

First parse and preview a locally obtained CSV. This block does not write to the
database:

```python
from pathlib import Path

from services.etl.ingestion.station_importer import ingest_stations_csv
from services.etl.validation.qa_checks import run_station_qa_pipeline

source_id = "your-source-id"  # Keep within the data_sources.source_id limit.
source_name = "Your documented source"
source_url = "https://example.invalid/replace-with-source"

records = ingest_stations_csv(
    Path("data/raw/your-source.csv"),
    source_name=source_name,
    source_url=source_url,
    source_id=source_id,
)
if any(record.get("source_id") not in (None, source_id) for record in records):
    raise ValueError("The CSV contains a different source_id; review it before QA.")
qa_result = run_station_qa_pipeline(records)
print(qa_result["summary"])
print(qa_result["duplicate_candidates"])
for record in qa_result["records"]:
    print(record["source_record_id"], record["qa_status"], record["qa_flags"])
```

Review the summary, each record's flags, and duplicate candidates before
proceeding. Duplicate detection reports candidates; it does not remove or merge
them automatically. QA-passed records are not thereby proven current or
authorized.

Before any database write, verify the intended database without exposing the
connection string:

```python
from sqlalchemy import text

from app.database.session import engine

expected_database = "evbharat"  # Set this to the database you intend to write.
with engine.connect() as connection:
    actual_database = connection.scalar(text("SELECT current_database()"))
if actual_database != expected_database:
    raise RuntimeError(f"Refusing unexpected database: {actual_database}")
print(f"Verified target: {engine.url.host}:{engine.url.port}/{actual_database}")
```

`stations.source_id` and `zones.source_id` are nullable foreign keys to
`data_sources.source_id`. The loaders do not register sources. If a non-null
`source_id` is present in an input record, a matching `DataSource` row must
already exist before loading. Register it with accurate source URL, access
classification, licence/access basis, and retrieval metadata; valid access
classifications are `OPEN`, `CONDITIONAL`, `RESTRICTED`, and `UNVERIFIED`.
Station CSV/GeoJSON `source_id` values take precedence over the importer's
fallback argument, so check that every non-null value is registered and correct.
If no source is registered, ensure the input has no `source_id` values and leave
the foreign key null. If an ID is already registered, confirm its source name,
URL, access classification, and licence/access basis; do not reuse an ID for a
different source.

Only after reviewing the preview, verifying the target, and registering or
confirming its source record, continue in the same Python process with:

```python
from app.database.models import DataSource
from app.database.session import SessionLocal, engine
from services.etl.loading.postgis_loader import load_stations_to_postgis

with SessionLocal() as session:
    registered_source = session.get(DataSource, source_id)
    if registered_source is None:
        session.add(
            DataSource(
                source_id=source_id,
                source_name=source_name,
                official_url=source_url,
                access_classification="UNVERIFIED",
                licence_or_access_basis="Unverified; confirm source terms",
            )
        )
        session.commit()
    elif (
        registered_source.source_name != source_name
        or registered_source.official_url != source_url
    ):
        raise RuntimeError("Review existing source metadata before loading.")

load_result = load_stations_to_postgis(
    engine,
    qa_result["records"],
    source_id=source_id,
)
print(load_result)
```

Replace the example access classification only after checking the applicable
terms. By default, the station loader writes only `qa_status == "passed"` rows;
it upserts records and does not automatically discard duplicate candidates.
Apply the same database-target and source foreign-key checks before calling
`load_zones_to_postgis`.

## Regression tests and routing isolation

Ordinary regression testing must keep the opt-in PostGIS write test disabled.
Check the state of [PR #38](https://github.com/GridNexuss/ev-bharat-drishti/pull/38)
before running pytest:

- **If PR #38 has merged:** its tests isolate routing dependencies, so run the
  suite without changing `VALHALLA_URL`.
- **If PR #38 has not merged:** some fixture expectations depend on
  Haversine-based results. Temporarily point `VALHALLA_URL` at an unavailable
  loopback port for this test process only.

On Windows PowerShell, this wrapper removes the opt-in PostGIS flag and restores
the prior process environment afterward. Set `$isolateRouting` to `$false`
after PR #38 has merged:

```powershell
$isolateRouting = $true
$previousPostgisFlag = $env:RUN_POSTGIS_DETAIL_VERIFICATION
$previousValhallaUrl = $env:VALHALLA_URL
Remove-Item Env:RUN_POSTGIS_DETAIL_VERIFICATION -ErrorAction SilentlyContinue
if ($isolateRouting) {
    $env:VALHALLA_URL = "http://127.0.0.1:59999"
}
$testExitCode = 0
try {
    .\.venv\Scripts\python.exe -m pytest -v
    $testExitCode = $LASTEXITCODE
} finally {
    if ($null -eq $previousValhallaUrl) {
        Remove-Item Env:VALHALLA_URL -ErrorAction SilentlyContinue
    } else {
        $env:VALHALLA_URL = $previousValhallaUrl
    }
    if ($null -eq $previousPostgisFlag) {
        Remove-Item Env:RUN_POSTGIS_DETAIL_VERIFICATION -ErrorAction SilentlyContinue
    } else {
        $env:RUN_POSTGIS_DETAIL_VERIFICATION = $previousPostgisFlag
    }
}
if ($testExitCode -ne 0) {
    throw "Pytest failed with exit code $testExitCode"
}
```

On Linux/WSL2, environment changes apply to the test process only. Use the
unavailable endpoint only while PR #38 remains unmerged; after merge, omit the
`VALHALLA_URL` assignment:

```bash
# Before PR #38 merges:
env -u RUN_POSTGIS_DETAIL_VERIFICATION \
  VALHALLA_URL=http://127.0.0.1:59999 \
  .venv/bin/python -m pytest -v

# After PR #38 merges:
env -u RUN_POSTGIS_DETAIL_VERIFICATION .venv/bin/python -m pytest -v
```

Never save the test-only unavailable URL in `.env`. The pre-merge workaround
exists because road-network times can change candidate selection in tests with
fixed Haversine expectations; it is not needed once PR #38's deterministic
routing mocks are merged.

Run Ruff after pytest:

```powershell
.\.venv\Scripts\python.exe -m ruff check .
```

```bash
.venv/bin/python -m ruff check .
```

### Known dependency warnings

The MCLP solver passes `threads=1` to `scipy.optimize.milp`. SciPy currently
warns that `threads` is not one of its recognized option names, then forwards
the option to HiGHS, where it controls solver threading. This warning is
diagnostic rather than a failed solve; tests and solver status should still be
checked. No solver behavior or dependency version is changed to hide it.

The test client can emit a `StarletteDeprecationWarning` because
`starlette.testclient` currently uses `httpx`; Starlette recommends its
`httpx2` integration instead. The warning concerns the test-client integration,
not serving API requests. Tests continue to run with the declared `httpx`
dependency today, but future Starlette releases may remove this compatibility.
Revisit the test-client dependency only when supported FastAPI/Starlette
versions and the replacement integration are confirmed; do not suppress the
warning indiscriminately.

### Isolated PostGIS verification (separate opt-in workflow)

The PostGIS detail test writes temporary records and removes them in a
`finally` block. Run it only against the isolated `evbharat_test` database,
never the development database. Do not combine this workflow with ordinary
regression testing. If the test database does not exist, create it once using
the configured local PostgreSQL role (the example configuration uses
`evbharat`):

```powershell
docker exec evbharat-postgis psql -U evbharat -d postgres -c "CREATE DATABASE evbharat_test;"
```

The following process-local wrapper reads credentials from `.env` without
printing them, verifies the connected database name, applies migrations only
to `evbharat_test`, then runs the opt-in test:

```powershell
@'
import os
import subprocess
import sys
from dotenv import dotenv_values
from sqlalchemy import create_engine, text
from sqlalchemy.engine import URL

config = dotenv_values(".env")
url = URL.create(
    "postgresql+psycopg",
    username=config["POSTGRES_USER"],
    password=config["POSTGRES_PASSWORD"],
    host="localhost",
    port=5432,
    database="evbharat_test",
)
with create_engine(url).connect() as connection:
    target = connection.scalar(text("SELECT current_database()"))
if target != "evbharat_test":
    raise SystemExit(f"Refusing unexpected database target: {target}")
print(f"Verified isolated database: {target}")

env = os.environ.copy()
env["DATABASE_URL"] = url.render_as_string(hide_password=False)
env["RUN_POSTGIS_DETAIL_VERIFICATION"] = "1"
for args in (
    ["-m", "alembic", "upgrade", "head"],
    [
        "-m",
        "pytest",
        "-v",
        "tests/integration/test_api.py::test_detail_endpoints_against_postgis",
    ],
):
    subprocess.run([sys.executable, *args], env=env, check=True)
'@ | .\.venv\Scripts\python.exe -
```

The wrapper verifies `SELECT current_database()` before running Alembic or the
opt-in test and supplies the test-only environment variables to child
processes. It does not print credentials.

## Frontend status

`apps/web` is not a runnable React application yet: its `package.json` is empty,
and the Vite config, entry points, and API module are empty placeholders. There
is no `npm install` or `npm run dev` command to use. Do not treat the planned
browser interface as implemented.

## Safe shutdown and troubleshooting

Stop the API with `Ctrl+C`. Stop containers without removing persistent data:

```powershell
docker compose --env-file .env -f infra/docker-compose.yml stop db
docker compose --env-file .env -f infra/docker-compose.yml --profile routing stop valhalla
```

Do not use `docker compose down -v` or remove named volumes to stop the
services. For startup diagnostics:

```powershell
docker compose --env-file .env -f infra/docker-compose.yml ps
docker compose --env-file .env -f infra/docker-compose.yml logs --tail 100 db
docker compose --env-file .env -f infra/docker-compose.yml --profile routing logs --tail 100 valhalla
```

If `/health` fails, confirm that PostGIS is healthy and `DATABASE_URL` matches
the Compose database configuration. If road routing is unavailable, check the
Valhalla health endpoint and the process-local `VALHALLA_URL`; optimisation can
fall back to Haversine estimates.

## GitHub contribution and branch workflow

Start from an up-to-date `main` branch and create a uniquely named feature
branch. Do not work directly on `main`:

```powershell
git status --short --branch
git fetch origin
git switch main
git pull --ff-only origin main
git switch -c feature/your-name-task
```

Review and stage only the intended repository-relative paths:

```powershell
git diff --check
git diff
git add README.md docs/development-guide.md docs/demo-runbook.md
git diff --cached --check
git diff --cached
git status --short --branch
```

After tests pass, commit and push the feature branch normally, then open a pull
request targeting `main` and follow repository review and branch-protection
checks:

```powershell
git commit -m "docs: describe your change"
git push -u origin feature/your-name-task
```

Never force-push, commit `.env` or credentials, or bypass required review.
