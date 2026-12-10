"""Validation and persistence boundary for future analytics engine integration.

This module coordinates an injected engine but owns no demand, supply, deficit,
or GAI calculations. The production engine and adapter contracts remain external
dependencies and must be supplied explicitly.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Mapping, Sequence
from copy import deepcopy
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
class _NormalizedEngineResult:
    response: Mapping[str, Any] | AnalyticsRunResponse
    excluded_stations: list[dict[str, Any]]
    scenario_provenance: dict[str, Any]
    input_provenance: dict[str, Any]
    enveloped: bool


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
    underlying analytical inputs. ``input_snapshot`` is the opaque validated
    provider snapshot; no engine-specific input mapping is imposed here.
    """

    run_id: UUID
    request: AnalyticsRunRequest
    zones: tuple[AnalyticsZoneSelection, ...]
    scenario_snapshot: Mapping[str, Any]
    provenance_snapshot: Mapping[str, Any]
    include_synthetic_inputs: bool
    input_snapshot: object | None = None


class AnalyticsEngineResult(Protocol):
    """Structural contract for Dhruv's analytics result envelope."""

    response: Mapping[str, Any]
    excluded_stations: tuple[Mapping[str, Any], ...]
    scenario_provenance: Mapping[str, Any]
    input_provenance: Mapping[str, Any]


@dataclass(frozen=True)
class AnalyticsRunConfiguration:
    """Resolved settings passed by a future analytics configuration provider."""

    scenario_snapshot: Mapping[str, Any] | None = None
    provenance_snapshot: Mapping[str, Any] | None = None
    include_synthetic_inputs: bool | None = None
    input_snapshot: object | None = None


class AnalyticsEngine(Protocol):
    """Callable boundary for an injected analytics implementation."""

    def __call__(
        self, context: AnalyticsEngineContext
    ) -> AnalyticsEngineResult | AnalyticsRunResponse | Mapping[str, Any]:
        """Return an envelope or a legacy direct response in unit tests."""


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


def _json_value(value: Any, name: str) -> Any:
    try:
        return json.loads(json.dumps(value, allow_nan=False))
    except (TypeError, ValueError) as exc:
        raise InvalidAnalyticsEngineOutputError(
            f"Engine {name} must contain JSON-compatible values."
        ) from exc


class AnalyticsOrchestrator:
    """Select canonical zones, validate injected results, and persist one snapshot."""

    def __init__(
        self,
        db: Session,
        engine: AnalyticsEngine | None,
        *,
        persister: AnalyticsPersister = save_analytics_run,
        run_id_factory: RunIdFactory = uuid4,
        require_engine_envelope: bool = False,
    ) -> None:
        self._db = db
        self._engine = engine
        self._persister = persister
        self._run_id_factory = run_id_factory
        self._require_engine_envelope = require_engine_envelope

    def run(
        self,
        request: AnalyticsRunRequest | Mapping[str, Any],
        *,
        scenario_snapshot: Mapping[str, Any] | None = None,
        provenance_snapshot: Mapping[str, Any] | None = None,
        include_synthetic: bool | None = None,
        input_snapshot: object | None = None,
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
            input_snapshot=deepcopy(input_snapshot),
        )

        try:
            raw_response = self._engine(context)
        except Exception as exc:
            raise AnalyticsEngineExecutionError(
                "Analytics engine execution failed; no run was persisted."
            ) from exc

        engine_result = self._normalize_engine_result(
            raw_response,
            require_envelope=self._require_engine_envelope,
        )
        if self._require_engine_envelope:
            engine_policy = engine_result.scenario_provenance.get(
                "include_synthetic_inputs"
            )
            if type(engine_policy) is not bool:
                raise InvalidAnalyticsEngineOutputError(
                    "Engine scenario provenance must resolve include_synthetic_inputs."
                )
            if engine_policy != selected_policy:
                raise InvalidAnalyticsEngineOutputError(
                    "Engine scenario synthetic policy conflicts with the API policy."
                )
        response = self._validate_engine_response(
            engine_result.response,
            run_id=run_id,
            zones=zones,
            include_synthetic_inputs=selected_policy,
        )
        persisted_provenance["engine_provenance"] = {
            "input_provenance": _json_snapshot(
                engine_result.input_provenance, "input_provenance"
            ),
            "excluded_stations": _json_value(
                engine_result.excluded_stations, "excluded_stations"
            ),
        }
        scenario_snapshot_to_persist = (
            {
                "requested": _json_snapshot(
                    scenario_for_persistence, "scenario_snapshot"
                ),
                "effective_provenance": _json_snapshot(
                    engine_result.scenario_provenance, "scenario_provenance"
                ),
            }
            if engine_result.enveloped
            else _json_snapshot(scenario_for_persistence, "scenario_snapshot")
        )

        database_engine = self._database_engine()
        try:
            persisted_id = self._persister(
                database_engine,
                response,
                request_snapshot=_validated_request(
                    validated_request.model_dump(mode="python")
                ),
                scenario_snapshot=scenario_snapshot_to_persist,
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
    def _normalize_engine_result(
        raw_result: object,
        *,
        require_envelope: bool,
    ) -> _NormalizedEngineResult:
        fields = (
            "response",
            "excluded_stations",
            "scenario_provenance",
            "input_provenance",
        )
        if isinstance(raw_result, Mapping):
            is_envelope = "response" in raw_result or any(
                field in raw_result for field in fields[1:]
            )
            if not is_envelope:
                if require_envelope:
                    raise InvalidAnalyticsEngineOutputError(
                        "Production analytics engines must return the complete result envelope."
                    )
                return _NormalizedEngineResult(
                    response=raw_result,
                    excluded_stations=[],
                    scenario_provenance={},
                    input_provenance={},
                    enveloped=False,
                )
            missing = [field for field in fields if field not in raw_result]
            if missing:
                raise InvalidAnalyticsEngineOutputError(
                    "Analytics engine result envelope is missing required fields."
                )
            values = {field: raw_result[field] for field in fields}
        else:
            has_response = hasattr(raw_result, "response")
            if not has_response and isinstance(raw_result, AnalyticsRunResponse):
                if require_envelope:
                    raise InvalidAnalyticsEngineOutputError(
                        "Production analytics engines must return the complete result envelope."
                    )
                return _NormalizedEngineResult(
                    response=raw_result,
                    excluded_stations=[],
                    scenario_provenance={},
                    input_provenance={},
                    enveloped=False,
                )
            if not has_response:
                raise InvalidAnalyticsEngineOutputError(
                    "Analytics engine returned an unsupported result object."
                )
            missing = [field for field in fields if not hasattr(raw_result, field)]
            if missing:
                raise InvalidAnalyticsEngineOutputError(
                    "Analytics engine result envelope is missing required fields."
                )
            values = {field: getattr(raw_result, field) for field in fields}

        response = values["response"]
        excluded_stations = values["excluded_stations"]
        scenario_provenance = values["scenario_provenance"]
        input_provenance = values["input_provenance"]
        if not isinstance(response, Mapping):
            raise InvalidAnalyticsEngineOutputError(
                "Analytics engine envelope response must be a mapping."
            )
        if not isinstance(excluded_stations, tuple) or any(
            not isinstance(station, Mapping) for station in excluded_stations
        ):
            raise InvalidAnalyticsEngineOutputError(
                "excluded_stations must be a tuple of mappings."
            )
        try:
            normalized_scenario = _json_snapshot(
                scenario_provenance, "scenario_provenance"
            )
            normalized_input = _json_snapshot(input_provenance, "input_provenance")
            normalized_exclusions = _json_value(
                [dict(station) for station in excluded_stations], "excluded_stations"
            )
        except AnalyticsSnapshotUnresolvedError as exc:
            raise InvalidAnalyticsEngineOutputError(
                "Analytics engine envelope metadata is invalid."
            ) from exc
        return _NormalizedEngineResult(
            response=response,
            excluded_stations=normalized_exclusions,
            scenario_provenance=normalized_scenario,
            input_provenance=normalized_input,
            enveloped=True,
        )

    @staticmethod
    def _validate_engine_response(
        raw_response: AnalyticsRunResponse | Mapping[str, Any],
        *,
        run_id: UUID,
        zones: Sequence[AnalyticsZoneSelection],
        include_synthetic_inputs: bool,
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
            for zone in response.zones:
                AnalyticsOrchestrator._validate_synthetic_provenance(
                    zone, include_synthetic_inputs=include_synthetic_inputs
                )

            ordered = sorted(response.zones, key=lambda zone: zone.zone_code)
            return AnalyticsRunResponse.model_validate(
                response.model_dump(mode="python") | {"zones": ordered}
            )
        except (ValidationError, TypeError, ValueError) as exc:
            raise InvalidAnalyticsEngineOutputError(
                "Analytics engine returned invalid or inconsistent results."
            ) from exc

    @staticmethod
    def _validate_synthetic_provenance(
        zone: Any,
        *,
        include_synthetic_inputs: bool,
    ) -> None:
        has_analytical_values = any(
            value is not None
            for value in (
                zone.demand_kwh_day,
                zone.supply_kwh_day,
                zone.deficit_kwh_day,
                zone.ev_count,
                zone.charger_count,
                zone.ev_to_charger_ratio,
                zone.traffic_throughput,
                zone.grid_risk,
                zone.gai_components.energy_deficit_score,
                zone.gai_components.ev_to_charger_ratio_score,
                zone.gai_components.traffic_throughput_score,
                zone.gai_components.grid_risk_score,
                zone.gai_score,
            )
        )
        synthetic_label_present = zone.data_status == "synthetic"
        has_synthetic_flag = zone.is_synthetic is True
        has_explanation = bool(
            zone.qa_flags
            and any(isinstance(flag, str) and flag.strip() for flag in zone.qa_flags)
        )

        if synthetic_label_present != has_synthetic_flag:
            raise ValueError(
                "Synthetic data_status and is_synthetic provenance must agree."
            )
        if has_synthetic_flag and not has_explanation:
            raise ValueError(
                "Synthetic analytical results require an explanatory QA flag."
            )
        if not include_synthetic_inputs:
            if has_synthetic_flag:
                raise ValueError(
                    "Synthetic analytical outputs are not allowed by the resolved policy."
                )
            if zone.is_synthetic is None and has_analytical_values:
                raise ValueError(
                    "Calculated metrics require resolved synthetic provenance in strict mode."
                )
