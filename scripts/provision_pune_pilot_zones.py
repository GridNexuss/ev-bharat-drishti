"""Explicitly provision the synthetic Pune pilot boundary fixture in PostGIS."""

from __future__ import annotations

import json
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from app.database.models import Zone
from app.database.session import engine
from sqlalchemy import select, text
from sqlalchemy.engine import Engine

from services.etl.loading.postgis_loader import load_zones_to_postgis
from services.etl.mapping.zone_adapter import CANONICAL_ZONE_IDS, DEFAULT_PILOT_ZONES_GEOJSON
from services.etl.sources.registration import register_or_validate_data_source

SOURCE_ID = "SRC-PILOT-BOUNDARY-01"
SOURCE_NAME = "GridNexus Pilot Zone Fixture (WGS84)"
DATA_STATUS = "synthetic_pilot_boundary"
SOURCE_METADATA: dict[str, Any] = {
    "source_id": SOURCE_ID,
    "source_name": SOURCE_NAME,
    "official_url": None,
    "access_classification": "UNVERIFIED",
    "licence_or_access_basis": (
        "Internally maintained synthetic fixture; no external source or licence is claimed."
    ),
    "geographic_coverage": (
        "Illustrative Pune District, Maharashtra, India (10 pilot analysis zones)"
    ),
    "update_frequency": "Only when the internally maintained fixture is explicitly revised",
    "retrieval_date": None,
    "data_used_for": (
        "Synthetic Pune pilot analysis-zone boundaries for illustrative-demo planning only"
    ),
    "limitations": (
        "Synthetic, unverified, and non-authoritative; not an official administrative boundary "
        "dataset and not valid for real_data mode."
    ),
}
REPOSITORY_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_GEOJSON_PATH = REPOSITORY_ROOT / DEFAULT_PILOT_ZONES_GEOJSON.relative_to(REPOSITORY_ROOT)


class PilotBoundaryProvisioningError(RuntimeError):
    """The fixture or existing canonical zone records are unsafe to provision."""


def _load_and_validate_fixture(geojson_path: str | Path) -> dict[str, Mapping[str, Any]]:
    try:
        payload = json.loads(Path(geojson_path).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise PilotBoundaryProvisioningError(
            "Pilot boundary fixture is unavailable or invalid."
        ) from exc
    if not isinstance(payload, dict) or payload.get("type") != "FeatureCollection":
        raise PilotBoundaryProvisioningError("Pilot boundary fixture must be a FeatureCollection.")
    features = payload.get("features")
    if not isinstance(features, list) or len(features) != len(CANONICAL_ZONE_IDS):
        raise PilotBoundaryProvisioningError(
            "Pilot boundary fixture must contain exactly ten zones."
        )

    by_code: dict[str, Mapping[str, Any]] = {}
    for feature in features:
        if not isinstance(feature, Mapping):
            raise PilotBoundaryProvisioningError("Every pilot boundary feature must be an object.")
        properties = feature.get("properties")
        geometry = feature.get("geometry")
        if not isinstance(properties, Mapping) or not isinstance(geometry, Mapping):
            raise PilotBoundaryProvisioningError(
                "Pilot boundary feature metadata or geometry is missing."
            )
        code = properties.get("zone_id") or properties.get("zone_code") or feature.get("id")
        if code not in CANONICAL_ZONE_IDS or code in by_code:
            raise PilotBoundaryProvisioningError(
                "Pilot boundary fixture has invalid or duplicate zone IDs."
            )
        if (
            not isinstance(properties.get("zone_name"), str)
            or not properties["zone_name"].strip()
            or properties.get("zone_type") != "pilot_analysis_zone"
            or properties.get("data_status") != DATA_STATUS
            or properties.get("is_synthetic") is not True
            or properties.get("source_name") != SOURCE_NAME
            or properties.get("source_id") not in (None, SOURCE_ID)
            or geometry.get("type") not in {"Polygon", "MultiPolygon"}
            or not geometry.get("coordinates")
        ):
            raise PilotBoundaryProvisioningError(
                f"Pilot boundary fixture provenance or metadata is invalid for {code}."
            )
        by_code[code] = feature

    if set(by_code) != set(CANONICAL_ZONE_IDS):
        raise PilotBoundaryProvisioningError(
            "Pilot boundary fixture does not cover all canonical zones."
        )
    return by_code


def register_pilot_boundary_source(database_engine: Engine) -> None:
    """Register the internal synthetic fixture or reject conflicting source metadata."""
    register_or_validate_data_source(database_engine, SOURCE_METADATA)


def _validate_existing_zones(
    database_engine: Engine,
    features: Mapping[str, Mapping[str, Any]],
) -> int:
    existing_count = 0
    geometry_query = text(
        """
        SELECT zone_code, source_id, zone_name, zone_type, source_name,
               is_synthetic, properties,
               ST_Equals(
                   geom,
                   ST_SetSRID(ST_GeomFromGeoJSON(:geometry), 4326)
               ) AS geometry_matches
        FROM zones
        WHERE zone_code = :zone_code
        """
    )
    with database_engine.connect() as connection:
        for code, feature in features.items():
            properties = feature["properties"]
            row = connection.execute(
                geometry_query,
                {
                    "zone_code": code,
                    "geometry": json.dumps(feature["geometry"]),
                },
            ).mappings().one_or_none()
            if row is None:
                continue
            existing_count += 1
            stored_properties = row["properties"]
            if not isinstance(stored_properties, Mapping):
                raise PilotBoundaryProvisioningError(
                    f"Existing zone {code} has malformed provenance properties."
                )
            if row["source_id"] not in (None, SOURCE_ID):
                raise PilotBoundaryProvisioningError(
                    f"Existing zone {code} belongs to a different registered source."
                )
            if (
                row["zone_name"] != properties["zone_name"]
                or row["zone_type"] != properties["zone_type"]
                or row["source_name"] != SOURCE_NAME
                or row["is_synthetic"] is not True
                or stored_properties.get("data_status") != DATA_STATUS
                or stored_properties.get("is_synthetic") is not True
                or stored_properties.get("source_name") != SOURCE_NAME
                or stored_properties.get("source_id") not in (None, SOURCE_ID)
                or row["geometry_matches"] is not True
            ):
                raise PilotBoundaryProvisioningError(
                    f"Existing zone {code} conflicts with the synthetic pilot fixture; "
                    "no zone was loaded."
                )
    return existing_count


def _verify_provisioned_zones(
    database_engine: Engine,
    features: Mapping[str, Mapping[str, Any]],
) -> None:
    statement = select(
        Zone.zone_code,
        Zone.source_id,
        Zone.zone_name,
        Zone.zone_type,
        Zone.source_name,
        Zone.is_synthetic,
        Zone.properties,
    ).where(Zone.zone_code.in_(CANONICAL_ZONE_IDS))
    with database_engine.connect() as connection:
        rows = connection.execute(statement).mappings().all()
    if len(rows) != len(CANONICAL_ZONE_IDS) or {row["zone_code"] for row in rows} != set(
        CANONICAL_ZONE_IDS
    ):
        raise PilotBoundaryProvisioningError(
            "PostGIS does not contain exactly the ten pilot zones."
        )
    for row in rows:
        properties = row["properties"]
        fixture_properties = features[row["zone_code"]]["properties"]
        if (
            row["source_id"] != SOURCE_ID
            or row["source_name"] != SOURCE_NAME
            or row["zone_name"] != fixture_properties["zone_name"]
            or row["zone_type"] != fixture_properties["zone_type"]
            or row["is_synthetic"] is not True
            or not isinstance(properties, Mapping)
            or properties.get("source_name") != SOURCE_NAME
            or properties.get("data_status") != DATA_STATUS
            or properties.get("is_synthetic") is not True
            or properties.get("source_id") not in (None, SOURCE_ID)
        ):
            raise PilotBoundaryProvisioningError(
                f"PostGIS provenance verification failed for zone {row['zone_code']}."
            )


def provision_pune_pilot_zones(
    database_engine: Engine,
    geojson_path: str | Path = DEFAULT_GEOJSON_PATH,
) -> dict[str, int | str]:
    """Provision all ten fixture zones without replacing existing geometries."""
    features = _load_and_validate_fixture(geojson_path)
    existing_count = _validate_existing_zones(database_engine, features)
    register_pilot_boundary_source(database_engine)
    loaded = load_zones_to_postgis(
        database_engine,
        geojson_path,
        default_source_name=SOURCE_NAME,
        source_id=SOURCE_ID,
        is_synthetic=True,
        preserve_existing_geometry=True,
        merge_existing_properties=True,
        protect_existing_source_id=True,
        skip_unchanged=True,
    )
    _verify_provisioned_zones(database_engine, features)
    return {
        "source_id": SOURCE_ID,
        "zone_count": len(features),
        "existing_zone_count": existing_count,
        "loaded_count": loaded["loaded_count"],
    }


def main() -> None:
    try:
        print(json.dumps(provision_pune_pilot_zones(engine), indent=2))
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
