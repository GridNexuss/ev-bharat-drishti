from typing import Generic, Literal, TypeVar

from pydantic import BaseModel, ConfigDict, Field, field_validator


class APIModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class PaginationMeta(APIModel):
    limit: int = Field(ge=1)
    offset: int = Field(ge=0)
    returned: int = Field(ge=0)
    total: int = Field(ge=0)


class GeoJSONPoint(APIModel):
    type: Literal["Point"]
    coordinates: tuple[float, float]


def _validate_linear_rings(
    rings: list[list[tuple[float, float]]],
) -> list[list[tuple[float, float]]]:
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
    coordinates: list[list[tuple[float, float]]]

    @field_validator("coordinates")
    @classmethod
    def validate_rings(
        cls, rings: list[list[tuple[float, float]]]
    ) -> list[list[tuple[float, float]]]:
        return _validate_linear_rings(rings)


class GeoJSONMultiPolygon(APIModel):
    type: Literal["MultiPolygon"]
    coordinates: list[list[list[tuple[float, float]]]]

    @field_validator("coordinates")
    @classmethod
    def validate_polygons(
        cls, polygons: list[list[list[tuple[float, float]]]]
    ) -> list[list[list[tuple[float, float]]]]:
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
