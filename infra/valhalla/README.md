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
Its regional coverage includes Pune District and the Mumbai-Pune corridor. The
extract listing was approximately 213 MB when this setup was prepared; the
`latest` file and its size change over time. For reproducible builds, choose a
date-stamped snapshot from the Geofabrik archive and record its exact URL,
retrieval date, and SHA-256 checksum. Do not commit the PBF.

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

1. Download the chosen date-stamped Geofabrik PBF to a local path outside the
   repository. Record and verify its SHA-256 hash:

   ```powershell
   Get-FileHash C:\path\outside\OneDrive\western-zone-YYYYMMDD.osm.pbf -Algorithm SHA256
   ```

2. Pull the pinned image and create (but do not start) the profiled service
   container, which creates the persistent volume:

   ```powershell
   docker compose --profile routing --env-file .env -f infra/docker-compose.yml pull valhalla
   docker compose --profile routing --env-file .env -f infra/docker-compose.yml create --no-deps valhalla
   ```

3. Copy the PBF into the mounted volume, then start only Valhalla:

   ```powershell
   docker cp C:\path\outside\OneDrive\western-zone-YYYYMMDD.osm.pbf evbharat-valhalla:/custom_files/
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
    sources = @(@{ lat = 18.5204; lon = 73.8567 })
    targets = @(@{ lat = 19.0760; lon = 72.8777 })
    costing = "auto"
    units = "kilometers"
} | ConvertTo-Json -Depth 5

Invoke-RestMethod `
    -Uri "http://127.0.0.1:8002/sources_to_targets" `
    -Method Post `
    -ContentType "application/json" `
    -Body $body
```

Confirm that the matrix contains a non-null time and distance. Valhalla also
supports `/status?verbose=true` to report tile presence and bounds when verbose
status is enabled in its configuration.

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
