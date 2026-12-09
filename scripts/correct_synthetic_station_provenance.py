"""Safely label the known synthetic sample station's missing provenance."""

from __future__ import annotations

import argparse
from typing import Any

from sqlalchemy import Engine, text

TARGET_DATABASE = "evbharat"
TARGET_STATION_ID = 8
TARGET_SOURCE_NAME = "OpenStreetMap"
TARGET_SOURCE_RECORD_ID = "OSM-NODE-1002"
TARGET_STATION_NAME = "Statiq Fast Charger - Viman Nagar Phoenix"
DATA_STATUS = "unverified_sample_seed"


class CorrectionSafetyError(RuntimeError):
    """The selected database row did not satisfy the correction safety guards."""


def correct_station_provenance(
    engine: Engine,
    *,
    expected_database: str = TARGET_DATABASE,
    station_id: int = TARGET_STATION_ID,
    source_name: str = TARGET_SOURCE_NAME,
    source_record_id: str = TARGET_SOURCE_RECORD_ID,
    station_name: str = TARGET_STATION_NAME,
    apply: bool = False,
    authorize_write: bool = False,
) -> dict[str, Any]:
    """Dry-run by default; when authorized, update only raw_payload.data_status."""
    if apply and not authorize_write:
        raise CorrectionSafetyError(
            "Applying requires both --apply and --authorize-write."
        )
    if authorize_write and not apply:
        raise CorrectionSafetyError("--authorize-write requires --apply.")

    with engine.connect() as connection:
        transaction = connection.begin()
        try:
            if not apply:
                connection.execute(text("SET TRANSACTION READ ONLY"))
            database_name = connection.execute(
                text("SELECT current_database()")
            ).scalar_one()
            if database_name != expected_database:
                raise CorrectionSafetyError(
                    "Connected database does not match the expected correction target."
                )

            lock_clause = " FOR UPDATE" if apply else ""
            row = connection.execute(
                text(
                    "SELECT id, source_id, source_name, source_record_id, station_name, "
                    "is_synthetic, raw_payload FROM stations WHERE id = :station_id"
                    + lock_clause
                ),
                {"station_id": station_id},
            ).mappings().one_or_none()
            if row is None:
                raise CorrectionSafetyError("Expected station row was not found.")
            if (
                row["source_id"] is not None
                or row["source_name"] != source_name
                or row["source_record_id"] != source_record_id
                or row["station_name"] != station_name
            ):
                raise CorrectionSafetyError("Station identity does not match the exact target.")
            if row["is_synthetic"] is not True:
                raise CorrectionSafetyError("Target station is not explicitly synthetic.")

            old_payload = row["raw_payload"]
            if not isinstance(old_payload, dict):
                raise CorrectionSafetyError("Target station raw_payload is not a JSON object.")
            properties = old_payload.get("properties")
            nested_status = properties.get("data_status") if isinstance(properties, dict) else None
            existing_status = old_payload.get("data_status") or nested_status
            if existing_status == DATA_STATUS:
                transaction.rollback()
                return {"status": "already_corrected", "affected_rows": 0}
            if existing_status is not None:
                raise CorrectionSafetyError("Target station already has a different data_status.")
            if not apply:
                transaction.rollback()
                return {
                    "status": "dry_run",
                    "database": database_name,
                    "station_id": station_id,
                    "source_record_id": source_record_id,
                    "would_set_data_status": DATA_STATUS,
                    "affected_rows": 0,
                }

            result = connection.execute(
                text(
                    "UPDATE stations SET raw_payload = jsonb_set(" 
                    "raw_payload, '{data_status}', to_jsonb(CAST(:data_status AS text)), true) "
                    "WHERE id = :station_id AND source_id IS NULL "
                    "AND source_name = :source_name AND source_record_id = :source_record_id "
                    "AND station_name = :station_name AND is_synthetic IS TRUE "
                    "AND raw_payload IS NOT NULL "
                    "AND coalesce(raw_payload->>'data_status', "
                    "raw_payload->'properties'->>'data_status') IS NULL "
                    "RETURNING raw_payload"
                ),
                {
                    "data_status": DATA_STATUS,
                    "station_id": station_id,
                    "source_name": source_name,
                    "source_record_id": source_record_id,
                    "station_name": station_name,
                },
            )
            if result.rowcount != 1:
                raise CorrectionSafetyError("Correction did not affect exactly one row.")
            corrected_payload = result.scalar_one()
            expected_payload = {**old_payload, "data_status": DATA_STATUS}
            if corrected_payload != expected_payload:
                raise CorrectionSafetyError(
                    "Updated raw_payload differs beyond the requested status label."
                )
            transaction.commit()
            return {
                "status": "corrected",
                "database": database_name,
                "station_id": station_id,
                "source_record_id": source_record_id,
                "data_status": DATA_STATUS,
                "affected_rows": 1,
            }
        except Exception:
            if transaction.is_active:
                transaction.rollback()
            raise


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--apply",
        action="store_true",
        help="Apply the correction; requires the separate --authorize-write flag.",
    )
    parser.add_argument(
        "--authorize-write",
        action="store_true",
        help="Explicitly authorize a development database write when used with --apply.",
    )
    arguments = parser.parse_args()
    if arguments.apply != arguments.authorize_write:
        parser.error("writes require both --apply and --authorize-write")

    from app.core.config import settings
    from sqlalchemy import create_engine

    engine = create_engine(settings.database_url.get_secret_value(), pool_pre_ping=True)
    try:
        result = correct_station_provenance(
            engine,
            apply=arguments.apply,
            authorize_write=arguments.authorize_write,
        )
        print(result)
        return 0
    except CorrectionSafetyError as exc:
        print(f"Correction stopped safely: {exc}")
        return 2
    except Exception:
        # Database driver exceptions can contain connection URLs; keep them out of output.
        print("Correction failed safely; no uncommitted changes were retained.")
        return 1
    finally:
        engine.dispose()


if __name__ == "__main__":
    raise SystemExit(main())
