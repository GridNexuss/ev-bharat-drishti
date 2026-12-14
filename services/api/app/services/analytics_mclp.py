"""Consume a persisted analytics run in the MCLP optimisation workflow."""

from __future__ import annotations

import json
import math
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Literal
from uuid import UUID

from app.core.config import settings
from app.database.analytics_runs import get_analytics_run
from app.database.models import Zone
from app.schemas.analytics import StoredAnalyticsRunResponse
from pydantic import ValidationError
from sqlalchemy import Engine, func, select

from services.analytics.optimisation.mclp import solve_mclp
from services.analytics.optimisation.pipeline import (
    OptimisationDatasetError,
    _read_dataset,
)
from services.analytics.optimisation.schemas import (
    CandidateSiteCollection,
    MCLPResult,
    ZoneWeight,
)
from services.analytics.routing.coverage import ZoneCentroid
from services.analytics.routing.valhalla import (
    DEFAULT_VALHALLA_URL,
    build_coverage_matrix_with_routing,
)
from services.etl.mapping.zone_adapter import CANONICAL_ZONE_IDS

InputMode = Literal["real_data", "illustrative_demo"]
UTM_ZONE_43N = 32643


def _is_synthetic_status(status: str) -> bool:
    """Recognize synthetic labels by token so unknown variants fail closed."""
    return "synthetic" in status.strip().casefold()


def _assert_run_id_match(requested: UUID, observed: object, source: str) -> None:
    try:
        observed_id = UUID(str(observed))
    except (TypeError, ValueError) as exc:
        raise InvalidPersistedAnalyticsRunError(f"{source} run_id is invalid.") from exc
    if observed_id != requested:
        raise InvalidPersistedAnalyticsRunError(f"{source} run_id does not match the request.")


class AnalyticsOptimisationInputError(ValueError):
    """An analytics run or optimization input is missing or inconsistent."""


class AnalyticsRunNotFoundError(LookupError):
    """The requested analytics run does not exist."""


class InvalidPersistedAnalyticsRunError(RuntimeError):
    """Persisted analytics data cannot be trusted for optimization."""


class OptimisationConfigurationError(RuntimeError):
    """Required optimization assets or configuration are unavailable or invalid."""


@dataclass(frozen=True)
class AnalyticsOptimisationResult:
    result: MCLPResult
    routing_method: str
    analytics_run_id: UUID
    analytics_engine_model_version: str
    gai_model_version: str
    input_mode: InputMode
    candidate_dataset_version: str
    candidate_dataset_data_status: str
    candidate_dataset_is_synthetic: bool
    candidate_pilot_geography: str
    candidate_crs: str
    geography_source_ids: tuple[str, ...]
    geography_source_names: tuple[str, ...]
    geography_data_status: str
    geography_is_synthetic: bool


def _validated_run(
    engine: Engine, run_id: UUID, requested_mode: InputMode
) -> tuple[StoredAnalyticsRunResponse, str, list[Mapping[str, object]]]:
    stored = get_analytics_run(engine, run_id)
    if stored is None:
        raise AnalyticsRunNotFoundError("Analytics run was not found.")
    _assert_run_id_match(run_id, stored.get("run_id"), "Retrieved")
    try:
        run = StoredAnalyticsRunResponse.model_validate(stored)
    except ValidationError as exc:
        raise InvalidPersistedAnalyticsRunError("Stored analytics run is invalid.") from exc
    _assert_run_id_match(run_id, run.run_id, "Stored response")

    expected_synthetic = requested_mode == "illustrative_demo"
    provenance = run.provenance_snapshot or {}
    orchestration = provenance.get("orchestration", {})
    if not isinstance(orchestration, Mapping):
        raise InvalidPersistedAnalyticsRunError(
            "Analytics run does not record valid orchestration provenance."
        )
    effective = orchestration.get("effective_include_synthetic_inputs")
    scenario = run.scenario_snapshot or {}
    effective_provenance = scenario.get("effective_provenance", {})
    if not isinstance(effective_provenance, Mapping):
        raise InvalidPersistedAnalyticsRunError(
            "Analytics run does not record valid effective scenario provenance."
        )
    scenario_policy = effective_provenance.get("include_synthetic_inputs")
    gai_provenance = effective_provenance.get("gai", {})
    if not isinstance(gai_provenance, Mapping):
        raise InvalidPersistedAnalyticsRunError(
            "Analytics run does not record valid GAI provenance."
        )
    gai_model_version = gai_provenance.get("model_version")
    if type(effective) is not bool or type(scenario_policy) is not bool:
        raise InvalidPersistedAnalyticsRunError(
            "Analytics run does not record a verifiable effective input mode."
        )
    if effective != scenario_policy:
        raise InvalidPersistedAnalyticsRunError(
            "Persisted orchestration and scenario mode provenance conflict."
        )
    if effective != expected_synthetic:
        raise AnalyticsOptimisationInputError(
            "Analytics run mode does not match the optimization request mode."
        )
    if not isinstance(gai_model_version, str) or not gai_model_version.strip():
        raise InvalidPersistedAnalyticsRunError(
            "Analytics run does not record a GAI model version."
        )
    if run.calculation_status != "complete":
        raise AnalyticsOptimisationInputError(
            "Analytics run is incomplete or unavailable; optimization requires a complete run."
        )

    if (
        run.request_snapshot.include_synthetic is not None
        and run.request_snapshot.include_synthetic is not expected_synthetic
    ):
        raise InvalidPersistedAnalyticsRunError(
            "Stored request mode conflicts with run provenance."
        )
    requested_snapshot = scenario.get("requested", {})
    if not isinstance(requested_snapshot, Mapping):
        raise InvalidPersistedAnalyticsRunError("Stored scenario request provenance is invalid.")
    requested_policy = requested_snapshot.get("include_synthetic")
    if requested_policy is not None and requested_policy is not expected_synthetic:
        raise InvalidPersistedAnalyticsRunError(
            "Stored scenario request conflicts with run provenance."
        )

    by_code = {zone.zone_code: zone for zone in run.zones}
    if len(by_code) != len(run.zones) or set(by_code) != set(CANONICAL_ZONE_IDS):
        raise InvalidPersistedAnalyticsRunError(
            "Analytics run must contain each canonical pilot zone exactly once."
        )
    if any(zone.calculation_status != "complete" for zone in run.zones):
        raise InvalidPersistedAnalyticsRunError(
            "Every canonical zone must have complete GAI calculations."
        )
    for zone in run.zones:
        score = zone.gai_score
        if (
            score is None
            or isinstance(score, bool)
            or not math.isfinite(score)
            or not 0 <= score <= 100
        ):
            raise InvalidPersistedAnalyticsRunError(
                "Every canonical zone requires a finite GAI score from 0 to 100."
            )
        if zone.is_synthetic is not expected_synthetic:
            raise InvalidPersistedAnalyticsRunError(
                "Analytics zone provenance conflicts with the requested input mode."
            )
        if (expected_synthetic and zone.data_status != "synthetic") or (
            not expected_synthetic and zone.data_status in {"synthetic", "synthetic_demo"}
        ):
            raise InvalidPersistedAnalyticsRunError(
                "Analytics zone status conflicts with run mode."
            )
        if expected_synthetic and not zone.qa_flags:
            raise InvalidPersistedAnalyticsRunError(
                "Demo analytics zone lacks synthetic QA evidence."
            )
    boundaries = orchestration.get("planning_boundary_provenance")
    if not isinstance(boundaries, list) or len(boundaries) != len(CANONICAL_ZONE_IDS):
        raise InvalidPersistedAnalyticsRunError(
            "Stored planning-boundary provenance is incomplete."
        )
    seen_boundary_codes: set[str] = set()
    for record in boundaries:
        if not isinstance(record, Mapping):
            raise InvalidPersistedAnalyticsRunError(
                "Stored planning-boundary provenance is invalid."
            )
        code, props = record.get("zone_code"), record.get("properties")
        if (
            code not in CANONICAL_ZONE_IDS
            or code in seen_boundary_codes
            or not isinstance(record.get("source_id"), str)
            or not record.get("source_id", "").strip()
            or not isinstance(record.get("source_name"), str)
            or not record.get("source_name", "").strip()
            or type(record.get("is_synthetic")) is not bool
            or not isinstance(props, Mapping)
            or type(props.get("is_synthetic")) is not bool
            or props.get("is_synthetic") is not record.get("is_synthetic")
            or not isinstance(props.get("data_status"), str)
            or not props.get("data_status", "").strip()
        ):
            raise InvalidPersistedAnalyticsRunError(
                "Stored planning-boundary provenance conflicts."
            )
        seen_boundary_codes.add(code)
        status = props["data_status"]
        if record["is_synthetic"] is not expected_synthetic:
            raise InvalidPersistedAnalyticsRunError(
                "Planning-boundary mode conflicts with run mode."
            )
        if expected_synthetic and status != "synthetic_pilot_boundary":
            raise InvalidPersistedAnalyticsRunError("Demo boundary lacks synthetic provenance.")
        if not expected_synthetic and _is_synthetic_status(status):
            raise InvalidPersistedAnalyticsRunError(
                "Real run contains synthetic boundary provenance."
            )
    return run, gai_model_version, boundaries


def _candidate_collection(path: Path | None, mode: InputMode) -> CandidateSiteCollection:
    if path is None:
        path = (
            settings.analytics_demo_candidate_file
            if mode == "illustrative_demo"
            else settings.analytics_real_candidate_file
        )
    if path is None:
        raise OptimisationConfigurationError(
            "No real candidate dataset is configured; set ANALYTICS_REAL_CANDIDATE_FILE."
        )
    try:
        raw = _read_dataset(path)
        if not isinstance(raw, dict):
            raise ValueError("Candidate dataset root must be an object.")
        if raw.get("crs") != "EPSG:4326":
            raise ValueError("Candidate dataset must explicitly declare EPSG:4326.")
        if "data_status" not in raw or type(raw.get("is_synthetic")) is not bool:
            raise ValueError("Candidate dataset provenance is required.")
        records = raw.get("candidates")
        if not isinstance(records, list) or any(
            not isinstance(record, dict)
            or "data_status" not in record
            or type(record.get("is_synthetic")) is not bool
            for record in records
        ):
            raise ValueError("Candidate record provenance is required.")
        collection = CandidateSiteCollection.model_validate(raw)
    except (OptimisationDatasetError, ValidationError, ValueError) as exc:
        raise OptimisationConfigurationError(
            "Candidate-site dataset is invalid or unavailable."
        ) from exc
    if mode == "illustrative_demo" and (
        collection.data_status != "synthetic_demo" or collection.is_synthetic is not True
    ):
        raise OptimisationConfigurationError(
            "Illustrative-demo optimization requires synthetic-demo candidate provenance."
        )
    if mode == "real_data" and collection.data_status not in {"observed", "estimated"}:
        raise OptimisationConfigurationError(
            "Configured real candidate dataset requires observed or estimated provenance."
        )
    if (
        any(
            (candidate.data_status != "synthetic_demo" or candidate.is_synthetic is not True)
            for candidate in collection.candidates
        )
        if mode == "illustrative_demo"
        else (
            collection.is_synthetic is not False
            or collection.data_status == "synthetic_demo"
            or any(
                candidate.is_synthetic is not False or candidate.data_status == "synthetic_demo"
                for candidate in collection.candidates
            )
        )
    ):
        message = (
            "Configured real candidate dataset lacks validated real provenance."
            if mode == "real_data"
            else "Candidate record provenance conflicts with selected mode."
        )
        raise OptimisationConfigurationError(message)
    for candidate in collection.candidates:
        if candidate.zone_id not in CANONICAL_ZONE_IDS:
            raise OptimisationConfigurationError(
                "Candidate dataset references a noncanonical zone ID."
            )
    return collection


def _load_geography(
    engine: Engine, mode: InputMode, planning_provenance: list[Mapping[str, object]] | None = None
) -> tuple[
    list[ZoneWeight],
    list[ZoneCentroid],
    tuple[str, ...],
    tuple[str, ...],
    str,
    bool,
]:
    projected = func.ST_Transform(Zone.geom, UTM_ZONE_43N)
    centroid_wgs84 = func.ST_Transform(func.ST_Centroid(projected), 4326)
    statement = (
        select(
            Zone.zone_code,
            Zone.zone_name,
            Zone.source_id,
            Zone.source_name,
            Zone.is_synthetic,
            Zone.properties,
            func.ST_SRID(Zone.geom).label("srid"),
            func.ST_IsValid(Zone.geom).label("is_valid"),
            func.ST_IsEmpty(Zone.geom).label("is_empty"),
            func.ST_X(centroid_wgs84).label("longitude"),
            func.ST_Y(centroid_wgs84).label("latitude"),
        )
        .where(Zone.zone_code.in_(CANONICAL_ZONE_IDS))
        .order_by(Zone.zone_code)
    )
    with engine.connect() as connection:
        rows = connection.execute(statement).mappings().all()
    if len(rows) != len(CANONICAL_ZONE_IDS) or {row["zone_code"] for row in rows} != set(
        CANONICAL_ZONE_IDS
    ):
        raise OptimisationConfigurationError(
            "Canonical PostGIS geography must contain all ten pilot zones."
        )
    synthetic_values = {row["is_synthetic"] for row in rows}
    if len(synthetic_values) != 1:
        raise OptimisationConfigurationError("Canonical geography provenance is inconsistent.")
    is_synthetic = synthetic_values.pop()
    expected_synthetic = mode == "illustrative_demo"
    if is_synthetic is not expected_synthetic:
        raise OptimisationConfigurationError(
            "Planning geography provenance conflicts with the requested input mode."
        )

    weights: list[ZoneWeight] = []
    centroids: list[ZoneCentroid] = []
    source_ids: list[str] = []
    source_names: list[str] = []
    data_statuses: set[str] = set()
    for row in rows:
        if row["srid"] != 4326 or not row["is_valid"] or row["is_empty"]:
            raise OptimisationConfigurationError("Planning geography has invalid geometry or SRID.")
        if not isinstance(row["zone_name"], str) or not row["zone_name"].strip():
            raise OptimisationConfigurationError("Planning geography has a missing zone name.")
        properties = row["properties"] or {}
        if isinstance(properties, str):
            try:
                properties = json.loads(properties)
            except ValueError as exc:
                raise OptimisationConfigurationError(
                    "Planning geography properties are invalid."
                ) from exc
        if not isinstance(properties, Mapping) or type(properties.get("is_synthetic")) is not bool:
            raise OptimisationConfigurationError(
                "Planning geography synthetic provenance is required."
            )
        if (
            type(row["is_synthetic"]) is not bool
            or properties["is_synthetic"] is not row["is_synthetic"]
        ):
            raise OptimisationConfigurationError("Planning geography provenance fields conflict.")
        status = properties.get("data_status")
        if not isinstance(status, str) or not status.strip():
            raise OptimisationConfigurationError(
                "Planning geography data_status provenance is required."
            )
        if (
            not isinstance(row["source_id"], str)
            or not row["source_id"].strip()
            or not isinstance(row["source_name"], str)
            or not row["source_name"].strip()
        ):
            raise OptimisationConfigurationError("Planning geography source identity is required.")
        if planning_provenance is not None:
            match = next(
                (item for item in planning_provenance if item.get("zone_code") == row["zone_code"]),
                None,
            )
            match_props = match.get("properties") if isinstance(match, Mapping) else None
            if (
                match is None
                or match.get("source_id") != row["source_id"]
                or match.get("source_name") != row["source_name"]
                or match.get("is_synthetic") is not row["is_synthetic"]
                or not isinstance(match_props, Mapping)
                or match_props.get("is_synthetic") is not properties["is_synthetic"]
                or match_props.get("data_status") != status
            ):
                raise OptimisationConfigurationError(
                    "Database geography conflicts with analytics provenance."
                )
        data_statuses.add(status)
        if expected_synthetic and status != "synthetic_pilot_boundary":
            raise OptimisationConfigurationError(
                "Illustrative planning geography lacks synthetic-boundary provenance."
            )
        if not expected_synthetic and _is_synthetic_status(status):
            raise OptimisationConfigurationError(
                "Real-data optimization cannot use synthetic planning geography."
            )
        weights.append(
            ZoneWeight(zone_id=row["zone_code"], zone_name=row["zone_name"], priority_weight=0.0)
        )
        try:
            centroid = ZoneCentroid(
                zone_id=row["zone_code"], latitude=row["latitude"], longitude=row["longitude"]
            )
        except (ValidationError, ValueError, TypeError) as exc:
            raise OptimisationConfigurationError(
                "Transformed planning centroid is invalid."
            ) from exc
        centroids.append(centroid)
        if row["source_id"] and row["source_id"] not in source_ids:
            source_ids.append(row["source_id"])
        if row["source_name"] not in source_names:
            source_names.append(row["source_name"])
    if len(data_statuses) != 1:
        raise OptimisationConfigurationError("Planning geography data status is inconsistent.")
    return (
        weights,
        centroids,
        tuple(source_ids),
        tuple(source_names),
        data_statuses.pop(),
        is_synthetic,
    )


def optimise_from_analytics_run(
    engine: Engine,
    *,
    analytics_run_id: UUID,
    input_mode: InputMode,
    budget_inr: float,
    max_travel_minutes: float,
    avg_speed_kmph: float,
    candidates_path: Path | None = None,
    valhalla_url: str | None = DEFAULT_VALHALLA_URL,
) -> AnalyticsOptimisationResult:
    run, gai_model_version, boundaries = _validated_run(engine, analytics_run_id, input_mode)
    candidates = _candidate_collection(candidates_path, input_mode)
    (
        zones,
        centroids,
        source_ids,
        source_names,
        geography_data_status,
        geography_synthetic,
    ) = _load_geography(engine, input_mode, boundaries)
    scores = {zone.zone_code: zone.gai_score for zone in run.zones}
    zone_weights = [
        weight.model_copy(update={"priority_weight": scores[weight.zone_id]}) for weight in zones
    ]
    matrix, routing_method = build_coverage_matrix_with_routing(
        zones=zone_weights,
        zone_centroids=centroids,
        candidates=candidates.candidates,
        max_travel_minutes=max_travel_minutes,
        avg_speed_kmph=avg_speed_kmph,
        valhalla_url=valhalla_url,
        allow_haversine_fallback=True,
    )
    result = solve_mclp(
        zones=zone_weights,
        candidates=candidates.candidates,
        coverage_matrix=matrix,
        budget_inr=budget_inr,
    )
    return AnalyticsOptimisationResult(
        result=result,
        routing_method=routing_method,
        analytics_run_id=UUID(run.run_id),
        analytics_engine_model_version=run.model_version,
        gai_model_version=gai_model_version,
        input_mode=input_mode,
        candidate_dataset_version=candidates.dataset_version,
        candidate_dataset_data_status=candidates.data_status,
        candidate_dataset_is_synthetic=candidates.is_synthetic,
        candidate_pilot_geography=candidates.pilot_geography,
        candidate_crs=candidates.crs,
        geography_source_ids=source_ids,
        geography_source_names=source_names,
        geography_data_status=geography_data_status,
        geography_is_synthetic=geography_synthetic,
    )
