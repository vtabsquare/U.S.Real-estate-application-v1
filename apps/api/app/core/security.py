"""Supabase and local JWT verification plus password hashing."""

import hashlib
import hmac
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Protocol
from uuid import UUID

import jwt
from jwt import PyJWKClient, PyJWKClientConnectionError

from app.core.config import Settings
from app.core.errors import AppError, AuthenticationError


@dataclass(frozen=True)
class AuthenticatedClaims:
    """Verified identity claims extracted from a Supabase access token."""

    user_id: UUID
    email: str | None
    email_verified: bool


class TokenVerifier(Protocol):
    """Protocol for verifying bearer JWTs."""

    def verify(self, token: str) -> AuthenticatedClaims:
        """Verify token signature and claims or raise AuthenticationError."""
        ...


class SupabaseJWKSVerifier:
    """Verifies Supabase JWTs against the project's JWKS endpoint with key caching."""

    def __init__(self, settings: Settings) -> None:
        self._issuer = settings.SUPABASE_JWT_ISSUER
        self._audience = settings.SUPABASE_JWT_AUDIENCE
        self._jwk_client = PyJWKClient(
            settings.SUPABASE_JWKS_URL,
            cache_keys=True,
            lifespan=3600,
            timeout=10,
        )

    def verify(self, token: str) -> AuthenticatedClaims:
        try:
            signing_key = self._jwk_client.get_signing_key_from_jwt(token)
            payload: dict[str, Any] = jwt.decode(
                token,
                signing_key.key,
                algorithms=["RS256", "ES256"],
                audience=self._audience,
                issuer=self._issuer,
                leeway=30,
                options={"require": ["exp", "sub", "iss", "aud"]},
            )
        except PyJWKClientConnectionError as exc:
            raise AppError(
                code="AUTH_PROVIDER_UNAVAILABLE",
                message="Authentication verification service temporarily unavailable.",
                status_code=503,
            ) from exc
        except jwt.PyJWTError as exc:
            raise AuthenticationError("Invalid or expired access token.") from exc

        return _claims_from_payload(payload)


def _claims_from_payload(payload: dict[str, Any]) -> AuthenticatedClaims:
    try:
        user_id = UUID(str(payload["sub"]))
    except (KeyError, ValueError) as exc:
        raise AuthenticationError("Invalid token subject.") from exc

    user_metadata = payload.get("user_metadata")
    email_verified = bool(
        payload.get("email_confirmed_at")
        or (isinstance(user_metadata, dict) and user_metadata.get("email_verified"))
        or payload.get("email_verified", False)
    )
    email = payload.get("email")
    return AuthenticatedClaims(
        user_id=user_id,
        email=str(email) if email is not None else None,
        email_verified=email_verified,
    )


def hash_password(password: str) -> str:
    """Hash a password using PBKDF2-HMAC-SHA256 with a random 16-byte salt."""
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 200_000)
    return f"{salt}${dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Verify a password against a stored PBKDF2-HMAC-SHA256 hash in constant time."""
    try:
        salt, expected_hex = stored_hash.split("$", 1)
    except ValueError:
        return False
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 200_000)
    return hmac.compare_digest(dk.hex(), expected_hex)


class LocalJWTVerifier:
    """Local HS256 JWT issuer/verifier for standalone local dev before Supabase is connected."""

    def __init__(self, settings: Settings) -> None:
        self._secret = settings.LOCAL_JWT_SECRET
        self._issuer = "us-real-estate-local"
        self._audience = "authenticated"

    def issue_token(self, user_id: UUID, email: str, email_verified: bool = True) -> str:
        now = datetime.now(UTC)
        payload = {
            "sub": str(user_id),
            "email": email,
            "email_verified": email_verified,
            "iss": self._issuer,
            "aud": self._audience,
            "iat": int(now.timestamp()),
            "exp": int((now + timedelta(hours=2)).timestamp()),
        }
        return jwt.encode(payload, self._secret, algorithm="HS256")

    def verify(self, token: str) -> AuthenticatedClaims:
        try:
            payload: dict[str, Any] = jwt.decode(
                token,
                self._secret,
                algorithms=["HS256"],
                audience=self._audience,
                issuer=self._issuer,
                options={"require": ["exp", "sub", "iss", "aud"]},
            )
        except jwt.PyJWTError as exc:
            raise AuthenticationError("Invalid or expired access token.") from exc
        return _claims_from_payload(payload)
