# MVP Demo Runbook

Use this runbook to demonstrate the implemented backend. Complete the
[backend setup guide](development-guide.md) first; it covers Python, `.env`,
PostGIS, migrations, optional Valhalla, tests, and safe shutdown.

## Start

From the repository root, start PostGIS if it is stopped:

```powershell
docker compose --env-file .env -f infra/docker-compose.yml up -d db
.\.venv\Scripts\python.exe -m alembic upgrade head
```

The demo runs FastAPI on the host, so its `DATABASE_URL` should use
`127.0.0.1:5432`, matching the PostGIS host-port binding. If FastAPI is later
containerized, connect to the Compose service name `db:5432` instead; loopback
inside the API container points back to that container. See the
[development guide](development-guide.md) for connection details.

If a prepared local Valhalla graph is available, start the optional service.
Otherwise omit this command; the optimiser may use its Haversine fallback.

```powershell
docker compose --env-file .env -f infra/docker-compose.yml --profile routing up -d valhalla
```

In the terminal that will run FastAPI, set the routing URL only when Valhalla is
running, then start the server:

```powershell
.\.venv\Scripts\Activate.ps1
# Use this assignment only when Valhalla is running:
$env:VALHALLA_URL = "http://localhost:8002"
python -m uvicorn app.main:app --app-dir services/api --reload --reload-dir services/api
```

If Valhalla is not running, omit the assignment. To clear an inherited override
in that terminal, run `Remove-Item Env:VALHALLA_URL -ErrorAction SilentlyContinue`.

## Verify the API

In another PowerShell terminal:

```powershell
Invoke-RestMethod -Uri "http://127.0.0.1:8000/"
Invoke-RestMethod -Uri "http://127.0.0.1:8000/health"
```

Open `http://127.0.0.1:8000/docs` for Swagger UI. The registered API includes
station and zone GeoJSON, optimisation, and GeoJSON/CSV export routes. Analytics
endpoints are not implemented; verify their absence in the OpenAPI paths rather
than treating the draft contract as a live route list:

```powershell
$openapi = Invoke-RestMethod -Uri "http://127.0.0.1:8000/openapi.json"
$openapi.paths.PSObject.Properties.Name | Sort-Object
```

Check the station and zone list responses. An empty `features` array is valid
when no records have been loaded into the configured database:

```powershell
Invoke-RestMethod -Uri "http://127.0.0.1:8000/api/v1/stations?limit=5"
Invoke-RestMethod -Uri "http://127.0.0.1:8000/api/v1/zones?limit=5"
```

## Run optimisation and exports

The committed pilot candidates and boundaries are synthetic/sample inputs. The
result demonstrates endpoint behavior only; it is not a validated siting
recommendation.

```powershell
$body = @{
    budget_inr = 25000000
    max_travel_minutes = 15
    avg_speed_kmph = 25
} | ConvertTo-Json

Invoke-RestMethod `
    -Uri "http://127.0.0.1:8000/api/v1/optimisation/run" `
    -Method Post `
    -ContentType "application/json" `
    -Body $body

$geojson = Invoke-RestMethod `
    -Uri "http://127.0.0.1:8000/api/v1/exports/optimisation/geojson" `
    -Method Post `
    -ContentType "application/json" `
    -Body $body
$geojson.type
$geojson.metadata.routing_method

$csv = Invoke-RestMethod `
    -Uri "http://127.0.0.1:8000/api/v1/exports/optimisation/csv" `
    -Method Post `
    -ContentType "application/json" `
    -Body $body
($csv -split "`r?`n")[0]
```

The optimisation response is JSON; the exports return GeoJSON and CSV download
responses. See [api-contract.md](api-contract.md) for schemas and error
behavior. Road-network provenance is reported by the export when available;
the Haversine fallback is an estimate, not road routing.

## Data and scope caveats

- `data/sample/pune_pilot_zones.geojson` contains synthetic pilot boundaries.
- `data/candidates/pune_candidate_sites_sample.json` labels its candidate sites
  `synthetic_demo`.
- `data/sample/pune_stations_sample.json` is a sample, not a verified live
  charger inventory.
- Analytics endpoints, demand modelling, GAI, and a working browser frontend
  remain pending.
- Valhalla routing verifies road-network estimates for its downloaded snapshot;
  it does not verify station data, site feasibility, or current traffic.

## Offline readiness and external dependencies

Offline verification on 2026-12-07 confirmed that this machine has Python
3.13.14 and the application dependencies installed, the `postgis/postgis:16-3.7`
image cached, and the digest-pinned Valhalla 3.9.3 image and prepared graph
available in the persistent `valhalla_tiles` volume. PostGIS and Valhalla were
healthy; a local Pune-to-Mumbai matrix, optimization with both road routing and
Haversine fallback, and the API's GeoJSON and CSV exports passed. A fresh
PostgreSQL backup was restored into a separate disposable database and its
schema and records matched the source. These are machine-specific checks, not a
guarantee that a fresh clone has the images, database volume, or graph.

The backend and sample optimization can run without internet when the Python
environment, PostGIS image and data volume, and (for road routing) Valhalla
image and graph are already present. Internet is needed to clone the repository,
install missing packages or images, and obtain external source data such as the
documented OpenStreetMap extract. The API does not automatically download live
station data. FastAPI's `/docs` endpoint responds locally, but its Swagger UI
loads JavaScript and CSS from jsDelivr; use `/openapi.json` or direct local API
requests if those assets are unavailable.

There is no runnable frontend in `apps/web` yet: its entry points and Vite
configuration are empty, and there is no MapLibre dependency, bundled basemap,
or offline tile package. A browser map demo is therefore not available offline.
Do not represent the backend endpoints or Swagger UI as a completed frontend.

## Backup and restore

Keep database backups outside the repository and OneDrive, restrict access to
them, and record a SHA-256 checksum. The following PowerShell backup uses the
database container's own PostgreSQL tools; it does not print
credentials or write to the database. The commands use the Compose example
database role and database name `evbharat`; substitute your local values if
they differ.

```powershell
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backupDir = Join-Path $env:LOCALAPPDATA "GridNexus\backups"
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$backup = Join-Path $backupDir "evbharat-$stamp.dump"
if (Test-Path $backup) { throw "Refusing to overwrite an existing backup." }
$dbContainer = (docker compose --env-file .env -f infra/docker-compose.yml ps -q db).Trim()
if ($LASTEXITCODE -ne 0 -or -not $dbContainer) { throw "PostGIS container is not available." }
$containerDump = "/tmp/evbharat-$stamp.dump"
docker exec $dbContainer pg_dump -U evbharat -d evbharat -Fc -f $containerDump
if ($LASTEXITCODE -ne 0) { throw "Database backup failed." }
docker cp "$($dbContainer):$containerDump" $backup
if ($LASTEXITCODE -ne 0) { throw "Copying the backup failed." }
if ((Get-Item $backup).Length -le 0) { throw "Backup is empty." }
$listing = docker exec $dbContainer pg_restore --list $containerDump
if ($LASTEXITCODE -ne 0 -or -not $listing) { throw "Backup archive verification failed." }
Get-FileHash $backup -Algorithm SHA256
docker exec $dbContainer rm -f $containerDump
if ($LASTEXITCODE -ne 0) { throw "Could not remove the temporary container backup." }
```

For restore verification, choose a unique disposable database name; never
restore over `evbharat`. Copy the selected archive into the container, verify
the archive, create the disposable database, confirm its identity, and restore
only to that database:

```powershell
$recoveryDb = "evbharat_recovery_$(Get-Date -Format 'yyyyMMdd_HHmmss')"
$containerDump = "/tmp/recovery-$recoveryDb.dump"
$backup = Read-Host "Enter the full path to the verified .dump archive"
if (-not (Test-Path -LiteralPath $backup -PathType Leaf)) { throw "Backup archive was not found." }
$dbContainer = (docker compose --env-file .env -f infra/docker-compose.yml ps -q db).Trim()
if ($LASTEXITCODE -ne 0 -or -not $dbContainer) { throw "PostGIS container is not available." }
docker cp $backup "$($dbContainer):$containerDump"
if ($LASTEXITCODE -ne 0) { throw "Copying the archive failed." }
$listing = docker exec $dbContainer pg_restore --list $containerDump
if ($LASTEXITCODE -ne 0 -or -not $listing) { throw "Archive is not readable." }
$listing | Select-Object -First 10
docker exec $dbContainer createdb -U evbharat $recoveryDb
if ($LASTEXITCODE -ne 0) { throw "Could not create the disposable database." }
$identity = docker exec $dbContainer psql -U evbharat -d $recoveryDb -Atc "SELECT current_database();"
if ($LASTEXITCODE -ne 0 -or $identity -ne $recoveryDb) { throw "Disposable database identity did not match." }
docker exec $dbContainer pg_restore -U evbharat -d $recoveryDb $containerDump
if ($LASTEXITCODE -ne 0) { throw "Restore failed; preserve the database for investigation." }
docker exec $dbContainer psql -U evbharat -d $recoveryDb -c "SELECT current_database(); SELECT version_num FROM alembic_version; SELECT extversion FROM pg_extension WHERE extname = 'postgis'; SELECT count(*) FROM stations; SELECT count(*) FROM zones;"
```

Compare the verified identity, migration, PostGIS version, and record counts
with the intended backup baseline before any recovery decision. Only after
review, remove the disposable database you created and its temporary archive;
never target `evbharat`, delete Docker volumes, or use `docker compose down -v`.
For an actual database incident, stop application writes and preserve the
original volume. Have an operator review the verified restore and planned
connection change before directing the application to recovered data.

## Emergency recovery

| Failure | Safe response |
|---|---|
| Internet unavailable | Use only the already-installed environment, cached images, persistent database/graph volumes, and local sample inputs. If a required dependency is missing, postpone the demo rather than pulling unverified substitutes. |
| PostGIS will not start | Inspect `docker compose ... logs db`, check container health and `pg_isready`, and start only `db` after correcting the reported issue. Do not remove or reinitialize its volume. `/health` returns HTTP 503 when the configured database is unavailable. |
| Valhalla is unavailable | Inspect its health and logs; restart only the existing `valhalla` service if appropriate. Otherwise clear `VALHALLA_URL` in the API process environment and restart the API to use the Haversine estimate. Clearly label it as an estimate, not road routing. |
| Backend will not start | Check the active Python 3.13 environment, local `.env`/`DATABASE_URL`, PostGIS health, and Alembic status. Verify the database target before applying migrations; do not reset data to make startup succeed. |
| Frontend will not start | There is no runnable frontend to recover. Use direct API requests and the local OpenAPI JSON; Swagger UI's external assets may be unavailable offline. |
| Database corruption | Stop writes, preserve the original volume, verify a known backup, and restore into a uniquely named separate database for inspection. Do not overwrite the source database until recovery has been reviewed and authorized. |
| Laptop failure | A backup on the same laptop is not disaster recovery. Keep an encrypted, access-controlled copy on separate approved storage and record its checksum; restore secrets separately from the approved secret store, never from source control. |

Use the committed sample candidates and boundaries only as clearly labelled
synthetic demonstration data. They are not live observations or validated
planning recommendations. The web GIS, analytics/GAI endpoints, and live-data
ingestion remain integration dependencies, not verified demo features.

## Stop safely

Stop FastAPI with `Ctrl+C`, then stop only the services you started:

```powershell
docker compose --env-file .env -f infra/docker-compose.yml stop db
docker compose --env-file .env -f infra/docker-compose.yml --profile routing stop valhalla
```

These commands preserve the PostGIS and Valhalla named volumes. Do not use
`docker compose down -v` as a shutdown command.
