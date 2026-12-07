
from __future__ import annotations

from unittest.mock import MagicMock

from services.etl.loading.postgis_loader import PostGISSchemaConfig
from services.etl.validation.zone_assignment import (
    assign_stations_to_zones,
    build_station_zone_assignment_sql,
)


def test_assignment_sql_uses_postgis_coverage() -> None:
    sql = build_station_zone_assignment_sql()

    assert "ST_Covers(z.geom, s.geom)" in sql
    assert "stations AS s" in sql
    assert "zones AS z" in sql
    assert "ambiguous" in sql
    assert "unmatched" in sql
    assert "assigned" in sql


def test_assignment_sql_uses_configured_table_names() -> None:
    config = PostGISSchemaConfig(
        stations_table="ev_stations",
        zones_table="analysis_zones",
    )

    sql = build_station_zone_assignment_sql(config)

    assert "ev_stations AS s" in sql
    assert "analysis_zones AS z" in sql


def test_assignments_classify_all_three_outcomes() -> None:
    
    rows = [
        {
            "station_id": 1,
            "source_record_id": "ST-001",
            "source_name": "Test",
            "access_classification": "OPEN",
            "qa_status": "passed",
            "match_count": 1,
            "matched_zone_codes": ["PNQ-PAZ-01"],
            "assignment_status": "assigned",
            "zone_code": "PNQ-PAZ-01",
            "zone_name": "Test Zone",
            "zone_type": "pilot",
            "zone_source_name": "GridNexus Pilot Zone Fixture",
            "zone_is_synthetic": True,
        },
        {
            "station_id": 2,
            "source_record_id": "ST-002",
            "source_name": "Test",
            "access_classification": "OPEN",
            "qa_status": "passed",
            "match_count": 0,
            "matched_zone_codes": [],
            "assignment_status": "unmatched",
            "zone_code": None,
            "zone_name": None,
            "zone_type": None,
            "zone_source_name": None,
            "zone_is_synthetic": None,
        },
        {
            "station_id": 3,
            "source_record_id": "ST-003",
            "source_name": "Test",
            "access_classification": "OPEN",
            "qa_status": "passed",
            "match_count": 2,
            "matched_zone_codes": [
                "PNQ-PAZ-01",
                "PNQ-PAZ-02",
            ],
            "assignment_status": "ambiguous",
            "zone_code": None,
            "zone_name": None,
            "zone_type": None,
            "zone_source_name": None,
            "zone_is_synthetic": None,
        },
    ]


    engine = MagicMock()
    connection = engine.connect.return_value.__enter__.return_value
    connection.execute.return_value.mappings.return_value.all.return_value = rows

    result = assign_stations_to_zones(engine)

    assert len(result["assigned"]) == 1
    assert len(result["unmatched"]) == 1
    assert len(result["ambiguous"]) == 1

    assert result["assigned"][0]["zone_code"] == "PNQ-PAZ-01"
    assert result["unmatched"][0]["zone_code"] is None
    assert result["ambiguous"][0]["zone_code"] is None

    assert result["assigned"][0]["zone_is_synthetic"] is True

    assert result["ambiguous"][0]["matched_zone_codes"] == [
        "PNQ-PAZ-01",
        "PNQ-PAZ-02",
    ]