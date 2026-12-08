"""Persistence helpers for immutable analytics result snapshots."""

from __future__ import annotations

import json
from typing import Any
from uuid import UUID

from app.database.models import AnalyticsRun, AnalyticsRunZoneMetric
from app.schemas.analytics import (
    AnalyticsRunResponse,
    PaginatedZoneAnalyticsMetricsResponse,
    ZoneAnalyticsMetrics,
)
from pydantic import ValidationError
from sqlalchemy import Engine, insert, select
from sqlalchemy.exc import IntegrityError


class AnalyticsRunPersistenceError(ValueError):
    """A validated run could not be stored atomically."""


def _json_snapshot(value: Any, name: str, *, required: bool = False) -> dict[str, Any] | None:
    if value is None and not required:
        return None
    if hasattr(value, "model_dump"):
        value = value.model_dump(mode="json")
    if not isinstance(value, dict):
        raise ValueError(f"{name} must be a JSON object.")
    try:
        # Round-trip rejects non-JSON values and NaN while preserving explicit nulls.
        encoded = json.dumps(value, allow_nan=False)
        decoded = json.loads(encoded)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{name} must contain finite JSON values.") from exc
    return decoded


def _validated_response(response: AnalyticsRunResponse | dict[str, Any]) -> AnalyticsRunResponse:
    try:
        parsed = AnalyticsRunResponse.model_validate(response)
        UUID(parsed.run_id)
    except (ValidationError, ValueError) as exc:
        raise ValueError("Analytics run response is invalid.") from exc

    zone_codes = [zone.zone_code for zone in parsed.zones]
    if len(zone_codes) != len(set(zone_codes)):
        raise ValueError("Analytics run contains duplicate zone metrics.")
    if any(zone.model_version != parsed.model_version for zone in parsed.zones):
        raise ValueError("Zone metric model_version must match the run model_version.")
    return parsed


def save_analytics_run(
    engine: Engine,
    response: AnalyticsRunResponse | dict[str, Any],
    *,
    request_snapshot: dict[str, Any],
    scenario_snapshot: dict[str, Any] | None = None,
    provenance_snapshot: dict[str, Any] | None = None,
) -> UUID:
    """Save a complete result snapshot in one transaction; never calculate metrics."""
    run = _validated_response(response)
    request_data = _json_snapshot(request_snapshot, "request_snapshot", required=True)
    scenario_data = _json_snapshot(scenario_snapshot, "scenario_snapshot")
    provenance_data = _json_snapshot(provenance_snapshot, "provenance_snapshot")
    run_id = UUID(run.run_id)

    try:
        with engine.begin() as connection:
            connection.execute(
                insert(AnalyticsRun).values(
                    run_id=run_id,
                    request_snapshot=request_data,
                    scenario_snapshot=scenario_data,
                    model_version=run.model_version,
                    calculation_status=run.calculation_status,
                    provenance_snapshot=provenance_data,
                )
            )
            if run.zones:
                connection.execute(
                    insert(AnalyticsRunZoneMetric),
                    [
                        {
                            "run_id": run_id,
                            "zone_code": zone.zone_code,
                            "metrics": zone.model_dump(mode="json"),
                        }
                        for zone in run.zones
                    ],
                )
    except IntegrityError as exc:
        raise AnalyticsRunPersistenceError(
            "Run persistence failed; the transaction was rolled back. Check run_id "
            "uniqueness and canonical zone_code references."
        ) from exc
    return run_id


def get_analytics_run(engine: Engine, run_id: str | UUID) -> dict[str, Any] | None:
    """Retrieve the stored snapshot and its metrics without recalculation."""
    try:
        parsed_id = UUID(str(run_id))
    except (TypeError, ValueError) as exc:
        raise ValueError("run_id must be a UUID.") from exc

    with engine.connect() as connection:
        parent = connection.execute(
            select(
                AnalyticsRun.run_id,
                AnalyticsRun.request_snapshot,
                AnalyticsRun.scenario_snapshot,
                AnalyticsRun.model_version,
                AnalyticsRun.calculation_status,
                AnalyticsRun.provenance_snapshot,
                AnalyticsRun.created_at,
                AnalyticsRun.completed_at,
            ).where(AnalyticsRun.run_id == parsed_id)
        ).mappings().one_or_none()
        if parent is None:
            return None
        metrics = connection.execute(
            select(AnalyticsRunZoneMetric.metrics)
            .where(AnalyticsRunZoneMetric.run_id == parsed_id)
            .order_by(AnalyticsRunZoneMetric.zone_code)
        ).scalars().all()

    return {
        "run_id": str(parent["run_id"]),
        "request_snapshot": parent["request_snapshot"],
        "scenario_snapshot": parent["scenario_snapshot"],
        "model_version": parent["model_version"],
        "calculation_status": parent["calculation_status"],
        "provenance_snapshot": parent["provenance_snapshot"],
        "created_at": parent["created_at"],
        "completed_at": parent["completed_at"],
        "zones": [ZoneAnalyticsMetrics.model_validate(item) for item in metrics],
    }


def get_analytics_zone_metrics(
    engine: Engine,
    run_id: str | UUID,
    *,
    limit: int = 100,
    offset: int = 0,
    zone_code: str | None = None,
) -> PaginatedZoneAnalyticsMetricsResponse | None:
    """Return stored metrics ordered by canonical zone_code with pagination."""
    try:
        parsed_id = UUID(str(run_id))
    except (TypeError, ValueError) as exc:
        raise ValueError("run_id must be a UUID.") from exc
    if isinstance(limit, bool) or not 1 <= limit <= 500:
        raise ValueError("limit must be between 1 and 500.")
    if isinstance(offset, bool) or offset < 0:
        raise ValueError("offset must be non-negative.")
    if zone_code is not None and not zone_code.strip():
        raise ValueError("zone_code must not be blank.")

    with engine.connect() as connection:
        exists = connection.execute(
            select(AnalyticsRun.run_id).where(AnalyticsRun.run_id == parsed_id)
        ).scalar_one_or_none()
        if exists is None:
            return None
        count_query = select(AnalyticsRunZoneMetric.zone_code).where(
            AnalyticsRunZoneMetric.run_id == parsed_id
        )
        page_query = select(AnalyticsRunZoneMetric.metrics).where(
            AnalyticsRunZoneMetric.run_id == parsed_id
        )
        if zone_code is not None:
            count_query = count_query.where(AnalyticsRunZoneMetric.zone_code == zone_code)
            page_query = page_query.where(AnalyticsRunZoneMetric.zone_code == zone_code)
        total = len(connection.execute(count_query).all())
        page = connection.execute(
            page_query.order_by(AnalyticsRunZoneMetric.zone_code)
            .limit(limit)
            .offset(offset)
        ).scalars().all()

    return PaginatedZoneAnalyticsMetricsResponse(
        zones=[ZoneAnalyticsMetrics.model_validate(item) for item in page],
        pagination={"limit": limit, "offset": offset, "returned": len(page), "total": total},
    )
