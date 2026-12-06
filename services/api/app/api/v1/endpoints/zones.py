import json
from typing import Annotated

from app.database.models import Zone
from app.database.session import get_db
from app.schemas.common import GeoJSONFeatureCollection, PaginationMeta
from app.schemas.zone import ZoneFeature, ZoneFeatureProperties, ZoneGeometry, ZoneRead
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import TypeAdapter, ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

router = APIRouter(prefix="/zones", tags=["Zones"])
zone_geometry_adapter = TypeAdapter(ZoneGeometry)


def _parse_zone_geometry(value: object, zone_code: str) -> ZoneGeometry:
    try:
        geometry = json.loads(value) if isinstance(value, str) else value
        return zone_geometry_adapter.validate_python(geometry)
    except (json.JSONDecodeError, ValidationError) as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Zone {zone_code} has invalid geometry",
        ) from exc


@router.get("", response_model=GeoJSONFeatureCollection[ZoneFeature])
def list_zones(
    db: Annotated[Session, Depends(get_db)],
    zone_type: str | None = Query(default=None, min_length=1, max_length=64),
    include_synthetic: bool | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
) -> GeoJSONFeatureCollection[ZoneFeature]:
    """Return analysis zones as a paginated GeoJSON FeatureCollection."""

    filters = []

    if zone_type:
        filters.append(Zone.zone_type == zone_type.strip())

    if include_synthetic is False:
        filters.append(Zone.is_synthetic.is_(False))

    count_statement = (
        select(func.count())
        .select_from(Zone)
        .where(*filters)
    )

    total = db.execute(count_statement).scalar_one()

    statement = (
        select(
            Zone.zone_code,
            Zone.zone_name,
            Zone.zone_type,
            Zone.source_id,
            Zone.source_name,
            Zone.is_synthetic,
            Zone.properties,
            func.ST_AsGeoJSON(Zone.geom).label("geometry"),
        )
        .where(*filters)
        .order_by(Zone.zone_code)
        .limit(limit)
        .offset(offset)
    )

    rows = db.execute(statement).mappings().all()

    features = []

    for row in rows:
        geometry = _parse_zone_geometry(row["geometry"], row["zone_code"])

        features.append(
            ZoneFeature(
                id=row["zone_code"],
                geometry=geometry,
                properties=ZoneFeatureProperties(
                    zone_code=row["zone_code"],
                    zone_name=row["zone_name"],
                    zone_type=row["zone_type"],
                    source_id=row["source_id"],
                    source_name=row["source_name"],
                    is_synthetic=row["is_synthetic"],
                    properties=row["properties"] or {},
                ),
            )
        )

    return GeoJSONFeatureCollection[ZoneFeature](
        features=features,
        pagination=PaginationMeta(
            limit=limit,
            offset=offset,
            returned=len(features),
            total=total,
        ),
    )


@router.get("/{zone_code}", response_model=ZoneRead)
def get_zone(
    zone_code: str,
    db: Annotated[Session, Depends(get_db)],
) -> ZoneRead:
    """Return one public zone record with GeoJSON geometry."""
    statement = select(
        Zone.zone_code,
        Zone.zone_name,
        Zone.zone_type,
        Zone.source_id,
        Zone.source_name,
        Zone.is_synthetic,
        Zone.properties,
        func.ST_AsGeoJSON(Zone.geom).label("geometry"),
        Zone.created_at,
        Zone.updated_at,
    ).where(Zone.zone_code == zone_code)

    row = db.execute(statement).mappings().one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Zone not found")

    values = dict(row)
    values["geometry"] = _parse_zone_geometry(values["geometry"], zone_code)
    return ZoneRead.model_validate(values)