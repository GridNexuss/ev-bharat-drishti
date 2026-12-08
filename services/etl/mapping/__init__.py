"""Canonical zone mapping, spatial aggregation, and supply input adapter."""

from services.etl.mapping.zone_adapter import (
    CANONICAL_ZONE_IDS,
    LEGACY_ZONE_ID_MAP,
    adapt_zone_record,
    assign_station_zone_from_geojson,
    assign_station_zones_postgis,
    assign_zones_to_stations,
    build_supply_station_contract,
    group_stations_by_zone,
    is_eligible_public_supply_station,
    load_canonical_zone_polygons,
    prepare_zone_supply_inputs,
    resolve_canonical_zone_id,
)

__all__ = [
    "CANONICAL_ZONE_IDS",
    "LEGACY_ZONE_ID_MAP",
    "adapt_zone_record",
    "assign_station_zone_from_geojson",
    "assign_station_zones_postgis",
    "assign_zones_to_stations",
    "build_supply_station_contract",
    "group_stations_by_zone",
    "is_eligible_public_supply_station",
    "load_canonical_zone_polygons",
    "prepare_zone_supply_inputs",
    "resolve_canonical_zone_id",
]
