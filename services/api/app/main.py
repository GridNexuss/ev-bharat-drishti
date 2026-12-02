from app.api.v1.endpoints.health import router as health_router
from app.api.v1.endpoints.optimisation import router as optimisation_router
from fastapi import FastAPI

app = FastAPI(
    title="EV-Bharat Drishti API",
    description="Spatial EV Infrastructure Planning Engine",
    version="0.1.0",
)


@app.get("/", tags=["Root"])
async def root() -> dict[str, str]:
    return {
        "name": "EV-Bharat Drishti",
        "version": "0.1.0",
        "docs": "/docs",
    }


app.include_router(health_router)
app.include_router(optimisation_router, prefix="/api/v1")
