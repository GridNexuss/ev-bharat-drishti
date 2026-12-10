"""Unified, side-effect-free orchestration for zone analytics.

Inputs are supplied by the API/service boundary. This module performs no
database reads or writes and never invents missing measurements or scenario
parameters.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from typing import Any

from services.analytics.contracts import AnalyticsEngineResult
from services.analytics.gai.config import GAI_MODEL_VERSION, GAI_WEIGHTS
from services.analytics.gai.model import calculate_gai
from services.analytics.supply.model import calculate_station_supply
from services.etl.mapping.zone_adapter import CANONICAL_ZONE_IDS, prepare_zone_supply_inputs

ENGINE_MODEL_VERSION = "analytics-engine-0.1.0"


def _as_zone_map(records: Mapping[str, Any] | None, field: str) -> dict[str, Any]:
    if records is None:
        return {}
    if not isinstance(records, Mapping):
        raise ValueError(f"{field} must be a mapping keyed by canonical zone_code.")
    unknown = set(records) - set(CANONICAL_ZONE_IDS)
    if unknown:
        raise ValueError(f"{field} contains non-canonical zone codes: {sorted(unknown)}")
    return dict(records)


def _missing_record(reason: str, *, source: Any = None) -> dict[str, Any]:
    record = {"value": None, "data_status": "missing", "missing_reason": reason}
    if source is not None:
        record["source"] = source
    return record


def _zone_status(records: Sequence[Mapping[str, Any]]) -> str:
    statuses = {str(item.get("data_status", "missing")).lower() for item in records}
    if "synthetic_demo" in statuses or "synthetic" in statuses:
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
    zone_inputs: Mapping[str, Mapping[str, Any]] | None = None,
    traffic_inputs: Mapping[str, Mapping[str, Any]] | None = None,
    grid_risk_inputs: Mapping[str, Mapping[str, Any]] | None = None,
    zone_codes: Sequence[str] | None = None,
    include_synthetic_inputs: bool = False,
    supply_scenario: Mapping[str, Any] | None = None,
    demand_scenario: Mapping[str, Any] | None = None,
) -> AnalyticsEngineResult:
    """Run analytics for all ten zones, then apply the optional output filter.

    ``zone_inputs`` records may contain ``ev_count``, ``charger_count``,
    and per-field provenance. Traffic and grid inputs are separate mappings
    so their definitions and sources remain explicit.

    Demand is intentionally reported unavailable in this first orchestration
    increment. The current demand model multiplies both ``public_share`` and
    ``public_dependency_ratio``; no approved single-factor mode has yet been
    added to that model. The engine will not silently choose or combine them.
    """
    if not isinstance(run_id, str) or not run_id.strip():
        raise ValueError("run_id must be a non-empty string.")
    if not isinstance(include_synthetic_inputs, bool):
        raise ValueError("include_synthetic_inputs must be a boolean.")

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

    supply_by_zone: dict[str, float | None] = {code: None for code in CANONICAL_ZONE_IDS}
    excluded_stations: list[Mapping[str, Any]] = []
    supply_provenance: dict[str, Any]
    hours = scenario.get("operating_hours_per_day")
    utilisation = scenario.get("utilisation_factor")
    if hours is None or utilisation is None:
        supply_provenance = {
            "data_status": "missing",
            "missing_reason": "supply scenario requires explicit operating_hours_per_day and utilisation_factor",
            "operating_hours_per_day": hours,
            "utilisation_factor": utilisation,
        }
    else:
        prepared = prepare_zone_supply_inputs(
            stations,
            utilisation_factor=utilisation,
            operating_hours_per_day=hours,
            include_synthetic=include_synthetic_inputs,
        )
        supply_result = calculate_station_supply(
            prepared["eligible_stations"],
            operating_hours_per_day=hours,
            utilisation_factor=utilisation,
        )
        excluded_stations = list(prepared["excluded_stations"]) + list(supply_result["excluded_stations"])
        totals: dict[str, float] = defaultdict(float)
        for station in supply_result["calculated_stations"]:
            code = station.get("zone_code") or station.get("zone_id")
            if code in totals:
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
        }

    # Demand inputs are retained for audit, but no formula is run until the
    # public-demand factor is explicitly selected as one parameter, not two.
    demand_rows_list = list(demand_rows)
    demand_provenance = {
        "data_status": "missing",
        "missing_reason": "public-demand factor mode is not yet defined; current model multiplies public_share and public_dependency_ratio",
        "received_row_count": len(demand_rows_list),
        "received_rows": demand_rows_list,
        "scenario_parameters_received": sorted(demand_config),
        "partial_category_results": [],
    }

    gai_inputs: list[dict[str, Any]] = []
    zone_audit: dict[str, dict[str, Any]] = {}
    for code in CANONICAL_ZONE_IDS:
        base = dict(zone_data.get(code, {}))
        traffic = dict(traffic_data.get(code, {}))
        grid = dict(grid_data.get(code, {}))
        demand_value = None
        supply_value = supply_by_zone[code]
        ev_count = base.get("ev_count")
        charger_count = base.get("charger_count")
        traffic_value = traffic.get("value")
        traffic_metric = traffic.get("metric")
        traffic_source = traffic.get("source_name") or traffic.get("source_id")
        grid_value = grid.get("value")
        grid_metric = grid.get("metric")
        grid_source = grid.get("source_name") or grid.get("source_id")
        field_records = [base, traffic, grid]
        status = _zone_status(field_records)
        zone_audit[code] = {
            "demand": _missing_record("demand calculation deferred until a single public-demand factor is approved"),
            "supply": (
                {"value": supply_value, "data_status": "provisional", "missing_reason": None}
                if supply_value is not None else _missing_record(supply_provenance.get("missing_reason", "no eligible station supply calculated"))
            ),
            "traffic": traffic or _missing_record("traffic throughput not supplied"),
            "grid_risk": grid or _missing_record("grid risk not supplied"),
        }
        gai_inputs.append({
            "zone_id": code,
            "demand_kwh_day": demand_value,
            "supply_kwh_day": supply_value,
            "ev_count": ev_count,
            "charger_count": charger_count,
            "traffic_throughput": traffic_value,
            "traffic_metric": traffic_metric if traffic_metric else "unavailable",
            "traffic_source": traffic_source if traffic_source else "unavailable",
            "grid_risk": grid_value,
            "data_status": status,
        })

    # GAI normalization is performed on the complete canonical geography.
    gai_results = calculate_gai(gai_inputs)
    gai_by_zone = {item["zone_id"]: item for item in gai_results}
    zones: list[dict[str, Any]] = []
    for code in requested:
        source = zone_data.get(code, {})
        traffic = traffic_data.get(code, {})
        grid = grid_data.get(code, {})
        gai = gai_by_zone[code]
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
        calculation_status = "complete" if not missing else ("unavailable" if available_count == 0 else "incomplete")
        zones.append({
            "zone_code": code,
            "data_status": _zone_status([source, traffic, grid]),
            "demand_kwh_day": None,
            "supply_kwh_day": supply_by_zone[code],
            "deficit_kwh_day": None,
            "ev_count": source.get("ev_count"),
            "charger_count": source.get("charger_count"),
            "ev_to_charger_ratio": gai["raw_indicators"]["ev_charger_ratio"],
            "traffic_throughput": traffic.get("value"),
            "traffic_metric": traffic.get("metric"),
            "traffic_source": traffic.get("source_name") or traffic.get("source_id"),
            "grid_risk": grid.get("value"),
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
            "source_ids": None,
            "source_names": None,
            "is_synthetic": (
                True if include_synthetic_inputs and any(
                    bool(record.get("is_synthetic")) for record in [source, traffic, grid]
                ) else (False if any("is_synthetic" in record for record in [source, traffic, grid]) else None)
            ),
            "qa_flags": None,
        })

    statuses = {zone["calculation_status"] for zone in zones}
    run_status = "complete" if statuses == {"complete"} else ("unavailable" if statuses == {"unavailable"} else "incomplete")
    response = {
        "run_id": run_id,
        "calculation_status": run_status,
        "model_version": ENGINE_MODEL_VERSION,
        "zones": zones,
    }
    scenario_provenance = {
        "include_synthetic_inputs": include_synthetic_inputs,
        "supply": supply_provenance,
        "demand": demand_provenance,
        "gai": {
            "model_version": GAI_MODEL_VERSION,
            "normalization_method": "min_max",
            "normalization_scope": list(CANONICAL_ZONE_IDS),
            "normalization_applied_before_zone_filter": True,
            "component_weights": dict(GAI_WEIGHTS),
        },
    }
    input_provenance = {
        "zones": zone_audit,
        "demand": demand_provenance,
        "supply": supply_provenance,
        "traffic": traffic_data,
        "grid_risk": grid_data,
    }
    return AnalyticsEngineResult.build(
        response=response,
        excluded_stations=excluded_stations,
        scenario_provenance=scenario_provenance,
        input_provenance=input_provenance,
    )
