import json
from pathlib import Path

from services.etl.cleaning.station_normalizer import normalize_station_records
from services.etl.ingestion.station_importer import (
    ingest_stations_csv,
    ingest_stations_geojson,
)
from services.etl.validation.coordinate_validator import validate_station_records


def test_csv_and_geojson_ingestion_with_pipeline(tmp_path: Path) -> None:
    csv_file = tmp_path / "pune_sample.csv"
    csv_file.write_text(
        "source_record_id,station_name,operator_name,latitude,longitude,status,connectors,total_power_kw\n"
        "CSV-001,Wakad Fast Hub,tata power,18.5987,73.7688,active,\"ccs-2, Type-2\",60\n",
        encoding="utf-8",
    )

    geojson_file = tmp_path / "pune_sample.geojson"
    geojson_file.write_text(
        json.dumps(
            {
                "type": "FeatureCollection",
                "features": [
                    {
                        "type": "Feature",
                        "id": "GEO-001",
                        "properties": {
                            "station_name": "Viman Nagar Plaza Charger",
                            "operator_name": "ChargeZone",
                            "status": "",
                            "connectors": [
                                {"connector_type": "CCS2", "power_kw": 50, "connector_count": 2}
                            ],
                        },
                        "geometry": {"type": "Point", "coordinates": [73.9143, 18.5679]},
                    }
                ],
            }
        ),
        encoding="utf-8",
    )

    raw_records = ingest_stations_csv(
        csv_file,
        source_name="Pune CSV Sample",
        source_url="https://example.org/pune.csv",
        fetched_at="2026-11-28T14:30:00+00:00",
        effective_date="2026-11-28",
    ) + ingest_stations_geojson(
        geojson_file,
        source_name="Pune GeoJSON Sample",
        source_url="https://example.org/pune.geojson",
        fetched_at="2026-11-28T14:30:00+00:00",
        effective_date="2026-11-28",
    )

    assert len(raw_records) == 2
    assert raw_records[0]["raw_payload"]["operator_name"] == "tata power"
    assert raw_records[1]["latitude"] == 18.5679
    assert raw_records[1]["longitude"] == 73.9143

    normalized = normalize_station_records(raw_records)
    validated = validate_station_records(normalized)
    assert all(rec["coord_status"] == "valid_pune" for rec in validated)


def test_pune_pilot_zones_geojson_contract() -> None:
    zones_path = Path("data/sample/pune_pilot_zones.geojson")
    payload = json.loads(zones_path.read_text(encoding="utf-8"))

    assert payload["type"] == "FeatureCollection"
    features = payload["features"]
    assert len(features) == 10

    required_props = {
        "zone_id",
        "zone_name",
        "zone_type",
        "data_status",
        "source_name",
        "reference_date",
    }
    zone_ids = set()
    for feat in features:
        props = feat["properties"]
        assert required_props.issubset(props.keys())
        assert props["zone_type"] == "pilot_analysis_zone"
        zone_ids.add(props["zone_id"])

        geom = feat["geometry"]
        assert geom["type"] in {"Polygon", "MultiPolygon"}
        ring = geom["coordinates"][0]
        assert ring[0] == ring[-1]
        for lon, lat in ring:
            assert 73.30 <= lon <= 75.15
            assert 17.85 <= lat <= 19.45

    assert len(zone_ids) == 10
