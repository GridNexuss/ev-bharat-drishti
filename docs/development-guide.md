# EV-Bharat Drishti Backend Development Guide

This guide describes how to set up and run the backend on Windows using PowerShell.

## 1. Prerequisites

Install the following before starting:

- Git
- Python 3.13
- Docker Desktop with Docker Compose
- PowerShell 7 or Windows PowerShell
- PostgreSQL client tools (optional, for direct SQL checks)

Confirm the key tools:

```powershell
git --version
py -3.13 --version
docker --version
```

PowerShell will be run from the repository root unless a command says otherwise.

## 2. Clone the repository

Clone the GridNexus repository and enter it:

```powershell
git clone https://github.com/GridNexuss/ev-bharat-drishti.git
Set-Location ev-bharat-drishti
```

If you already cloned the repository, switch to its local directory:

```powershell
Set-Location C:\path\to\ev-bharat-drishti
```

Verify that Git points to the expected repository:

```powershell
git remote -v
git status --short --branch
```

## 3. Create the local environment file

Create `.env` from the tracked example only if it does not already exist. This preserves any local configuration:

```powershell
if (-not (Test-Path .env)) {
    Copy-Item .env.example .env
} else {
    Write-Host ".env already exists; leaving it unchanged."
}
```

`.env` is local-only and is excluded by `.gitignore`. Review its values locally and change development credentials if needed. Do not commit `.env` or share its contents.

The project loads `.env` for database configuration, including `DATABASE_URL`. The Docker Compose PostgreSQL service also reads its database settings from the root `.env` file. Keep the PostgreSQL user, password, and database name in the Compose settings consistent with the credentials and database in `DATABASE_URL`; both configurations must connect to the same database.

Verify Docker Compose is available:

```powershell
docker compose --env-file .env -f infra/docker-compose.yml version
```

## 4. Create a Python 3.13 virtual environment

Create the environment in the repository:

```powershell
py -3.13 -m venv .venv
```

Activate it in PowerShell:

```powershell
.\.venv\Scripts\Activate.ps1
```

If PowerShell blocks activation, allow scripts for the current process and retry:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\.venv\Scripts\Activate.ps1
```

Verify the interpreter and environment:

```powershell
python --version
python -c "import sys; print(sys.executable)"
```

The reported Python version must be 3.13.x. Keep the virtual environment activated for dependency installation and backend commands.

## 5. Install project dependencies

Upgrade the packaging tools, then install the project in editable mode with development dependencies:

```powershell
python -m pip install --upgrade pip setuptools wheel
python -m pip install -e ".[dev]"
```

Do not install dependencies with a globally active, unrelated Python environment.

## 6. Start PostgreSQL and PostGIS

Start Docker Desktop, then start the database from the repository root:

```powershell
docker compose --env-file .env -f infra/docker-compose.yml up -d db
```

This uses the existing `postgis/postgis:16-3.7` service named `db`. It maps PostgreSQL to port `5432` and persists data in the Compose-managed `postgres_data` volume.

If Docker reports that required environment values are missing, make sure `.env` exists and contains matching local database settings.

## 7. Check database health

Watch container status:

```powershell
docker compose --env-file .env -f infra/docker-compose.yml ps
```

The `db` service should become `healthy`.

Run PostgreSQL readiness explicitly:

```powershell
docker exec evbharat-postgis pg_isready -U evbharat -d evbharat
```

You may replace the example database name and user locally if you changed `.env`. Do not use or print credentials in shared command output.

Follow startup logs if the service is not ready:

```powershell
docker compose --env-file .env -f infra/docker-compose.yml logs -f db
```

Press `Ctrl+C` to stop following logs.

## 8. Enable and verify PostGIS

Create the extension if it is not already present:

```powershell
docker exec evbharat-postgis psql -U evbharat -d evbharat -c "CREATE EXTENSION IF NOT EXISTS postgis;"
```

Verify the installed PostGIS version:

```powershell
docker exec evbharat-postgis psql -U evbharat -d evbharat -c "SELECT PostGIS_Full_Version();"
```

You can also list available extension details:

```powershell
docker exec evbharat-postgis psql -U evbharat -d evbharat -c "SELECT extname, extversion FROM pg_extension WHERE extname = 'postgis';"
```

The final command should show `postgis` and an installed version.

## 9. Start the FastAPI server

With the virtual environment activated and PostgreSQL running, start the API from the repository root:

```powershell
python -m uvicorn app.main:app --app-dir services/api --reload --reload-dir services/api
```

The server normally listens on `http://127.0.0.1:8000`.

Keep this terminal open. Stop the server with `Ctrl+C`.

## 10. Available API endpoints

With the server running, open these URLs:

| URL | Purpose |
|---|---|
| `http://127.0.0.1:8000/` | Service name and API version |
| `http://127.0.0.1:8000/health` | Database-backed health check |
| `http://127.0.0.1:8000/docs` | Swagger UI and interactive API documentation |

You can verify the endpoints with PowerShell:

```powershell
Invoke-RestMethod -Uri "http://127.0.0.1:8000/"
Invoke-RestMethod -Uri "http://127.0.0.1:8000/health"
```

The `/health` endpoint performs `SELECT 1` against the configured database. It returns HTTP 503 if the database is unavailable.

## 11. Run backend integration tests

Run the integration test module with the virtual environment activated:

```powershell
python -m pytest tests/integration/test_api.py
```

To run the complete configured test suite:

```powershell
python -m pytest
```

The integration tests use FastAPI's test client and replace the database dependency with an isolated stub, so they do not require a live database query.

## 12. Run Ruff checks

Check the project with Ruff:

```powershell
python -m ruff check .
```

To show which files Ruff would reformat:

```powershell
python -m ruff format --check .
```

Apply Ruff formatting only after reviewing the proposed formatting scope:

```powershell
python -m ruff format .
```

## 13. Stop and restart services safely

Stop FastAPI with `Ctrl+C` in the server terminal.

Stop the PostgreSQL container without deleting its data:

```powershell
docker compose --env-file .env -f infra/docker-compose.yml stop db
```

Restart the stopped container:

```powershell
docker compose --env-file .env -f infra/docker-compose.yml start db
```

To remove the container and network while preserving the named database volume:

```powershell
docker compose --env-file .env -f infra/docker-compose.yml down
```

To remove the database data as well, only perform this intentionally destructive reset:

```powershell
docker compose --env-file .env -f infra/docker-compose.yml down -v
```

After the reset, start the database again and enable PostGIS as described above.

When finished, deactivate the Python environment:

```powershell
deactivate
```

## 14. GitHub branch, commit, push, and Pull Request workflow

Before starting work, confirm the repository and current branch:

```powershell
git rev-parse --show-toplevel
git branch --show-current
git status --short --branch
```

Update your local `main` branch before starting work:

```powershell
git switch main
git pull --ff-only origin main
```

Each teammate should create their own uniquely named feature branch from `main`. Replace `your-name` with a unique identifier:

```powershell
git switch -c docs/your-name-backend-setup
```

Review changes before staging:

```powershell
git diff
git diff --check
```

Stage only the documentation or source files intended for the task:

```powershell
git add docs/development-guide.md
```

Before committing, verify staged files and exclude local secrets and generated paths:

```powershell
git status
git diff --cached
git diff --cached --stat
```

Create a commit only after the user approves the final changes:

```powershell
git commit -m "docs: complete backend development guide"
```

Push your feature branch only after approval:

```powershell
git push -u origin docs/your-name-backend-setup
```

After pushing, create a Pull Request through GitHub's website:

1. Open the repository on GitHub.
2. Select **Pull requests** → **New pull request**.
3. Select `main` as the base branch and your feature branch as the head branch.
4. Review the changes, enter a title and description, and create the Pull Request.

Do not commit or stage `.env`, `.venv`, or generated artifacts. `.env`, `.venv`, caches, and common Python build outputs are excluded by `.gitignore`.
