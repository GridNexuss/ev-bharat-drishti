
"""Weighted Gap Assessment Index (GAI) calculation."""

import math
from collections.abc import Mapping, Sequence
from typing import Any

from services.analytics.gai.config import (
    GAI_MODEL_VERSION,
    GAI_SCORE_MAX,
    GAI_SCORE_MIN,
    GAI_WEIGHTS,
    REQUIRED_ZONE_FIELDS,
)
from services.analytics.gai.deficit import calculate_zone_indicators
from services.analytics.gai.normalization import normalize_values


def _validate_configuration() -> None:
    """Validate the configured GAI weights and score range."""
    if set(GAI_WEIGHTS) != {
        "deficit",
        "ev_charger_ratio",
        "traffic_throughput",
        "grid_risk",
    }:
        raise ValueError("GAI weights must define exactly four components.")

    for component, weight in GAI_WEIGHTS.items():
        if (
            isinstance(weight, bool)
            or not isinstance(weight, (int, float))
            or not math.isfinite(weight)
            or weight < 0
        ):
            raise ValueError(f"Invalid GAI weight: {component}")

    if not math.isclose(sum(GAI_WEIGHTS.values()), 1.0):
        raise ValueError("GAI component weights must sum to 1.")

    if GAI_SCORE_MIN != 0.0 or GAI_SCORE_MAX != 100.0:
        raise ValueError("GAI score range must be 0 to 100.")


def _validate_zone(zone: Mapping[str, Any]) -> None:
    """Validate the input contract for one zone."""
    missing_fields = REQUIRED_ZONE_FIELDS - set(zone)

    if missing_fields:
        raise ValueError(
            f"Zone is missing required fields: {sorted(missing_fields)}"
        )

    zone_id = zone["zone_id"]

    if not isinstance(zone_id, str) or not zone_id.strip():
        raise ValueError("zone_id must be a non-empty string.")

    data_status = zone["data_status"]
    if not isinstance(data_status, str) or not data_status.strip():
        raise ValueError(f"data_status for zone {zone_id} must be non-empty.")

    traffic = zone["traffic_throughput"]
    if traffic is not None:
        if (
            isinstance(traffic, bool)
            or not isinstance(traffic, (int, float))
            or not math.isfinite(traffic)
            or traffic < 0
        ):
            raise ValueError(
                f"traffic_throughput for zone {zone_id} "
                "must be finite and non-negative or None."
            )
        for field in ("traffic_metric", "traffic_source"):
            value = zone[field]
            if not isinstance(value, str) or not value.strip():
                raise ValueError(
                    f"{field} for zone {zone_id} must be non-empty "
                    "when traffic_throughput is supplied."
                )
    else:
        for field in ("traffic_metric", "traffic_source"):
            value = zone[field]
            if value is not None and (
                not isinstance(value, str) or not value.strip()
            ):
                raise ValueError(
                    f"{field} for zone {zone_id} must be None or a non-empty string."
                )

    grid_risk = zone["grid_risk"]
    if grid_risk is not None:
        if (
            isinstance(grid_risk, bool)
            or not isinstance(grid_risk, (int, float))
            or not math.isfinite(grid_risk)
            or not 0 <= grid_risk <= 1
        ):
            raise ValueError(
                f"grid_risk for zone {zone_id} must be between 0 and 1 or None."
            )


def calculate_gai(
    zones: Sequence[Mapping[str, Any]],
) -> list[dict[str, Any]]:
    """
    Calculate weighted GAI scores for a comparable group of zones.

    All components are oriented so that higher values indicate
    greater infrastructure inadequacy.

    Min-max normalisation is performed across the supplied zones.
    A zone with any missing component receives no overall GAI score.
    Missing component weights are never redistributed.

    Traffic metrics must use the same measurement definition across
    the supplied zones. Grid risk must be supplied on a 0-to-1 scale.
    """
    _validate_configuration()

    if isinstance(zones, (str, bytes)) or not isinstance(zones, Sequence):
        raise ValueError("zones must be a sequence of zone mappings.")

    if not zones:
        return []

    zone_ids = []

    for zone in zones:
        if not isinstance(zone, Mapping):
            raise ValueError("Each zone must be a mapping.")

        _validate_zone(zone)
        zone_ids.append(zone["zone_id"])

    if len(zone_ids) != len(set(zone_ids)):
        raise ValueError("Duplicate zone_id values are not allowed.")

    traffic_metrics = {
        zone["traffic_metric"]
        for zone in zones
        if zone["traffic_throughput"] is not None
    }

    if len(traffic_metrics) > 1:
        raise ValueError(
            "All zones with traffic throughput must use the same "
            "traffic_metric for comparison."
        )

    indicators = [calculate_zone_indicators(zone) for zone in zones]

    raw_components = {
        "deficit": [
            item["deficit_kwh_day"] for item in indicators
        ],
        "ev_charger_ratio": [
            item["ev_charger_ratio"] for item in indicators
        ],
        "traffic_throughput": [
            zone["traffic_throughput"] for zone in zones
        ],
        "grid_risk": [
            zone["grid_risk"] for zone in zones
        ],
    }

    normalized_components = {
        component: normalize_values(values)
        for component, values in raw_components.items()
    }
    normalization_bounds = {}
    for component, values in raw_components.items():
        available = [value for value in values if value is not None]
        normalization_bounds[component] = {
            "minimum": min(available) if available else None,
            "maximum": max(available) if available else None,
        }

    results = []

    for index, zone in enumerate(zones):
        component_scores = {
            component: values[index]
            for component, values in normalized_components.items()
        }

        missing_components = [
            component
            for component, score in component_scores.items()
            if score is None
        ]

        if missing_components:
            gai_score = None
            score_status = "incomplete_data"
        else:
            weighted_score = sum(
                component_scores[component] * GAI_WEIGHTS[component]
                for component in GAI_WEIGHTS
            )

            gai_score = round(
                GAI_SCORE_MIN
                + weighted_score * (GAI_SCORE_MAX - GAI_SCORE_MIN),
                2,
            )
            score_status = "calculated"

        results.append(
            {
                "zone_id": zone["zone_id"],
                "gai_score": gai_score,
                "score_status": score_status,
                "missing_components": missing_components,
                "component_scores": component_scores,
                "component_weights": dict(GAI_WEIGHTS),
                "raw_indicators": indicators[index],
                "traffic_metric": zone["traffic_metric"],
                "traffic_source": zone["traffic_source"],
                "grid_risk": zone["grid_risk"],
                "data_status": zone["data_status"],
                "gai_model_version": GAI_MODEL_VERSION,
                "normalization_method": "min_max",
                "normalization_bounds": normalization_bounds,
            }
        )

    return results
