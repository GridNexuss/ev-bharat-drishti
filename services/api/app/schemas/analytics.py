"""Provisional API schemas for zone-level analytics results."""

from datetime import datetime
from typing import Annotated, Any, Literal

from app.schemas.common import APIModel, PaginationMeta
from pydantic import BeforeValidator, Field, StrictBool, field_validator, model_validator

AnalyticsCalculationStatus = Literal["complete", "incomplete", "unavailable"]
AnalyticsDataStatus = Literal[
    "verified",
    "provisional",
    "curated_seed",
    "synthetic",
    "unknown",
]
GAIComponentName = Literal[
    "energy_deficit",
    "ev_to_charger_ratio",
    "traffic_throughput",
    "grid_risk",
]


def _reject_boolean_numeric(value: object) -> object:
    if isinstance(value, bool):
        raise ValueError("Boolean values are not valid numeric metrics.")
    return value


NonNegativeFiniteFloat = Annotated[
    float,
    BeforeValidator(_reject_boolean_numeric),
    Field(ge=0, allow_inf_nan=False),
]
FiniteFloat = Annotated[
    float,
    BeforeValidator(_reject_boolean_numeric),
    Field(allow_inf_nan=False),
]
NormalizedScore = Annotated[
    float,
    BeforeValidator(_reject_boolean_numeric),
    Field(ge=0, le=1, allow_inf_nan=False),
]
FinalGAIScore = Annotated[
    float,
    BeforeValidator(_reject_boolean_numeric),
    Field(ge=0, le=100, allow_inf_nan=False),
]
NonNegativeCount = Annotated[int, Field(ge=0, strict=True)]
ProposedWeight = Annotated[
    float,
    BeforeValidator(_reject_boolean_numeric),
    Field(ge=0, le=1, allow_inf_nan=False),
]


class AnalyticsRunRequest(APIModel):
    """Provisional filters; final request fields depend on engine/API agreement."""

    zone_codes: list[str] | None = Field(
        default=None,
        min_length=1,
        description="Provisional filter using the public zone_code identifier.",
    )
    include_synthetic: bool | None = Field(
        default=None,
        description=(
            "Whether synthetic analytical inputs are included; omitted or null "
            "defaults to false at the API boundary."
        ),
    )

    @field_validator("include_synthetic", mode="before")
    @classmethod
    def require_boolean_synthetic_policy(cls, value: object) -> object:
        if value is not None and type(value) is not bool:
            raise ValueError("include_synthetic must be a boolean or null.")
        return value

    @field_validator("zone_codes")
    @classmethod
    def validate_zone_codes(cls, zone_codes: list[str] | None) -> list[str] | None:
        if zone_codes is None:
            return None

        normalized = [zone_code.strip() for zone_code in zone_codes]
        if any(not zone_code for zone_code in normalized):
            raise ValueError("zone_codes must not contain blank identifiers.")
        if len(set(normalized)) != len(normalized):
            raise ValueError("zone_codes must not contain duplicate identifiers.")
        return normalized


class GAIComponentWeights(APIModel):
    """The proposed GAI weights; fixed here for contract visibility, not scoring."""

    energy_deficit: ProposedWeight = 0.35
    ev_to_charger_ratio: ProposedWeight = 0.25
    traffic_throughput: ProposedWeight = 0.25
    grid_risk: ProposedWeight = 0.15

    @model_validator(mode="after")
    def preserve_proposed_weights(self) -> "GAIComponentWeights":
        if (
            self.energy_deficit != 0.35
            or self.ev_to_charger_ratio != 0.25
            or self.traffic_throughput != 0.25
            or self.grid_risk != 0.15
        ):
            raise ValueError("GAI weights are provisional and must retain proposed values.")
        return self


class GAIComponentScores(APIModel):
    """Normalized scores; calibration and zero-charger scoring remain provisional."""

    energy_deficit_score: NormalizedScore | None = None
    ev_to_charger_ratio_score: NormalizedScore | None = None
    traffic_throughput_score: NormalizedScore | None = None
    grid_risk_score: NormalizedScore | None = None
    weights: GAIComponentWeights = Field(default_factory=GAIComponentWeights)


class ZoneAnalyticsMetrics(APIModel):
    """Provisional per-zone metric response keyed by the public zone_code.

    calculation_status describes GAI completeness, not independent data verification.
    """

    zone_code: str = Field(min_length=1)
    data_status: AnalyticsDataStatus
    demand_kwh_day: NonNegativeFiniteFloat | None = None
    supply_kwh_day: NonNegativeFiniteFloat | None = None
    deficit_kwh_day: NonNegativeFiniteFloat | None = None
    ev_count: NonNegativeCount | None = None
    charger_count: NonNegativeCount | None = None
    ev_to_charger_ratio: NonNegativeFiniteFloat | None = None
    traffic_throughput: NonNegativeFiniteFloat | None = Field(
        default=None,
        description="Raw throughput value; its definition and units are source-specific.",
    )
    traffic_metric: str | None = Field(
        default=None,
        description="Source-specific definition and units for traffic_throughput.",
    )
    traffic_source: str | None = None
    grid_risk: FiniteFloat | None = Field(
        default=None,
        description="Raw source-specific value; no unit or range is assumed.",
    )
    grid_risk_metric: str | None = Field(
        default=None,
        description="Source-specific definition and units for grid_risk.",
    )
    grid_risk_source: str | None = None
    gai_components: GAIComponentScores
    gai_score: FinalGAIScore | None = None
    missing_components: list[GAIComponentName] = Field(default_factory=list)
    calculation_status: AnalyticsCalculationStatus = Field(
        description="GAI completeness only; not an independent data-verification status."
    )
    model_version: str = Field(min_length=1)
    source_ids: list[str] | None = None
    source_names: list[str] | None = None
    is_synthetic: StrictBool | None = None
    qa_flags: list[str] | None = None

    @field_validator("zone_code", "model_version")
    @classmethod
    def reject_blank_identifiers(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Identifiers and model versions must not be blank.")
        return normalized

    @field_validator("missing_components")
    @classmethod
    def validate_missing_components(
        cls, components: list[GAIComponentName]
    ) -> list[GAIComponentName]:
        if len(set(components)) != len(components):
            raise ValueError("missing_components must not contain duplicates.")
        return components

    @model_validator(mode="after")
    def validate_calculation_result(self) -> "ZoneAnalyticsMetrics":
        if self.traffic_throughput is not None and not (
            self.traffic_metric
            and self.traffic_metric.strip()
            and self.traffic_source
            and self.traffic_source.strip()
        ):
            raise ValueError(
                "traffic_metric and traffic_source are required when "
                "traffic_throughput is provided."
            )
        if self.grid_risk is not None and not (
            self.grid_risk_metric
            and self.grid_risk_metric.strip()
            and self.grid_risk_source
            and self.grid_risk_source.strip()
        ):
            raise ValueError(
                "grid_risk_metric and grid_risk_source are required when grid_risk is provided."
            )

        if self.charger_count == 0 and self.ev_to_charger_ratio is not None:
            raise ValueError("ev_to_charger_ratio must be null when charger_count is zero.")
        if self.ev_to_charger_ratio is not None and (
            self.ev_count is None or self.charger_count is None
        ):
            raise ValueError(
                "ev_count and charger_count are required when ev_to_charger_ratio is provided."
            )

        component_scores = {
            "energy_deficit": self.gai_components.energy_deficit_score,
            "ev_to_charger_ratio": self.gai_components.ev_to_charger_ratio_score,
            "traffic_throughput": self.gai_components.traffic_throughput_score,
            "grid_risk": self.gai_components.grid_risk_score,
        }
        missing_scores = {
            component for component, score in component_scores.items() if score is None
        }
        declared_missing = set(self.missing_components)
        if declared_missing != missing_scores:
            raise ValueError("missing_components must identify exactly the unavailable GAI scores.")

        available_score_count = len(component_scores) - len(missing_scores)
        if self.calculation_status == "complete":
            if missing_scores or self.gai_score is None:
                raise ValueError(
                    "Complete calculations require all GAI scores and a final gai_score."
                )
        elif self.calculation_status == "incomplete":
            if (
                available_score_count == 0
                or available_score_count == len(component_scores)
                or self.gai_score is not None
            ):
                raise ValueError(
                    "Incomplete GAI results require some missing and some available "
                    "components, and a null gai_score."
                )
        elif available_score_count != 0 or self.gai_score is not None:
            raise ValueError(
                "Unavailable GAI results require all components missing and a null gai_score."
            )

        return self


class AnalyticsRunResponse(APIModel):
    """Run response with engine model version and GAI provenance captured separately.

    Empty runs have status unavailable. Otherwise, status is complete when all zones
    are complete, unavailable when all zones are unavailable, and incomplete for
    mixed or partially complete zone results. The run and each zone's
    ``model_version`` identify the analytics engine. The GAI component model
    version is recorded in scenario provenance.
    """

    run_id: str = Field(min_length=1)
    calculation_status: AnalyticsCalculationStatus = Field(
        description="Aggregate GAI completeness; not an independent data-verification status."
    )
    model_version: str = Field(min_length=1)
    zones: list[ZoneAnalyticsMetrics]

    @field_validator("run_id", "model_version")
    @classmethod
    def reject_blank_run_metadata(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Run identifiers and model versions must not be blank.")
        return normalized

    @model_validator(mode="after")
    def validate_run_status(self) -> "AnalyticsRunResponse":
        if any(zone.model_version != self.model_version for zone in self.zones):
            raise ValueError(
                "Every zone metric model_version must match the analytics engine model_version."
            )
        if not self.zones:
            expected_status = "unavailable"
        elif all(zone.calculation_status == "complete" for zone in self.zones):
            expected_status = "complete"
        elif all(zone.calculation_status == "unavailable" for zone in self.zones):
            expected_status = "unavailable"
        else:
            expected_status = "incomplete"

        if self.calculation_status != expected_status:
            raise ValueError(f"Run calculation_status must be {expected_status!r} for its zones.")
        return self


class StoredAnalyticsRunResponse(AnalyticsRunResponse):
    """A previously persisted run and its immutable request/provenance snapshots."""

    request_snapshot: AnalyticsRunRequest
    scenario_snapshot: dict[str, Any] | None
    provenance_snapshot: dict[str, Any] | None
    created_at: datetime
    completed_at: datetime


class PaginatedZoneAnalyticsMetricsResponse(APIModel):
    """Zone metrics page following the existing top-level pagination convention."""

    zones: list[ZoneAnalyticsMetrics]
    pagination: PaginationMeta

    @model_validator(mode="after")
    def validate_returned_count(self) -> "PaginatedZoneAnalyticsMetricsResponse":
        if self.pagination.returned != len(self.zones):
            raise ValueError("pagination.returned must match the number of returned zones.")
        return self
