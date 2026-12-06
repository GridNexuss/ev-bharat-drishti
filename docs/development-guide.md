# Backend Setup and Development Guide

This guide covers the implemented backend MVP on Windows using PowerShell. Run
commands from the repository root unless noted otherwise.

## Prerequisites

- Git
- Python 3.13 (`pyproject.toml` requires `>=3.13,<3.14`)
- Docker Desktop with Docker Compose v2
- PowerShell (Windows PowerShell 5.1 or later)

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

`.env` is local-only and must not be committed or shared. Review it locally:
set a development password and keep `POSTGRES_DB`, `POSTGRES_USER`,
`POSTGRES_PASSWORD`, and `DATABASE_URL` consistent. Do not replace an existing
`.env` automatically.

Create and install the project environment:

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip setuptools wheel
python -m pip install -e ".[dev]"
```

If PowerShell blocks activation, allow scripts for this process only and retry:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\.venv\Scripts\Activate.ps1
```

Verify the interpreter and Compose configuration without printing environment
values:

```powershell
python --version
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

`VALHALLA_URL` is read from the process environment when the routing module is
imported; a `.env` entry alone does not set it. If Valhalla is not running, leave
the variable unset and the routing integration can use its Haversine fallback.
That fallback is an estimate, not road-network routing.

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

Example station ingestion from a locally obtained, reviewed CSV:

```python
from pathlib import Path

from app.database.session import engine
from services.etl.ingestion.station_importer import ingest_stations_csv
from services.etl.loading.postgis_loader import load_stations_to_postgis
from services.etl.validation.qa_checks import run_station_qa_pipeline

records = ingest_stations_csv(
    Path("data/raw/your-source.csv"),
    source_name="Your documented source",
    source_url="https://example.invalid/source",
)
qa_result = run_station_qa_pipeline(records)
load_result = load_stations_to_postgis(engine, qa_result["records"])
print(qa_result["summary"], load_result)
```

This code writes to the database selected by `DATABASE_URL`; check that target
and review the source, QA summary, and rows before running it. By default, only
QA-passed station records are loaded. The loaders upsert data and should not be
used to present sample records as verified infrastructure.

## Tests and lint

Run the complete test suite and Ruff:

```powershell
$previousValhallaUrl = $env:VALHALLA_URL
$env:VALHALLA_URL = "http://127.0.0.1:59999"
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
}
if ($testExitCode -ne 0) {
    throw "Pytest failed with exit code $testExitCode"
}

.\.venv\Scripts\python.exe -m ruff check .
```

The temporary unavailable loopback URL keeps routing-dependent fixture
expectations deterministic when a live Valhalla service is running. It is
process-local, is restored immediately, and must not be written to `.env`.
Live Valhalla optimization can select different sites because it uses actual
road-network travel times.

The PostGIS detail test is opt-in. It writes temporary records and removes them
in a `finally` block. Use only the isolated `evbharat_test` database, never the
development database. If the test database does not exist, create it once using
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
