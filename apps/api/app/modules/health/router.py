"""Health and readiness endpoints."""

from typing import Annotated

from fastapi import APIRouter, Depends

from app.core.config import Settings, get_settings

router = APIRouter(tags=["health"])


@router.get("/health")
@router.get("/api/v1/health")
def health(settings: Annotated[Settings, Depends(get_settings)]) -> dict[str, str]:
    """Liveness check."""
    return {"status": "ok", "environment": settings.APP_ENV}


@router.get("/ready")
def ready(settings: Annotated[Settings, Depends(get_settings)]) -> dict[str, object]:
    """Readiness check reporting feature-flag posture."""
    return {
        "status": "ready",
        "environment": settings.APP_ENV,
        "features": {
            "payments": settings.FEATURE_PAYMENTS_ENABLED,
            "escrow": settings.FEATURE_ESCROW_ENABLED,
            "profit_sharing": settings.FEATURE_PROFIT_SHARING_ENABLED,
            "auctions": settings.FEATURE_AUCTIONS_ENABLED,
        },
    }
