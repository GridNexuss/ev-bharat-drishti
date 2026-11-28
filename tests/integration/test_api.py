import pytest
from app.database.session import get_db
from app.main import app
from fastapi.testclient import TestClient


class StubSession:
    """Fake database session for isolated API tests."""

    def execute(self, statement):
        return None


def override_get_db():
    yield StubSession()


@pytest.fixture
def client():
    original_overrides = app.dependency_overrides.copy()
    app.dependency_overrides[get_db] = override_get_db

    with TestClient(app) as test_client:
        yield test_client

    app.dependency_overrides.clear()
    app.dependency_overrides.update(original_overrides)


def test_root_endpoint(client):
    response = client.get("/")

    assert response.status_code == 200
    assert response.json() == {
        "name": "EV-Bharat Drishti",
        "version": "0.1.0",
        "docs": "/docs",
    }


def test_health_endpoint(client):
    response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {
        "status": "healthy",
        "database": "connected",
        "service": "ev-bharat-drishti-api",
    }
