"""Validate and preserve Tanveer's canonical Pune model-input datasets.

This module validates and preserves source inputs. It does not calculate demand,
supply, deficits, ratios, traffic scores, grid-risk scores, or GAI results.
"""

from __future__ import annotations

import json
import math
from collections.abc import Mapping
from copy import deepcopy
from dataclasses import dataclass, replace
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any, Literal
from uuid import UUID

from app.core.config import Settings
from app.schemas.analytics import (
    FiniteFloat,
    NonNegativeCount,
    NonNegativeFiniteFloat,
    NormalizedScore,
)
from pydantic import TypeAdapter, ValidationError
from sqlalchemy.engine import Engine

from services.etl.mapping.zone_adapter import (
    CANONICAL_ZONE_IDS,
    assign_station_zones_postgis,
    evaluate_supply_eligibility,
    prepare_zone_supply_inputs,
    quarantine_zone_metric_inputs,
    resolve_canonical_zone_id,
    validate_unique_demand_rows,
)

AnalyticsInputKind = Literal["real_data", "illustrative_demo"]
DATASET_KIND_BY_INPUT: dict[AnalyticsInputKind, str] = {
    "real_data": "real_analytical_inputs",
    "illustrative_demo": "synthetic_demo_only",
}
DEMAND_VEHICLE_CATEGORIES = frozenset({"E-2W", "E-3W", "E-4W", "E-BUS"})
_ANALYTICS_STATUSES = frozenset(
    {"verified", "provisional", "curated_seed", "synthetic", "unknown"}
)
_CANONICAL_DATA_STATUSES = _ANALYTICS_STATUSES | {
    "missing",
    "partial_with_missing_real_series",
    "synthetic_demo",
    "synthetic_demo_provisional",
    "synthetic_pilot_boundary",
}
_SYNTHETIC_DATA_STATUSES = frozenset(
    {
        "synthetic",
        "synthetic_demo",
        "synthetic_demo_provisional",
        "synthetic_pilot_boundary",
    }
)
_COUNT = TypeAdapter(NonNegativeCount)
_NON_NEGATIVE = TypeAdapter(NonNegativeFiniteFloat)
_FINITE = TypeAdapter(FiniteFloat)
_NORMALIZED_SCORE = TypeAdapter(NormalizedScore)


class AnalyticsInputProviderError(ValueError):
    """Configured analytics input is missing or violates its canonical contract."""


class AnalyticsInputUnavailableError(AnalyticsInputProviderError):
    """The explicitly requested input file is not configured or readable."""


class AnalyticsInputSelectionError(AnalyticsInputProviderError):
    """Request zone selection cannot be represented by canonical inputs."""


@dataclass(frozen=True)
class AnalyticsInputDataset:
    """Preserved, validated sections from one explicitly selected input file."""

    kind: AnalyticsInputKind
    dataset_kind: str
    path: Path
    data_status: str
    is_synthetic: bool
    pilot_geography: str
    crs: str
    source_provenance: Mapping[str, Any]
    planning_boundary_provenance: Mapping[str, Any]
    zone_inputs: Mapping[str, Mapping[str, Any]]
    unavailable_real_datasets: Mapping[str, Mapping[str, Any]]
    demand_rows: tuple[Mapping[str, Any], ...]
    demand_scenario: Mapping[str, Any] | None
    traffic_inputs: Mapping[str, Mapping[str, Any] | None]
    grid_risk_inputs: Mapping[str, Mapping[str, Any] | None]
    stations: tuple[Mapping[str, Any], ...] | None
    scenario_assumptions: Mapping[str, Any] | None


@dataclass(frozen=True)
class AnalyticsInputSnapshot:
    """Request-scoped validated inputs; no engine-specific conversion is applied."""

    dataset: AnalyticsInputDataset
    selected_zone_codes: tuple[str, ...]
    candidate_station_inputs: tuple[Mapping[str, Any], ...]
    station_inputs: tuple[Mapping[str, Any], ...]
    excluded_station_inputs: tuple[Mapping[str, Any], ...]
    include_synthetic_inputs: bool


class AnalyticsInputProvider:
    """Load one canonical dataset kind without real/demo fallback."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    def load(self, kind: AnalyticsInputKind) -> AnalyticsInputDataset:
        if kind not in DATASET_KIND_BY_INPUT:
            raise AnalyticsInputProviderError("Unknown analytics input kind.")
        path = (
            self._settings.analytics_real_input_file
            if kind == "real_data"
            else self._settings.analytics_demo_input_file
        )
        if path is None:
            raise AnalyticsInputUnavailableError(
                f"No {kind} analytics input file is configured."
            )
        if not path.is_file():
            raise AnalyticsInputUnavailableError(
                f"The configured {kind} analytics input file is unavailable."
            )

        payload = self._read_document(path)
        expected_kind = DATASET_KIND_BY_INPUT[kind]
        self._validate_root(payload, kind, expected_kind)
        planning = self._planning_boundary_provenance(payload, kind)
        zone_inputs = self._validate_zone_inputs(payload, kind)
        unavailable = self._validate_unavailable_real_datasets(payload, kind)
        traffic_inputs = self._validate_zone_series(
            payload, "traffic_inputs", kind, value_contract="non_negative"
        )
        grid_risk_inputs = self._validate_zone_series(
            payload, "grid_risk_inputs", kind, value_contract="normalized_score"
        )
        demand_rows = self._validate_demand_rows(payload, kind)
        self._validate_vehicle_category_totals(demand_rows, zone_inputs, kind)
        demand_scenario = self._build_demand_scenario(demand_rows)
        scenario = self._validate_scenario_assumptions(payload, kind)
        stations = self._validate_stations(payload, kind, scenario, zone_inputs)

        if kind == "real_data":
            source_catalog = deepcopy(payload["sources"])
            source_catalog["planning_zones"]["data_status"] = planning["data_status"]
            source_provenance = {"sources": source_catalog}
        else:
            source_provenance = {}
        return AnalyticsInputDataset(
            kind=kind,
            dataset_kind=expected_kind,
            path=path,
            data_status=payload["data_status"].strip(),
            is_synthetic=payload["is_synthetic"],
            pilot_geography=payload["pilot_geography"],
            crs=payload["crs"],
            source_provenance=source_provenance,
            planning_boundary_provenance=planning,
            zone_inputs=zone_inputs,
            unavailable_real_datasets=unavailable,
            demand_rows=tuple(demand_rows),
            demand_scenario=demand_scenario,
            traffic_inputs=traffic_inputs,
            grid_risk_inputs=grid_risk_inputs,
            stations=stations,
            scenario_assumptions=scenario,
        )

    def resolve_request_snapshot(
        self,
        *,
        include_synthetic_inputs: bool,
        zone_codes: list[str] | None,
        engine: Engine,
    ) -> AnalyticsInputSnapshot:
        """Select a mode while preserving full-pilot analytical inputs."""
        if type(include_synthetic_inputs) is not bool:
            raise AnalyticsInputProviderError(
                "Synthetic inclusion policy must be explicitly boolean."
            )
        selected_zones = self._selected_zone_codes(zone_codes)
        kind: AnalyticsInputKind = (
            "illustrative_demo" if include_synthetic_inputs else "real_data"
        )
        dataset = self.load(kind)

        candidate_stations: tuple[Mapping[str, Any], ...]
        station_inputs: tuple[Mapping[str, Any], ...]
        excluded_stations: tuple[Mapping[str, Any], ...] = ()
        if include_synthetic_inputs:
            candidate_stations = tuple(
                deepcopy(station) for station in dataset.stations or ()
            )
            station_inputs = candidate_stations
        else:
            (
                candidate_stations,
                station_inputs,
                excluded_stations,
            ) = self._load_real_station_inputs(engine, dataset)

        selected_dataset = replace(
            dataset,
            stations=(station_inputs if include_synthetic_inputs else None),
        )
        return AnalyticsInputSnapshot(
            dataset=selected_dataset,
            selected_zone_codes=selected_zones,
            candidate_station_inputs=candidate_stations,
            station_inputs=station_inputs,
            excluded_station_inputs=excluded_stations,
            include_synthetic_inputs=include_synthetic_inputs,
        )

    @staticmethod
    def _selected_zone_codes(zone_codes: list[str] | None) -> tuple[str, ...]:
        if zone_codes is None:
            return CANONICAL_ZONE_IDS
        if not zone_codes:
            raise AnalyticsInputSelectionError(
                "At least one canonical zone must be selected."
            )
        selected: set[str] = set()
        for requested in zone_codes:
            canonical = resolve_canonical_zone_id(requested)
            if canonical is None:
                raise AnalyticsInputSelectionError(
                    "One or more requested zone codes are unknown."
                )
            if canonical in selected:
                raise AnalyticsInputSelectionError(
                    "Requested zone codes resolve to duplicate canonical zones."
                )
            selected.add(canonical)
        return tuple(sorted(selected))

    @staticmethod
    def _load_real_station_inputs(
        engine: Engine,
        dataset: AnalyticsInputDataset,
    ) -> tuple[
        tuple[Mapping[str, Any], ...],
        tuple[Mapping[str, Any], ...],
        tuple[Mapping[str, Any], ...],
    ]:
        station_source = dataset.source_provenance["sources"]["stations"]
        source_id = station_source["source_id"]
        expected_ids = set(station_source["source_record_ids"])
        try:
            loaded = assign_station_zones_postgis(engine)
        except Exception as exc:
            raise AnalyticsInputUnavailableError(
                "Real station inputs could not be retrieved from PostGIS."
            ) from exc

        matching_source = [row for row in loaded if row.get("source_id") == source_id]
        loaded_ids = [row.get("source_record_id") for row in matching_source]
        if len(loaded_ids) != len(set(loaded_ids)) or set(loaded_ids) != expected_ids:
            raise AnalyticsInputUnavailableError(
                "PostGIS station records do not match the configured real source snapshot."
            )

        candidates: list[Mapping[str, Any]] = []
        selected: list[Mapping[str, Any]] = []
        excluded: list[Mapping[str, Any]] = []
        for station in loaded:
            record = _serialize_station_metadata(deepcopy(station))
            if record.get("source_id") != source_id:
                AnalyticsInputProvider._append_exclusion(
                    excluded, record, ["nonconfigured_source"]
                )
                continue

            candidates.append(deepcopy(record))

            reasons = evaluate_supply_eligibility(
                record,
                include_needs_review=False,
                include_synthetic=False,
                require_assigned_zone=True,
                require_power_kw=True,
            )
            if record.get("is_synthetic") is None:
                reasons.append("unknown_provenance")
            elif record.get("is_synthetic") is True and "synthetic_station" not in reasons:
                reasons.append("synthetic_station")
            data_status = str(record.get("data_status") or "").strip().lower()
            synthetic_status = data_status in _SYNTHETIC_DATA_STATUSES
            if synthetic_status and "synthetic_station" not in reasons:
                reasons.append("synthetic_station")
            if (
                (record.get("is_synthetic") is False and synthetic_status)
                or (record.get("is_synthetic") is True and not synthetic_status)
            ):
                reasons.append("contradictory_synthetic_provenance")
            if not reasons:
                selected.append(record)
            else:
                AnalyticsInputProvider._append_exclusion(excluded, record, reasons)
        return tuple(candidates), tuple(selected), tuple(excluded)

    @staticmethod
    def _append_exclusion(
        excluded: list[Mapping[str, Any]],
        station: Mapping[str, Any],
        reasons: list[str],
    ) -> None:
        """Keep the complete ETL station record and add auditable reason codes."""
        audited = deepcopy(dict(station))
        audited["reason"] = reasons[0] if len(reasons) == 1 else "multiple_exclusion_reasons"
        audited["exclusion_reasons"] = list(dict.fromkeys(reasons))
        excluded.append(audited)

    @classmethod
    def _read_document(cls, path: Path) -> Mapping[str, Any]:
        try:
            payload = json.loads(
                path.read_text(encoding="utf-8"),
                parse_constant=cls._reject_nonstandard_constant,
                object_pairs_hook=cls._reject_duplicate_keys,
            )
        except AnalyticsInputProviderError:
            raise
        except (OSError, UnicodeError, json.JSONDecodeError, ValueError) as exc:
            raise AnalyticsInputProviderError(
                "The configured analytics input file is not valid JSON."
            ) from exc
        cls._validate_finite_values(payload)
        if not isinstance(payload, Mapping):
            raise AnalyticsInputProviderError("Analytics input root must be an object.")
        return payload

    @classmethod
    def _validate_root(
        cls,
        payload: Mapping[str, Any],
        kind: AnalyticsInputKind,
        expected_kind: str,
    ) -> None:
        if payload.get("dataset_kind") != expected_kind:
            raise AnalyticsInputProviderError(
                "Configured dataset kind does not match the requested input mode."
            )
        expected_status = (
            "partial_with_missing_real_series"
            if kind == "real_data"
            else "synthetic_demo"
        )
        if cls._normalize_data_status(payload.get("data_status")) != expected_status:
            raise AnalyticsInputProviderError("Unsupported dataset data_status.")
        if type(payload.get("is_synthetic")) is not bool:
            raise AnalyticsInputProviderError("Dataset is_synthetic must be a strict boolean.")
        expected_synthetic = kind == "illustrative_demo"
        if payload["is_synthetic"] is not expected_synthetic:
            raise AnalyticsInputProviderError(
                "Dataset synthetic provenance conflicts with its selected mode."
            )
        for field_name in ("pilot_geography", "crs"):
            if not cls._has_text(payload.get(field_name)):
                raise AnalyticsInputProviderError(f"Dataset {field_name} is required.")
        if payload["crs"] != "EPSG:4326":
            raise AnalyticsInputProviderError(
                "Canonical Pune model inputs must use EPSG:4326."
            )
        if kind == "real_data":
            cls._validate_real_source_catalog(payload.get("sources"))
        elif not cls._has_text(payload.get("disclaimer")):
            raise AnalyticsInputProviderError(
                "Synthetic demo datasets require an explicit disclaimer."
            )

    @classmethod
    def _validate_real_source_catalog(cls, sources: object) -> None:
        if not isinstance(sources, Mapping):
            raise AnalyticsInputProviderError("Real dataset sources metadata is required.")
        station_source = sources.get("stations")
        if not isinstance(station_source, Mapping):
            raise AnalyticsInputProviderError("Real station source metadata is required.")
        for field_name in ("source_id", "source_name"):
            if not cls._has_text(station_source.get(field_name)):
                raise AnalyticsInputProviderError(
                    f"Real station source {field_name} is required."
                )
        if station_source.get("is_synthetic") is not False:
            raise AnalyticsInputProviderError(
                "Real station source metadata must be explicitly non-synthetic."
            )
        source_record_ids = station_source.get("source_record_ids")
        record_count = station_source.get("record_count")
        if (
            not isinstance(source_record_ids, list)
            or any(not cls._has_text(item) for item in source_record_ids)
            or len(source_record_ids) != len(set(source_record_ids))
            or type(record_count) is not int
            or record_count != len(source_record_ids)
        ):
            raise AnalyticsInputProviderError(
                "Real station source record identities and count are inconsistent."
            )
        for count_name in ("total_power_kw_populated_count", "operational_status_known_count"):
            count = station_source.get(count_name)
            if type(count) is not int or not 0 <= count <= record_count:
                raise AnalyticsInputProviderError(
                    f"Real station source {count_name} is invalid."
                )

    @classmethod
    def _planning_boundary_provenance(
        cls, payload: Mapping[str, Any], kind: AnalyticsInputKind
    ) -> Mapping[str, Any]:
        if kind == "real_data":
            sources = payload["sources"]
            planning = sources.get("planning_zones")
        else:
            planning = payload.get("planning_zones_provenance")
        if not isinstance(planning, Mapping):
            raise AnalyticsInputProviderError("Planning-boundary provenance is required.")
        if (
            cls._normalize_data_status(planning.get("data_status"))
            != "synthetic_pilot_boundary"
            or planning.get("is_synthetic") is not True
            or not cls._has_text(planning.get("source_name"))
        ):
            raise AnalyticsInputProviderError(
                "Planning boundaries require separate synthetic provenance."
            )
        zone_codes = planning.get("zone_codes")
        if zone_codes is not None:
            if not isinstance(zone_codes, list):
                raise AnalyticsInputProviderError(
                    "Planning-boundary zone_codes must be an array."
                )
            normalized_codes = [cls._canonical_zone(code) for code in zone_codes]
            if set(normalized_codes) != set(CANONICAL_ZONE_IDS) or len(
                normalized_codes
            ) != len(CANONICAL_ZONE_IDS):
                raise AnalyticsInputProviderError(
                    "Planning-boundary provenance must identify each canonical zone once."
                )
        normalized_planning = deepcopy(dict(planning))
        normalized_planning["data_status"] = "synthetic_pilot_boundary"
        return normalized_planning

    @classmethod
    def _validate_zone_inputs(
        cls, payload: Mapping[str, Any], kind: AnalyticsInputKind
    ) -> dict[str, dict[str, Any]]:
        raw_zone_inputs = payload.get("zone_inputs")
        if not isinstance(raw_zone_inputs, Mapping):
            raise AnalyticsInputProviderError("zone_inputs must be an object keyed by zone.")
        if set(raw_zone_inputs) != set(CANONICAL_ZONE_IDS):
            raise AnalyticsInputProviderError(
                "zone_inputs must contain each canonical planning zone exactly once."
            )
        validated: dict[str, dict[str, Any]] = {}
        for key, raw_record in raw_zone_inputs.items():
            if not isinstance(raw_record, Mapping):
                raise AnalyticsInputProviderError(f"zone_inputs[{key}] must be an object.")
            required_fields = {
                "zone_code",
                "ev_count",
                "charger_count",
                "data_status",
                "is_synthetic",
            }
            if kind == "illustrative_demo":
                required_fields.add("installed_power_kw")
            if not required_fields.issubset(raw_record):
                raise AnalyticsInputProviderError(
                    f"zone_inputs[{key}] is missing canonical fields."
                )
            zone_code = cls._validate_zone_identifiers(
                raw_record, required=True, expected_key=key
            )
            record = deepcopy(dict(raw_record))
            if kind == "real_data":
                # PR #57's real series has no installed-power field yet. Keep the
                # unavailable input explicitly null in the normalized view.
                record.setdefault("installed_power_kw", None)
            status = cls._normalize_data_status(record.get("data_status"))
            record["data_status"] = status
            synthetic = record.get("is_synthetic")
            cls._validate_mode_provenance(status, synthetic, kind, "zone input")
            for count_field in ("ev_count", "charger_count"):
                value = record.get(count_field)
                if value is not None:
                    cls._validate_numeric(_COUNT, value, count_field)
            installed_power = record.get("installed_power_kw")
            if installed_power is not None:
                cls._validate_numeric(_NON_NEGATIVE, installed_power, "installed_power_kw")
            if kind == "real_data" and status != "missing":
                for field_name in ("ev_count", "charger_count", "installed_power_kw"):
                    value = record.get(field_name)
                    if value is not None:
                        cls._validate_etl_provenance(
                            zone_code,
                            {**record, "metric": field_name},
                            metric_name=f"zone_inputs.{field_name}",
                            value=value,
                        )
            if kind == "real_data" and status == "missing":
                if any(
                    record.get(field) is not None
                    for field in ("ev_count", "charger_count", "installed_power_kw")
                ):
                    raise AnalyticsInputProviderError(
                        f"Missing real inputs for {zone_code} must remain null."
                    )
                if not cls._has_text(record.get("missing_reason")):
                    raise AnalyticsInputProviderError(
                        f"Missing real inputs for {zone_code} require missing_reason."
                    )
            validated[zone_code] = record
        return validated

    @classmethod
    def _validate_unavailable_real_datasets(
        cls, payload: Mapping[str, Any], kind: AnalyticsInputKind
    ) -> dict[str, dict[str, Any]]:
        if kind != "real_data":
            return {}
        raw_datasets = payload.get("unavailable_real_datasets")
        if not isinstance(raw_datasets, Mapping):
            raise AnalyticsInputProviderError(
                "Real datasets must explicitly describe unavailable real series."
            )
        validated: dict[str, dict[str, Any]] = {}
        for name, raw_record in raw_datasets.items():
            if not cls._has_text(name) or not isinstance(raw_record, Mapping):
                raise AnalyticsInputProviderError(
                    "Unavailable real dataset entries must be named objects."
                )
            record = deepcopy(dict(raw_record))
            status = cls._normalize_data_status(record.get("data_status"))
            record["data_status"] = status
            if (
                record.get("value") is not None
                or status != "missing"
                or not cls._has_text(record.get("missing_reason"))
            ):
                raise AnalyticsInputProviderError(
                    f"Unavailable real dataset {name} must preserve a null and missing_reason."
                )
            validated[name] = record
        return validated

    @classmethod
    def _validate_zone_series(
        cls,
        payload: Mapping[str, Any],
        section_name: str,
        kind: AnalyticsInputKind,
        *,
        value_contract: Literal["non_negative", "normalized_score"],
    ) -> dict[str, dict[str, Any] | None]:
        raw_series = payload.get(section_name)
        if raw_series is None and kind == "real_data":
            return {zone_code: None for zone_code in CANONICAL_ZONE_IDS}
        if not isinstance(raw_series, Mapping):
            raise AnalyticsInputProviderError(f"{section_name} must be an object keyed by zone.")
        if set(raw_series) != set(CANONICAL_ZONE_IDS):
            raise AnalyticsInputProviderError(
                f"{section_name} must contain each canonical planning zone exactly once."
            )
        validated: dict[str, dict[str, Any] | None] = {}
        for key, raw_record in raw_series.items():
            if not isinstance(raw_record, Mapping):
                raise AnalyticsInputProviderError(f"{section_name}[{key}] must be an object.")
            zone_code = cls._validate_zone_identifiers(
                raw_record, required=True, expected_key=key
            )
            record = deepcopy(dict(raw_record))
            status = cls._normalize_data_status(record.get("data_status"))
            record["data_status"] = status
            cls._validate_mode_provenance(
                status, record.get("is_synthetic"), kind, section_name
            )
            value = record.get("value")
            if value is not None:
                if status == "missing":
                    raise AnalyticsInputProviderError(
                        f"Non-null {section_name} values cannot have missing status."
                    )
                adapter = _NON_NEGATIVE if value_contract == "non_negative" else _NORMALIZED_SCORE
                cls._validate_numeric(adapter, value, f"{section_name}[{zone_code}].value")
                cls._validate_etl_provenance(
                    zone_code, record, metric_name=section_name, value=value
                )
            elif kind == "real_data" and status == "missing":
                if not cls._has_text(record.get("missing_reason")):
                    raise AnalyticsInputProviderError(
                        f"Missing {section_name} for {zone_code} requires missing_reason."
                    )
            validated[zone_code] = record
        return validated

    @classmethod
    def _validate_demand_rows(
        cls, payload: Mapping[str, Any], kind: AnalyticsInputKind
    ) -> list[dict[str, Any]]:
        raw_rows = payload.get("demand_rows")
        if not isinstance(raw_rows, list):
            raise AnalyticsInputProviderError("demand_rows must be an array.")
        normalized_rows: list[dict[str, Any]] = []
        for raw_row in raw_rows:
            if not isinstance(raw_row, Mapping):
                raise AnalyticsInputProviderError("Each demand row must be an object.")
            demand_fields = {
                "zone_name",
                "vehicle_type",
                "vehicle_count",
                "vmt_km_day",
                "energy_kwh_km",
                "public_share",
                "data_status",
                "is_synthetic",
            }
            if not demand_fields.issubset(raw_row):
                raise AnalyticsInputProviderError(
                    "Demand row is missing canonical fields."
                )
            zone_code = cls._validate_zone_identifiers(raw_row, required=True)
            row = deepcopy(dict(raw_row))
            row["zone_code"] = zone_code
            if not cls._has_text(row.get("zone_name")):
                raise AnalyticsInputProviderError("Demand rows require zone_name.")
            status = cls._normalize_data_status(row.get("data_status"))
            row["data_status"] = status
            synthetic = row.get("is_synthetic")
            cls._validate_mode_provenance(status, synthetic, kind, "demand row")
            vehicle_type = row.get("vehicle_type")
            if not cls._has_text(vehicle_type) or vehicle_type not in DEMAND_VEHICLE_CATEGORIES:
                raise AnalyticsInputProviderError("Demand row vehicle_type is unsupported.")
            analytical_fields = (
                "vehicle_count",
                "vmt_km_day",
                "energy_kwh_km",
                "public_share",
            )
            if status == "missing" and any(
                row.get(field) is not None for field in analytical_fields
            ):
                raise AnalyticsInputProviderError(
                    "Missing-status demand rows cannot contain populated analytical inputs."
                )
            vehicle_count = row.get("vehicle_count")
            if vehicle_count is not None:
                try:
                    _COUNT.validate_python(vehicle_count)
                except ValidationError as exc:
                    raise AnalyticsInputProviderError(
                        "vehicle_count must be a non-negative integer."
                    ) from exc
            elif status != "missing":
                raise AnalyticsInputProviderError(
                    "Populated demand rows require a non-null vehicle_count."
                )
            for parameter in ("vmt_km_day", "energy_kwh_km"):
                value = row.get(parameter)
                if value is not None:
                    cls._validate_numeric(_FINITE, value, parameter)
                    if value <= 0:
                        raise AnalyticsInputProviderError(f"{parameter} must be positive.")
            public_share = row.get("public_share")
            if public_share is not None:
                cls._validate_numeric(_NON_NEGATIVE, public_share, "public_share")
                if public_share > 1:
                    raise AnalyticsInputProviderError("public_share must be at most 1.")
            if kind == "real_data" and status != "missing":
                for field_name in analytical_fields:
                    value = row.get(field_name)
                    if value is not None:
                        cls._validate_etl_provenance(
                            zone_code,
                            {**row, "metric": field_name},
                            metric_name=f"demand.{field_name}",
                            value=value,
                        )
            normalized_rows.append(row)

        try:
            normalized_rows = validate_unique_demand_rows(normalized_rows)
        except ValueError as exc:
            raise AnalyticsInputProviderError(
                "Demand rows contain invalid or duplicate canonical records."
            ) from exc
        return normalized_rows

    @staticmethod
    def _build_demand_scenario(
        demand_rows: list[dict[str, Any]],
    ) -> dict[str, Any] | None:
        if not demand_rows:
            return None

        public_factors: dict[str, dict[str, Any]] = {}
        vehicle_parameters: dict[str, dict[str, Any]] = {}
        category_values: dict[str, dict[str, Any]] = {}
        parameter_fields = ("public_share", "vmt_km_day", "energy_kwh_km")
        for row in demand_rows:
            vehicle_type = row["vehicle_type"]
            values = {field: row.get(field) for field in parameter_fields}
            existing = category_values.get(vehicle_type)
            if existing is not None:
                conflicts = [
                    field
                    for field in parameter_fields
                    if existing[field] != values[field]
                ]
                if conflicts:
                    raise AnalyticsInputProviderError(
                        f"Demand rows for {vehicle_type} contain conflicting "
                        f"parameters: {', '.join(conflicts)}."
                    )
                continue

            category_values[vehicle_type] = values
            public_factors[vehicle_type] = {
                "value": row.get("public_share"),
                "kind": "public_share",
                "source_id": row.get("source_id"),
                "source_name": row.get("source_name"),
                "source_url": row.get("source_url"),
                "data_status": row.get("data_status"),
                "is_synthetic": row.get("is_synthetic"),
            }
            vehicle_parameters[vehicle_type] = {
                "vmt_km_day": row.get("vmt_km_day"),
                "energy_kwh_km": row.get("energy_kwh_km"),
            }

        return {
            "public_factor_by_vehicle_type": public_factors,
            "vehicle_parameters": vehicle_parameters,
        }

    @staticmethod
    def _validate_vehicle_category_totals(
        demand_rows: list[dict[str, Any]],
        zone_inputs: Mapping[str, Mapping[str, Any]],
        kind: AnalyticsInputKind,
    ) -> None:
        if kind != "illustrative_demo":
            return
        totals = {zone_code: 0 for zone_code in CANONICAL_ZONE_IDS}
        for row in demand_rows:
            totals[row["zone_code"]] += row["vehicle_count"]
        for zone_code, total in totals.items():
            expected = zone_inputs[zone_code].get("ev_count")
            if expected is None or total != expected:
                raise AnalyticsInputProviderError(
                    f"Demo demand vehicle-category total does not match ev_count for {zone_code}."
                )

    @staticmethod
    def _validate_etl_provenance(
        zone_code: str,
        record: Mapping[str, Any],
        *,
        metric_name: str,
        value: object,
    ) -> None:
        candidate = {**record, "value": value}
        quarantine = quarantine_zone_metric_inputs(
            {zone_code: candidate}, metric_name=metric_name
        )["quarantined"]
        if quarantine:
            raise AnalyticsInputProviderError(
                f"{metric_name} provenance does not satisfy the ETL contract."
            )

    @classmethod
    def _validate_scenario_assumptions(
        cls, payload: Mapping[str, Any], kind: AnalyticsInputKind
    ) -> dict[str, Any] | None:
        assumptions = payload.get("scenario_assumptions")
        if kind == "real_data":
            if assumptions is not None:
                raise AnalyticsInputProviderError(
                    "Real analytical inputs must not contain synthetic demo assumptions."
                )
            return None
        if not isinstance(assumptions, Mapping):
            raise AnalyticsInputProviderError(
                "Synthetic demo inputs require explicit scenario_assumptions."
            )
        hours = assumptions.get("operating_hours_per_day")
        utilisation = assumptions.get("utilisation_factor")
        cls._validate_numeric(_FINITE, hours, "operating_hours_per_day")
        cls._validate_numeric(_FINITE, utilisation, "utilisation_factor")
        parameter_status = cls._normalize_data_status(
            assumptions.get("parameter_status")
        )
        if parameter_status != "synthetic_demo_provisional":
            raise AnalyticsInputProviderError(
                "Demo scenario assumptions require synthetic_demo_provisional status."
            )
        try:
            # Reuse ETL scenario bounds; this call prepares no stations or metrics.
            prepare_zone_supply_inputs(
                [],
                utilisation_factor=utilisation,
                operating_hours_per_day=hours,
                include_synthetic=True,
            )
        except (TypeError, ValueError) as exc:
            raise AnalyticsInputProviderError(
                "Demo scenario assumptions violate the existing ETL contract."
            ) from exc
        normalized_assumptions = deepcopy(dict(assumptions))
        normalized_assumptions["parameter_status"] = parameter_status
        return normalized_assumptions

    @classmethod
    def _validate_stations(
        cls,
        payload: Mapping[str, Any],
        kind: AnalyticsInputKind,
        scenario: Mapping[str, Any] | None,
        zone_inputs: Mapping[str, Mapping[str, Any]],
    ) -> tuple[Mapping[str, Any], ...] | None:
        raw_stations = payload.get("stations")
        if kind == "real_data":
            if raw_stations is not None:
                raise AnalyticsInputProviderError(
                    "Real station records must be loaded from PostGIS, not a model-input file."
                )
            return None
        if not isinstance(raw_stations, list) or scenario is None:
            raise AnalyticsInputProviderError(
                "Synthetic demo mode requires its isolated station fixture and scenario."
            )

        stations: list[dict[str, Any]] = []
        station_ids: set[str] = set()
        source_record_ids: set[str] = set()
        identities: dict[str, int] = {}
        for index, raw_station in enumerate(raw_stations):
            if not isinstance(raw_station, Mapping):
                raise AnalyticsInputProviderError("Each demo station must be an object.")
            zone_code = cls._validate_zone_identifiers(raw_station, required=True)
            station = deepcopy(dict(raw_station))
            station["zone_code"] = zone_code
            for field, seen in (
                ("station_id", station_ids),
                ("source_record_id", source_record_ids),
            ):
                value = station.get(field)
                if not cls._has_text(value) or value in seen:
                    raise AnalyticsInputProviderError(
                        f"Demo station {field} values must be present and unique."
                    )
                seen.add(value)
                prior_index = identities.get(value)
                if prior_index is not None and prior_index != index:
                    raise AnalyticsInputProviderError(
                        "Demo station identities conflict across records."
                    )
                identities[value] = index
            for field in ("latitude", "longitude"):
                cls._validate_numeric(_FINITE, station.get(field), field)
            if not -90 <= station["latitude"] <= 90 or not -180 <= station["longitude"] <= 180:
                raise AnalyticsInputProviderError("Demo station coordinates must be WGS84 ranges.")
            for field in ("rated_power_kw", "total_power_kw"):
                value = station.get(field)
                if value is not None:
                    cls._validate_numeric(_NON_NEGATIVE, value, field)
                    if value <= 0:
                        raise AnalyticsInputProviderError(f"{field} must be positive.")
            if (
                station.get("rated_power_kw") is not None
                and station.get("total_power_kw") is not None
                and not math.isclose(
                    station["rated_power_kw"], station["total_power_kw"], rel_tol=0, abs_tol=1e-9
                )
            ):
                raise AnalyticsInputProviderError(
                    "Demo station rated_power_kw and total_power_kw conflict."
                )
            station_status = cls._normalize_data_status(station.get("data_status"))
            if station.get("is_synthetic") is not True or station_status != "synthetic_demo":
                raise AnalyticsInputProviderError(
                    "Demo stations require synthetic_demo provenance."
                )
            station["data_status"] = station_status
            if not cls._has_text(station.get("source_name")):
                raise AnalyticsInputProviderError("Demo stations require source_name provenance.")
            stations.append(station)

        try:
            prepared = prepare_zone_supply_inputs(
                stations,
                utilisation_factor=scenario["utilisation_factor"],
                operating_hours_per_day=scenario["operating_hours_per_day"],
                include_synthetic=True,
            )
        except (TypeError, ValueError) as exc:
            raise AnalyticsInputProviderError(
                "Synthetic demo stations violate the existing ETL supply adapter contract."
            ) from exc
        if prepared["excluded_stations"] or len(prepared["eligible_stations"]) != len(stations):
            raise AnalyticsInputProviderError(
                "Every configured demo station must pass the existing supply adapter."
            )
        for zone_code in CANONICAL_ZONE_IDS:
            expected_count = zone_inputs[zone_code].get("charger_count")
            expected_power = zone_inputs[zone_code].get("installed_power_kw")
            eligible = prepared["by_zone"][zone_code]
            if expected_count is None or expected_power is None:
                raise AnalyticsInputProviderError(
                    f"Demo zone {zone_code} needs charger and installed-power inputs."
                )
            actual_power = sum(station["rated_power_kw"] for station in eligible)
            if len(eligible) != expected_count or not math.isclose(
                actual_power, expected_power, rel_tol=0, abs_tol=1e-9
            ):
                raise AnalyticsInputProviderError(
                    f"Demo station fixture does not match zone_inputs for {zone_code}."
                )
        return tuple(stations)

    @classmethod
    def _validate_zone_identifiers(
        cls,
        record: Mapping[str, Any],
        *,
        required: bool = False,
        expected_key: str | None = None,
    ) -> str | None:
        resolved_ids: list[str] = []
        for field_name in ("zone_code", "zone_id", "id"):
            if field_name not in record or record[field_name] is None:
                continue
            raw_value = record[field_name]
            if not isinstance(raw_value, str) or not raw_value.strip():
                raise AnalyticsInputProviderError(f"{field_name} must be a nonblank zone ID.")
            canonical = resolve_canonical_zone_id(raw_value)
            if canonical is None:
                raise AnalyticsInputProviderError(f"Unsupported zone identifier in {field_name}.")
            resolved_ids.append(canonical)
        if len(set(resolved_ids)) > 1:
            raise AnalyticsInputProviderError(
                "zone_code, zone_id, and id identifiers conflict within a record."
            )
        zone_code = resolved_ids[0] if resolved_ids else None
        if required and zone_code is None:
            raise AnalyticsInputProviderError("A canonical zone identifier is required.")
        if expected_key is not None and zone_code != expected_key:
            raise AnalyticsInputProviderError(
                "Zone record identifiers conflict with their parent mapping key."
            )
        return zone_code

    @staticmethod
    def _canonical_zone(value: object) -> str:
        if not isinstance(value, str) or not value.strip():
            raise AnalyticsInputProviderError(
                "Planning-boundary zone identifiers must be nonblank strings."
            )
        canonical = resolve_canonical_zone_id(value)
        if canonical is None:
            raise AnalyticsInputProviderError(
                "Planning-boundary provenance contains an unsupported zone."
            )
        return canonical

    @staticmethod
    def _validate_mode_provenance(
        status: str | None,
        is_synthetic: object,
        kind: AnalyticsInputKind,
        section: str,
    ) -> None:
        if status is None:
            raise AnalyticsInputProviderError(f"{section} data_status is required.")
        if type(is_synthetic) is not bool:
            raise AnalyticsInputProviderError(
                f"{section} is_synthetic must be a strict boolean."
            )
        if kind == "real_data":
            if is_synthetic or status in _SYNTHETIC_DATA_STATUSES:
                raise AnalyticsInputProviderError(
                    f"Synthetic {section} cannot enter real-data mode."
                )
        elif not is_synthetic or status != "synthetic_demo":
            raise AnalyticsInputProviderError(
                f"Illustrative {section} requires synthetic_demo provenance."
            )

    @staticmethod
    def _normalize_data_status(value: object) -> str | None:
        if value is None:
            return None
        if not isinstance(value, str):
            raise AnalyticsInputProviderError("data_status must be a supported string.")
        normalized = value.strip()
        if normalized not in _CANONICAL_DATA_STATUSES:
            raise AnalyticsInputProviderError("Unsupported canonical data_status.")
        return normalized

    @staticmethod
    def _validate_numeric(adapter: TypeAdapter[Any], value: object, field_name: str) -> None:
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise AnalyticsInputProviderError(
                f"{field_name} must be a JSON number."
            )
        try:
            adapter.validate_python(value)
        except ValidationError as exc:
            raise AnalyticsInputProviderError(
                f"{field_name} violates its existing numeric contract."
            ) from exc

    @staticmethod
    def _has_text(value: object) -> bool:
        return isinstance(value, str) and bool(value.strip())

    @staticmethod
    def _reject_nonstandard_constant(value: str) -> None:
        raise AnalyticsInputProviderError(f"Non-finite JSON number is not allowed: {value}.")

    @staticmethod
    def _reject_duplicate_keys(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
        result: dict[str, Any] = {}
        for key, value in pairs:
            if key in result:
                raise AnalyticsInputProviderError(f"Duplicate JSON key is not allowed: {key}.")
            result[key] = value
        return result

    @classmethod
    def _validate_finite_values(cls, value: Any) -> None:
        if isinstance(value, float) and not math.isfinite(value):
            raise AnalyticsInputProviderError("Analytics input values must be finite.")
        if isinstance(value, Mapping):
            for nested in value.values():
                cls._validate_finite_values(nested)
        elif isinstance(value, list):
            for nested in value:
                cls._validate_finite_values(nested)


def _serialize_station_metadata(value: Any) -> Any:
    """Convert PostGIS temporal and UUID values without coercing other types."""
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, Decimal):
        if value == value.to_integral_value():
            return int(value)
        return float(value)
    if isinstance(value, Mapping):
        return {key: _serialize_station_metadata(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_serialize_station_metadata(item) for item in value]
    return value
