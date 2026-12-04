"""FastAPI dependency injection for authentication, policy enforcement, and services."""

import logging
import threading
from collections.abc import Callable
from functools import lru_cache, wraps
from typing import Annotated
from uuid import UUID

from fastapi import Depends, Header, Request, WebSocket

from app.core.config import Settings, get_settings
from app.core.errors import AppError, AuthenticationError
from app.core.policy import Permission, authorize_permission, require_active_account
from app.core.security import LocalJWTVerifier, SupabaseJWKSVerifier, TokenVerifier
from app.integrations.supabase.client import SupabaseBackendClient
from app.modules.auctions.service import AuctionService
from app.modules.auctions.ws import AuctionConnectionManager
from app.modules.audit.service import AuditService
from app.modules.feedback.service import FeedbackService
from app.modules.identity.models import UserProfile
from app.modules.identity.service import IdentityService
from app.modules.notifications.service import NotificationService
from app.modules.properties.service import PropertyService
from app.modules.visits.service import VisitService
from app.modules.wishlist.service import WishlistService

_active_settings: Settings | None = None


def set_active_settings(settings: Settings | None) -> None:
    global _active_settings
    _active_settings = settings


def _supabase_client_if_enabled() -> SupabaseBackendClient | None:
    settings = _active_settings or get_settings()
    if settings.AUTH_MODE == "supabase":
        return SupabaseBackendClient(settings)
    return None


def _threadsafe_singleton[T](fn: Callable[[], T]) -> Callable[[], T]:
    """Thread-safe singleton cache (with .cache_clear()) preventing duplicate hydration."""
    lock = threading.Lock()
    box: list[T] = []

    @wraps(fn)
    def wrapper() -> T:
        if box:
            return box[0]
        with lock:
            if not box:
                box.append(fn())
            return box[0]

    def cache_clear() -> None:
        with lock:
            box.clear()

    wrapper.cache_clear = cache_clear  # type: ignore[attr-defined]
    return wrapper


@_threadsafe_singleton
def get_audit_service() -> AuditService:
    return AuditService(sb_client=_supabase_client_if_enabled())


@_threadsafe_singleton
def get_notification_service() -> NotificationService:
    return NotificationService(sb_client=_supabase_client_if_enabled())


@_threadsafe_singleton
def get_feedback_service() -> FeedbackService:
    return FeedbackService(sb_client=_supabase_client_if_enabled())


@_threadsafe_singleton
def get_auction_ws_manager() -> AuctionConnectionManager:
    return AuctionConnectionManager()


@_threadsafe_singleton
def get_identity_service() -> IdentityService:
    return IdentityService(
        audit_service=get_audit_service(),
        supabase_client=_supabase_client_if_enabled(),
    )


@_threadsafe_singleton
def get_property_service() -> PropertyService:
    return PropertyService(
        audit_service=get_audit_service(),
        notification_service=get_notification_service(),
        sb_client=_supabase_client_if_enabled(),
    )


@_threadsafe_singleton
def get_wishlist_service() -> WishlistService:
    return WishlistService(sb_client=_supabase_client_if_enabled())


@_threadsafe_singleton
def get_auction_service() -> AuctionService:
    return AuctionService(
        property_service=get_property_service(),
        audit_service=get_audit_service(),
        notification_service=get_notification_service(),
        sb_client=_supabase_client_if_enabled(),
        identity_service=get_identity_service(),
        wishlist_service=get_wishlist_service(),
    )


@_threadsafe_singleton
def get_visit_service() -> VisitService:
    return VisitService(
        property_service=get_property_service(),
        identity_service=get_identity_service(),
        notification_service=get_notification_service(),
        wishlist_service=get_wishlist_service(),
        audit_service=get_audit_service(),
        settings=_active_settings or get_settings(),
        sb_client=_supabase_client_if_enabled(),
    )


@lru_cache
def _cached_jwks_verifier(issuer: str, audience: str, jwks_url: str) -> SupabaseJWKSVerifier:
    settings = Settings(
        SUPABASE_JWT_ISSUER=issuer,
        SUPABASE_JWT_AUDIENCE=audience,
        SUPABASE_JWKS_URL=jwks_url,
    )
    return SupabaseJWKSVerifier(settings)


@lru_cache
def _cached_local_verifier(secret: str) -> LocalJWTVerifier:
    settings = Settings(LOCAL_JWT_SECRET=secret)
    return LocalJWTVerifier(settings)


def get_token_verifier(
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
) -> TokenVerifier:
    override = getattr(request.app.state, "token_verifier", None)
    if override is not None:
        return override  # type: ignore[no-any-return]
    if settings.AUTH_MODE == "supabase":
        return _cached_jwks_verifier(
            settings.SUPABASE_JWT_ISSUER,
            settings.SUPABASE_JWT_AUDIENCE,
            settings.SUPABASE_JWKS_URL,
        )
    return _cached_local_verifier(settings.LOCAL_JWT_SECRET)


def verify_ws_token(websocket: WebSocket, token: str) -> UUID:
    """Verify a JWT access token on a WebSocket connection using active settings."""
    settings = _active_settings or get_settings()
    override = getattr(websocket.app.state, "token_verifier", None)
    if override is not None:
        verifier: TokenVerifier = override
    elif settings.AUTH_MODE == "supabase":
        verifier = _cached_jwks_verifier(
            settings.SUPABASE_JWT_ISSUER,
            settings.SUPABASE_JWT_AUDIENCE,
            settings.SUPABASE_JWKS_URL,
        )
    else:
        verifier = _cached_local_verifier(settings.LOCAL_JWT_SECRET)
    claims = verifier.verify(token)
    return claims.user_id


def get_current_user(
    verifier: Annotated[TokenVerifier, Depends(get_token_verifier)],
    identity_service: Annotated[IdentityService, Depends(get_identity_service)],
    settings: Annotated[Settings, Depends(get_settings)],
    authorization: Annotated[str | None, Header()] = None,
) -> UserProfile:
    if not authorization or not authorization.startswith("Bearer "):
        raise AuthenticationError("Missing or malformed Authorization header.")

    token = authorization.removeprefix("Bearer ").strip()
    if not token:
        raise AuthenticationError("Empty bearer token.")

    claims = verifier.verify(token)
    if settings.AUTH_MODE == "supabase":
        sb_profile = SupabaseBackendClient(settings).get_profile(claims.user_id)
        try:
            existing = identity_service.get_profile(claims.user_id)
            profile = sb_profile.model_copy(
                update={
                    "email": existing.email or claims.email,
                    "address": existing.address,
                    "occupation": existing.occupation,
                    "annual_salary_usd": existing.annual_salary_usd,
                    "terms_accepted": existing.terms_accepted,
                    "terms_accepted_at": existing.terms_accepted_at,
                    "e_signature": existing.e_signature,
                    "preferences": existing.preferences,
                }
            )
        except Exception:
            profile = identity_service.upsert_profile(
                user_id=sb_profile.id,
                email=claims.email,
                display_name=sb_profile.display_name,
                account_status=sb_profile.account_status,
                roles=sb_profile.roles,
            )
    else:
        profile = identity_service.get_profile(claims.user_id)
    require_active_account(profile.account_status.value, claims.email_verified)
    return profile


def get_optional_current_user(
    verifier: Annotated[TokenVerifier, Depends(get_token_verifier)],
    identity_service: Annotated[IdentityService, Depends(get_identity_service)],
    settings: Annotated[Settings, Depends(get_settings)],
    authorization: Annotated[str | None, Header()] = None,
) -> UserProfile | None:
    if not authorization or not authorization.startswith("Bearer "):
        return None
    try:
        return get_current_user(verifier, identity_service, settings, authorization)
    except AppError as exc:
        logging.getLogger(__name__).debug("Optional auth ignored: %s", exc.code)
        return None


def require_permission(permission: Permission):  # type: ignore[no-untyped-def]
    """FastAPI dependency enforcing a specific RBAC permission."""

    def _dependency(
        current_user: Annotated[UserProfile, Depends(get_current_user)],
    ) -> UserProfile:
        authorize_permission(current_user.roles, permission)
        return current_user

    return _dependency
