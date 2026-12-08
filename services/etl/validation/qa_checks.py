from __future__ import annotations

from typing import Any

from services.etl.cleaning.station_normalizer import normalize_station_record
from services.etl.deduplication.duplicate_finder import find_duplicate_candidates
from services.etl.validation.coordinate_validator import validate_coordinates

REQUIRED_PROVENANCE_FIELDS = ("source_name", "source_record_id")
ALLOWED_ACCESS_CLASSES = {"OPEN", "CONDITIONAL", "RESTRICTED", "UNVERIFIED"}


def _infer_is_synthetic(record: dict[str, Any]) -> bool:
    if isinstance(record.get("is_synthetic"), bool):
        return record["is_synthetic"]
    source_name = str(record.get("source_name") or "").lower()
    source_id = str(record.get("source_record_id") or "").lower()
    data_status = str(record.get("data_status") or "").lower()
    provenance_fields = (source_name, source_id)
    if data_status != "unverified_sample_seed":
        provenance_fields += (data_status,)
    return any(
        token in field
        for token in ("synthetic", "sample", "mock", "demo", "test")
        for field in provenance_fields
    )


def evaluate_station_qa(record: dict[str, Any]) -> dict[str, Any]:
    """Normalize, validate coordinates, and attach provenance/data-quality flags."""
    adapted = dict(record)
    if "operator" not in adapted and "operator_name" in adapted:
        adapted["operator"] = adapted.get("operator_name")
    if "reported_status" not in adapted and "status" in adapted:
        adapted["reported_status"] = adapted.get("status")
    if "access_classification" not in adapted and "access_type" in adapted:
        adapted["access_classification"] = adapted.get("access_type")
    if "station_accessibility" not in adapted:
        raw_payload = adapted.get("raw_payload")
        if isinstance(raw_payload, dict) and raw_payload.get("type") == "Feature":
            properties = raw_payload.get("properties") or {}
            raw_tags = properties.get("raw_tags") or {}
            adapted["station_accessibility"] = (
                properties.get("station_accessibility")
                or properties.get("access_raw")
                or raw_tags.get("access")
            )
    if "data_status" not in adapted:
        raw_payload = adapted.get("raw_payload")
        if isinstance(raw_payload, dict):
            properties = raw_payload.get("properties") or {}
            adapted["data_status"] = properties.get("data_status") or raw_payload.get(
                "data_status"
            )
    adapted["station_accessibility"] = (
        adapted.get("station_accessibility") or "unknown"
    )

    raw_connectors = adapted.get("connectors")
    if isinstance(raw_connectors, list):
        adapted["connectors"] = [
            item.get("connector_type") if isinstance(item, dict) else item
            for item in raw_connectors
        ]

    normalized = normalize_station_record(adapted)
    validated = validate_coordinates(normalized)

    qa_flags: list[str] = list(validated.get("coord_flags") or [])

    if not validated.get("station_name"):
        qa_flags.append("missing_station_name")

    for field in REQUIRED_PROVENANCE_FIELDS:
        if not validated.get(field):
            qa_flags.append(f"missing_{field}")

    access_cls = (validated.get("access_classification") or "").upper()
    if access_cls and access_cls not in ALLOWED_ACCESS_CLASSES:
        qa_flags.append("unrecognized_access_classification")

    if not validated.get("connectors"):
        qa_flags.append("missing_connectors")

    if validated.get("reported_status") in (None, "", "unknown"):
        qa_flags.append("unknown_reported_status")

    total_power_kw = record.get("total_power_kw")
    if total_power_kw is not None:
        try:
            power_val = float(total_power_kw)
            if power_val <= 0:
                qa_flags.append("non_positive_total_power_kw")
        except (TypeError, ValueError):
            qa_flags.append("invalid_total_power_kw")
            power_val = None
    else:
        power_val = None

    is_synthetic = _infer_is_synthetic(record)
    coord_status = validated.get("coord_status", "invalid")

    has_blocking_issue = (
        coord_status == "invalid"
        or "missing_station_name" in qa_flags
        or "missing_source_name" in qa_flags
        or "missing_source_record_id" in qa_flags
    )

    if has_blocking_issue:
        qa_status = "rejected"
    elif coord_status == "valid_pune" and not any(
        f in qa_flags
        for f in (
            "swapped_lat_lon_suspected",
            "outside_pune_district_bbox",
            "non_positive_total_power_kw",
            "invalid_total_power_kw",
        )
    ):
        qa_status = "passed"
    else:
        qa_status = "needs_review"

    return {
        **validated,
        "total_power_kw": power_val,
        "effective_date": record.get("effective_date"),
        "station_accessibility": validated.get("station_accessibility") or "unknown",
        "data_status": validated.get("data_status"),
        "raw_payload": record.get("raw_payload"),
        "is_synthetic": is_synthetic,
        "qa_status": qa_status,
        "qa_flags": sorted(set(qa_flags)),
    }


def run_station_qa_pipeline(
    records: list[dict[str, Any]],
    *,
    max_duplicate_distance_m: float = 50.0,
) -> dict[str, Any]:
    """Run full QA evaluation and duplicate detection across a batch of station records."""
    evaluated = [evaluate_station_qa(rec) for rec in records]
    duplicate_candidates = find_duplicate_candidates(
        evaluated,
        max_distance_m=max_duplicate_distance_m,
    )

    summary = {
        "total_records": len(evaluated),
        "passed_count": sum(1 for r in evaluated if r["qa_status"] == "passed"),
        "needs_review_count": sum(1 for r in evaluated if r["qa_status"] == "needs_review"),
        "rejected_count": sum(1 for r in evaluated if r["qa_status"] == "rejected"),
        "synthetic_count": sum(1 for r in evaluated if r["is_synthetic"]),
        "duplicate_candidate_count": len(duplicate_candidates),
    }

    return {
        "records": evaluated,
        "duplicate_candidates": duplicate_candidates,
        "summary": summary,
    }
