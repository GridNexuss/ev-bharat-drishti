"""Allocation and scenario helpers for provisional Pune demand estimates.

These helpers do not load source files or persist data. RTO-to-zone weights
must be supplied by a separately validated Census/RTO crosswalk. Unknown
crosswalks and incomplete counts stay null; registration cohorts and supplied
active-fleet stock use separate public functions and output labels.
"""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from typing import Any, Literal

from services.analytics.demand.model import calculate_demand

SCENARIO_NAMES = ("low", "medium", "high")
DEFAULT_DEMAND_VEHICLE_TYPES = ("E-2W", "E-3W", "E-4W", "E-BUS")
DemandBasis = Literal["registration_cohort", "active_fleet"]


def _non_empty_text(value: Any, field: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{field} must be a non-empty string.")
    return value.strip()


def _finite_number(value: Any, field: str, *, minimum: float = 0) -> float:
    if (
        isinstance(value, bool)
        or not isinstance(value, (int, float))
        or not math.isfinite(value)
        or value < minimum
    ):
        raise ValueError(f"{field} must be a finite number >= {minimum}.")
    return float(value)


def _registration_count(value: Any, field: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise ValueError(f"{field} must be a non-negative integer.")
    return value


def build_population_proportional_rto_zone_weights(
    census_rto_units: Sequence[Mapping[str, Any]],
    zone_ids: Sequence[str],
) -> dict[str, dict[str, float]]:
    """Build RTO-to-zone weights from a code-matched Census unit crosswalk.

    Rows represent every in-scope Census PCA village/town unit for the RTOs
    being modelled. ``zone_id=None`` explicitly retains a unit outside or not
    matched to the provisional zones in each RTO denominator, so the later
    registration allocator reports the corresponding share as unallocated.
    Unit-to-RTO and unit-to-zone identities must already have been established
    using authoritative codes; this function does not infer either join.
    """
    if not isinstance(census_rto_units, Sequence) or isinstance(
        census_rto_units, (str, bytes)
    ):
        raise ValueError("census_rto_units must be a sequence of mappings.")
    zones = [_non_empty_text(zone, "zone_id") for zone in zone_ids]
    if not zones or len(set(zones)) != len(zones):
        raise ValueError("zone_ids must be non-empty and unique.")

    seen_units: set[str] = set()
    population_by_rto: dict[str, float] = {}
    population_by_rto_zone: dict[str, dict[str, float]] = {}
    for row in census_rto_units:
        if not isinstance(row, Mapping):
            raise ValueError("Each Census/RTO crosswalk row must be a mapping.")
        unit_id = _non_empty_text(row.get("census_unit_id"), "census_unit_id")
        if unit_id in seen_units:
            raise ValueError(f"Duplicate Census unit in crosswalk: {unit_id}.")
        seen_units.add(unit_id)
        rto_code = _non_empty_text(row.get("rto_code"), "rto_code")
        raw_zone = row.get("zone_id")
        zone = None if raw_zone is None else _non_empty_text(raw_zone, "zone_id")
        if zone is not None and zone not in zones:
            raise ValueError(f"Unknown zone_id in Census crosswalk: {zone}.")
        population = _finite_number(
            row.get("population_2011"), f"population_2011[{unit_id}]"
        )
        population_by_rto[rto_code] = population_by_rto.get(rto_code, 0.0) + population
        zone_population = population_by_rto_zone.setdefault(
            rto_code, dict.fromkeys(zones, 0.0)
        )
        if zone is not None:
            zone_population[zone] += population

    weights: dict[str, dict[str, float]] = {}
    for rto_code, total_population in population_by_rto.items():
        if total_population <= 0:
            raise ValueError(f"Census population denominator for {rto_code} must be positive.")
        weights[rto_code] = {
            zone: population / total_population
            for zone, population in population_by_rto_zone[rto_code].items()
        }
    return weights


def allocate_rto_registration_cohorts(
    rto_records: Sequence[Mapping[str, Any]],
    rto_to_zone_weights: Mapping[str, Mapping[str, float]],
    zone_ids: Sequence[str],
    *,
    vehicle_types: Sequence[str] = DEFAULT_DEMAND_VEHICLE_TYPES,
) -> dict[str, list[dict[str, Any]]]:
    """Allocate complete VAHAN RTO period counts with explicit reconciliation.

    ``rto_records`` uses the VAHAN parser shape: one record per RTO and period,
    with ``counts`` and ``counts_complete_by_category`` mappings. Crosswalk
    weights are population-proportional shares for each RTO and must explicitly
    contain every requested zone. A missing RTO crosswalk leaves all zone
    estimates null and its reported count fully unallocated. A partial valid
    crosswalk allocates its weights and reports the remainder as unallocated.
    Fractional expected counts are retained so conservation is exact.
    """
    if not isinstance(rto_records, Sequence) or isinstance(rto_records, (str, bytes)):
        raise ValueError("rto_records must be a sequence of mappings.")
    if not isinstance(rto_to_zone_weights, Mapping):
        raise ValueError("rto_to_zone_weights must be a mapping.")

    normalized_zones = [_non_empty_text(zone, "zone_id") for zone in zone_ids]
    if not normalized_zones or len(set(normalized_zones)) != len(normalized_zones):
        raise ValueError("zone_ids must be non-empty and unique.")
    normalized_types = [_non_empty_text(kind, "vehicle_type") for kind in vehicle_types]
    if not normalized_types or len(set(normalized_types)) != len(normalized_types):
        raise ValueError("vehicle_types must be non-empty and unique.")

    validated_weights: dict[str, dict[str, float]] = {}
    for raw_rto, raw_weights in rto_to_zone_weights.items():
        rto_code = _non_empty_text(raw_rto, "rto_code")
        if not isinstance(raw_weights, Mapping):
            raise ValueError(f"Weights for {rto_code} must be a mapping.")
        unknown_zones = set(raw_weights) - set(normalized_zones)
        missing_zones = set(normalized_zones) - set(raw_weights)
        if unknown_zones or missing_zones:
            raise ValueError(
                f"Weights for {rto_code} must explicitly cover the requested zones; "
                f"missing={sorted(missing_zones)}, unknown={sorted(unknown_zones)}."
            )
        weights = {
            zone: _finite_number(raw_weights[zone], f"weight[{rto_code},{zone}]")
            for zone in normalized_zones
        }
        if sum(weights.values()) > 1.0:
            raise ValueError(f"Weights for {rto_code} sum to more than 1.")
        validated_weights[rto_code] = weights

    allocations: list[dict[str, Any]] = []
    reconciliation: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for record in rto_records:
        if not isinstance(record, Mapping):
            raise ValueError("Each RTO record must be a mapping.")
        rto_code = _non_empty_text(record.get("rto_code"), "rto_code")
        period = _non_empty_text(record.get("registration_period"), "registration_period")
        identity = (rto_code, period)
        if identity in seen:
            raise ValueError(f"Duplicate RTO registration period: {rto_code} {period}.")
        seen.add(identity)
        counts = record.get("counts")
        completeness = record.get("counts_complete_by_category")
        if not isinstance(counts, Mapping) or not isinstance(completeness, Mapping):
            raise ValueError(f"{rto_code} {period} requires counts and completeness mappings.")

        rto_weights = validated_weights.get(rto_code)
        share_sum = sum(rto_weights.values()) if rto_weights is not None else 0.0
        for vehicle_type in normalized_types:
            source_complete = completeness.get(vehicle_type) is True
            source_value = counts.get(vehicle_type)
            if not source_complete or source_value is None:
                source_count = None
                unallocated = None
                status = "incomplete_source_count"
            else:
                source_count = _registration_count(
                    source_value, f"counts[{rto_code},{vehicle_type}]"
                )
                allocated = source_count * share_sum
                unallocated = source_count - allocated
                status = "allocated" if rto_weights is not None else "unallocated_no_crosswalk"
                if rto_weights is not None and share_sum < 1.0:
                    status = "partially_unallocated"

            for zone_id in normalized_zones:
                weight = rto_weights[zone_id] if rto_weights is not None else None
                allocations.append(
                    {
                        "zone_id": zone_id,
                        "rto_code": rto_code,
                        "registration_period": period,
                        "vehicle_type": vehicle_type,
                        "registration_count": (
                            source_count * weight
                            if source_count is not None and weight is not None
                            else None
                        ),
                        "allocation_weight": weight,
                        "allocation_method": "census_population_proportional",
                        "allocation_status": status,
                        "source_id": record.get("source_id"),
                        "source_name": record.get("source_name"),
                        "source_url": record.get("source_url"),
                        "data_status": (
                            "assumption_based" if source_count is not None else "missing"
                        ),
                        "is_synthetic": record.get("is_synthetic"),
                    }
                )

            allocated = source_count * share_sum if source_count is not None else None
            conservation_ok = (
                source_count is not None
                and math.isclose(
                    allocated + unallocated,
                    source_count,
                    rel_tol=0,
                    abs_tol=1e-9,
                )
            )
            reconciliation.append(
                {
                    "rto_code": rto_code,
                    "registration_period": period,
                    "vehicle_type": vehicle_type,
                    "source_registration_count": source_count,
                    "allocated_registration_count": allocated,
                    "unallocated_registration_count": unallocated,
                    "allocation_weight_sum": share_sum if rto_weights is not None else None,
                    "allocation_status": status,
                    "conservation_ok": conservation_ok,
                    "data_status": "assumption_based" if source_count is not None else "incomplete",
                }
            )

    return {
        "allocations": allocations,
        "zone_registration_totals": aggregate_registration_allocations(allocations),
        "reconciliation": reconciliation,
    }


def aggregate_registration_allocations(
    allocations: Sequence[Mapping[str, Any]],
    *,
    zone_names: Mapping[str, str] | None = None,
) -> list[dict[str, Any]]:
    """Sum RTO allocations within zone/period/class without hiding unknowns."""
    if not isinstance(allocations, Sequence) or isinstance(allocations, (str, bytes)):
        raise ValueError("allocations must be a sequence of mappings.")
    names = zone_names or {}
    if not isinstance(names, Mapping):
        raise ValueError("zone_names must be a mapping when supplied.")

    groups: dict[tuple[str, str, str], list[Mapping[str, Any]]] = {}
    seen: set[tuple[str, str, str, str]] = set()
    for row in allocations:
        if not isinstance(row, Mapping):
            raise ValueError("Each allocation must be a mapping.")
        zone_id = _non_empty_text(row.get("zone_id"), "zone_id")
        rto_code = _non_empty_text(row.get("rto_code"), "rto_code")
        period = _non_empty_text(row.get("registration_period"), "registration_period")
        vehicle_type = _non_empty_text(row.get("vehicle_type"), "vehicle_type")
        identity = (zone_id, rto_code, period, vehicle_type)
        if identity in seen:
            raise ValueError(f"Duplicate RTO allocation row: {identity}.")
        seen.add(identity)
        groups.setdefault((zone_id, period, vehicle_type), []).append(row)

    totals: list[dict[str, Any]] = []
    for (zone_id, period, vehicle_type), rows in sorted(groups.items()):
        complete = all(
            row.get("registration_count") is not None
            and row.get("allocation_status") not in {
                "incomplete_source_count",
                "unallocated_no_crosswalk",
            }
            for row in rows
        )
        count = (
            sum(
                _finite_number(row["registration_count"], "registration_count")
                for row in rows
            )
            if complete
            else None
        )
        totals.append(
            {
                "zone_id": zone_id,
                "zone_name": names.get(zone_id, zone_id),
                "registration_period": period,
                "vehicle_type": vehicle_type,
                "registration_count": count,
                "count_complete": complete,
                "missing_reason": (
                    None
                    if complete
                    else "At least one contributing RTO count or crosswalk is incomplete."
                ),
                "source_rto_codes": sorted({row["rto_code"] for row in rows}),
                "source_ids": sorted(
                    {row["source_id"] for row in rows if row.get("source_id")}
                ),
                "is_synthetic": (
                    True
                    if any(row.get("is_synthetic") is True for row in rows)
                    else False
                    if all(row.get("is_synthetic") is False for row in rows)
                    else None
                ),
                "data_status": "assumption_based" if complete else "missing",
            }
        )
    return totals


def _scenario_configurations(
    scenarios: Mapping[str, Mapping[str, Any]],
) -> dict[str, Mapping[str, Any]]:
    if not isinstance(scenarios, Mapping):
        raise ValueError("scenarios must be a mapping with low, medium, and high.")
    if set(scenarios) != set(SCENARIO_NAMES):
        raise ValueError("scenarios must define exactly low, medium, and high.")
    normalized: dict[str, Mapping[str, Any]] = {}
    for name in SCENARIO_NAMES:
        config = scenarios[name]
        if not isinstance(config, Mapping):
            raise ValueError(f"Scenario {name} must be a mapping.")
        factor_kind = config.get("public_factor_kind")
        if not isinstance(factor_kind, str) or factor_kind not in {
            "public_share",
            "public_dependency_ratio",
        }:
            raise ValueError(f"Scenario {name} has an invalid public_factor_kind.")
        params = config.get("vehicle_parameters")
        if not isinstance(params, Mapping):
            raise ValueError(f"Scenario {name} requires vehicle_parameters.")
        _non_empty_text(config.get("parameter_source"), f"scenario {name} parameter_source")
        normalized[name] = config
    return normalized


def _calculate_scenario_rows(
    rows: Sequence[Mapping[str, Any]],
    scenarios: Mapping[str, Mapping[str, Any]],
    *,
    basis: DemandBasis,
    count_field: str,
) -> list[dict[str, Any]]:
    if not isinstance(rows, Sequence) or isinstance(rows, (str, bytes)):
        raise ValueError("rows must be a sequence of mappings.")
    configured = _scenario_configurations(scenarios)
    results: list[dict[str, Any]] = []

    for row in rows:
        if not isinstance(row, Mapping):
            raise ValueError("Each demand row must be a mapping.")
        zone_id = _non_empty_text(row.get("zone_id"), "zone_id")
        zone_name = _non_empty_text(row.get("zone_name", zone_id), "zone_name")
        vehicle_type = _non_empty_text(row.get("vehicle_type"), "vehicle_type")
        for scenario_name in SCENARIO_NAMES:
            scenario = configured[scenario_name]
            factor_kind = scenario["public_factor_kind"]
            class_parameters = scenario["vehicle_parameters"].get(vehicle_type)
            scenario_counts = row.get("active_stock_count_by_scenario")
            if basis == "active_fleet" and scenario_counts is not None:
                if not isinstance(scenario_counts, Mapping):
                    raise ValueError("active_stock_count_by_scenario must be a mapping.")
                unknown_scenarios = set(scenario_counts) - set(SCENARIO_NAMES)
                if unknown_scenarios:
                    raise ValueError(
                        "active_stock_count_by_scenario contains unknown scenarios: "
                        f"{sorted(unknown_scenarios)}."
                    )
                count = scenario_counts.get(scenario_name)
                completion_by_scenario = row.get("count_complete_by_scenario", {})
                if not isinstance(completion_by_scenario, Mapping):
                    raise ValueError("count_complete_by_scenario must be a mapping.")
                count_is_complete = (
                    completion_by_scenario.get(scenario_name, count is not None) is True
                )
            else:
                count = row.get(count_field)
                count_is_complete = row.get("count_complete", True) is True
            input_status = str(row.get("data_status", "")).lower()
            count_is_complete = count_is_complete and input_status not in {
                "missing",
                "unknown",
            }
            if count is not None:
                _finite_number(count, count_field)
            common = {
                "zone_id": zone_id,
                "zone_name": zone_name,
                "vehicle_type": vehicle_type,
                "scenario": scenario_name,
                "demand_basis": basis,
                "data_status": "assumption_based",
                "is_synthetic": row.get("is_synthetic"),
                "is_assumption_based": True,
                "input_data_status": row.get("data_status"),
                "source_id": row.get("source_id"),
                "source_name": row.get("source_name"),
                "source_url": row.get("source_url"),
                "source_ids": row.get("source_ids"),
                "parameter_source": scenario.get("parameter_source"),
                "registration_period": (
                    row.get("registration_period")
                    if basis == "registration_cohort"
                    else None
                ),
                "source_count": count,
                "estimated_active_vehicle_count": (
                    float(count)
                    if count is not None and basis == "active_fleet"
                    else None
                ),
                "demand_kwh_day": None,
            }
            missing_reason: str | None = None
            if not count_is_complete or count is None:
                missing_reason = row.get("missing_reason") or (
                    f"{count_field} is incomplete or unavailable."
                )
            elif not isinstance(class_parameters, Mapping):
                missing_reason = f"Vehicle parameters for {vehicle_type} are unavailable."
            elif any(
                class_parameters.get(field) is None
                for field in ("vmt_km_day", "energy_kwh_km", factor_kind)
            ):
                missing_reason = (
                    f"Required {scenario_name} parameters for {vehicle_type} are unavailable."
                )

            estimated_active_count = (
                float(count)
                if count is not None and basis == "active_fleet"
                else None
            )
            if missing_reason is None and basis == "registration_cohort":
                survival_rates = scenario.get("registration_survival_rate_by_vehicle_type")
                survival_rate = (
                    survival_rates.get(vehicle_type)
                    if isinstance(survival_rates, Mapping)
                    else None
                )
                if survival_rate is None:
                    missing_reason = (
                        "Registration cohort survival rate for "
                        f"{vehicle_type} is unavailable."
                    )
                else:
                    survival_rate = _finite_number(
                        survival_rate,
                        f"registration_survival_rate[{scenario_name},{vehicle_type}]",
                    )
                    if survival_rate > 1:
                        raise ValueError("Registration cohort survival rates must be at most 1.")
                    estimated_active_count = float(count) * survival_rate
                    common["registration_survival_rate"] = survival_rate

            if missing_reason is not None:
                common["estimate_status"] = "incomplete"
                common["data_status"] = "missing"
                common["missing_reason"] = missing_reason
                results.append(common)
                continue

            calculated = calculate_demand(
                [
                    {
                        "zone_id": zone_id,
                        "zone_name": zone_name,
                        "vehicle_type": vehicle_type,
                        "vehicle_count": estimated_active_count,
                    }
                ],
                parameter_overrides={vehicle_type: dict(class_parameters)},
                public_factor_kind=factor_kind,
            )[0]
            common["estimated_active_vehicle_count"] = estimated_active_count
            common["demand_kwh_day"] = calculated["demand_kwh_day"]
            common["effective_parameters"] = {
                "vmt_km_day": class_parameters["vmt_km_day"],
                "energy_kwh_km": class_parameters["energy_kwh_km"],
                factor_kind: class_parameters[factor_kind],
            }
            common["estimate_status"] = "assumption_based"
            results.append(common)

    return results


def calculate_registration_cohort_demand_scenarios(
    cohort_rows: Sequence[Mapping[str, Any]],
    scenarios: Mapping[str, Mapping[str, Any]],
) -> list[dict[str, Any]]:
    """Estimate demand from only each specified registration cohort.

    Each scenario must provide a class-specific
    ``registration_survival_rate_by_vehicle_type``. The function applies that
    rate to the cohort's allocated registration count and never adds earlier
    cohorts or labels the result as total active-fleet demand.
    """
    for row in cohort_rows:
        if isinstance(row, Mapping) and "registration_period" not in row:
            raise ValueError("Registration cohort rows require registration_period.")
        if isinstance(row, Mapping):
            _non_empty_text(row.get("registration_period"), "registration_period")
    return _calculate_scenario_rows(
        cohort_rows,
        scenarios,
        basis="registration_cohort",
        count_field="registration_count",
    )


def calculate_active_fleet_demand_scenarios(
    stock_rows: Sequence[Mapping[str, Any]],
    scenarios: Mapping[str, Mapping[str, Any]],
) -> list[dict[str, Any]]:
    """Estimate demand from supplied active-fleet stock, without cohort math."""
    return _calculate_scenario_rows(
        stock_rows,
        scenarios,
        basis="active_fleet",
        count_field="active_stock_count",
    )
