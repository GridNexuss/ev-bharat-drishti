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
BOUNDARY_RING = [
    (-180.0, -90.0),
    (180.0, -90.0),
    (180.0, 90.0),
    (-180.0, 90.0),
    (-180.0, -90.0),
]
GEOMETRY_MODELS = [
    (GeoJSONPoint, "Point"),
    (GeoJSONPolygon, "Polygon"),
    (GeoJSONMultiPolygon, "MultiPolygon"),
]


def _coordinates_with_position(model, position):
    if model is GeoJSONPoint:
        return tuple(position)

    ring = [tuple(position), (1.0, 0.0), (1.0, 1.0), tuple(position)]
    return [ring] if model is GeoJSONPolygon else [[ring]]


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


def test_geojson_accepts_inclusive_wgs84_boundaries_and_preserves_coordinate_order():
    lower_point = GeoJSONPoint(type="Point", coordinates=(-180, -90))
    upper_point = GeoJSONPoint(type="Point", coordinates=(180, 90))
    polygon = GeoJSONPolygon(type="Polygon", coordinates=[BOUNDARY_RING])
    multipolygon = GeoJSONMultiPolygon(
        type="MultiPolygon",
        coordinates=[[BOUNDARY_RING]],
    )

    assert lower_point.coordinates == (-180.0, -90.0)
    assert upper_point.coordinates == (180.0, 90.0)
    assert polygon.coordinates[0][0] == (-180.0, -90.0)
    assert multipolygon.coordinates[0][0][0] == (-180.0, -90.0)


@pytest.mark.parametrize(
    ("model", "geometry_type", "position"),
    [
        (GeoJSONPoint, "Point", (180.1, 0)),
        (GeoJSONPoint, "Point", (0, -90.1)),
        (GeoJSONPolygon, "Polygon", (-180.1, 0)),
        (GeoJSONPolygon, "Polygon", (0, 90.1)),
        (GeoJSONMultiPolygon, "MultiPolygon", (0, -90.1)),
        (GeoJSONMultiPolygon, "MultiPolygon", (0, 90.1)),
    ],
)
def test_geojson_rejects_coordinates_outside_wgs84_ranges(
    model, geometry_type, position
):
    with pytest.raises(ValidationError):
        model(
            type=geometry_type,
            coordinates=_coordinates_with_position(model, position),
        )


@pytest.mark.parametrize(("model", "geometry_type"), GEOMETRY_MODELS)
@pytest.mark.parametrize(
    ("ordinate", "value"),
    [
        (0, float("nan")),
        (0, float("inf")),
        (0, float("-inf")),
        (1, float("nan")),
        (1, float("inf")),
        (1, float("-inf")),
    ],
)
def test_geojson_rejects_non_finite_coordinates(
    model, geometry_type, ordinate, value
):
    position = [0.0, 0.0]
    position[ordinate] = value

    with pytest.raises(ValidationError):
        model(
            type=geometry_type,
            coordinates=_coordinates_with_position(model, position),
        )


@pytest.mark.parametrize(("model", "geometry_type"), GEOMETRY_MODELS)
@pytest.mark.parametrize(("ordinate", "value"), [(0, True), (1, False)])
def test_geojson_rejects_boolean_coordinates(model, geometry_type, ordinate, value):
    position = [0.0, 0.0]
    position[ordinate] = value

    with pytest.raises(ValidationError):
        model(
            type=geometry_type,
            coordinates=_coordinates_with_position(model, position),
        )
