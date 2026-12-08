from __future__ import annotations

import json
from datetime import date
from pathlib import Path
from typing import Any

from app.database.models import DataSource
from app.database.session import engine
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.engine import Engine

from services.etl.ingestion.station_importer import ingest_stations_geojson
from services.etl.loading.postgis_loader import load_stations_to_postgis
from services.etl.validation.qa_checks import run_station_qa_pipeline

SOURCE_ID = "SRC-OSM-01"
SOURCE_METADATA = {
    "source_id": SOURCE_ID,
    "source_name": "OpenStreetMap (Overpass / Geofabrik)",
    "official_url": "https://www.openstreetmap.org",
    "access_classification": "OPEN",
    "licence_or_access_basis": "ODbL (attribution and share-alike required)",
    "geographic_coverage": (
        "Pune city administrative-boundary extract "
        "(urban-core subset; not full Pune District)"
    ),
    "update_frequency": "Continuous community updates",
    "retrieval_date": date(2026, 11, 27),
    "data_used_for": "Pune city OpenStreetMap charging-station extract",
    "limitations": (
        "Urban-core subset, not full Pune District; community records may have "
        "missing tags or duplicates. "
        "Operational status is not independently verified."
    ),
}


def register_osm_source(database_engine: Engine) -> None:
    statement = insert(DataSource).values(**SOURCE_METADATA)
    statement = statement.on_conflict_do_update(
        index_elements=[DataSource.source_id],
        set_={
            key: value
            for key, value in SOURCE_METADATA.items()
            if key != "source_id"
        },
    )
    with database_engine.begin() as connection:
        connection.execute(statement)


def ingest_pune_osm_stations(
    database_engine: Engine,
    geojson_path: str | Path,
) -> dict[str, Any]:
    register_osm_source(database_engine)
    raw_records = ingest_stations_geojson(
        geojson_path,
        source_id=SOURCE_ID,
        source_name="OpenStreetMap Overpass",
        source_url="https://www.openstreetmap.org",
        fetched_at=None,
    )
    qa_result = run_station_qa_pipeline(raw_records)
    load_result = load_stations_to_postgis(
        database_engine,
        qa_result["records"],
        include_needs_review=True,
        source_id=SOURCE_ID,
    )
    return {
        "qa_summary": qa_result["summary"],
        "load_summary": load_result,
    }


def main() -> None:
    data_path = (
        Path(__file__).resolve().parents[1]
        / "data"
        / "processed"
        / "pune_osm_stations_raw.geojson"
    )
    try:
        result = ingest_pune_osm_stations(engine, data_path)
        print(json.dumps(result, indent=2))
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
