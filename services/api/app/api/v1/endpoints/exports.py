import json
from typing import Any

from fastapi import APIRouter, HTTPException, Response

from services.analytics.service import (
    OptimisationExportModeError,
    PuneOptimisationRequest,
    export_pune_optimisation_artifacts,
)

router = APIRouter(prefix="/exports/optimisation", tags=["Exports"])


def _build_artifacts(payload: PuneOptimisationRequest) -> dict[str, Any]:
    try:
        return export_pune_optimisation_artifacts(payload.model_dump(mode="json"))
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=503,
            detail="Optimisation input datasets are unavailable.",
        ) from exc
    except OptimisationExportModeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/geojson")
def export_optimisation_geojson(payload: PuneOptimisationRequest) -> Response:
    """Run optimisation and return selected sites as a downloadable GeoJSON file."""
    artifacts = _build_artifacts(payload)
    return Response(
        content=json.dumps(artifacts["geojson"]),
        media_type="application/geo+json",
        headers={"Content-Disposition": 'attachment; filename="pune-optimisation.geojson"'},
    )


@router.post("/csv")
def export_optimisation_csv(payload: PuneOptimisationRequest) -> Response:
    """Run optimisation and return selected sites as a downloadable CSV file."""
    artifacts = _build_artifacts(payload)
    return Response(
        content=artifacts["csv"],
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="pune-optimisation.csv"'},
    )
