from datetime import datetime
from typing import Annotated, Any, Literal

from app.schemas.common import (
    APIModel,
    GeoJSONMultiPolygon,
    GeoJSONPolygon,
)
from pydantic import Field

ZoneGeometry = Annotated[
    GeoJSONPolygon | GeoJSONMultiPolygon,
    Field(discriminator="type"),
]


class ZoneFeatureProperties(APIModel):
    zone_code: str
    zone_name: str
    zone_type: str
    source_id: str | None = None
    source_name: str
    is_synthetic: bool
    properties: dict[str, Any]


class ZoneFeature(APIModel):
    type: Literal["Feature"] = "Feature"
    id: str
    geometry: ZoneGeometry
    properties: ZoneFeatureProperties


class ZoneRead(APIModel):
    """Public analysis-zone response."""

    zone_code: str
    zone_name: str
    zone_type: str
    source_id: str | None = None
    source_name: str
    is_synthetic: bool
    properties: dict[str, Any]
    geometry: ZoneGeometry
    created_at: datetime
    updated_at: datetime
