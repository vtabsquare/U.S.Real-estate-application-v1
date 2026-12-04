"""Current-user endpoints (/api/v1/me)."""

from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.deps import get_identity_service, require_permission
from app.core.policy import Permission
from app.modules.identity.models import (
    BuyerPreferences,
    ProfileResponse,
    ProfileUpdateRequest,
    UserProfile,
)
from app.modules.identity.service import IdentityService

router = APIRouter(prefix="/api/v1", tags=["me"])


@router.get("/me", response_model=ProfileResponse)
def read_me(
    current_user: Annotated[UserProfile, Depends(require_permission(Permission.PROFILE_READ_OWN))],
) -> ProfileResponse:
    """Return the authenticated user's own profile."""
    return ProfileResponse.from_profile(current_user)


@router.patch("/me", response_model=ProfileResponse)
def update_me(
    payload: ProfileUpdateRequest,
    current_user: Annotated[
        UserProfile, Depends(require_permission(Permission.PROFILE_UPDATE_OWN))
    ],
    identity_service: Annotated[IdentityService, Depends(get_identity_service)],
) -> ProfileResponse:
    """Update permitted profile fields only (never roles or account_status)."""
    updated = identity_service.update_own_display_name(current_user.id, payload.display_name)
    return ProfileResponse.from_profile(updated)


@router.get("/me/preferences", response_model=BuyerPreferences | None)
def read_my_preferences(
    current_user: Annotated[UserProfile, Depends(require_permission(Permission.PROFILE_READ_OWN))],
) -> BuyerPreferences | None:
    """Return the authenticated user's property preferences."""
    return current_user.preferences


@router.patch("/me/preferences", response_model=ProfileResponse)
def update_my_preferences(
    payload: BuyerPreferences,
    current_user: Annotated[
        UserProfile, Depends(require_permission(Permission.PROFILE_UPDATE_OWN))
    ],
    identity_service: Annotated[IdentityService, Depends(get_identity_service)],
) -> ProfileResponse:
    """Update authenticated buyer's property preferences from landing page or hub."""
    updated = identity_service.update_own_preferences(current_user.id, payload)
    return ProfileResponse.from_profile(updated)
