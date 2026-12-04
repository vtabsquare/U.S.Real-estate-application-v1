"""Identity and profile schemas with strict input/output boundaries."""

from datetime import UTC, datetime
from enum import StrEnum
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.core.policy import Role


class AccountStatus(StrEnum):
    """Server-controlled account lifecycle states."""

    PENDING = "pending"
    ACTIVE = "active"
    SUSPENDED = "suspended"
    CLOSED = "closed"


class BuyerPreferences(BaseModel):
    """Buyer property discovery and notification preferences."""

    preferred_areas: list[str] = Field(default_factory=list)
    preferred_types: list[str] = Field(default_factory=list)
    min_budget_usd: int | None = Field(default=None, ge=0)
    max_budget_usd: int | None = Field(default=None, ge=0)
    min_bedrooms: int | None = Field(default=None, ge=0, le=50)
    notes: str | None = Field(default=None, max_length=1000)


class UserProfile(BaseModel):
    """Internal representation of an application user profile."""

    id: UUID
    email: str | None = None
    display_name: str = Field(min_length=1, max_length=120)
    account_status: AccountStatus = AccountStatus.PENDING
    roles: frozenset[Role] = frozenset({Role.BUYER})
    address: str | None = None
    occupation: str | None = None
    annual_salary_usd: int | None = None
    terms_accepted: bool = False
    terms_accepted_at: datetime | None = None
    e_signature: str | None = None
    preferences: BuyerPreferences | None = None
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(UTC))


class ProfileResponse(BaseModel):
    """Public-safe API response for user profile."""

    id: UUID
    display_name: str
    email: str | None = None
    account_status: AccountStatus
    roles: list[Role]
    address: str | None = None
    occupation: str | None = None
    annual_salary_usd: int | None = None
    terms_accepted: bool = False
    terms_accepted_at: datetime | None = None
    has_e_signature: bool = False
    preferences: BuyerPreferences | None = None
    created_at: datetime
    updated_at: datetime

    @classmethod
    def from_profile(cls, profile: UserProfile) -> "ProfileResponse":
        return cls(
            id=profile.id,
            display_name=profile.display_name,
            email=profile.email,
            account_status=profile.account_status,
            roles=sorted(profile.roles, key=lambda r: r.value),
            address=profile.address,
            occupation=profile.occupation,
            annual_salary_usd=profile.annual_salary_usd,
            terms_accepted=profile.terms_accepted,
            terms_accepted_at=profile.terms_accepted_at,
            has_e_signature=bool(profile.e_signature),
            preferences=profile.preferences,
            created_at=profile.created_at,
            updated_at=profile.updated_at,
        )


class ProfileUpdateRequest(BaseModel):
    """Strict schema for self-service profile updates. Rejects role/status escalation."""

    model_config = ConfigDict(extra="forbid")

    display_name: str = Field(min_length=2, max_length=120)


class RoleAssignmentRequest(BaseModel):
    """Admin-only command to assign or revoke a role with mandatory reason capture."""

    model_config = ConfigDict(extra="forbid")

    role: Role
    action: str = Field(pattern="^(assign|revoke)$")
    reason: str = Field(min_length=5, max_length=500)
