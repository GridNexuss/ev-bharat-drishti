from app.api.v1.endpoints.analytics import router as analytics_router
from app.api.v1.endpoints.exports import router as exports_router
from app.api.v1.endpoints.health import router as health_router
from app.api.v1.endpoints.optimisation import router as optimisation_router
from app.api.v1.endpoints.stations import router as stations_router
from app.api.v1.endpoints.zones import router as zones_router
from app.core.config import settings
from app.core.exceptions import (
    optimisation_dataset_exception_handler,
    register_exception_handlers,
)
from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.types import ASGIApp

from services.analytics.optimisation.pipeline import OptimisationDatasetError


class CORSFastAPI(FastAPI):
    def build_middleware_stack(self) -> ASGIApp:
        middleware_stack = super().build_middleware_stack()
        return CORSMiddleware(
            app=middleware_stack,
            allow_origins=settings.cors_allowed_origins,
            allow_methods=["GET", "POST"],
            allow_headers=["Authorization", "Content-Type"],
            allow_credentials=False,
        )


app = CORSFastAPI(
    title="EV-Bharat Drishti API",
    description="Spatial EV Infrastructure Planning Engine",
    version="0.1.0",
)
register_exception_handlers(app)
app.add_exception_handler(
    OptimisationDatasetError,
    optimisation_dataset_exception_handler,
)


@app.get("/", tags=["Root"])
async def root() -> dict[str, str]:
    return {
        "name": "EV-Bharat Drishti",
        "version": "0.1.0",
        "docs": "/docs",
    }


api_v1_router = APIRouter(prefix="/api/v1")
api_v1_router.include_router(stations_router)
# Register literal /zones/metrics before /zones/{zone_code}.
api_v1_router.include_router(analytics_router)
api_v1_router.include_router(zones_router)
api_v1_router.include_router(optimisation_router)
api_v1_router.include_router(exports_router)

app.include_router(health_router)
app.include_router(api_v1_router)
