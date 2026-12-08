from __future__ import annotations

from datetime import date, datetime
from typing import Any
from uuid import UUID, uuid4

from app.database.base import Base
from geoalchemy2 import Geometry
from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PostgreSQLUUID
from sqlalchemy.orm import Mapped, mapped_column, relationship


class DataSource(Base):
    """Registered data providers and their access/provenance metadata."""

    __tablename__ = "data_sources"

    __table_args__ = (
        CheckConstraint(
            "access_classification IN "
            "('OPEN', 'CONDITIONAL', 'RESTRICTED', 'UNVERIFIED')",
            name="ck_data_sources_access_classification",
        ),
        Index("ix_data_sources_access_classification", "access_classification"),
    )

    source_id: Mapped[str] = mapped_column(String(32), primary_key=True)
    source_name: Mapped[str] = mapped_column(String(255), nullable=False)
    official_url: Mapped[str | None] = mapped_column(Text)
    access_classification: Mapped[str] = mapped_column(String(20), nullable=False)
    licence_or_access_basis: Mapped[str | None] = mapped_column(Text)
    geographic_coverage: Mapped[str | None] = mapped_column(String(255))
    update_frequency: Mapped[str | None] = mapped_column(String(255))
    retrieval_date: Mapped[date | None] = mapped_column(Date)
    data_used_for: Mapped[str | None] = mapped_column(Text)
    limitations: Mapped[str | None] = mapped_column(Text)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    stations: Mapped[list[Station]] = relationship(back_populates="data_source")
    zones: Mapped[list[Zone]] = relationship(back_populates="data_source")


class Station(Base):
    """An individual charging-station record reported by a data source."""

    __tablename__ = "stations"

    __table_args__ = (
        UniqueConstraint(
            "source_name",
            "source_record_id",
            name="uq_stations_source_record",
        ),
        CheckConstraint(
            "qa_status IN ('passed', 'needs_review', 'rejected')",
            name="ck_stations_qa_status",
        ),
        CheckConstraint(
            "access_classification IS NULL OR access_classification IN "
            "('OPEN', 'CONDITIONAL', 'RESTRICTED', 'UNVERIFIED')",
            name="ck_stations_access_classification",
        ),
        CheckConstraint(
            "total_power_kw IS NULL OR total_power_kw > 0",
            name="ck_stations_positive_power",
        ),
        Index("ix_stations_source_id", "source_id"),
        Index("ix_stations_qa_status", "qa_status"),
        Index("ix_stations_reported_status", "reported_status"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)

    source_id: Mapped[str | None] = mapped_column(
        ForeignKey("data_sources.source_id", ondelete="SET NULL"),
        nullable=True,
    )
    source_name: Mapped[str] = mapped_column(String(255), nullable=False)
    source_record_id: Mapped[str] = mapped_column(String(255), nullable=False)
    source_url: Mapped[str | None] = mapped_column(Text)
    access_classification: Mapped[str | None] = mapped_column(String(20))
    fetched_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    effective_date: Mapped[date | None] = mapped_column(Date)

    station_name: Mapped[str] = mapped_column(String(255), nullable=False)
    operator: Mapped[str | None] = mapped_column(String(255))
    connectors: Mapped[list[Any]] = mapped_column(
        JSONB, nullable=False, server_default=text("'[]'::jsonb")
    )
    total_power_kw: Mapped[float | None] = mapped_column(Numeric(10, 2))
    reported_status: Mapped[str] = mapped_column(
        String(32), nullable=False, server_default=text("'unknown'")
    )

    qa_status: Mapped[str] = mapped_column(
        String(20), nullable=False, server_default=text("'needs_review'")
    )
    qa_flags: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, server_default=text("'[]'::jsonb")
    )
    raw_payload: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    is_synthetic: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=text("false")
    )

    geom: Mapped[Any] = mapped_column(
        Geometry(geometry_type="POINT", srid=4326, spatial_index=True),
        nullable=False,
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    data_source: Mapped[DataSource | None] = relationship(back_populates="stations")


class Zone(Base):
    """A pilot analysis zone with a WGS84 polygon or multipolygon boundary."""

    __tablename__ = "zones"

    __table_args__ = (
    CheckConstraint(
        "ST_GeometryType(geom) IN ('ST_Polygon', 'ST_MultiPolygon')",
        name="ck_zones_polygon_geometry",
    ),
    Index("ix_zones_source_id", "source_id"),
    Index("ix_zones_zone_type", "zone_type"),
    )

    zone_code: Mapped[str] = mapped_column(String(64), primary_key=True)
    zone_name: Mapped[str] = mapped_column(String(255), nullable=False)
    zone_type: Mapped[str] = mapped_column(String(64), nullable=False)

    source_id: Mapped[str | None] = mapped_column(
        ForeignKey("data_sources.source_id", ondelete="SET NULL"),
        nullable=True,
    )
    source_name: Mapped[str] = mapped_column(String(255), nullable=False)
    is_synthetic: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=text("false")
    )
    properties: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )

    geom: Mapped[Any] = mapped_column(
        Geometry(geometry_type="GEOMETRY", srid=4326, spatial_index=True),
        nullable=False,
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    data_source: Mapped[DataSource | None] = relationship(back_populates="zones")


class AnalyticsRun(Base):
    """Immutable validated analytics result snapshot and its provenance."""

    __tablename__ = "analytics_runs"

    __table_args__ = (
        CheckConstraint(
            "calculation_status IN ('complete', 'incomplete', 'unavailable')",
            name="ck_analytics_runs_calculation_status",
        ),
    )

    run_id: Mapped[UUID] = mapped_column(
        PostgreSQLUUID(as_uuid=True), primary_key=True, default=uuid4
    )
    request_snapshot: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    scenario_snapshot: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    model_version: Mapped[str] = mapped_column(String(255), nullable=False)
    calculation_status: Mapped[str] = mapped_column(String(20), nullable=False)
    provenance_snapshot: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    completed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    zone_metrics: Mapped[list[AnalyticsRunZoneMetric]] = relationship(
        back_populates="run",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="AnalyticsRunZoneMetric.zone_code",
    )


class AnalyticsRunZoneMetric(Base):
    """One immutable validated metric result for a canonical zone in a run."""

    __tablename__ = "analytics_run_zone_metrics"

    run_id: Mapped[UUID] = mapped_column(
        PostgreSQLUUID(as_uuid=True),
        ForeignKey("analytics_runs.run_id", ondelete="CASCADE"),
        primary_key=True,
    )
    zone_code: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("zones.zone_code", ondelete="RESTRICT"),
        primary_key=True,
    )
    metrics: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    run: Mapped[AnalyticsRun] = relationship(back_populates="zone_metrics")
