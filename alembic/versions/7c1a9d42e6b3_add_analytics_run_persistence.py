"""add analytics run snapshot persistence

Revision ID: 7c1a9d42e6b3
Revises: 1a1f8a5fd382
Create Date: 2026-12-08

"""

from typing import Sequence, Union

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "7c1a9d42e6b3"
down_revision: Union[str, Sequence[str], None] = "1a1f8a5fd382"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "analytics_runs",
        sa.Column("run_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("request_snapshot", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("scenario_snapshot", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("model_version", sa.String(length=255), nullable=False),
        sa.Column("calculation_status", sa.String(length=20), nullable=False),
        sa.Column("provenance_snapshot", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "completed_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "calculation_status IN ('complete', 'incomplete', 'unavailable')",
            name="ck_analytics_runs_calculation_status",
        ),
        sa.PrimaryKeyConstraint("run_id"),
    )
    op.create_table(
        "analytics_run_zone_metrics",
        sa.Column("run_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("zone_code", sa.String(length=64), nullable=False),
        sa.Column("metrics", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["run_id"], ["analytics_runs.run_id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["zone_code"], ["zones.zone_code"], ondelete="RESTRICT"
        ),
        sa.PrimaryKeyConstraint("run_id", "zone_code"),
    )


def downgrade() -> None:
    op.drop_table("analytics_run_zone_metrics")
    op.drop_table("analytics_runs")
