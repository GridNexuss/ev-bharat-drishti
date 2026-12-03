import pytest
from app.schemas.common import (
    GeoJSONMultiPolygon,
    GeoJSONPoint,
    GeoJSONPolygon,
)
from pydantic import ValidationError

VALID_RING = [
    (75.0, 19.0),
    (75.2, 19.0),
    (75.2, 19.2),
    (75.0, 19.2),
    (75.0, 19.0),
]


@pytest.mark.parametrize(
    ("model", "coordinates", "geometry_type", "incorrect_type"),
    [
        (GeoJSONPoint, (75.8, 19.9), "Point", "Polygon"),
        (GeoJSONPolygon, [VALID_RING], "Polygon", "Point"),
        (GeoJSONMultiPolygon, [[VALID_RING]], "MultiPolygon", "Polygon"),
    ],
)
def test_geometry_type_is_required_and_exact(
    model, coordinates, geometry_type, incorrect_type
):
    with pytest.raises(ValidationError):
        model(coordinates=coordinates)

    with pytest.raises(ValidationError):
        model(type=incorrect_type, coordinates=coordinates)

    geometry = model(type=geometry_type, coordinates=coordinates)
    assert geometry.type == geometry_type


@pytest.mark.parametrize(
    "ring",
    [
        [(75.0, 19.0), (75.2, 19.0), (75.0, 19.0)],
        [
            (75.0, 19.0),
            (75.2, 19.0),
            (75.2, 19.2),
            (75.0, 19.2),
        ],
    ],
    ids=["fewer-than-four-positions", "unclosed"],
)
def test_polygon_rejects_short_or_unclosed_rings(ring):
    with pytest.raises(ValidationError):
        GeoJSONPolygon(type="Polygon", coordinates=[ring])


def test_multipolygon_validates_rings_in_every_polygon():
    unclosed_hole = [
        (75.0, 19.0),
        (75.2, 19.0),
        (75.2, 19.2),
        (75.0, 19.2),
    ]

    with pytest.raises(ValidationError):
        GeoJSONMultiPolygon(
            type="MultiPolygon",
            coordinates=[
                [VALID_RING],
                [VALID_RING, unclosed_hole],
            ],
        )
