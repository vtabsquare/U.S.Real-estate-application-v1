"""Centralized deny-by-default authorization policy layer."""

from enum import StrEnum
from uuid import UUID

from app.core.errors import AuthorizationError


class Role(StrEnum):
    """Application roles defined in the blueprint."""

    BUYER = "buyer"
    SELLER = "seller"
    SUPPORT = "support"
    PROPERTY_MANAGER = "property_manager"
    FINANCE = "finance"
    COMPLIANCE = "compliance"
    ADMIN = "admin"


class Permission(StrEnum):
    """Granular permissions enforced by the backend policy layer."""

    PROFILE_READ_OWN = "profile:read_own"
    PROFILE_UPDATE_OWN = "profile:update_own"
    SUBMISSION_CREATE = "submission:create"
    SUBMISSION_READ_OWN = "submission:read_own"
    SUBMISSION_REVIEW = "submission:review"
    LISTING_READ_PUBLISHED = "listing:read_published"
    LISTING_MANAGE = "listing:manage"
    AUCTION_BID = "auction:bid"
    AUCTION_MANAGE = "auction:manage"
    TRANSACTION_READ_OWN = "transaction:read_own"
    USER_READ_ALL = "user:read_all"
    ROLE_ASSIGN = "role:assign"
    AUDIT_READ = "audit:read"


ROLE_PERMISSIONS: dict[Role, frozenset[Permission]] = {
    Role.BUYER: frozenset(
        {
            Permission.PROFILE_READ_OWN,
            Permission.PROFILE_UPDATE_OWN,
            Permission.LISTING_READ_PUBLISHED,
            Permission.AUCTION_BID,
            Permission.TRANSACTION_READ_OWN,
        }
    ),
    Role.SELLER: frozenset(
        {
            Permission.PROFILE_READ_OWN,
            Permission.PROFILE_UPDATE_OWN,
            Permission.SUBMISSION_CREATE,
            Permission.SUBMISSION_READ_OWN,
        }
    ),
    Role.SUPPORT: frozenset(
        {
            Permission.PROFILE_READ_OWN,
            Permission.PROFILE_UPDATE_OWN,
            Permission.USER_READ_ALL,
        }
    ),
    Role.PROPERTY_MANAGER: frozenset(
        {
            Permission.PROFILE_READ_OWN,
            Permission.PROFILE_UPDATE_OWN,
            Permission.SUBMISSION_REVIEW,
            Permission.LISTING_READ_PUBLISHED,
            Permission.LISTING_MANAGE,
            Permission.AUCTION_MANAGE,
        }
    ),
    Role.FINANCE: frozenset(
        {
            Permission.PROFILE_READ_OWN,
            Permission.PROFILE_UPDATE_OWN,
            Permission.AUDIT_READ,
        }
    ),
    Role.COMPLIANCE: frozenset(
        {
            Permission.PROFILE_READ_OWN,
            Permission.PROFILE_UPDATE_OWN,
            Permission.USER_READ_ALL,
            Permission.SUBMISSION_REVIEW,
            Permission.AUDIT_READ,
        }
    ),
    Role.ADMIN: frozenset(Permission),
}


def resolve_permissions(roles: set[Role] | frozenset[Role]) -> frozenset[Permission]:
    """Compute effective permissions from server-side assigned roles."""
    effective: set[Permission] = set()
    for role in roles:
        effective.update(ROLE_PERMISSIONS.get(role, frozenset()))
    return frozenset(effective)


def require_active_account(account_status: str, email_verified: bool) -> None:
    """Deny access if account is not active or email is unverified."""
    if not email_verified:
        raise AuthorizationError("Email verification is required.")
    if account_status != "active":
        raise AuthorizationError("Account is not active.")


def authorize_permission(roles: set[Role] | frozenset[Role], required: Permission) -> None:
    """Deny-by-default permission check."""
    if required not in resolve_permissions(roles):
        raise AuthorizationError("Insufficient permissions for this action.")


def require_owner_or_permission(
    actor_id: UUID,
    owner_id: UUID,
    roles: set[Role] | frozenset[Role],
    fallback_permission: Permission,
) -> None:
    """Prevent IDOR by requiring resource ownership or an explicit staff permission."""
    if actor_id == owner_id:
        return
    authorize_permission(roles, fallback_permission)
