from collections.abc import Generator
from typing import Annotated

from app.core.config import settings
from fastapi import Depends
from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import Session, sessionmaker

engine = create_engine(
    settings.database_url.get_secret_value(),
    pool_pre_ping=True,
)

SessionLocal = sessionmaker(
    bind=engine,
    autoflush=False,
    autocommit=False,
    expire_on_commit=False,
)


def get_db() -> Generator[Session, None, None]:
    """Provide a database session and close it after use."""

    db = SessionLocal()

    try:
        yield db
    finally:
        db.close()


def get_database_engine(db: Annotated[Session, Depends(get_db)]) -> Engine:
    """Expose the configured Engine through the existing overridable DB dependency."""

    bind = db.get_bind()
    if not isinstance(bind, Engine):
        raise RuntimeError("The configured database session is not bound to an Engine.")
    return bind
