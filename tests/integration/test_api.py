import os
from uuid import uuid4

import pytest
from app.core.config import Settings
from app.database.models import DataSource, Station, Zone
from app.database.session import SessionLocal, get_db
from app.main import app
from fastapi import FastAPI
from fastapi.testclient import TestClient
from geoalchemy2.elements import WKTElement
from sqlalchemy import delete
from sqlalchemy.dialects import postgresql
from sqlalchemy.exc import OperationalError, ProgrammingError
from sqlalchemy.exc import TimeoutError as SQLAlchemyTimeoutError


class StubResult:
    """Fake SQLAlchemy result for isolated API tests."""

    def __init__(self, row=None, total=0):
        self.row = row
        self.total = total

    def scalar_one(self):
        return self.total

    def mappings(self):
        return self

    def all(self):
        return [] if self.row is None else [self.row]

    def one_or_none(self):
        return self.row


class StubSession:
    """Fake database session for isolated API tests."""

    def __init__(self):
        self.row = None
        self.statements = []
        self.total = 0
        self.error = None

    def execute(self, statement):
        self.statements.append(statement)
        if self.error is not None:
            raise self.error
        return StubResult(self.row, self.total)


@pytest.fixture
def database_stub():
    return StubSession()


@pytest.fixture
def client(database_stub):
    original_overrides = app.dependency_overrides.copy()

    def override_get_db():
        yield database_stub

    app.dependency_overrides[get_db] = override_get_db

    try:
        with TestClient(app) as test_client:
            yield test_client
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(original_overrides)


@pytest.fixture
def non_raising_client():
    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client


def _raise_unexpected_runtime_error(_payload):
    raise RuntimeError("private internal exception detail")


def test_root_endpoint(client):
    response = client.get("/")

    assert response.status_code == 200
    assert response.json() == {
        "name": "EV-Bharat Drishti",
        "version": "0.1.0",
        "docs": "/docs",
    }


def test_cors_allows_local_vite_origin(client):
    response = client.get(
        "/",
        headers={"Origin": "http://localhost:5173"},
    )

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"


def test_cors_allows_localhost_ip_origin(client):
    response = client.get(
        "/",
        headers={"Origin": "http://127.0.0.1:5173"},
    )

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://127.0.0.1:5173"


def test_cors_does_not_allow_unconfigured_origin(client):
    response = client.get(
        "/",
        headers={"Origin": "https://untrusted.example"},
    )

    assert response.status_code == 200
    assert "access-control-allow-origin" not in response.headers


def test_cors_rejects_preflight_from_unconfigured_origin(client):
    response = client.options(
        "/api/v1/optimisation/run",
        headers={
            "Origin": "https://untrusted.example",
            "Access-Control-Request-Method": "POST",
        },
    )

    assert response.status_code == 400
    assert "access-control-allow-origin" not in response.headers


def test_cors_rejects_preflight_for_unsupported_method(client):
    response = client.options(
        "/api/v1/optimisation/run",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "DELETE",
        },
    )

    assert response.status_code == 400
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"
    assert b"Disallowed CORS method" in response.content


def test_cors_preflight_allows_supported_method_and_headers(client):
    response = client.options(
        "/api/v1/optimisation/run",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization,content-type",
        },
    )

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"
    assert "POST" in response.headers["access-control-allow-methods"]
    allowed_headers = response.headers["access-control-allow-headers"].lower()
    assert "authorization" in allowed_headers
    assert "content-type" in allowed_headers
    assert "access-control-allow-credentials" not in response.headers


def test_unexpected_runtime_error_returns_generic_500(
    non_raising_client, monkeypatch
):
    monkeypatch.setattr(
        "app.api.v1.endpoints.optimisation.execute_pune_optimisation_with_routing",
        _raise_unexpected_runtime_error,
    )

    response = non_raising_client.post(
        "/api/v1/optimisation/run",
        json={"budget_inr": 1},
    )

    assert response.status_code == 500
    assert response.json() == {"detail": "Internal server error"}
    assert "private internal exception detail" not in response.text


def test_unexpected_500_has_cors_headers_for_allowed_origin(
    non_raising_client, monkeypatch
):
    monkeypatch.setattr(
        "app.api.v1.endpoints.optimisation.execute_pune_optimisation_with_routing",
        _raise_unexpected_runtime_error,
    )

    response = non_raising_client.post(
        "/api/v1/optimisation/run",
        json={"budget_inr": 1},
        headers={"Origin": "http://localhost:5173"},
    )

    assert response.status_code == 500
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"
    assert "access-control-allow-credentials" not in response.headers


def test_unexpected_500_has_no_cors_header_for_untrusted_origin(
    non_raising_client, monkeypatch
):
    monkeypatch.setattr(
        "app.api.v1.endpoints.optimisation.execute_pune_optimisation_with_routing",
        _raise_unexpected_runtime_error,
    )

    response = non_raising_client.post(
        "/api/v1/optimisation/run",
        json={"budget_inr": 1},
        headers={"Origin": "https://untrusted.example"},
    )

    assert response.status_code == 500
    assert "access-control-allow-origin" not in response.headers


def test_unexpected_500_without_origin_has_no_cors_headers(
    non_raising_client, monkeypatch
):
    monkeypatch.setattr(
        "app.api.v1.endpoints.optimisation.execute_pune_optimisation_with_routing",
        _raise_unexpected_runtime_error,
    )

    response = non_raising_client.post(
        "/api/v1/optimisation/run",
        json={"budget_inr": 1},
    )

    assert response.status_code == 500
    assert "access-control-allow-origin" not in response.headers


def test_openapi_and_fastapi_app_interface_remain_available(client):
    assert isinstance(app, FastAPI)

    response = client.get("/openapi.json")

    assert response.status_code == 200
    assert "/api/v1/optimisation/run" in response.json()["paths"]
    assert "/api/v1/exports/optimisation/geojson" in response.json()["paths"]


def test_cors_origins_load_from_environment(monkeypatch):
    monkeypatch.setenv(
        "CORS_ALLOWED_ORIGINS",
        '["http://localhost:5173","https://web.example"]',
    )

    settings = Settings(
        _env_file=None,
        database_url="postgresql://user:pass@localhost/db",
    )

    assert settings.cors_allowed_origins == [
        "http://localhost:5173",
        "https://web.example",
    ]


def test_cors_configuration_rejects_wildcard_origin():
    with pytest.raises(ValueError, match="must not include a wildcard"):
        Settings(
            _env_file=None,
            database_url="postgresql://user:pass@localhost/db",
            cors_allowed_origins=["*"],
        )


def test_health_endpoint(client):
    response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {
        "status": "healthy",
        "database": "connected",
        "service": "ev-bharat-drishti-api",
    }


def test_health_endpoint_returns_503_when_database_is_unavailable(
    client, database_stub
):
    database_stub.error = OperationalError(
        "SELECT 1",
        {},
        ConnectionError("database password must not be returned"),
    )

    response = client.get("/health")

    assert response.status_code == 503
    assert response.json() == {"detail": "Database unavailable"}
    assert "SELECT" not in response.text
    assert "password" not in response.text


def test_database_connectivity_failure_returns_503(client, database_stub):
    database_stub.error = OperationalError(
        "SELECT sensitive_column FROM stations",
        {},
        ConnectionError("connection refused"),
    )

    response = client.get("/api/v1/stations")

    assert response.status_code == 503
    assert response.json() == {"detail": "Database unavailable"}
    assert "SELECT" not in response.text
    assert "connection refused" not in response.text


def test_database_pool_timeout_returns_503(client, database_stub):
    database_stub.error = SQLAlchemyTimeoutError("pool timeout details")

    response = client.get("/api/v1/zones")

    assert response.status_code == 503
    assert response.json() == {"detail": "Database unavailable"}
    assert "pool timeout details" not in response.text


def test_unexpected_database_error_returns_generic_500(client, database_stub):
    database_stub.error = ProgrammingError(
        "SELECT secret FROM stations",
        {},
        RuntimeError("database credential detail"),
    )

    response = client.get("/api/v1/stations")

    assert response.status_code == 500
    assert response.json() == {"detail": "Internal server error"}
    assert "SELECT" not in response.text
    assert "credential" not in response.text


def test_unexpected_operational_database_error_returns_generic_500(
    client, database_stub
):
    database_stub.error = OperationalError(
        "SELECT * FROM missing_table",
        {},
        RuntimeError("no such table: missing_table"),
    )

    response = client.get("/api/v1/stations")

    assert response.status_code == 500
    assert response.json() == {"detail": "Internal server error"}
    assert "missing_table" not in response.text


def test_stations_endpoint_returns_geojson_collection(client):
    response = client.get("/api/v1/stations?limit=5&offset=0")

    assert response.status_code == 200
    assert response.json() == {
        "type": "FeatureCollection",
        "features": [],
        "pagination": {
            "limit": 5,
            "offset": 0,
            "returned": 0,
            "total": 0,
        },
    }


def test_zones_endpoint_returns_geojson_collection(client):
    response = client.get("/api/v1/zones?limit=5&offset=0")

    assert response.status_code == 200
    assert response.json() == {
        "type": "FeatureCollection",
        "features": [],
        "pagination": {
            "limit": 5,
            "offset": 0,
            "returned": 0,
            "total": 0,
        },
    }


def test_stations_reject_invalid_bbox(client):
    response = client.get("/api/v1/stations?bbox=invalid")

    assert response.status_code == 422


def test_stations_reject_reversed_bbox(client):
    response = client.get(
        "/api/v1/stations?bbox=75,19,73,18"
    )

    assert response.status_code == 422


def test_stations_reject_invalid_power_range(client):
    response = client.get(
        "/api/v1/stations?min_power_kw=100&max_power_kw=50"
    )

    assert response.status_code == 422


def test_stations_reject_limit_above_maximum(client):
    response = client.get("/api/v1/stations?limit=501")

    assert response.status_code == 422


@pytest.mark.parametrize(
    "path",
    [
        "/api/v1/stations?limit=0",
        "/api/v1/stations?offset=-1",
        "/api/v1/zones?limit=501",
        "/api/v1/zones?offset=-1",
    ],
)
def test_station_and_zone_lists_reject_invalid_pagination(client, path):
    response = client.get(path)

    assert response.status_code == 422


def test_station_pagination_total_counts_filtered_rows_before_page(
    client, database_stub
):
    database_stub.total = 4
    database_stub.row = {
        "id": 7,
        "station_name": "Test station",
        "operator": None,
        "connectors": [],
        "total_power_kw": None,
        "reported_status": "unknown",
        "qa_status": "passed",
        "qa_flags": [],
        "source_id": None,
        "source_name": "Test source",
        "source_record_id": "test-record-7",
        "is_synthetic": False,
        "geometry": '{"type":"Point","coordinates":[75.8,19.9]}',
    }

    response = client.get("/api/v1/stations?limit=1&offset=2")

    assert response.status_code == 200
    assert response.json()["pagination"] == {
        "limit": 1,
        "offset": 2,
        "returned": 1,
        "total": 4,
    }


def test_stations_connector_filter_matches_string_and_object_jsonb(
    client, database_stub
):
    response = client.get("/api/v1/stations?connector=ccs2")

    assert response.status_code == 200
    compiled = database_stub.statements[0].compile(
        dialect=postgresql.dialect()
    )
    assert " OR " in str(compiled)
    assert ["CCS2"] in compiled.params.values()
    assert [{"connector_type": "CCS2"}] in compiled.params.values()


@pytest.mark.parametrize("geometry", [None, "not valid JSON"])
def test_stations_list_rejects_missing_or_malformed_geometry(
    client, database_stub, geometry
):
    database_stub.row = {"id": 42, "geometry": geometry}

    response = client.get("/api/v1/stations")

    assert response.status_code == 500
    assert response.json()["detail"] == "Station 42 has invalid geometry"


@pytest.mark.parametrize(
    "geometry", [None, '{"type":"LineString","coordinates":[]}']
)
def test_zones_list_rejects_missing_or_invalid_geometry(
    client, database_stub, geometry
):
    database_stub.row = {"zone_code": "bad-zone", "geometry": geometry}

    response = client.get("/api/v1/zones")

    assert response.status_code == 500
    assert response.json()["detail"] == "Zone bad-zone has invalid geometry"


def test_station_detail_returns_public_geojson_point(client, database_stub):
    database_stub.row = {
        "id": 42,
        "source_id": "test-source",
        "source_name": "Test source",
        "source_record_id": "record-42",
        "source_url": "https://example.test/station/42",
        "access_classification": "OPEN",
        "fetched_at": "2026-11-30T10:00:00+00:00",
        "effective_date": "2026-11-29",
        "station_name": "Test charging station",
        "operator": "Test operator",
        "connectors": [{"connector_type": "CCS"}],
        "total_power_kw": 50.0,
        "reported_status": "available",
        "qa_status": "passed",
        "qa_flags": [],
        "is_synthetic": False,
        "geometry": '{"type":"Point","coordinates":[75.8,19.9]}',
        "created_at": "2026-11-29T10:00:00+00:00",
        "updated_at": "2026-11-30T10:00:00+00:00",
        "raw_payload": {"private": "must not be returned"},
    }

    response = client.get("/api/v1/stations/42")

    assert response.status_code == 200
    result = response.json()
    assert result["id"] == 42
    assert result["geometry"] == {
        "type": "Point",
        "coordinates": [75.8, 19.9],
    }
    assert "raw_payload" not in result


def test_station_detail_returns_404_when_missing(client, database_stub):
    response = client.get("/api/v1/stations/999")

    assert response.status_code == 404


def test_station_detail_returns_500_for_invalid_geometry(client, database_stub):
    database_stub.row = {
        "id": 42,
        "geometry": "not valid JSON",
    }

    response = client.get("/api/v1/stations/42")

    assert response.status_code == 500
    assert response.json()["detail"] == "Station 42 has invalid geometry"


@pytest.mark.parametrize(
    ("geometry", "expected_type"),
    [
        (
            '{"type":"Polygon","coordinates":[[[75.0,19.0],[75.2,19.0],'
            '[75.2,19.2],[75.0,19.2],[75.0,19.0]]]}',
            "Polygon",
        ),
        (
            '{"type":"MultiPolygon","coordinates":[[[[75.0,19.0],'
            '[75.2,19.0],[75.2,19.2],[75.0,19.2],[75.0,19.0]]]]}',
            "MultiPolygon",
        ),
    ],
    ids=["polygon", "multipolygon"],
)
def test_zone_detail_returns_geojson_polygon_or_multipolygon(
    client, database_stub, geometry, expected_type
):
    database_stub.row = {
        "zone_code": "test-zone",
        "zone_name": "Test zone",
        "zone_type": "pilot",
        "source_id": "test-source",
        "source_name": "Test source",
        "is_synthetic": False,
        "properties": {"priority": "high"},
        "geometry": geometry,
        "created_at": "2026-11-29T10:00:00+00:00",
        "updated_at": "2026-11-30T10:00:00+00:00",
    }

    response = client.get("/api/v1/zones/test-zone")

    assert response.status_code == 200
    result = response.json()
    assert result["geometry"]["type"] == expected_type
    assert result["zone_code"] == "test-zone"


def test_zone_detail_returns_404_when_missing(client, database_stub):
    response = client.get("/api/v1/zones/missing-zone")

    assert response.status_code == 404


@pytest.mark.parametrize(
    "geometry",
    [
        '{"type":"LineString","coordinates":[]}',
        '{"type":"Polygon","coordinates":[]}',
        '{"type":"Polygon","coordinates":[[[75,19],[75.2,19]]]}',
        '{"type":"MultiPolygon","coordinates":[]}',
    ],
)
def test_zone_detail_returns_500_for_invalid_geometry(
    client, database_stub, geometry
):
    database_stub.row = {
        "zone_code": "test-zone",
        "geometry": geometry,
    }

    response = client.get("/api/v1/zones/test-zone")

    assert response.status_code == 500
    assert response.json()["detail"] == "Zone test-zone has invalid geometry"


@pytest.mark.skipif(
    os.getenv("RUN_POSTGIS_DETAIL_VERIFICATION") != "1",
    reason="Set RUN_POSTGIS_DETAIL_VERIFICATION=1 to verify against configured PostGIS",
)
def test_detail_endpoints_against_postgis():
    """Run against configured PostGIS in PowerShell:

    $env:RUN_POSTGIS_DETAIL_VERIFICATION = "1"
    python -m pytest -v tests/integration/test_api.py::test_detail_endpoints_against_postgis

    Unique test records are deleted in the ``finally`` block.
    """
    identifier = uuid4().hex
    source_name = f"detail-api-test-{identifier}"
    source_id = identifier
    station_record_id = f"station-{identifier}"
    zone_code = f"zone-{identifier}"
    multipolygon_code = f"multi-{identifier}"
    db = SessionLocal()

    try:
        db.add(
            DataSource(
                source_id=source_id,
                source_name=source_name,
                access_classification="OPEN",
            )
        )
        station = Station(
            source_id=source_id,
            source_name=source_name,
            source_record_id=station_record_id,
            station_name="Temporary PostGIS verification station",
            is_synthetic=True,
            geom=WKTElement("POINT(75.8 19.9)", srid=4326),
        )
        db.add(station)
        db.flush()
        db.add(
            Zone(
                zone_code=zone_code,
                zone_name="Temporary PostGIS verification zone",
                zone_type="verification",
                source_id=source_id,
                source_name=source_name,
                is_synthetic=True,
                geom=WKTElement(
                    "POLYGON((75 19,75.2 19,75.2 19.2,75 19.2,75 19))",
                    srid=4326,
                ),
            )
        )
        db.add(
            Zone(
                zone_code=multipolygon_code,
                zone_name="Temporary PostGIS verification multipolygon",
                zone_type="verification",
                source_id=source_id,
                source_name=source_name,
                is_synthetic=True,
                geom=WKTElement(
                    "MULTIPOLYGON(((75 19,75.2 19,75.2 19.2,75 19.2,75 19)))",
                    srid=4326,
                ),
            )
        )
        db.commit()

        with TestClient(app) as postgis_client:
            station_response = postgis_client.get(
                f"/api/v1/stations/{station.id}"
            )
            zone_response = postgis_client.get(f"/api/v1/zones/{zone_code}")
            multipolygon_response = postgis_client.get(
                f"/api/v1/zones/{multipolygon_code}"
            )

        assert station_response.status_code == 200
        assert station_response.json()["geometry"]["type"] == "Point"
        assert zone_response.status_code == 200
        assert zone_response.json()["geometry"]["type"] == "Polygon"
        assert multipolygon_response.status_code == 200
        assert multipolygon_response.json()["geometry"]["type"] == "MultiPolygon"
    finally:
        try:
            db.rollback()
            db.execute(delete(Station).where(Station.source_id == source_id))
            db.execute(delete(Zone).where(Zone.source_id == source_id))
            db.execute(delete(DataSource).where(DataSource.source_id == source_id))
            db.commit()
        finally:
            db.close()