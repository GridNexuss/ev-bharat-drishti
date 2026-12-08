import json
from typing import Annotated, Any, Literal

from app.database.models import Station
from app.database.session import get_db
from app.schemas.common import GeoJSONFeatureCollection, GeoJSONPoint, PaginationMeta
from app.schemas.station import StationFeature, StationFeatureProperties, StationRead
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import ValidationError
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

router = APIRouter(prefix="/stations", tags=["Stations"])


def _parse_station_geometry(value: object, station_id: int) -> GeoJSONPoint:
    try:
        geometry = json.loads(value) if isinstance(value, str) else value
        return GeoJSONPoint.model_validate(geometry)
    except (json.JSONDecodeError, ValidationError) as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Station {station_id} has invalid geometry",
        ) from exc


def _raw_payload_values(value: object) -> tuple[dict[str, Any], dict[str, Any]]:
    payload = value
    if isinstance(payload, str):
        try:
            payload = json.loads(payload)
        except json.JSONDecodeError:
            payload = {}
    if not isinstance(payload, dict):
        return {}, {}
    properties = payload.get("properties")
    if not isinstance(properties, dict):
        properties = {}
    return payload, properties


def _station_accessibility(value: object) -> str:
    payload, properties = _raw_payload_values(value)
    raw_tags = properties.get("raw_tags")
    if not isinstance(raw_tags, dict):
        raw_tags = payload.get("raw_tags") if isinstance(payload.get("raw_tags"), dict) else {}
    accessibility = (
        properties.get("station_accessibility")
        or payload.get("station_accessibility")
        or properties.get("access_raw")
        or payload.get("access_raw")
        or raw_tags.get("access")
        or "unknown"
    )
    return str(accessibility).strip().lower() or "unknown"


def _station_data_status(value: object) -> str | None:
    payload, properties = _raw_payload_values(value)
    data_status = properties.get("data_status") or payload.get("data_status")
    return str(data_status).strip() if data_status is not None else None


def _provenance_value(raw_payload: object, column_value: Any, key: str) -> Any:
    if column_value is not None:
        return column_value
    payload, properties = _raw_payload_values(raw_payload)
    return properties.get(key) or payload.get(key)


def parse_bbox(value: str | None) -> tuple[float, float, float, float] | None:
    """Parse and validate west,south,east,north WGS84 coordinates."""
    if value is None:
        return None

    try:
        parts = [float(part.strip()) for part in value.split(",")]
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail="bbox must contain four numeric values: west,south,east,north",
        ) from exc

    if len(parts) != 4:
        raise HTTPException(
            status_code=422,
            detail="bbox must contain exactly four values: west,south,east,north",
        )

    west, south, east, north = parts

    if not (-180 <= west < east <= 180):
        raise HTTPException(
            status_code=422,
            detail="bbox longitude values must satisfy -180 <= west < east <= 180",
        )

    if not (-90 <= south < north <= 90):
        raise HTTPException(
            status_code=422,
            detail="bbox latitude values must satisfy -90 <= south < north <= 90",
        )

    return west, south, east, north


@router.get("", response_model=GeoJSONFeatureCollection[StationFeature])
def list_stations(
    db: Annotated[Session, Depends(get_db)],
    bbox: str | None = Query(default=None),
    reported_status: str | None = Query(default=None, min_length=1, max_length=32),
    operator: str | None = Query(default=None, min_length=1, max_length=255),
    connector: str | None = Query(default=None, min_length=1, max_length=64),
    min_power_kw: float | None = Query(default=None, gt=0),
    max_power_kw: float | None = Query(default=None, gt=0),
    qa_status: Literal["passed", "needs_review", "rejected"] | None = None,
    include_synthetic: bool | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
) -> GeoJSONFeatureCollection[StationFeature]:
    """Return filtered station features as a paginated GeoJSON FeatureCollection."""

    if (
        min_power_kw is not None
        and max_power_kw is not None
        and min_power_kw > max_power_kw
    ):
        raise HTTPException(
            status_code=422,
            detail="min_power_kw cannot be greater than max_power_kw",
        )

    filters = []

    parsed_bbox = parse_bbox(bbox)
    if parsed_bbox is not None:
        west, south, east, north = parsed_bbox
        envelope = func.ST_MakeEnvelope(west, south, east, north, 4326)
        filters.append(func.ST_Intersects(Station.geom, envelope))

    if reported_status:
        filters.append(Station.reported_status == reported_status.strip().lower())

    if operator:
        filters.append(Station.operator.ilike(f"%{operator.strip()}%"))

    if connector:
        normalized_connector = connector.strip().upper()
        filters.append(
            or_(
                Station.connectors.contains([normalized_connector]),
                Station.connectors.contains(
                    [{"connector_type": normalized_connector}]
                ),
            )
        )

    if min_power_kw is not None:
        filters.append(Station.total_power_kw >= min_power_kw)

    if max_power_kw is not None:
        filters.append(Station.total_power_kw <= max_power_kw)

    if qa_status is not None:
        filters.append(Station.qa_status == qa_status)

    if include_synthetic is False:
        filters.append(Station.is_synthetic.is_(False))

    count_statement = (
        select(func.count())
        .select_from(Station)
        .where(*filters)
    )

    total = db.execute(count_statement).scalar_one()

    statement = (
        select(
            Station.id,
            Station.station_name,
            Station.operator,
            Station.connectors,
            Station.total_power_kw,
            Station.reported_status,
            Station.qa_status,
            Station.qa_flags,
            Station.source_id,
            Station.source_name,
            Station.source_record_id,
            Station.source_url,
            Station.access_classification,
            Station.fetched_at,
            Station.effective_date,
            Station.is_synthetic,
            Station.raw_payload,
            func.ST_AsGeoJSON(Station.geom).label("geometry"),
        )
        .where(*filters)
        .order_by(Station.id)
        .limit(limit)
        .offset(offset)
    )

    rows = db.execute(statement).mappings().all()

    features = []

    for row in rows:
        geometry = _parse_station_geometry(row["geometry"], row["id"])

        features.append(
            StationFeature(
                id=row["id"],
                geometry=geometry,
                properties=StationFeatureProperties(
                    station_name=row["station_name"],
                    operator=row["operator"],
                    connectors=row["connectors"] or [],
                    total_power_kw=row["total_power_kw"],
                    reported_status=row["reported_status"],
                    qa_status=row["qa_status"],
                    qa_flags=row["qa_flags"] or [],
                    source_id=_provenance_value(
                        row.get("raw_payload"), row["source_id"], "source_id"
                    ),
                    source_name=_provenance_value(
                        row.get("raw_payload"), row["source_name"], "source_name"
                    ),
                    source_record_id=_provenance_value(
                        row.get("raw_payload"), row["source_record_id"], "source_record_id"
                    ),
                    source_url=_provenance_value(
                        row.get("raw_payload"), row.get("source_url"), "source_url"
                    ),
                    access_classification=row.get("access_classification"),
                    station_accessibility=_station_accessibility(row.get("raw_payload")),
                    fetched_at=row.get("fetched_at"),
                    effective_date=row.get("effective_date"),
                    data_status=_station_data_status(row.get("raw_payload")),
                    is_synthetic=row["is_synthetic"],
                ),
            )
        )

    return GeoJSONFeatureCollection[StationFeature](
        features=features,
        pagination=PaginationMeta(
            limit=limit,
            offset=offset,
            returned=len(features),
            total=total,
        ),
    )


@router.get("/{station_id}", response_model=StationRead)
def get_station(
    station_id: int,
    db: Annotated[Session, Depends(get_db)],
) -> StationRead:
    """Return one public station record with GeoJSON geometry."""
    statement = select(
        Station.id,
        Station.source_id,
        Station.source_name,
        Station.source_record_id,
        Station.source_url,
        Station.access_classification,
        Station.fetched_at,
        Station.effective_date,
        Station.raw_payload,
        Station.station_name,
        Station.operator,
        Station.connectors,
        Station.total_power_kw,
        Station.reported_status,
        Station.qa_status,
        Station.qa_flags,
        Station.is_synthetic,
        func.ST_AsGeoJSON(Station.geom).label("geometry"),
        Station.created_at,
        Station.updated_at,
    ).where(Station.id == station_id)

    row = db.execute(statement).mappings().one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Station not found")

    values = dict(row)
    values["geometry"] = _parse_station_geometry(values["geometry"], station_id)
    for key in ("source_id", "source_name", "source_record_id", "source_url"):
        values[key] = _provenance_value(values["raw_payload"], values[key], key)
    values["station_accessibility"] = _station_accessibility(values["raw_payload"])
    values["data_status"] = _station_data_status(values["raw_payload"])
    values.pop("raw_payload", None)
    return StationRead.model_validate(values)
