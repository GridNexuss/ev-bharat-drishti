from scripts import acquire_bee_pune_charging_stations as bee_acquisition
from scripts.acquire_bee_pune_charging_stations import normalize_pune_lines


def test_normalize_preserves_pune_bee_fields_and_nulls() -> None:
    text = "\n".join(
        [
            "ExampleChargeCo Private Maharashtra Pune Pune Synthetic Garage A "
            "18.500001 73.800001 LEV DC Charge Point (IS-17017-2-7) 3.3 3.3 1",
            "Sample Utility Govt. Maharashtra Pune Synthetic Depot B "
            "18.600002 73.900002 Bharat DC-001 15 15 1",
            "Maharashtra SampleCity SampleCity External Demo "
            "19.076123 72.877654 CCS-II 50 50 2",
        ]
    )

    result = normalize_pune_lines(text, "2026-12-21T23:02:09Z")

    assert len(result["records"]) == 2
    first = result["records"][0]
    assert first["operator"] == "ExampleChargeCo"
    assert first["station_name"] is None
    assert first["location"] == "Synthetic Garage A"
    assert first["latitude"] == 18.500001
    assert first["longitude"] == 73.800001
    assert first["charger_rating_kw"] == 3.3
    assert first["connector_rating_kw"] == 3.3
    assert first["connector_count"] == 1
    assert first["operational_status"] is None


def test_normalize_reports_missing_values_without_inference() -> None:
    text = (
        "Unknown Private Maharashtra Pune Pune Location without charger data "
        "18.500000 73.850000"
    )

    result = normalize_pune_lines(text, "2026-12-21T23:02:09Z")

    assert len(result["records"]) == 1
    record = result["records"][0]
    assert record["charger_type"] is None
    assert record["charger_rating_kw"] is None
    assert record["connector_rating_kw"] is None
    assert record["connector_count"] is None


def test_cli_accepts_fixed_extraction_timestamp(
    tmp_path,
    monkeypatch,
) -> None:
    source_text = tmp_path / "source.txt"
    source_text.write_text(
        "Maharashtra Pune Pune Location 18.500000 73.850000 CCS-II 50 50 1\n",
        encoding="utf-8",
    )
    captured = {}

    def capture_snapshot(pdf_path, text_path, normalized, extracted_at):
        captured["pdf_path"] = pdf_path
        captured["text_path"] = text_path
        captured["normalized"] = normalized
        captured["extracted_at"] = extracted_at
        return tmp_path

    monkeypatch.setattr(bee_acquisition, "write_snapshot", capture_snapshot)
    monkeypatch.setattr(bee_acquisition, "RAW_ROOT", tmp_path)

    assert bee_acquisition.main(
        [
            "--pdf",
            str(tmp_path / "source.pdf"),
            "--text",
            str(source_text),
            "--extracted-at",
            "2026-12-21T17:35:59Z",
        ]
    ) == 0
    assert captured["extracted_at"] == "2026-12-21T17:35:59Z"
