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


class AnalyticsPolicyConflictError(AnalyticsOrchestrationError, ValueError):
    """The request conflicts with an explicitly resolved synthetic policy."""


class AnalyticsSnapshotUnresolvedError(AnalyticsOrchestrationError, ValueError):
    """A required snapshot is missing or cannot be represented as JSON."""


class InvalidAnalyticsEngineOutputError(AnalyticsOrchestrationError, ValueError):
    """Engine output violates the shared analytics schema or selection contract."""


class AnalyticsEngineExecutionError(AnalyticsOrchestrationError, RuntimeError):
    """The injected analytics engine failed before persistence."""


class AnalyticsPersistenceFailureError(AnalyticsOrchestrationError, RuntimeError):
    """The validated run could not be persisted."""


@dataclass(frozen=True)
class PlanningBoundaryProvenance:
    """Provenance for a planning polygon, separate from metric-input provenance."""

    source_id: str | None
    source_name: str
    is_synthetic: bool
    properties: Mapping[str, Any]


@dataclass(frozen=True)
class AnalyticsZoneSelection:
    """Canonical zone identity and explicit planning-boundary provenance."""

    zone_code: str
    boundary_provenance: PlanningBoundaryProvenance


@dataclass(frozen=True)
class AnalyticsEngineContext:
    """Stable orchestration input for an engine adapter.

    ``include_synthetic_inputs`` is the explicitly resolved request policy. The
    orchestration layer does not define how an engine selects or filters its
    underlying analytical inputs.
    """

    run_id: UUID
    request: AnalyticsRunRequest
    zones: tuple[AnalyticsZoneSelection, ...]
    scenario_snapshot: Mapping[str, Any]
    provenance_snapshot: Mapping[str, Any]
    include_synthetic_inputs: bool


@dataclass(frozen=True)
class AnalyticsRunConfiguration:
    """Resolved settings passed by a future analytics configuration provider."""

    scenario_snapshot: Mapping[str, Any] | None = None
    provenance_snapshot: Mapping[str, Any] | None = None
    include_synthetic_inputs: bool | None = None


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

        validated_request = _validated_request(request)
        zones = self._select_zones(validated_request)
        if not zones:
            raise InvalidAnalyticsZonesError("No canonical zones match this request.")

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
            raise AnalyticsPolicyConflictError(
                "Request and resolved synthetic inclusion policy disagree."
            )

        if scenario_snapshot is None:
            raise AnalyticsPolicyUnresolvedError(
                "Scenario parameters must be explicitly resolved."
            )
        scenario_for_persistence = _json_snapshot(
            scenario_snapshot, "scenario_snapshot"
        )
        provenance_for_persistence = _json_snapshot(
            provenance_snapshot, "provenance_snapshot"
        )
        if self._engine is None or not callable(self._engine):
            raise AnalyticsEngineUnavailableError("Analytics engine is unavailable.")

        persisted_provenance = {
            "source_provenance": provenance_for_persistence,
            "orchestration": {
                "selected_zone_codes": [zone.zone_code for zone in zones],
                "effective_include_synthetic_inputs": selected_policy,
                "planning_boundary_provenance": [
                    {
                        "zone_code": zone.zone_code,
                        "source_id": zone.boundary_provenance.source_id,
                        "source_name": zone.boundary_provenance.source_name,
                        "is_synthetic": zone.boundary_provenance.is_synthetic,
                        "properties": _json_snapshot(
                            zone.boundary_provenance.properties,
                            "planning_boundary_provenance",
                        ),
                    }
                    for zone in zones
                ],
            },
        }

        run_id = self._run_id_factory()
        if not isinstance(run_id, UUID):
            raise InvalidAnalyticsEngineOutputError("Run ID factory must return a UUID.")
        context = AnalyticsEngineContext(
            run_id=run_id,
            request=_validated_request(validated_request.model_dump(mode="python")),
            zones=zones,
            scenario_snapshot=_json_snapshot(
                scenario_for_persistence, "scenario_snapshot"
            ),
            provenance_snapshot=_json_snapshot(
                provenance_for_persistence, "provenance_snapshot"
            ),
            include_synthetic_inputs=selected_policy,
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
        )

        database_engine = self._database_engine()
        try:
            persisted_id = self._persister(
                database_engine,
                response,
                request_snapshot=_validated_request(
                    validated_request.model_dump(mode="python")
                ),
                scenario_snapshot=_json_snapshot(
                    scenario_for_persistence, "scenario_snapshot"
                ),
                provenance_snapshot=persisted_provenance,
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
    ) -> tuple[AnalyticsZoneSelection, ...]:
        statement = select(
            Zone.zone_code,
            Zone.source_id,
            Zone.source_name,
            Zone.is_synthetic,
            Zone.properties,
        ).order_by(Zone.zone_code)
        rows = self._db.execute(statement).all()
        available: dict[str, PlanningBoundaryProvenance] = {}
        for zone_code, source_id, source_name, is_synthetic, properties in rows:
            if zone_code in available:
                raise InvalidAnalyticsZonesError("Database returned duplicate zone codes.")
            try:
                boundary_properties = _json_snapshot(
                    properties or {}, "planning_boundary_provenance"
                )
            except AnalyticsSnapshotUnresolvedError as exc:
                raise InvalidAnalyticsZonesError(
                    "Planning boundary provenance is invalid."
                ) from exc
            available[zone_code] = PlanningBoundaryProvenance(
                source_id=source_id,
                source_name=source_name,
                is_synthetic=bool(is_synthetic),
                properties=boundary_properties,
            )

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
            AnalyticsZoneSelection(zone_code=code, boundary_provenance=provenance)
            for code, provenance in candidates.items()
        ]
        return tuple(sorted(selected, key=lambda zone: zone.zone_code))

    @staticmethod
    def _validate_engine_response(
        raw_response: AnalyticsRunResponse | Mapping[str, Any],
        *,
        run_id: UUID,
        zones: Sequence[AnalyticsZoneSelection],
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

            ordered = sorted(response.zones, key=lambda zone: zone.zone_code)
            return AnalyticsRunResponse.model_validate(
                response.model_dump(mode="python") | {"zones": ordered}
            )
        except (ValidationError, TypeError, ValueError) as exc:
            raise InvalidAnalyticsEngineOutputError(
                "Analytics engine returned invalid or inconsistent results."
            ) from exc
