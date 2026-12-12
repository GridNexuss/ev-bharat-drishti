"""Unified, side-effect-free orchestration for zone analytics.

Inputs are supplied by the API/service boundary. This module performs no
database reads or writes and never invents missing measurements or scenario
parameters.
"""

from __future__ import annotations

import math
from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from typing import Any

from services.analytics.contracts import AnalyticsEngineResult
from services.analytics.demand.config import VEHICLE_PARAMETERS
from services.analytics.demand.model import calculate_demand
from services.analytics.gai.config import GAI_MODEL_VERSION, GAI_WEIGHTS
from services.analytics.gai.model import calculate_gai
from services.analytics.supply.model import calculate_station_supply
from services.etl.mapping.zone_adapter import CANONICAL_ZONE_IDS, prepare_zone_supply_inputs

ENGINE_MODEL_VERSION = "analytics-engine-0.1.0"


def _missing_record(reason: str, *, source: Any = None) -> dict[str, Any]:
    record = {"value": None, "data_status": "missing", "missing_reason": reason}
    if source is not None:
        record["source"] = source
    return record


def _as_zone_map(
    records: Mapping[str, Mapping[str, Any] | None] | None, field: str
) -> dict[str, Mapping[str, Any]]:
    if records is None:
        return {}
    if not isinstance(records, Mapping):
        raise ValueError(f"{field} must be a mapping keyed by canonical zone_code.")
    unknown = set(records) - set(CANONICAL_ZONE_IDS)
    if unknown:
        raise ValueError(f"{field} contains non-canonical zone codes: {sorted(unknown)}")
    return {
        code: (
            _missing_record(f"{field} not supplied")
            if record is None
            else record
        )
        for code, record in records.items()
    }


def _is_synthetic_record(record: Mapping[str, Any]) -> bool:
    status = str(record.get("data_status", "")).strip().lower()
    return bool(record.get("is_synthetic")) or status in {"synthetic", "synthetic_demo"}


def _zone_status(records: Sequence[Mapping[str, Any]]) -> str:
    statuses = {str(item.get("data_status", "missing")).lower() for item in records}
    if any(_is_synthetic_record(item) for item in records):
        return "synthetic"
    if "provisional" in statuses:
        return "provisional"
    if "real" in statuses:
        # A source being real does not, by itself, establish verification.
        return "unknown"
    return "unknown"


def run_analytics(
    *,
    run_id: str,
    stations: Iterable[Mapping[str, Any]] = (),
    demand_rows: Iterable[Mapping[str, Any]] = (),
    zone_inputs: Mapping[str, Mapping[str, Any] | None] | None = None,
    traffic_inputs: Mapping[str, Mapping[str, Any] | None] | None = None,
    grid_risk_inputs: Mapping[str, Mapping[str, Any] | None] | None = None,
    zone_codes: Sequence[str] | None = None,
    include_synthetic_inputs: bool = False,
    stations_pre_assigned: bool = False,
    supply_scenario: Mapping[str, Any] | None = None,
    demand_scenario: Mapping[str, Any] | None = None,
) -> AnalyticsEngineResult:
    """Run analytics for all ten zones, then apply the optional output filter.

    ``zone_inputs`` records may contain ``ev_count``, ``charger_count``,
    and per-field provenance. Traffic and grid inputs are separate mappings
    so their definitions and sources remain explicit.

    Demand is calculated only when an explicit, source-described single public
    factor is supplied for each vehicle category. The factor kind must be
    public_share or public_dependency_ratio; the other multiplier is set to
    1.0 so the two concepts are never multiplied together.
    """
    if not isinstance(run_id, str) or not run_id.strip():
        raise ValueError("run_id must be a non-empty string.")
    if not isinstance(include_synthetic_inputs, bool):
        raise ValueError("include_synthetic_inputs must be a boolean.")
    if not isinstance(stations_pre_assigned, bool):
        raise ValueError("stations_pre_assigned must be a boolean.")

    requested = list(CANONICAL_ZONE_IDS) if zone_codes is None else list(zone_codes)
    if not requested or any(code not in CANONICAL_ZONE_IDS for code in requested):
        raise ValueError("zone_codes must contain canonical PNQ-PAZ-01..PNQ-PAZ-10 values.")
    if len(set(requested)) != len(requested):
        raise ValueError("zone_codes must not contain duplicates.")

    zone_data = _as_zone_map(zone_inputs, "zone_inputs")
    traffic_data = _as_zone_map(traffic_inputs, "traffic_inputs")
    grid_data = _as_zone_map(grid_risk_inputs, "grid_risk_inputs")
    scenario = dict(supply_scenario or {})
    demand_config = dict(demand_scenario or {})

    excluded_synthetic_inputs: dict[str, list[dict[str, Any]]] = {
        "zone_inputs": [],
        "traffic_inputs": [],
        "grid_risk_inputs": [],
        "demand_rows": [],
        "demand_factors": [],
    }
    if not include_synthetic_inputs:
        for label, records in (
            ("zone_inputs", zone_data),
            ("traffic_inputs", traffic_data),
            ("grid_risk_inputs", grid_data),
        ):
            filtered = {}
            for code, record in records.items():
                if _is_synthetic_record(record):
                    excluded_synthetic_inputs[label].append(
                        {
                            "zone_code": code,
                            "record": dict(record),
                            "reason": "synthetic inputs disabled",
                        }
                    )
                else:
                    filtered[code] = record
            if label == "zone_inputs":
                zone_data = filtered
            elif label == "traffic_inputs":
                traffic_data = filtered
            else:
                grid_data = filtered

    supply_by_zone: dict[str, float | None] = {code: None for code in CANONICAL_ZONE_IDS}
    excluded_stations: list[Mapping[str, Any]] = []
    calculated_station_records: list[dict[str, Any]] = []
    zone_input_summary: dict[str, dict[str, Any]] = {}
    supply_provenance: dict[str, Any]
    hours = scenario.get("operating_hours_per_day")
    utilisation = scenario.get("utilisation_factor")
    if hours is None or utilisation is None:
        supply_provenance = {
            "data_status": "missing",
            "missing_reason": (
                "supply scenario requires explicit operating_hours_per_day "
                "and utilisation_factor"
            ),
            "operating_hours_per_day": hours,
            "utilisation_factor": utilisation,
        }
    else:
        prepared = prepare_zone_supply_inputs(
            stations,
            utilisation_factor=utilisation,
            operating_hours_per_day=hours,
            include_synthetic=include_synthetic_inputs,
            pre_assigned=stations_pre_assigned,
        )
        supply_result = calculate_station_supply(
            prepared["eligible_stations"],
            operating_hours_per_day=hours,
            utilisation_factor=utilisation,
        )
        excluded_stations = (
            list(prepared["excluded_stations"])
            + list(supply_result["excluded_stations"])
        )
        zone_input_summary = prepared["zone_input_summary"]
        calculated_station_records = list(supply_result["calculated_stations"])
        totals: dict[str, float] = defaultdict(float)
        for station in supply_result["calculated_stations"]:
            code = station.get("zone_code") or station.get("zone_id")
            if code in supply_by_zone:
                totals[code] += station["supply_kwh_day"]
        for code, total in totals.items():
            supply_by_zone[code] = round(total, 2)
        supply_provenance = {
            **prepared["scenario_provenance"],
            "data_status": "provisional",
            "eligible_station_count": len(prepared["eligible_stations"]),
            "calculated_station_count": len(supply_result["calculated_stations"]),
            "aggregation": "sum of calculated station daily kWh by canonical zone_code",
            "zones_without_calculated_stations_remain_null": True,
            "zone_input_summary": zone_input_summary,
        }

    # Calculate demand by category only when the single public factor is explicit.
    demand_rows_list = list(demand_rows)
    if not include_synthetic_inputs:
        retained_demand_rows = []
        for row in demand_rows_list:
            if isinstance(row, Mapping) and _is_synthetic_record(row):
                excluded_synthetic_inputs["demand_rows"].append(
                    {"record": dict(row), "reason": "synthetic inputs disabled"}
                )
            else:
                retained_demand_rows.append(row)
        demand_rows_list = retained_demand_rows

    seen_demand_keys: set[tuple[str, str]] = set()
    duplicate_demand_keys: set[tuple[str, str]] = set()
    for row in demand_rows_list:
        if not isinstance(row, Mapping):
            continue
        raw_zone = row.get("zone_code") or row.get("zone_id")
        vehicle_type = row.get("vehicle_type")
        if raw_zone in CANONICAL_ZONE_IDS and vehicle_type in VEHICLE_PARAMETERS:
            key = (raw_zone, vehicle_type)
            if key in seen_demand_keys:
                duplicate_demand_keys.add(key)
            seen_demand_keys.add(key)
    if duplicate_demand_keys:
        duplicates = sorted(duplicate_demand_keys)
        raise ValueError(
            "duplicate demand rows for zone_code + vehicle_type: "
            + ", ".join(f"{zone}/{vehicle_type}" for zone, vehicle_type in duplicates)
        )

    factor_config = demand_config.get("public_factor_by_vehicle_type", {})
    if not isinstance(factor_config, Mapping):
        raise ValueError("demand_scenario.public_factor_by_vehicle_type must be a mapping.")
    if not include_synthetic_inputs:
        retained_factors = {}
        for category, factor_record in factor_config.items():
            if isinstance(factor_record, Mapping) and _is_synthetic_record(factor_record):
                excluded_synthetic_inputs["demand_factors"].append(
                    {
                        "vehicle_type": category,
                        "record": dict(factor_record),
                        "reason": "synthetic inputs disabled",
                    }
                )
            else:
                retained_factors[category] = factor_record
        factor_config = retained_factors
    parameter_config = demand_config.get("vehicle_parameters", {})
    if not isinstance(parameter_config, Mapping):
        raise ValueError("demand_scenario.vehicle_parameters must be a mapping.")
    if not isinstance(factor_config, Mapping):
        raise ValueError("demand_scenario.public_factor_by_vehicle_type must be a mapping.")
    demand_results: list[dict[str, Any]] = []
    demand_missing: list[dict[str, Any]] = []
    demand_errors: list[dict[str, Any]] = []
    demand_by_zone_category: dict[str, dict[str, float]] = defaultdict(dict)
    for row in demand_rows_list:
        if not isinstance(row, Mapping):
            demand_errors.append({"row": repr(row), "reason": "input row is not a mapping"})
            continue
        raw_zone = row.get("zone_code") or row.get("zone_id")
        vehicle_type = row.get("vehicle_type")
        if raw_zone not in CANONICAL_ZONE_IDS:
            demand_errors.append({"row": dict(row), "reason": "zone_code must be canonical"})
            continue
        if vehicle_type not in VEHICLE_PARAMETERS:
            demand_errors.append({"row": dict(row), "reason": "unknown vehicle category"})
            continue
        factor = factor_config.get(vehicle_type)
        if not isinstance(factor, Mapping):
            demand_missing.append({
                "zone_code": raw_zone,
                "vehicle_type": vehicle_type,
                "missing_reason": "single public charging factor not supplied",
            })
            continue
        factor_value = factor.get("value")
        factor_kind = factor.get("kind")
        if factor_kind not in {"public_share", "public_dependency_ratio"} or factor_value is None:
            demand_missing.append({
                "zone_code": raw_zone,
                "vehicle_type": vehicle_type,
                "missing_reason": (
                    "factor requires value and kind "
                    "(public_share or public_dependency_ratio)"
                ),
            })
            continue
        category_parameters = parameter_config.get(vehicle_type, {})
        if not isinstance(category_parameters, Mapping):
            demand_missing.append({
                "zone_code": raw_zone,
                "vehicle_type": vehicle_type,
                "missing_reason": "vehicle_parameters must be a mapping",
            })
            continue
        overrides = {
            vehicle_type: {
                **dict(category_parameters),
                factor_kind: factor_value,
            }
        }
        normalized_row = {
            "zone_id": raw_zone,
            "zone_name": row.get("zone_name") or raw_zone,
            "vehicle_type": vehicle_type,
            "vehicle_count": row.get("vehicle_count"),
        }
        try:
            calculated = calculate_demand(
                [normalized_row],
                parameter_overrides=overrides,
                public_factor_kind=factor_kind,
            )[0]
        except (TypeError, ValueError) as exc:
            demand_missing.append({
                "zone_code": raw_zone,
                "vehicle_type": vehicle_type,
                "missing_reason": str(exc),
            })
            continue
        effective_parameters = {
            name: overrides[vehicle_type].get(
                name, VEHICLE_PARAMETERS[vehicle_type].get(name)
            )
            for name in (
                "vmt_km_day",
                "energy_kwh_km",
                "public_share",
                "public_dependency_ratio",
            )
        }
        provenance = {
            "input_record": dict(row),
            "effective_parameters": effective_parameters,
            "factor_kind": factor_kind,
            "factor_value": factor_value,
            "factor_source_id": factor.get("source_id"),
            "factor_source_name": factor.get("source_name"),
            "factor_source_url": factor.get("source_url"),
            "data_status": factor.get("data_status", "provisional"),
        }
        calculated["provenance"] = provenance
        demand_results.append(calculated)
        demand_by_zone_category[raw_zone][vehicle_type] = calculated["demand_kwh_day"]
    demand_categories = set(VEHICLE_PARAMETERS)
    demand_zone_totals: dict[str, float | None] = {code: None for code in CANONICAL_ZONE_IDS}
    demand_zone_status: dict[str, str] = {}
    for code in CANONICAL_ZONE_IDS:
        available = demand_by_zone_category.get(code, {})
        missing_categories = sorted(demand_categories - set(available))
        if not missing_categories:
            demand_zone_totals[code] = round(sum(available.values()), 2)
            demand_zone_status[code] = "calculated"
        else:
            demand_zone_status[code] = "incomplete"
    demand_provenance = {
        "data_status": "provisional" if demand_results else "missing",
        "received_row_count": len(demand_rows_list),
        "partial_category_results": demand_results,
        "missing_categories": demand_missing,
        "invalid_rows": demand_errors,
        "zone_status": demand_zone_status,
        "factor_configuration": factor_config,
        "vehicle_parameter_overrides": parameter_config,
        "aggregation_policy": (
            "zone demand is null unless every configured vehicle category "
            "is calculated"
        ),
    }

    gai_inputs: list[dict[str, Any]] = []
    grid_value_by_zone: dict[str, float | None] = {}
    zone_audit: dict[str, dict[str, Any]] = {}
    for code in CANONICAL_ZONE_IDS:
        base = dict(zone_data.get(code, {}))
        traffic = dict(traffic_data.get(code, {}))
        grid = dict(grid_data.get(code, {}))
        demand_value = demand_zone_totals[code]
        supply_value = supply_by_zone[code]
        ev_count = base.get("ev_count")
        charger_count = base.get("charger_count")
        traffic_value = traffic.get("value")
        traffic_metric = traffic.get("metric")
        traffic_source = traffic.get("source_name") or traffic.get("source_id")
        raw_grid_value = grid.get("value")
        grid_value_is_valid = (
            raw_grid_value is None
            or (
                not isinstance(raw_grid_value, bool)
                and isinstance(raw_grid_value, (int, float))
                and math.isfinite(raw_grid_value)
                and 0 <= raw_grid_value <= 1
            )
        )
        grid_value = raw_grid_value if grid_value_is_valid else None
        grid_value_by_zone[code] = grid_value
        grid_audit = dict(grid)
        if not grid_value_is_valid:
            audit_raw_value = raw_grid_value
            if not isinstance(raw_grid_value, (str, int, float, bool)):
                audit_raw_value = repr(raw_grid_value)
            if isinstance(raw_grid_value, float) and not math.isfinite(raw_grid_value):
                audit_raw_value = repr(raw_grid_value)
            grid_audit["validation"] = {
                "status": "invalid",
                "reason": "grid risk must be a finite number between 0 and 1",
                "raw_value": audit_raw_value,
                "value_used_for_gai": None,
            }
        field_records = [base, traffic, grid]
        status = _zone_status(field_records)
        supply_completeness = zone_input_summary.get(code, {}).get(
            "supply_completeness", "unknown"
        )
        gai_supply_value = (
            supply_value if supply_completeness == "complete" else None
        )
        supply_missing_reason = (
            "assigned station candidates are excluded or incomplete"
            if supply_value is not None and supply_completeness != "complete"
            else supply_provenance.get(
                "missing_reason", "no eligible station supply calculated"
            )
            if supply_value is None
            else None
        )
        zone_audit[code] = {
            "demand": (
                {
                    "value": demand_value,
                    "data_status": "provisional",
                    "missing_reason": None,
                }
                if demand_value is not None
                else _missing_record(
                    "one or more vehicle-category demand inputs or public factors "
                    "are unavailable"
                )
            ),
            "supply": {
                "value": supply_value,
                "data_status": "provisional" if supply_value is not None else "missing",
                "missing_reason": supply_missing_reason,
                "supply_completeness": supply_completeness,
                "candidate_summary": zone_input_summary.get(code),
            },
            "traffic": traffic or _missing_record("traffic throughput not supplied"),
            "grid_risk": (
                grid_audit
                if grid
                else _missing_record("grid risk not supplied")
            ),
        }
        gai_inputs.append({
            "zone_id": code,
            "demand_kwh_day": demand_value,
            # Keep partial eligible supply out of the deficit/GAI calculation.
            "supply_kwh_day": gai_supply_value,
            "ev_count": ev_count,
            "charger_count": charger_count,
            "traffic_throughput": traffic_value,
            "traffic_metric": traffic_metric,
            "traffic_source": traffic_source,
            "grid_risk": grid_value,
            "data_status": status,
        })

    # GAI normalization is performed on the complete canonical geography.
    gai_results = calculate_gai(gai_inputs)
    gai_by_zone = {item["zone_id"]: item for item in gai_results}
    demand_results_by_zone: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for item in demand_results:
        demand_results_by_zone[item["zone_id"]].append(item)
    supply_results_by_zone: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for item in calculated_station_records:
        item_zone = item.get("zone_code") or item.get("zone_id")
        if item_zone in CANONICAL_ZONE_IDS:
            supply_results_by_zone[item_zone].append(item)

    for code, gai_result in gai_by_zone.items():
        raw = gai_result["raw_indicators"]
        scores = gai_result["component_scores"]
        weights = gai_result["component_weights"]
        base = dict(zone_data.get(code, {}))
        traffic = dict(traffic_data.get(code, {}))
        grid = dict(grid_data.get(code, {}))
        demand_audit = zone_audit[code]["demand"]
        supply_audit = zone_audit[code]["supply"]
        demand_audit["category_results"] = demand_results_by_zone.get(code, [])
        supply_audit["station_results"] = supply_results_by_zone.get(code, [])
        zone_audit[code]["ev_count"] = {
            "value": base.get("ev_count"),
            "source_id": base.get("ev_count_source_id", base.get("source_id")),
            "source_name": base.get("ev_count_source_name", base.get("source_name")),
            "source_url": base.get("ev_count_source_url", base.get("source_url")),
            "metric": base.get("ev_count_metric", base.get("metric")),
            "unit": base.get("ev_count_unit", base.get("unit")),
            "data_status": base.get("ev_count_data_status", base.get("data_status", "missing")),
            "input_record": base,
            "missing_reason": None if base.get("ev_count") is not None else "EV count not supplied",
        }
        zone_audit[code]["charger_count"] = {
            "value": base.get("charger_count"),
            "source_id": base.get("charger_count_source_id", base.get("source_id")),
            "source_name": base.get("charger_count_source_name", base.get("source_name")),
            "source_url": base.get("charger_count_source_url", base.get("source_url")),
            "metric": base.get("charger_count_metric", base.get("metric")),
            "unit": base.get("charger_count_unit", base.get("unit")),
            "data_status": base.get(
                "charger_count_data_status",
                base.get("data_status", "missing"),
            ),
            "input_record": base,
            "missing_reason": (
                None
                if base.get("charger_count") is not None
                else "charger count not supplied"
            ),
        }
        zone_audit[code]["traffic"]["input_record"] = traffic
        if grid:
            zone_audit[code]["grid_risk"]["input_record"] = grid
        zone_audit[code]["gai_components"] = {
            "energy_deficit": {
                "raw_value": raw["deficit_kwh_day"],
                "unit": "kWh/day",
                "demand": demand_audit,
                "supply": supply_audit,
                "normalized_score": scores["deficit"],
                "weight": weights["deficit"],
                "missing_reason": (
                    "demand or supply unavailable"
                    if scores["deficit"] is None
                    else None
                ),
            },
            "ev_to_charger_ratio": {
                "raw_value": raw["ev_charger_ratio"],
                "unit": "EVs per operational public charging point",
                "ev_count": zone_audit[code]["ev_count"],
                "charger_count": zone_audit[code]["charger_count"],
                "normalized_score": scores["ev_charger_ratio"],
                "weight": weights["ev_charger_ratio"],
                "missing_reason": (
                    raw["ratio_status"]
                    if scores["ev_charger_ratio"] is None
                    else None
                ),
            },
            "traffic_throughput": {
                "raw_value": traffic.get("value"),
                "metric": traffic.get("metric"),
                "source": zone_audit[code]["traffic"],
                "normalized_score": scores["traffic_throughput"],
                "weight": weights["traffic_throughput"],
                "missing_reason": (
                    "traffic throughput not supplied"
                    if scores["traffic_throughput"] is None
                    else None
                ),
            },
            "grid_risk": {
                "raw_value": gai_result["grid_risk"],
                "metric": grid.get("metric"),
                "source": zone_audit[code]["grid_risk"],
                "normalized_score": scores["grid_risk"],
                "weight": weights["grid_risk"],
                "missing_reason": (
                    zone_audit[code]["grid_risk"].get("validation", {}).get("reason")
                    or "grid risk not supplied"
                ) if scores["grid_risk"] is None else None,
            },
        }
    zones: list[dict[str, Any]] = []
    for code in requested:
        source = zone_data.get(code, {})
        traffic = traffic_data.get(code, {})
        grid = grid_data.get(code, {})
        gai = gai_by_zone[code]
        demand_value = demand_zone_totals[code]
        components = gai["component_scores"]
        missing = [
            label for key, label in (
                ("deficit", "energy_deficit"),
                ("ev_charger_ratio", "ev_to_charger_ratio"),
                ("traffic_throughput", "traffic_throughput"),
                ("grid_risk", "grid_risk"),
            ) if components[key] is None
        ]
        available_count = 4 - len(missing)
        calculation_status = (
            "complete"
            if not missing
            else ("unavailable" if available_count == 0 else "incomplete")
        )
        demand_zone_records = []
        for item in demand_results_by_zone.get(code, []):
            provenance = item.get("provenance", {})
            demand_zone_records.extend([
                provenance.get("input_record", {}),
                {
                    "source_id": provenance.get("factor_source_id"),
                    "source_name": provenance.get("factor_source_name"),
                    "source_url": provenance.get("factor_source_url"),
                    "data_status": provenance.get("data_status"),
                },
            ])
        zone_records = [
            source,
            traffic,
            grid,
            *demand_zone_records,
            *supply_results_by_zone.get(code, []),
        ]
        source_ids: list[str] = []
        source_names: list[str] = []
        qa_flags: list[str] = []
        for record in zone_records:
            if not isinstance(record, Mapping):
                continue
            for key in ("source_id", "ev_count_source_id", "charger_count_source_id"):
                value = record.get(key)
                if isinstance(value, str) and value and value not in source_ids:
                    source_ids.append(value)
            for key in ("source_name", "ev_count_source_name", "charger_count_source_name"):
                value = record.get(key)
                if isinstance(value, str) and value and value not in source_names:
                    source_names.append(value)
            flags = record.get("qa_flags", record.get("quality_flags", []))
            if isinstance(flags, str):
                flags = [flags]
            if isinstance(flags, Sequence) and not isinstance(flags, (str, bytes)):
                for flag in flags:
                    if isinstance(flag, str) and flag and flag not in qa_flags:
                        qa_flags.append(flag)
        output_supply_value = supply_by_zone[code]
        output_supply_completeness = zone_input_summary.get(code, {}).get(
            "supply_completeness", "unknown"
        )
        if (
            output_supply_value is not None
            and output_supply_completeness != "complete"
        ):
            qa_flags.append("partial_supply_evidence")
        used_synthetic = any(_is_synthetic_record(record) for record in zone_records)

        zones.append({
            "zone_code": code,
            "data_status": _zone_status(zone_records),
            "demand_kwh_day": demand_value,
            "supply_kwh_day": supply_by_zone[code],
            "deficit_kwh_day": gai["raw_indicators"]["deficit_kwh_day"],
            "ev_count": source.get("ev_count"),
            "charger_count": source.get("charger_count"),
            "ev_to_charger_ratio": gai["raw_indicators"]["ev_charger_ratio"],
            "traffic_throughput": traffic.get("value"),
            "traffic_metric": traffic.get("metric"),
            "traffic_source": traffic.get("source_name") or traffic.get("source_id"),
            "grid_risk": grid_value_by_zone.get(code),
            "grid_risk_metric": grid.get("metric"),
            "grid_risk_source": grid.get("source_name") or grid.get("source_id"),
            "gai_components": {
                "energy_deficit_score": components["deficit"],
                "ev_to_charger_ratio_score": components["ev_charger_ratio"],
                "traffic_throughput_score": components["traffic_throughput"],
                "grid_risk_score": components["grid_risk"],
                "weights": {
                    "energy_deficit": GAI_WEIGHTS["deficit"],
                    "ev_to_charger_ratio": GAI_WEIGHTS["ev_charger_ratio"],
                    "traffic_throughput": GAI_WEIGHTS["traffic_throughput"],
                    "grid_risk": GAI_WEIGHTS["grid_risk"],
                },
            },
            "gai_score": gai["gai_score"],
            "missing_components": missing,
            "calculation_status": calculation_status,
            "model_version": gai["gai_model_version"],
            "source_ids": source_ids or None,
            "source_names": source_names or None,
            "is_synthetic": True if used_synthetic else (
                False if any("is_synthetic" in record for record in zone_records) else None
            ),
            "qa_flags": qa_flags or None,
        })

    statuses = {zone["calculation_status"] for zone in zones}
    run_status = (
        "complete"
        if statuses == {"complete"}
        else ("unavailable" if statuses == {"unavailable"} else "incomplete")
    )
    response = {
        "run_id": run_id,
        "calculation_status": run_status,
        "model_version": ENGINE_MODEL_VERSION,
        "zones": zones,
    }
    scenario_provenance = {
        "include_synthetic_inputs": include_synthetic_inputs,
        "stations_pre_assigned": stations_pre_assigned,
        "excluded_synthetic_inputs": excluded_synthetic_inputs,
        "supply": supply_provenance,
        "demand": demand_provenance,
        "gai": {
            "model_version": GAI_MODEL_VERSION,
            "normalization_method": "min_max",
            "normalization_scope": list(CANONICAL_ZONE_IDS),
            "normalization_applied_before_zone_filter": True,
            "component_weights": dict(GAI_WEIGHTS),
            "normalization_bounds": (
                gai_results[0]["normalization_bounds"] if gai_results else {}
            ),
        },
    }
    input_provenance = {
        "zones": zone_audit,
        "demand": demand_provenance,
        "supply": supply_provenance,
        "traffic": traffic_data,
        "gai_components": {
            code: zone_audit[code].get("gai_components", {})
            for code in CANONICAL_ZONE_IDS
        },
        "grid_risk": {
            code: (
                {
                    **dict(grid_data.get(code, {})),
                    **(
                        {"validation": zone_audit[code]["grid_risk"]["validation"]}
                        if "validation" in zone_audit[code]["grid_risk"]
                        else {}
                    ),
                }
                if code in grid_data
                else _missing_record("grid risk not supplied")
            )
            for code in CANONICAL_ZONE_IDS
        },
    }
    return AnalyticsEngineResult.build(
        response=response,
        excluded_stations=excluded_stations,
        scenario_provenance=scenario_provenance,
        input_provenance=input_provenance,
    )
