from typing import Annotated, Generic, Literal, TypeVar

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, field_validator


class APIModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class PaginationMeta(APIModel):
    limit: int = Field(ge=1)
    offset: int = Field(ge=0)
    returned: int = Field(ge=0)
    total: int = Field(ge=0)


def _reject_boolean_coordinate(value: object) -> object:
    if isinstance(value, bool):
        raise ValueError("Boolean values are not valid coordinates.")
    return value


Longitude = Annotated[
    float,
    BeforeValidator(_reject_boolean_coordinate),
    Field(ge=-180, le=180, allow_inf_nan=False),
]
Latitude = Annotated[
    float,
    BeforeValidator(_reject_boolean_coordinate),
    Field(ge=-90, le=90, allow_inf_nan=False),
]
GeoJSONPosition = tuple[Longitude, Latitude]


class GeoJSONPoint(APIModel):
    type: Literal["Point"]
    coordinates: GeoJSONPosition


def _validate_linear_rings(
    rings: list[list[GeoJSONPosition]],
) -> list[list[GeoJSONPosition]]:
    if not rings:
        raise ValueError("A polygon must contain at least one linear ring.")

    for ring in rings:
        if len(ring) < 4 or ring[0] != ring[-1]:
            raise ValueError(
                "Polygon linear rings must contain at least four positions "
                "and be closed."
            )

    return rings


class GeoJSONPolygon(APIModel):
    type: Literal["Polygon"]
    coordinates: list[list[GeoJSONPosition]]

    @field_validator("coordinates")
    @classmethod
    def validate_rings(
        cls, rings: list[list[GeoJSONPosition]]
    ) -> list[list[GeoJSONPosition]]:
        return _validate_linear_rings(rings)


class GeoJSONMultiPolygon(APIModel):
    type: Literal["MultiPolygon"]
    coordinates: list[list[list[GeoJSONPosition]]]

    @field_validator("coordinates")
    @classmethod
    def validate_polygons(
        cls, polygons: list[list[list[GeoJSONPosition]]]
    ) -> list[list[list[GeoJSONPosition]]]:
        if not polygons:
            raise ValueError("A MultiPolygon must contain at least one polygon.")

        for polygon in polygons:
            _validate_linear_rings(polygon)

        return polygons


FeatureT = TypeVar("FeatureT", bound=APIModel)


class GeoJSONFeatureCollection(APIModel, Generic[FeatureT]):
    type: Literal["FeatureCollection"] = "FeatureCollection"
    features: list[FeatureT]
    pagination: PaginationMeta
