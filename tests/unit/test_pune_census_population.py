from __future__ import annotations

import pytest

from scripts.acquire_pune_census_population import match_provisional_zones, population_rows


def _row(residence: str, population: str, households: str = "10") -> dict[str, str]:
    return {
        "A": "27",
        "B": "521",
        "C": "00001",
        "G": "SUB-DISTRICT",
        "H": "Example Subdistrict",
        "I": residence,
        "J": households,
        "K": population,
    }


def test_pca_rows_preserve_reference_year_and_residential_breakdown() -> None:
    rows = population_rows(
        [_row("Total", "1000"), _row("Rural", "700"), _row("Urban", "300")]
    )

    assert rows == [
        {
            "census_subdistrict_code_2011": "00001",
            "census_subdistrict_name_2011": "Example Subdistrict",
            "population_reference_year": 2011,
            "population_total_persons": 1000,
            "population_rural_persons": 700,
            "population_urban_persons": 300,
            "households_total": 10,
        }
    ]


def test_pca_rows_reject_incomplete_values_instead_of_filling_them() -> None:
    with pytest.raises(ValueError, match="Incomplete Census rows"):
        population_rows([_row("Total", "1000")])


def test_population_matches_zone_by_name_without_claiming_geometry_equivalence() -> None:
    population = population_rows(
        [_row("Total", "1000"), _row("Rural", "700"), _row("Urban", "300")]
    )
    boundaries = {
        "features": [
            {
                "properties": {
                    "boundary_type": "subdistrict",
                    "name": "Example Subdistrict",
                    "source_record_id": "OSM-RELATION-SYNTHETIC",
                }
            }
        ]
    }

    matches = match_provisional_zones(population, boundaries)

    assert len(matches) == 1
    assert matches[0]["census_subdistrict_code_2011"] == "00001"
    assert matches[0]["planning_zone_source_record_id"] == "OSM-RELATION-SYNTHETIC"
    assert "geometry/version equivalence not verified" in matches[0][
        "geographic_compatibility"
    ]
