import json
from pathlib import Path

from services.etl.cleaning.station_normalizer import normalize_station_records
from services.etl.ingestion.station_importer import (
    ingest_stations_csv,
    ingest_stations_geojson,
)
from services.etl.validation.coordinate_validator import validate_station_records
from services.etl.validation.qa_checks import run_station_qa_pipeline

ROOT = Path(__file__).resolve().parents[3]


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


def test_pune_osm_geojson_preserves_osm_ids_access_and_provenance() -> None:
    path = ROOT / "data" / "processed" / "pune_osm_stations_raw.geojson"
    payload = json.loads(path.read_text(encoding="utf-8"))
    expected_ids = {
        feature["properties"]["station_code"] for feature in payload["features"]
    }
    raw_records = ingest_stations_geojson(
        path,
        source_id="SRC-OSM-01",
        source_name="OpenStreetMap Overpass",
        source_url="https://www.openstreetmap.org",
        effective_date="2026-03-15",
    )

    assert len(raw_records) == 38
    assert len({record["source_record_id"] for record in raw_records}) == 38
    assert {record["source_record_id"] for record in raw_records} == expected_ids
    assert all(record["source_id"] == "SRC-OSM-01" for record in raw_records)
    assert all(record["source_name"] == "OpenStreetMap Overpass" for record in raw_records)
    assert all(record["is_synthetic"] is False for record in raw_records)

    access_counts = {
        access: sum(record["access_type"] == access for record in raw_records)
        for access in ("OPEN", "CONDITIONAL", "RESTRICTED", "UNVERIFIED")
    }
    assert access_counts == {
        "OPEN": 16,
        "CONDITIONAL": 4,
        "RESTRICTED": 1,
        "UNVERIFIED": 17,
    }

    qa_result = run_station_qa_pipeline(raw_records)
    assert len(qa_result["records"]) == 38
    assert all(
        record["source_record_id"] in expected_ids for record in qa_result["records"]
    )
