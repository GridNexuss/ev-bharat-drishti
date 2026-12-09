"""Validation and persistence boundary for future analytics engine integration.

This module coordinates an injected engine but owns no demand, supply, deficit,
or GAI calculations. The production engine and adapter contracts remain external
dependencies and must be supplied explicitly.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Protocol
from uuid import UUID, uuid4

from app.database.analytics_runs import save_analytics_run
from app.database.models import Zone
from app.schemas.analytics import AnalyticsRunRequest, AnalyticsRunResponse
from pydantic import ValidationError
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session


class AnalyticsOrchestrationError(Exception):
    """Base class for orchestration boundary failures."""


class InvalidAnalyticsZonesError(AnalyticsOrchestrationError, ValueError):
    """Requested zones are invalid or excluded by the explicit policy."""


class AnalyticsEngineUnavailableError(AnalyticsOrchestrationError, RuntimeError):
    """No usable analytics engine was provided."""


class AnalyticsPolicyUnresolvedError(AnalyticsOrchestrationError, ValueError):
    """A scenario or synthetic inclusion decision has not been resolved."""


class AnalyticsSnapshotUnresolvedError(AnalyticsOrchestrationError, ValueError):
    """A required snapshot is missing or cannot be represented as JSON."""


class InvalidAnalyticsEngineOutputError(AnalyticsOrchestrationError, ValueError):
    """Engine output violates the shared analytics schema or selection contract."""


class AnalyticsEngineExecutionError(AnalyticsOrchestrationError, RuntimeError):
    """The injected analytics engine failed before persistence."""


class AnalyticsPersistenceFailureError(AnalyticsOrchestrationError, RuntimeError):
    """The validated run could not be persisted."""


@dataclass(frozen=True)
class AnalyticsZoneSelection:
    """Canonical zone identity and synthetic-boundary classification for the engine."""

    zone_code: str
    is_synthetic: bool


@dataclass(frozen=True)
class AnalyticsEngineContext:
    """Stable orchestration input; engines may adapt it to their own internal API."""

    run_id: UUID
    request: AnalyticsRunRequest
    zones: tuple[AnalyticsZoneSelection, ...]
    scenario_snapshot: Mapping[str, Any]
    provenance_snapshot: Mapping[str, Any]
    include_synthetic: bool


class AnalyticsEngine(Protocol):
    """Callable boundary for an injected analytics implementation."""

    def __call__(self, context: AnalyticsEngineContext) -> AnalyticsRunResponse | Mapping[str, Any]:
        """Return results validated against the existing AnalyticsRunResponse schema."""


AnalyticsPersister = Callable[..., UUID]
RunIdFactory = Callable[[], UUID]


def _validated_request(
    request: AnalyticsRunRequest | Mapping[str, Any],
) -> AnalyticsRunRequest:
    raw_request: Any = (
        request.model_dump(mode="python")
        if isinstance(request, AnalyticsRunRequest)
        else request
    )
    if isinstance(raw_request, Mapping):
        requested_policy = raw_request.get("include_synthetic")
        if requested_policy is not None and type(requested_policy) is not bool:
            raise AnalyticsPolicyUnresolvedError(
                "include_synthetic must be explicitly true or false."
            )
    try:
        return AnalyticsRunRequest.model_validate(raw_request)
    except ValidationError as exc:
        raise InvalidAnalyticsZonesError("Analytics run request is invalid.") from exc


def _json_snapshot(value: Mapping[str, Any] | None, name: str) -> dict[str, Any]:
    if value is None or not isinstance(value, Mapping):
        raise AnalyticsSnapshotUnresolvedError(f"{name} must be explicitly provided.")
    try:
        normalized = json.loads(json.dumps(dict(value), allow_nan=False))
    except (TypeError, ValueError) as exc:
        raise AnalyticsSnapshotUnresolvedError(
            f"{name} must contain JSON-compatible values."
        ) from exc
    if not isinstance(normalized, dict):  # defensive; dict input should round-trip as an object
        raise AnalyticsSnapshotUnresolvedError(f"{name} must be a JSON object.")
    return normalized


class AnalyticsOrchestrator:
    """Select canonical zones, validate injected results, and persist one snapshot."""

    def __init__(
        self,
        db: Session,
        engine: AnalyticsEngine | None,
        *,
        persister: AnalyticsPersister = save_analytics_run,
        run_id_factory: RunIdFactory = uuid4,
    ) -> None:
        self._db = db
        self._engine = engine
        self._persister = persister
        self._run_id_factory = run_id_factory

    def run(
        self,
        request: AnalyticsRunRequest | Mapping[str, Any],
        *,
        scenario_snapshot: Mapping[str, Any] | None = None,
        provenance_snapshot: Mapping[str, Any] | None = None,
        include_synthetic: bool | None = None,
    ) -> AnalyticsRunResponse:
        """Execute and persist a run using only explicitly resolved dependencies.

        An empty scenario snapshot is permitted when the caller has explicitly
        resolved that no scenario parameters apply. A missing snapshot or a
        missing synthetic policy fails closed.
        """

        if self._engine is None or not callable(self._engine):
            raise AnalyticsEngineUnavailableError("Analytics engine is unavailable.")

        validated_request = _validated_request(request)
        selected_policy = include_synthetic
        if selected_policy is None:
            selected_policy = validated_request.include_synthetic
        if type(selected_policy) is not bool:
            raise AnalyticsPolicyUnresolvedError(
                "Synthetic inclusion policy must be explicitly resolved."
            )
        if (
            validated_request.include_synthetic is not None
            and validated_request.include_synthetic != selected_policy
        ):
            raise AnalyticsPolicyUnresolvedError(
                "Request and resolved synthetic inclusion policy disagree."
            )

        if scenario_snapshot is None:
            raise AnalyticsPolicyUnresolvedError(
                "Scenario parameters must be explicitly resolved."
            )
        scenario = _json_snapshot(scenario_snapshot, "scenario_snapshot")
        provenance = _json_snapshot(provenance_snapshot, "provenance_snapshot")

        zones = self._select_zones(validated_request, selected_policy)
        if not zones:
            raise InvalidAnalyticsZonesError("No canonical zones match this request.")

        run_id = self._run_id_factory()
        if not isinstance(run_id, UUID):
            raise InvalidAnalyticsEngineOutputError("Run ID factory must return a UUID.")
        context = AnalyticsEngineContext(
            run_id=run_id,
            request=validated_request,
            zones=zones,
            scenario_snapshot=scenario,
            provenance_snapshot=provenance,
            include_synthetic=selected_policy,
        )

        try:
            raw_response = self._engine(context)
        except Exception as exc:
            raise AnalyticsEngineExecutionError(
                "Analytics engine execution failed; no run was persisted."
            ) from exc

        response = self._validate_engine_response(
            raw_response,
            run_id=run_id,
            zones=zones,
            include_synthetic=selected_policy,
        )

        database_engine = self._database_engine()
        try:
            persisted_id = self._persister(
                database_engine,
                response,
                request_snapshot=validated_request,
                scenario_snapshot=scenario,
                provenance_snapshot=provenance,
            )
        except Exception as exc:
            raise AnalyticsPersistenceFailureError(
                "Validated analytics results could not be persisted."
            ) from exc
        if persisted_id != run_id:
            raise AnalyticsPersistenceFailureError(
                "Persistence returned an unexpected analytics run ID."
            )
        return response

    def _database_engine(self) -> Engine:
        bind = self._db.get_bind()
        if not isinstance(bind, Engine):
            raise AnalyticsPersistenceFailureError(
                "Analytics orchestration requires a Session bound to an Engine."
            )
        return bind

    def _select_zones(
        self,
        request: AnalyticsRunRequest,
        include_synthetic: bool,
    ) -> tuple[AnalyticsZoneSelection, ...]:
        statement = select(Zone.zone_code, Zone.is_synthetic).order_by(Zone.zone_code)
        rows = self._db.execute(statement).all()
        available: dict[str, bool] = {}
        for zone_code, is_synthetic in rows:
            if zone_code in available:
                raise InvalidAnalyticsZonesError("Database returned duplicate zone codes.")
            available[zone_code] = bool(is_synthetic)

        if request.zone_codes is not None:
            requested = set(request.zone_codes)
            unknown = requested.difference(available)
            if unknown:
                raise InvalidAnalyticsZonesError(
                    "One or more requested zone codes are unknown."
                )
            candidates = {code: available[code] for code in request.zone_codes}
        else:
            candidates = available

        selected = [
            AnalyticsZoneSelection(zone_code=code, is_synthetic=is_synthetic)
            for code, is_synthetic in candidates.items()
            if include_synthetic or not is_synthetic
        ]
        if request.zone_codes is not None and len(selected) != len(request.zone_codes):
            raise InvalidAnalyticsZonesError(
                "Requested zones conflict with the resolved synthetic inclusion policy."
            )
        return tuple(sorted(selected, key=lambda zone: zone.zone_code))

    @staticmethod
    def _validate_engine_response(
        raw_response: AnalyticsRunResponse | Mapping[str, Any],
        *,
        run_id: UUID,
        zones: Sequence[AnalyticsZoneSelection],
        include_synthetic: bool,
    ) -> AnalyticsRunResponse:
        raw_data: Any = (
            raw_response.model_dump(mode="python")
            if isinstance(raw_response, AnalyticsRunResponse)
            else raw_response
        )
        try:
            response = AnalyticsRunResponse.model_validate(raw_data)
            if UUID(response.run_id) != run_id:
                raise ValueError("Engine response run_id does not match orchestration run_id.")

            result_codes = [zone.zone_code for zone in response.zones]
            if len(result_codes) != len(set(result_codes)):
                raise ValueError("Engine returned duplicate zone metrics.")
            expected_codes = {zone.zone_code for zone in zones}
            actual_codes = set(result_codes)
            if actual_codes != expected_codes:
                missing = expected_codes - actual_codes
                unexpected = actual_codes - expected_codes
                raise ValueError(
                    "Engine result zones do not match selected zones "
                    f"(missing={sorted(missing)}, unexpected={sorted(unexpected)})."
                )
            if any(zone.model_version != response.model_version for zone in response.zones):
                raise ValueError("Engine result model versions are inconsistent.")
            if not include_synthetic and any(
                zone.is_synthetic is not False for zone in response.zones
            ):
                raise ValueError(
                    "Excluding synthetic inputs requires explicitly non-synthetic "
                    "result provenance."
                )

            ordered = sorted(response.zones, key=lambda zone: zone.zone_code)
            return AnalyticsRunResponse.model_validate(
                response.model_dump(mode="python") | {"zones": ordered}
            )
        except (ValidationError, TypeError, ValueError) as exc:
            raise InvalidAnalyticsEngineOutputError(
                "Analytics engine returned invalid or inconsistent results."
            ) from exc
