"""Bridge a validated request snapshot to the canonical analytics engine.

This adapter translates orchestration context into the engine's existing
callable signature. It does not derive demand scenarios or implement formulas.
It is registered through FastAPI's overrideable analytics-engine dependency;
isolated PostGIS real/demo acceptance has passed.
"""

from __future__ import annotations

from collections.abc import Mapping
from copy import deepcopy
from typing import Any

from app.services.analytics_input_provider import (
    AnalyticsInputKind,
    AnalyticsInputSnapshot,
)
from app.services.analytics_orchestration import AnalyticsEngineContext

from services.analytics.contracts import AnalyticsEngineResult
from services.analytics.engine import run_analytics
from services.etl.mapping.zone_adapter import CANONICAL_ZONE_IDS

_SYNTHETIC_STATUSES = frozenset(
    {
        "synthetic",
        "synthetic_demo",
        "synthetic_demo_provisional",
        "synthetic_pilot_boundary",
    }
)


class AnalyticsEngineAdapterError(ValueError):
    """The resolved provider snapshot does not satisfy the engine boundary."""


def production_analytics_engine(
    context: AnalyticsEngineContext,
) -> AnalyticsEngineResult:
    """Execute the analytics engine using one validated request-scoped snapshot."""

    snapshot = context.input_snapshot
    if not isinstance(snapshot, AnalyticsInputSnapshot):
        raise AnalyticsEngineAdapterError(
            "Analytics execution requires a validated provider snapshot."
        )
    if type(context.include_synthetic_inputs) is not bool:
        raise AnalyticsEngineAdapterError("Synthetic input policy must be boolean.")
    _validate_snapshot(snapshot, context.include_synthetic_inputs)

    selected_zone_codes = tuple(zone.zone_code for zone in context.zones)
    requested_zone_codes = (
        tuple(context.request.zone_codes)
        if context.request.zone_codes is not None
        else CANONICAL_ZONE_IDS
    )
    if (
        not selected_zone_codes
        or selected_zone_codes != snapshot.selected_zone_codes
        or len(set(selected_zone_codes)) != len(selected_zone_codes)
        or any(code not in CANONICAL_ZONE_IDS for code in selected_zone_codes)
        or len(set(requested_zone_codes)) != len(requested_zone_codes)
        or set(requested_zone_codes) != set(selected_zone_codes)
        or (
            context.request.include_synthetic is not None
            and context.request.include_synthetic
            is not context.include_synthetic_inputs
        )
    ):
        raise AnalyticsEngineAdapterError(
            "Orchestration zones do not match the validated snapshot selection."
        )

    dataset = snapshot.dataset
    if not isinstance(context.scenario_snapshot, Mapping):
        raise AnalyticsEngineAdapterError("Resolved scenario snapshot must be a mapping.")
    scenario_snapshot = deepcopy(dict(context.scenario_snapshot))
    if dataset.kind == "illustrative_demo":
        if dataset.scenario_assumptions is None or scenario_snapshot != dict(
            dataset.scenario_assumptions
        ):
            raise AnalyticsEngineAdapterError(
                "Demo scenario does not match the selected demo dataset."
            )

    engine_result = run_analytics(
        run_id=str(context.run_id),
        # Keep assigned exclusions visible to the ETL supply completeness policy;
        # that adapter alone decides which records are eligible supply.
        stations=snapshot.candidate_station_inputs,
        demand_rows=dataset.demand_rows,
        zone_inputs=dataset.zone_inputs,
        traffic_inputs=dataset.traffic_inputs,
        grid_risk_inputs=dataset.grid_risk_inputs,
        # The engine normalizes over all canonical zones before filtering output.
        zone_codes=selected_zone_codes,
        include_synthetic_inputs=context.include_synthetic_inputs,
        stations_pre_assigned=True,
        supply_scenario=scenario_snapshot,
        demand_scenario=dataset.demand_scenario,
    )

    response = deepcopy(dict(engine_result.response))
    response_model_version = response.get("model_version")
    raw_zones = response.get("zones")
    if (
        not isinstance(response_model_version, str)
        or not response_model_version.strip()
        or not isinstance(raw_zones, list)
    ):
        raise AnalyticsEngineAdapterError(
            "Analytics engine returned invalid run model metadata."
        )
    # The engine currently labels each zone with its GAI component version while
    # the public run schema requires the run model version. Preserve the GAI
    # version in scenario provenance and normalize the public zone field here.
    normalized_zones: list[Any] = []
    for zone in raw_zones:
        if not isinstance(zone, Mapping):
            normalized_zones.append(zone)
            continue
        normalized = {**deepcopy(dict(zone)), "model_version": response_model_version}
        if context.include_synthetic_inputs and normalized.get("is_synthetic") is True:
            qa_flags = normalized.get("qa_flags")
            flags = list(qa_flags) if isinstance(qa_flags, list) else []
            if "synthetic_demo_inputs_included" not in flags:
                flags.append("synthetic_demo_inputs_included")
            normalized["qa_flags"] = flags
        normalized_zones.append(normalized)
    response["zones"] = normalized_zones

    configured_candidate_ids = {
        station.get("source_record_id")
        for station in snapshot.candidate_station_inputs
    }
    eligible_station_ids = {
        station.get("source_record_id") for station in snapshot.station_inputs
    }
    configured_excluded_ids = {
        station.get("source_record_id")
        for station in snapshot.excluded_station_inputs
        if station.get("source_record_id") in configured_candidate_ids
    }
    provider_provenance = {
        "dataset": {
            "dataset_kind": dataset.dataset_kind,
            "data_status": dataset.data_status,
            "is_synthetic": dataset.is_synthetic,
            "source_provenance": deepcopy(dict(dataset.source_provenance)),
            "planning_boundary_provenance": deepcopy(
                dict(dataset.planning_boundary_provenance)
            ),
        },
        "station_population": {
            "configured_source_candidate_count": len(
                snapshot.candidate_station_inputs
            ),
            "eligible_station_count": len(snapshot.station_inputs),
            "excluded_station_count": len(snapshot.excluded_station_inputs),
            "configured_source_excluded_count": len(configured_excluded_ids),
            "nonconfigured_source_excluded_count": (
                len(snapshot.excluded_station_inputs) - len(configured_excluded_ids)
            ),
            "candidate_supply_accounting_complete": (
                eligible_station_ids | configured_excluded_ids
            )
            == configured_candidate_ids,
            "candidate_supply_accounting_scope": "identity_reconciliation_only",
            "candidate_source_record_ids": [
                station.get("source_record_id")
                for station in snapshot.candidate_station_inputs
            ],
            "eligible_source_record_ids": [
                station.get("source_record_id")
                for station in snapshot.station_inputs
            ],
            "excluded_stations": deepcopy(
                [dict(station) for station in snapshot.excluded_station_inputs]
            ),
        },
        "selection": {
            "selected_zone_codes": list(selected_zone_codes),
            "analytical_scope_zone_codes": list(CANONICAL_ZONE_IDS),
            "include_synthetic_inputs": context.include_synthetic_inputs,
        },
    }
    engine_scenario = deepcopy(dict(engine_result.scenario_provenance))
    scenario_provenance = {
        **engine_scenario,
        # These adapter-controlled fields cannot be overwritten by engine metadata.
        "resolved_scenario_snapshot": scenario_snapshot,
        "selected_zone_codes": list(selected_zone_codes),
        "analytical_scope_zone_codes": list(CANONICAL_ZONE_IDS),
        "include_synthetic_inputs": context.include_synthetic_inputs,
    }
    input_provenance = {
        "engine": deepcopy(dict(engine_result.input_provenance)),
        "provider": provider_provenance,
    }
    excluded_stations = _deduplicate_exclusions(
        (
            *snapshot.excluded_station_inputs,
            *engine_result.excluded_stations,
        )
    )
    return AnalyticsEngineResult.build(
        response=response,
        excluded_stations=excluded_stations,
        scenario_provenance=scenario_provenance,
        input_provenance=input_provenance,
    )


def _validate_snapshot(
    snapshot: AnalyticsInputSnapshot,
    include_synthetic_inputs: bool,
) -> None:
    dataset = snapshot.dataset
    expected_kind: AnalyticsInputKind = (
        "illustrative_demo" if include_synthetic_inputs else "real_data"
    )
    if (
        snapshot.include_synthetic_inputs is not include_synthetic_inputs
        or dataset.kind != expected_kind
        or set(dataset.zone_inputs) != set(CANONICAL_ZONE_IDS)
        or dataset.is_synthetic is not include_synthetic_inputs
    ):
        raise AnalyticsEngineAdapterError(
            "Provider snapshot conflicts with the resolved mode or full-pilot scope."
        )
    _validate_station_population(snapshot, include_synthetic_inputs)

    if not include_synthetic_inputs:
        if dataset.stations is not None:
            raise AnalyticsEngineAdapterError(
                "Real-mode dataset files must not supply station records."
            )
        records = [
            *dataset.zone_inputs.values(),
            *dataset.traffic_inputs.values(),
            *dataset.grid_risk_inputs.values(),
            *dataset.demand_rows,
            *snapshot.station_inputs,
        ]
        if any(_has_synthetic_provenance(record) for record in records if record):
            raise AnalyticsEngineAdapterError(
                "Synthetic analytical inputs cannot enter real-data mode."
            )
    else:
        if dataset.stations is None or tuple(dataset.stations) != tuple(
            snapshot.station_inputs
        ):
            raise AnalyticsEngineAdapterError(
                "Demo station inputs must remain isolated in the selected fixture."
            )
        records = [
            *dataset.zone_inputs.values(),
            *dataset.traffic_inputs.values(),
            *dataset.grid_risk_inputs.values(),
            *dataset.demand_rows,
            *snapshot.station_inputs,
        ]
        factor_records = (
            dataset.demand_scenario or {}
        ).get("public_factor_by_vehicle_type", {})
        vehicle_parameters = (dataset.demand_scenario or {}).get(
            "vehicle_parameters", {}
        )
        if (
            not isinstance(factor_records, Mapping)
            or not factor_records
            or not isinstance(vehicle_parameters, Mapping)
        ):
            raise AnalyticsEngineAdapterError(
                "Demo demand factor provenance is invalid."
            )
        if any(not isinstance(factor, Mapping) for factor in factor_records.values()):
            raise AnalyticsEngineAdapterError(
                "Demo demand factors must retain their provenance mappings."
            )
        records.extend(factor_records.values())
        if any(not _has_synthetic_provenance(record) for record in records if record):
            raise AnalyticsEngineAdapterError(
                "Every illustrative analytical input must retain synthetic provenance."
            )
        if dataset.demand_scenario is None:
            raise AnalyticsEngineAdapterError(
                "Demo demand scenario was not resolved by the canonical provider."
            )


def _has_synthetic_provenance(record: Mapping[str, Any] | None) -> bool:
    if record is None:
        return False
    if not isinstance(record, Mapping):
        raise AnalyticsEngineAdapterError("Provider input records must be mappings or null.")
    flag = record.get("is_synthetic")
    if flag is not None and type(flag) is not bool:
        raise AnalyticsEngineAdapterError("Input synthetic provenance must be boolean or null.")
    status = record.get("data_status")
    synthetic_label = (
        isinstance(status, str) and status.strip().lower() in _SYNTHETIC_STATUSES
    )
    if flag is False and synthetic_label:
        raise AnalyticsEngineAdapterError(
            "Synthetic status conflicts with non-synthetic provenance."
        )
    if flag is True and not synthetic_label:
        raise AnalyticsEngineAdapterError(
            "Synthetic inputs require a consistent synthetic data status."
        )
    return flag is True or synthetic_label


def _validate_station_population(
    snapshot: AnalyticsInputSnapshot,
    include_synthetic_inputs: bool,
) -> None:
    candidates = snapshot.candidate_station_inputs
    eligible = snapshot.station_inputs
    excluded = snapshot.excluded_station_inputs
    if any(
        not isinstance(station, Mapping)
        for station in (*candidates, *eligible, *excluded)
    ):
        raise AnalyticsEngineAdapterError("Station snapshots must contain mappings.")
    candidate_ids = [station.get("source_record_id") for station in candidates]
    eligible_ids = [station.get("source_record_id") for station in eligible]
    if (
        any(not isinstance(item, str) or not item.strip() for item in candidate_ids)
        or len(candidate_ids) != len(set(candidate_ids))
        or any(item not in set(candidate_ids) for item in eligible_ids)
        or len(eligible_ids) != len(set(eligible_ids))
    ):
        raise AnalyticsEngineAdapterError(
            "Station candidate and eligible identities are inconsistent."
        )

    candidate_set = set(candidate_ids)
    excluded_candidate_ids = [
        station.get("source_record_id")
        for station in excluded
        if station.get("source_record_id") in candidate_set
    ]
    if len(excluded_candidate_ids) != len(set(excluded_candidate_ids)):
        raise AnalyticsEngineAdapterError(
            "A configured station candidate has duplicate exclusion records."
        )
    for station in excluded:
        if station.get("source_record_id") in candidate_set:
            reasons = station.get("exclusion_reasons")
            has_reason_list = isinstance(reasons, list) and any(
                isinstance(reason, str) and reason.strip() for reason in reasons
            )
            reason = station.get("reason")
            if not has_reason_list and not (
                isinstance(reason, str) and reason.strip()
            ):
                raise AnalyticsEngineAdapterError(
                    "Excluded configured stations require auditable reason codes."
                )
    if set(eligible_ids).intersection(excluded_candidate_ids):
        raise AnalyticsEngineAdapterError(
            "A station candidate cannot be both eligible and excluded."
        )
    if set(eligible_ids).union(excluded_candidate_ids) != candidate_set:
        raise AnalyticsEngineAdapterError(
            "Station candidate supply completeness is not fully accounted for."
        )

    if include_synthetic_inputs:
        if tuple(candidates) != tuple(snapshot.dataset.stations or ()) or excluded:
            raise AnalyticsEngineAdapterError(
                "Demo station candidates must match the isolated demo fixture."
            )


def _deduplicate_exclusions(
    exclusions: tuple[Mapping[str, Any], ...],
) -> tuple[Mapping[str, Any], ...]:
    """Merge duplicate station exclusions without losing reasons or provenance."""

    result: list[dict[str, Any]] = []
    index_by_identity: dict[tuple[str, str], int] = {}
    for raw_station in exclusions:
        station = deepcopy(dict(raw_station))
        identity_field = next(
            (
                field
                for field in ("source_record_id", "station_id", "db_station_id")
                if isinstance(station.get(field), str) and station[field].strip()
            ),
            None,
        )
        if identity_field is None:
            result.append(station)
            continue
        identity = (identity_field, station[identity_field])
        existing_index = index_by_identity.get(identity)
        if existing_index is None:
            index_by_identity[identity] = len(result)
            result.append(station)
            continue

        existing = result[existing_index]
        for key, value in station.items():
            if key not in existing or existing[key] is None:
                existing[key] = value
        reasons: list[str] = []
        for source in (existing, station):
            declared = source.get("exclusion_reasons")
            if isinstance(declared, list):
                reasons.extend(
                    item for item in declared if isinstance(item, str) and item.strip()
                )
            reason = source.get("reason")
            if (
                isinstance(reason, str)
                and reason.strip()
                and reason != "multiple_exclusion_reasons"
            ):
                reasons.append(reason)
        unique_reasons = list(dict.fromkeys(reasons))
        if unique_reasons:
            existing["exclusion_reasons"] = unique_reasons
            existing["reason"] = (
                unique_reasons[0]
                if len(unique_reasons) == 1
                else "multiple_exclusion_reasons"
            )
    return tuple(result)
