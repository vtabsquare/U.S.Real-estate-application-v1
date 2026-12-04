"""Local authentication endpoints (/api/v1/auth) for registration & sign-in."""

from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field

from app.api.deps import get_audit_service, get_identity_service
from app.core.config import Settings, get_settings
from app.core.errors import AppError, AuthenticationError
from app.core.policy import Role
from app.core.security import LocalJWTVerifier, hash_password, verify_password
from app.integrations.supabase.client import SupabaseBackendClient
from app.modules.audit.service import AuditService
from app.modules.identity.models import AccountStatus, BuyerPreferences, ProfileResponse
from app.modules.identity.service import IdentityService

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])

# In-memory credential store for local mode before Supabase Auth is connected
_LOCAL_CREDENTIALS: dict[str, tuple[str, str]] = {}  # normalized_email -> (user_id_str, pw_hash)


def reset_local_auth_store() -> None:
    """Clear local credential store (used in tests)."""
    _LOCAL_CREDENTIALS.clear()


def seed_local_admin(identity_service: IdentityService) -> None:
    """Seed one local dev admin account when APP_ENV=local."""
    email = "admin@local.test"
    if email in _LOCAL_CREDENTIALS:
        return
    uid = uuid4()
    _LOCAL_CREDENTIALS[email] = (str(uid), hash_password("AdminLocal123!"))
    identity_service.upsert_profile(
        user_id=uid,
        email=email,
        display_name="Platform Admin",
        account_status=AccountStatus.ACTIVE,
        roles=frozenset({Role.ADMIN}),
    )


class RegisterRequest(BaseModel):
    """Self-registration for buyers and sellers only (never admin/staff)."""

    model_config = ConfigDict(extra="forbid")

    email: str = Field(min_length=5, max_length=254)
    password: str = Field(min_length=8, max_length=128)
    display_name: str = Field(min_length=2, max_length=120)
    role: Literal["buyer", "seller"]
    address: str | None = Field(default=None, max_length=300)
    occupation: str | None = Field(default=None, max_length=120)
    annual_salary_usd: int | None = Field(default=None, ge=0)
    terms_accepted: bool = False
    e_signature: str | None = Field(default=None, max_length=500_000)
    preferences: BuyerPreferences | None = None


class LoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: str = Field(min_length=5, max_length=254)
    password: str = Field(min_length=1, max_length=128)


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"  # noqa: S105
    profile: ProfileResponse


@router.post("/register", response_model=AuthResponse)
def register(
    payload: RegisterRequest,
    settings: Annotated[Settings, Depends(get_settings)],
    identity_service: Annotated[IdentityService, Depends(get_identity_service)],
    audit_service: Annotated[AuditService, Depends(get_audit_service)],
) -> AuthResponse:
    """Register a buyer or seller account (Supabase Auth when AUTH_MODE=supabase)."""
    normalized_email = payload.email.strip().lower()
    assigned_role = Role.SELLER if payload.role == "seller" else Role.BUYER

    if settings.AUTH_MODE == "supabase":
        sb = SupabaseBackendClient(settings)
        uid = sb.create_auth_user(
            email=normalized_email,
            password=payload.password,
            display_name=payload.display_name.strip(),
        )
        profile = sb.upsert_profile_and_role(
            user_id=uid,
            display_name=payload.display_name.strip(),
            role=assigned_role,
        )
        cleaned_address = payload.address.strip() if payload.address else None
        cleaned_occupation = payload.occupation.strip() if payload.occupation else None
        cleaned_signature = payload.e_signature.strip() if payload.e_signature else None
        terms_accepted_at = datetime.now(UTC) if payload.terms_accepted else None
        profile = identity_service.upsert_profile(
            user_id=uid,
            email=normalized_email,
            display_name=profile.display_name,
            account_status=profile.account_status,
            roles=profile.roles,
            address=cleaned_address,
            occupation=cleaned_occupation,
            annual_salary_usd=payload.annual_salary_usd,
            terms_accepted=payload.terms_accepted,
            terms_accepted_at=terms_accepted_at,
            e_signature=cleaned_signature,
            preferences=payload.preferences,
        )
        token, _ = sb.sign_in_with_password(email=normalized_email, password=payload.password)
        audit_service.record(
            actor_user_id=uid,
            action="auth.register",
            resource_type="profile",
            resource_id=str(uid),
            outcome="success",
            metadata={"role": assigned_role.value, "provider": "supabase"},
        )
        return AuthResponse(access_token=token, profile=ProfileResponse.from_profile(profile))

    if normalized_email in _LOCAL_CREDENTIALS:
        raise AppError(code="EMAIL_EXISTS", message="An account with this email already exists.")

    uid = uuid4()
    _LOCAL_CREDENTIALS[normalized_email] = (str(uid), hash_password(payload.password))
    cleaned_address = payload.address.strip() if payload.address else None
    cleaned_occupation = payload.occupation.strip() if payload.occupation else None
    cleaned_signature = payload.e_signature.strip() if payload.e_signature else None
    terms_accepted_at = datetime.now(UTC) if payload.terms_accepted else None
    profile = identity_service.upsert_profile(
        user_id=uid,
        email=normalized_email,
        display_name=payload.display_name.strip(),
        account_status=AccountStatus.ACTIVE,
        roles=frozenset({assigned_role}),
        address=cleaned_address,
        occupation=cleaned_occupation,
        annual_salary_usd=payload.annual_salary_usd,
        terms_accepted=payload.terms_accepted,
        terms_accepted_at=terms_accepted_at,
        e_signature=cleaned_signature,
        preferences=payload.preferences,
    )
    audit_service.record(
        actor_user_id=uid,
        action="auth.register",
        resource_type="profile",
        resource_id=str(uid),
        outcome="success",
        metadata={
            "role": assigned_role.value,
            "occupation": cleaned_occupation,
            "annual_salary_usd": payload.annual_salary_usd,
            "terms_accepted": payload.terms_accepted,
            "has_e_signature": bool(cleaned_signature),
        },
    )
    token = LocalJWTVerifier(settings).issue_token(uid, normalized_email, email_verified=True)
    return AuthResponse(access_token=token, profile=ProfileResponse.from_profile(profile))


@router.post("/login", response_model=AuthResponse)
def login(
    payload: LoginRequest,
    settings: Annotated[Settings, Depends(get_settings)],
    identity_service: Annotated[IdentityService, Depends(get_identity_service)],
    audit_service: Annotated[AuditService, Depends(get_audit_service)],
) -> AuthResponse:
    """Authenticate with email and password (Supabase Auth when AUTH_MODE=supabase)."""
    normalized_email = payload.email.strip().lower()

    if settings.AUTH_MODE == "supabase":
        sb = SupabaseBackendClient(settings)
        token, uid = sb.sign_in_with_password(email=normalized_email, password=payload.password)
        profile = sb.get_profile(uid)
        if profile.account_status != AccountStatus.ACTIVE:
            raise AuthenticationError("Account is not active.")
        try:
            existing = identity_service.get_profile(uid)
            profile = identity_service.upsert_profile(
                user_id=uid,
                email=existing.email or normalized_email,
                display_name=profile.display_name,
                account_status=profile.account_status,
                roles=profile.roles,
                address=existing.address,
                occupation=existing.occupation,
                annual_salary_usd=existing.annual_salary_usd,
                terms_accepted=existing.terms_accepted,
                terms_accepted_at=existing.terms_accepted_at,
                e_signature=existing.e_signature,
                preferences=existing.preferences,
            )
        except Exception:
            profile = identity_service.upsert_profile(
                user_id=uid,
                email=normalized_email,
                display_name=profile.display_name,
                account_status=profile.account_status,
                roles=profile.roles,
            )
        audit_service.record(
            actor_user_id=uid,
            action="auth.login",
            resource_type="profile",
            resource_id=str(uid),
            outcome="success",
            metadata={"provider": "supabase"},
        )
        return AuthResponse(access_token=token, profile=ProfileResponse.from_profile(profile))

    cred = _LOCAL_CREDENTIALS.get(normalized_email)
    if cred is None or not verify_password(payload.password, cred[1]):
        raise AuthenticationError("Invalid email or password.")

    from uuid import UUID

    uid = UUID(cred[0])
    profile = identity_service.get_profile(uid)
    if profile.account_status != AccountStatus.ACTIVE:
        raise AuthenticationError("Account is not active.")

    audit_service.record(
        actor_user_id=uid,
        action="auth.login",
        resource_type="profile",
        resource_id=str(uid),
        outcome="success",
    )
    token = LocalJWTVerifier(settings).issue_token(uid, normalized_email, email_verified=True)
    return AuthResponse(access_token=token, profile=ProfileResponse.from_profile(profile))
