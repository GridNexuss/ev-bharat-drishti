from datetime import UTC, datetime
from uuid import uuid4

import pytest
from app.api.v1.endpoints import analytics as analytics_endpoint
from app.database.session import get_database_engine
from app.main import app
from app.schemas.analytics import (
    PaginatedZoneAnalyticsMetricsResponse,
    StoredAnalyticsRunResponse,
)
from fastapi.testclient import TestClient

RUN_ID = uuid4()


def _stored_run() -> dict[str, object]:
    return {
        "run_id": str(RUN_ID),
        "request_snapshot": {"zone_codes": ["PNQ-PAZ-01"], "include_synthetic": None},
        "scenario_snapshot": {"budget_inr": None},
        "model_version": "test-fixture-only",
        "calculation_status": "unavailable",
        "provenance_snapshot": {"fixture": "synthetic_test_only"},
        "created_at": datetime(2026, 1, 1, tzinfo=UTC),
        "completed_at": datetime(2026, 1, 1, tzinfo=UTC),
        "zones": [
            {
                "zone_code": "PNQ-PAZ-01",
                "data_status": "unknown",
                "demand_kwh_day": None,
                "supply_kwh_day": None,
                "deficit_kwh_day": None,
                "ev_count": None,
                "charger_count": None,
                "ev_to_charger_ratio": None,
                "gai_components": {},
                "gai_score": None,
                "missing_components": [
                    "energy_deficit",
                    "ev_to_charger_ratio",
                    "traffic_throughput",
                    "grid_risk",
                ],
                "calculation_status": "unavailable",
                "model_version": "test-fixture-only",
                "source_ids": None,
                "source_names": None,
                "is_synthetic": None,
                "qa_flags": None,
            }
        ],
    }


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch):
    original_overrides = app.dependency_overrides.copy()
    app.dependency_overrides[get_database_engine] = lambda: object()
    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client
    app.dependency_overrides.clear()
    app.dependency_overrides.update(original_overrides)


def test_stored_run_retrieval_preserves_snapshots_nulls_and_provenance(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    stored = _stored_run()
    calls: list[object] = []

    def retrieve(_engine: object, run_id: object) -> dict[str, object]:
        calls.append(run_id)
        return stored

    monkeypatch.setattr(analytics_endpoint, "get_analytics_run", retrieve)
    response = client.get(f"/api/v1/analytics/runs/{RUN_ID}")

    assert response.status_code == 200
    body = response.json()
    assert body["request_snapshot"]["include_synthetic"] is None
    assert body["scenario_snapshot"]["budget_inr"] is None
    assert body["provenance_snapshot"]["fixture"] == "synthetic_test_only"
    assert body["created_at"] == "2026-01-01T00:00:00Z"
    assert body["zones"][0]["demand_kwh_day"] is None
    assert body["zones"][0]["source_ids"] is None
    assert calls == [RUN_ID]
    assert StoredAnalyticsRunResponse.model_validate(body).run_id == str(RUN_ID)


def test_run_retrieval_unknown_and_malformed_ids(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(analytics_endpoint, "get_analytics_run", lambda *_: None)
    assert client.get(f"/api/v1/analytics/runs/{uuid4()}").status_code == 404
    assert client.get("/api/v1/analytics/runs/not-a-uuid").status_code == 422


def test_zone_metrics_pagination_filter_and_empty_results(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls: list[dict[str, object]] = []

    def retrieve(
        _engine: object,
        run_id: object,
        *,
        limit: int,
        offset: int,
        zone_code: str | None,
    ) -> PaginatedZoneAnalyticsMetricsResponse:
        calls.append(
            {"run_id": run_id, "limit": limit, "offset": offset, "zone_code": zone_code}
        )
        return PaginatedZoneAnalyticsMetricsResponse(
            zones=[],
            pagination={"limit": limit, "offset": offset, "returned": 0, "total": 2},
        )

    monkeypatch.setattr(analytics_endpoint, "get_analytics_zone_metrics", retrieve)
    response = client.get(
        "/api/v1/zones/metrics",
        params={"run_id": str(RUN_ID), "zone_code": "PNQ-PAZ-01", "limit": 1, "offset": 1},
    )
    assert response.status_code == 200
    assert response.json()["pagination"] == {
        "limit": 1,
        "offset": 1,
        "returned": 0,
        "total": 2,
    }
    assert calls == [
        {"run_id": RUN_ID, "limit": 1, "offset": 1, "zone_code": "PNQ-PAZ-01"}
    ]
    assert client.get("/api/v1/zones/metrics", params={"run_id": str(RUN_ID)}).status_code == 200


@pytest.mark.parametrize(
    "params",
    [
        {},
        {"run_id": "invalid"},
        {"run_id": str(RUN_ID), "limit": 0},
        {"run_id": str(RUN_ID), "limit": 501},
        {"run_id": str(RUN_ID), "limit": "1.5"},
        {"run_id": str(RUN_ID), "offset": -1},
        {"run_id": str(RUN_ID), "zone_code": ""},
        {"run_id": str(RUN_ID), "zone_code": "   "},
    ],
)
def test_zone_metrics_rejects_invalid_parameters(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    params: dict[str, object],
) -> None:
    monkeypatch.setattr(
        analytics_endpoint,
        "get_analytics_zone_metrics",
        lambda *_args, **_kwargs: None,
    )
    assert client.get("/api/v1/zones/metrics", params=params).status_code == 422


def test_metrics_literal_route_precedes_zone_detail(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        analytics_endpoint,
        "get_analytics_zone_metrics",
        lambda _engine, _run_id, **kwargs: PaginatedZoneAnalyticsMetricsResponse(
            zones=[],
            pagination={
                "limit": kwargs["limit"],
                "offset": kwargs["offset"],
                "returned": 0,
                "total": 0,
            },
        ),
    )
    response = client.get("/api/v1/zones/metrics", params={"run_id": str(RUN_ID)})
    assert response.status_code == 200
    assert response.json()["pagination"]["total"] == 0


def test_unexpected_database_error_is_sanitized(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fail(*_args: object) -> None:
        raise RuntimeError("dsn-password-must-not-leak")

    monkeypatch.setattr(analytics_endpoint, "get_analytics_run", fail)
    response = client.get(f"/api/v1/analytics/runs/{RUN_ID}")
    assert response.status_code == 500
    assert response.json() == {"detail": "Internal server error"}
    assert "dsn-password-must-not-leak" not in response.text


@pytest.mark.parametrize("origin", ["http://localhost:5173", "http://127.0.0.1:5173"])
def test_analytics_routes_allow_frontend_cors_preflight(
    client: TestClient, origin: str
) -> None:
    response = client.options(
        "/api/v1/zones/metrics",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "GET",
        },
    )
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == origin
