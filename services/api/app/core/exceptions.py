import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import (
    DBAPIError,
    DisconnectionError,
    InterfaceError,
    OperationalError,
    SQLAlchemyError,
)
from sqlalchemy.exc import (
    TimeoutError as SQLAlchemyTimeoutError,
)

logger = logging.getLogger(__name__)


def _is_database_connectivity_failure(exc: SQLAlchemyError) -> bool:
    if isinstance(exc, (DisconnectionError, SQLAlchemyTimeoutError)):
        return True

    if not isinstance(exc, DBAPIError):
        return False
    if exc.connection_invalidated:
        return True

    original_error = exc.orig
    if isinstance(original_error, (ConnectionError, TimeoutError, OSError)):
        return True

    sqlstate = getattr(original_error, "sqlstate", None) or getattr(
        original_error, "pgcode", None
    )
    if isinstance(sqlstate, str) and sqlstate.startswith("08"):
        return True

    if isinstance(exc, (InterfaceError, OperationalError)):
        message = str(original_error).casefold()
        return any(
            marker in message
            for marker in (
                "connection refused",
                "connection reset",
                "connection timed out",
                "could not connect",
                "could not translate host name",
                "network is unreachable",
                "server closed the connection",
            )
        )

    return False


async def database_exception_handler(
    _request: Request, exc: SQLAlchemyError
) -> JSONResponse:
    unavailable = _is_database_connectivity_failure(exc)
    status_code = 503 if unavailable else 500
    detail = "Database unavailable" if unavailable else "Internal server error"
    logger.log(
        logging.WARNING if unavailable else logging.ERROR,
        "Database request failed (%s)",
        type(exc).__name__,
    )
    return JSONResponse(status_code=status_code, content={"detail": detail})


async def request_validation_exception_handler(
    _request: Request, exc: RequestValidationError
) -> JSONResponse:
    detail = [
        {key: error[key] for key in ("loc", "msg", "type") if key in error}
        for error in exc.errors()
    ]
    return JSONResponse(status_code=422, content={"detail": detail})


async def optimisation_dataset_exception_handler(
    _request: Request, exc: Exception
) -> JSONResponse:
    logger.warning("Optimisation dataset unavailable (%s)", type(exc).__name__)
    return JSONResponse(
        status_code=503,
        content={"detail": "Optimisation input datasets are unavailable."},
    )


async def unexpected_exception_handler(
    _request: Request, exc: Exception
) -> JSONResponse:
    logger.error("Unhandled API error (%s)", type(exc).__name__)
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal server error"},
    )


def register_exception_handlers(app: FastAPI) -> None:
    app.add_exception_handler(SQLAlchemyError, database_exception_handler)
    app.add_exception_handler(
        RequestValidationError, request_validation_exception_handler
    )
    app.add_exception_handler(Exception, unexpected_exception_handler)
