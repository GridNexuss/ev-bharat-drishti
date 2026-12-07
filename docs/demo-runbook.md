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

## Stop safely

Stop FastAPI with `Ctrl+C`, then stop only the services you started:

```powershell
docker compose --env-file .env -f infra/docker-compose.yml stop db
docker compose --env-file .env -f infra/docker-compose.yml --profile routing stop valhalla
```

These commands preserve the PostGIS and Valhalla named volumes. Do not use
`docker compose down -v` as a shutdown command.
