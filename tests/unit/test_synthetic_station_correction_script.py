import pytest

from scripts.correct_synthetic_station_provenance import (
    DATA_STATUS,
    CorrectionSafetyError,
    correct_station_provenance,
)


def test_correction_script_requires_two_explicit_write_authorizations() -> None:
    with pytest.raises(CorrectionSafetyError, match="both --apply"):
        correct_station_provenance(None, apply=True)  # type: ignore[arg-type]

    with pytest.raises(CorrectionSafetyError, match="requires --apply"):
        correct_station_provenance(None, authorize_write=True)  # type: ignore[arg-type]


def test_correction_script_targets_the_known_sample_label_and_database() -> None:
    from scripts.correct_synthetic_station_provenance import (
        TARGET_DATABASE,
        TARGET_SOURCE_RECORD_ID,
        TARGET_STATION_ID,
    )

    assert TARGET_DATABASE == "evbharat"
    assert TARGET_STATION_ID == 8
    assert TARGET_SOURCE_RECORD_ID == "OSM-NODE-1002"
    assert DATA_STATUS == "unverified_sample_seed"
