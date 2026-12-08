from datetime import date, datetime
from typing import Any, Literal

from app.schemas.common import APIModel, GeoJSONPoint


class StationFeatureProperties(APIModel):
    station_name: str
    operator: str | None = None
    connectors: list[Any]
    total_power_kw: float | None = None
    reported_status: str
    qa_status: str
    qa_flags: list[str]
    source_id: str | None = None
    source_name: str
    source_record_id: str
    source_url: str | None = None
    access_classification: str | None = None
    station_accessibility: str = "unknown"
    fetched_at: datetime | None = None
    effective_date: date | None = None
    data_status: str | None = None
    is_synthetic: bool


class StationFeature(APIModel):
    type: Literal["Feature"] = "Feature"
    id: int
    geometry: GeoJSONPoint
    properties: StationFeatureProperties


class StationRead(APIModel):
    """Public station response. Excludes internal raw_payload."""

    id: int
    source_id: str | None = None
    source_name: str
    source_record_id: str
    source_url: str | None = None
    access_classification: str | None = None
    station_accessibility: str = "unknown"
    fetched_at: datetime | None = None
    effective_date: date | None = None
    data_status: str | None = None
    station_name: str
    operator: str | None = None
    connectors: list[Any]
    total_power_kw: float | None = None
    reported_status: str
    qa_status: str
    qa_flags: list[str]
    is_synthetic: bool
    geometry: GeoJSONPoint
    created_at: datetime
    updated_at: datetime
