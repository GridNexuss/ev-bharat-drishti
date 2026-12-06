# Local Valhalla routing

This optional service builds and serves road-network routing data for the Pune
pilot. It is isolated behind the Compose `routing` profile; the existing
PostGIS service and `postgres_data` volume are unchanged.

## Image and data provenance

The service uses the official Valhalla scripted image pinned to version 3.9.3
and its verified multi-platform registry manifest:

```text
ghcr.io/valhalla/valhalla-scripted:3.9.3@sha256:d438516425e785442562852d2f38d048478b6895bb15850491b81332f85bc4be
```

The [Valhalla 3.9.3 Docker documentation](https://github.com/valhalla/valhalla/blob/3.9.3/docker/README.md)
describes the scripted image's `/custom_files` storage and supported build
variables. Its 3.9.3 manifest includes Linux/amd64 and Linux/arm64 images.

Use the [Geofabrik Western Zone OSM PBF extract](https://download.geofabrik.de/asia/india/western-zone.html).
Its published regional boundary covers Pune District and the Mumbai-Pune
corridor. The local verification used this dated snapshot:

| Property | Value |
|---|---|
| File | `western-zone-261205.osm.pbf` |
| Source URL | `https://download.geofabrik.de/asia/india/western-zone/western-zone-261205.osm.pbf` |
| Geofabrik modified | 2026-12-05 23:56:58 UTC |
| Retrieved | 2026-12-06 13:52:47 +05:30 |
| Size | 223,350,238 bytes |
| Published MD5 | `68060663946f7ffb4837ebd445de9da6` (verified) |
| SHA-256 | `36b41f801fdf96bb4760f1a3f5cfbbb5e32cd85c6b3a9b429776f63f2e2e8be7` |

Keep the PBF outside the repository and OneDrive. Do not commit it.

OpenStreetMap data is licensed under the
[Open Data Commons Open Database License (ODbL)](https://www.openstreetmap.org/copyright).
Attribute the data as **© OpenStreetMap contributors** and retain the ODbL
notice when redistributing data or derived databases.

## Storage and first startup

The `valhalla_tiles` named volume mounted at `/custom_files` persists the source
PBF, configuration, and generated graph tiles across container restarts. The
repository is in OneDrive, so keep the PBF in a local staging directory outside
the repository and copy it into the Docker volume. The global `*.pbf` ignore
rule and the Valhalla-specific ignore rules are additional safeguards.

1. Download the recorded snapshot outside the repository and OneDrive. Compare
   its MD5 to Geofabrik's published checksum and record its SHA-256:

   ```powershell
   $datasetUrl = "https://download.geofabrik.de/asia/india/western-zone/western-zone-261205.osm.pbf"
   $localPbf = Join-Path $env:LOCALAPPDATA "EVBharatValhalla\western-zone-261205.osm.pbf"
   New-Item -ItemType Directory -Force -Path (Split-Path $localPbf) | Out-Null
   if (-not (Test-Path $localPbf)) {
       curl.exe --fail --location --output $localPbf $datasetUrl
       if ($LASTEXITCODE -ne 0) { throw "PBF download failed." }
   }
   $expectedMd5 = ((Invoke-RestMethod -Uri "$datasetUrl.md5") -split "\s+")[0]
   $actualMd5 = (Get-FileHash $localPbf -Algorithm MD5).Hash.ToLowerInvariant()
   if ($actualMd5 -ne $expectedMd5) { throw "Published MD5 does not match." }
   Get-FileHash $localPbf -Algorithm SHA256
   ```

2. Pull the pinned image and create (but do not start) the profiled service
   container, which creates the persistent volume:

   ```powershell
   docker compose --profile routing --env-file .env -f infra/docker-compose.yml pull valhalla
   docker compose --profile routing --env-file .env -f infra/docker-compose.yml up --no-start --no-deps valhalla
   ```

3. Copy the PBF into the mounted volume, then start only Valhalla:

   ```powershell
   docker cp $localPbf evbharat-valhalla:/custom_files/
   docker compose --profile routing --env-file .env -f infra/docker-compose.yml up -d --no-deps valhalla
   ```

The first startup builds graph tiles and may take a while. The service has no
automatic restart policy, so a failed initial build will not restart in a loop.
Inspect its logs with:

```powershell
docker compose --profile routing --env-file .env -f infra/docker-compose.yml logs valhalla
```

The service sets `server_threads=1`, disables elevation, admin-database,
time-zone, and default-speed-config builds, and keeps the generated tile tar.
These are supported lowercase environment variables in the upstream 3.9.3
scripts. In particular, `use_default_speeds_config=False` prevents the image
from fetching the mutable default-speed JSON during startup.

The upstream documentation states that the admin database supports driving-side
and border-crossing behavior. It is disabled here to reduce optional build
work; validate Pune routing carefully, and enable `build_admins` if routing
semantics require it. Time-zone data is also disabled because the current
matrix requests do not supply a departure time. Elevation is not used by this
application.

## Health and route verification

Check Compose health and the basic HTTP status endpoint:

```powershell
docker compose --profile routing --env-file .env -f infra/docker-compose.yml ps valhalla
Invoke-RestMethod -Uri "http://127.0.0.1:8002/status"
```

The `/status` response confirms the service is responding; a real matrix
request verifies that tiles are loaded and the Pune/Mumbai coverage is usable:

```powershell
$body = @{
    sources = @(
        @{ lat = 18.5204; lon = 73.8567 },
        @{ lat = 19.0760; lon = 72.8777 }
    )
    targets = @(
        @{ lat = 19.0760; lon = 72.8777 },
        @{ lat = 18.5204; lon = 73.8567 }
    )
    costing = "auto"
    units = "kilometers"
} | ConvertTo-Json -Depth 5

$matrix = Invoke-RestMethod `
    -Uri "http://127.0.0.1:8002/sources_to_targets" `
    -Method Post `
    -ContentType "application/json" `
    -Body $body

foreach ($cell in @($matrix.sources_to_targets[0][0], $matrix.sources_to_targets[1][1])) {
    $time = [double]$cell.time
    $distance = [double]$cell.distance
    if ($null -eq $cell.time -or [double]::IsNaN($time) -or [double]::IsInfinity($time) -or $time -le 0) {
        throw "Matrix response has an invalid travel time."
    }
    if ($null -eq $cell.distance -or [double]::IsNaN($distance) -or [double]::IsInfinity($distance) -or $distance -le 0) {
        throw "Matrix response has an invalid distance."
    }
}
```

On 2026-12-06, the dated snapshot above returned HTTP 200 from `/status`
(Valhalla 3.9.3). The Pune-to-Mumbai matrix cell returned 6,560 seconds and
141.54 km; Mumbai-to-Pune returned 6,531 seconds and 141.20 km. A local
optimisation run and its GeoJSON and CSV exports reported
`valhalla_road_network`. These are verification results for that snapshot, not
traffic-sensitive ETA guarantees. The first graph build completed without
restarts or OOM; sampled peak Valhalla container memory was about 3.2 GiB with
one build thread.

Valhalla also supports `/status?verbose=true` to report tile presence and
bounds when verbose status is enabled in its configuration.

The backend defaults to `http://localhost:8002`. `VALHALLA_URL` is read with
`os.getenv` when the routing module is imported; putting it in `.env` does not
export it into the backend process. Set it in the PowerShell session before
starting the backend:

```powershell
$env:VALHALLA_URL = "http://localhost:8002"
python -m uvicorn app.main:app --app-dir services/api --reload --reload-dir services/api
```

Restart the backend after changing the value. The optimization pipeline keeps
its Haversine fallback. Exports report the routing method actually used:
`valhalla_road_network` or `haversine_circuity_estimate`.

## Stop and preserve graph data

Stop or restart only Valhalla; these commands do not stop PostGIS:

```powershell
docker compose --profile routing --env-file .env -f infra/docker-compose.yml stop valhalla
docker compose --profile routing --env-file .env -f infra/docker-compose.yml start valhalla
```

The `valhalla_tiles` volume remains intact. Do not use `docker compose down -v`
or remove the `valhalla_tiles` volume if you want to preserve the graph and its
source PBF.
