"""Shared Pydantic schemas for candidate charging hub locations and MCLP optimisation."""

from math import isfinite
from typing import Annotated, Literal

from pydantic import (
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    StrictBool,
    field_validator,
    model_validator,
)


def _reject_boolean_candidate_number(value: object) -> object:
    if isinstance(value, bool):
        raise ValueError("Boolean values are not valid candidate numeric fields.")
    return value


CandidateFloat = Annotated[
    float,
    BeforeValidator(_reject_boolean_candidate_number),
    Field(allow_inf_nan=False),
]


class CandidateSite(BaseModel):
    """Represents a candidate EV charging hub location in Pune District."""

    model_config = ConfigDict(extra="forbid")

    candidate_id: str = Field(..., min_length=3, description="Unique candidate ID, e.g., CAND_001")
    candidate_name: str = Field(..., min_length=2, description="Human-readable location name")
    zone_id: str = Field(..., description="Pilot analysis zone ID, e.g., PNQ-PAZ-01")
    site_type: Literal[
        "toll_plaza",
        "bus_depot",
        "it_park",
        "industrial_midc",
        "fuel_outlet",
        "mall_commercial",
        "park_and_ride",
        "substation_yard",
    ]
    latitude: CandidateFloat = Field(
        ..., ge=17.5, le=19.5, description="WGS84 latitude within Pune region"
    )
    longitude: CandidateFloat = Field(
        ..., ge=73.0, le=75.2, description="WGS84 longitude within Pune region"
    )
    capex_inr: CandidateFloat = Field(..., gt=0, description="Estimated capital setup cost in INR")
    capacity_kw: CandidateFloat = Field(
        ..., gt=0, description="Proposed total charger capacity in kW"
    )
    charger_count: int = Field(
        ..., ge=1, strict=True, description="Number of charging points at the hub"
    )
    data_status: Literal["observed", "estimated", "synthetic_demo"] = Field(
        default="synthetic_demo",
        description="Distinguishes verified field sites from demo/estimated assumptions",
    )
    cost_basis: str = Field(
        ...,
        description="Explicit basis for capex_inr (e.g., assumption_pm_edrive_benchmark)",
    )
    grid_feasibility: Literal["verified", "unknown"] = Field(
        default="unknown",
        description="Missing MSEDCL feeder evidence must remain 'unknown'",
    )
    is_synthetic: StrictBool | None = None

    @model_validator(mode="after")
    def validate_provenance_and_finite_values(self) -> "CandidateSite":
        if (
            not self.candidate_id.strip()
            or not self.candidate_name.strip()
            or not self.zone_id.strip()
        ):
            raise ValueError("Candidate identifiers and names must not be blank.")
        if not self.cost_basis.strip():
            raise ValueError("Candidate cost_basis must not be blank.")
        if self.is_synthetic is not None and self.is_synthetic != (
            self.data_status == "synthetic_demo"
        ):
            raise ValueError("Candidate data_status and is_synthetic must agree.")
        if not all(
            isfinite(value)
            for value in (self.latitude, self.longitude, self.capex_inr, self.capacity_kw)
        ):
            raise ValueError("Candidate numeric fields must be finite.")
        return self


class CandidateSiteCollection(BaseModel):
    """Container for a versioned list of candidate sites."""

    model_config = ConfigDict(extra="forbid")

    dataset_version: str = Field(..., min_length=1)
    pilot_geography: str = "Pune District, Maharashtra"
    crs: str = "EPSG:4326"
    candidates: list[CandidateSite]
    data_status: Literal["observed", "estimated", "synthetic_demo"] | None = None
    is_synthetic: StrictBool | None = None

    @field_validator("dataset_version", "pilot_geography", "crs")
    @classmethod
    def require_nonblank_dataset_metadata(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Candidate dataset metadata must not be blank.")
        return value

    @field_validator("crs")
    @classmethod
    def require_wgs84_candidate_coordinates(cls, value: str) -> str:
        if value != "EPSG:4326":
            raise ValueError("Candidate coordinates must use EPSG:4326.")
        return value

    @model_validator(mode="after")
    def validate_dataset_provenance(self) -> "CandidateSiteCollection":
        if (
            self.is_synthetic is not None
            and self.data_status is not None
            and (self.is_synthetic != (self.data_status == "synthetic_demo"))
        ):
            raise ValueError("Candidate dataset data_status and is_synthetic must agree.")
        if not self.candidates:
            raise ValueError("Candidate dataset must contain at least one candidate.")
        candidate_ids = [candidate.candidate_id for candidate in self.candidates]
        if len(candidate_ids) != len(set(candidate_ids)):
            raise ValueError("Candidate IDs must be unique.")
        return self


class ZoneWeight(BaseModel):
    """Priority weight (e.g., GAI score or energy deficit) for a Pune pilot zone."""

    zone_id: str
    zone_name: str
    priority_weight: float = Field(..., ge=0, description="Zone priority weight from GAI/demand")


class MCLPResult(BaseModel):
    """Deterministic output from the SciPy/HiGHS budget-constrained MCLP solver."""

    solver_status: Literal["optimal", "infeasible", "suboptimal", "error"]
    budget_inr: float
    total_cost_inr: float
    remaining_budget_inr: float
    objective_value: float
    total_possible_weight: float
    coverage_percentage: float
    selected_candidate_ids: list[str]
    selected_candidates: list[CandidateSite]
    covered_zone_ids: list[str]
    model_note: str = (
        "Deterministic operations-research optimisation (SciPy HiGHS MILP), "
        "not a trained machine-learning model."
    )
