"""Security, identity, RBAC, and audit tests matching Blueprint Section 15.3."""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

from app.api.deps import get_audit_service, get_identity_service
from app.core.config import Settings
from app.core.logging import redact_sensitive
from app.core.policy import Role
from app.core.security import AuthenticatedClaims, _claims_from_payload
from app.main import create_app
from app.modules.identity.models import AccountStatus


class RSAKeyPairVerifier:
    """Test verifier using a real RSA keypair and full PyJWT cryptographic verification."""

    def __init__(self, issuer: str, audience: str) -> None:
        self._private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        self._public_key = self._private_key.public_key()
        self._issuer = issuer
        self._audience = audience

    def issue_token(
        self,
        *,
        user_id: str,
        email: str = "user@example.test",
        email_verified: bool = True,
        expires_delta: timedelta = timedelta(minutes=15),
        issuer: str | None = None,
        audience: str | None = None,
    ) -> str:
        now = datetime.now(UTC)
        payload = {
            "sub": user_id,
            "email": email,
            "email_verified": email_verified,
            "iss": issuer or self._issuer,
            "aud": audience or self._audience,
            "iat": int(now.timestamp()),
            "exp": int((now + expires_delta).timestamp()),
        }
        return jwt.encode(payload, self._private_key, algorithm="RS256")

    def verify(self, token: str) -> AuthenticatedClaims:
        from app.core.errors import AuthenticationError

        try:
            payload = jwt.decode(
                token,
                self._public_key,
                algorithms=["RS256"],
                audience=self._audience,
                issuer=self._issuer,
                options={"require": ["exp", "sub", "iss", "aud"]},
            )
        except jwt.PyJWTError as exc:
            raise AuthenticationError("Invalid or expired access token.") from exc
        return _claims_from_payload(payload)


@pytest.fixture
def test_env() -> tuple[TestClient, RSAKeyPairVerifier]:
    get_audit_service.cache_clear()
    get_identity_service.cache_clear()
    settings = Settings(APP_ENV="test", AUTH_MODE="local")
    app = create_app(settings)
    verifier = RSAKeyPairVerifier(
        issuer=settings.SUPABASE_JWT_ISSUER,
        audience=settings.SUPABASE_JWT_AUDIENCE,
    )
    app.state.token_verifier = verifier
    return TestClient(app), verifier


def test_health_and_ready_feature_flags_disabled(
    test_env: tuple[TestClient, RSAKeyPairVerifier],
) -> None:
    client, _ = test_env
    res_health = client.get("/health")
    assert res_health.status_code == 200
    assert res_health.json()["status"] == "ok"
    assert res_health.headers["X-Content-Type-Options"] == "nosniff"
    assert res_health.headers["X-Frame-Options"] == "DENY"

    res_ready = client.get("/ready")
    assert res_ready.status_code == 200
    features = res_ready.json()["features"]
    assert features["payments"] is False
    assert features["escrow"] is False
    assert features["profit_sharing"] is False
    assert features["auctions"] is False


def test_unauthenticated_and_invalid_tokens_rejected(
    test_env: tuple[TestClient, RSAKeyPairVerifier],
) -> None:
    client, verifier = test_env
    uid = str(uuid4())
    get_identity_service().upsert_profile(
        user_id=__import__("uuid").UUID(uid),
        email="buyer@example.test",
        display_name="Test Buyer",
    )

    assert client.get("/api/v1/me").status_code == 401
    assert client.get("/api/v1/me", headers={"Authorization": "Bearer invalid"}).status_code == 401

    expired = verifier.issue_token(user_id=uid, expires_delta=timedelta(minutes=-5))
    assert (
        client.get("/api/v1/me", headers={"Authorization": f"Bearer {expired}"}).status_code == 401
    )

    wrong_aud = verifier.issue_token(user_id=uid, audience="wrong-audience")
    assert (
        client.get("/api/v1/me", headers={"Authorization": f"Bearer {wrong_aud}"}).status_code
        == 401
    )


def test_unverified_and_suspended_accounts_rejected(
    test_env: tuple[TestClient, RSAKeyPairVerifier],
) -> None:
    client, verifier = test_env
    identity = get_identity_service()

    unverified_id = uuid4()
    identity.upsert_profile(
        user_id=unverified_id,
        email="unverified@example.test",
        display_name="Unverified",
        account_status=AccountStatus.ACTIVE,
    )
    unverified_token = verifier.issue_token(user_id=str(unverified_id), email_verified=False)
    assert (
        client.get(
            "/api/v1/me", headers={"Authorization": f"Bearer {unverified_token}"}
        ).status_code
        == 403
    )

    suspended_id = uuid4()
    identity.upsert_profile(
        user_id=suspended_id,
        email="suspended@example.test",
        display_name="Suspended",
        account_status=AccountStatus.SUSPENDED,
    )
    suspended_token = verifier.issue_token(user_id=str(suspended_id), email_verified=True)
    assert (
        client.get(
            "/api/v1/me", headers={"Authorization": f"Bearer {suspended_token}"}
        ).status_code
        == 403
    )


def test_buyer_cannot_escalate_role_or_read_audit(
    test_env: tuple[TestClient, RSAKeyPairVerifier],
) -> None:
    client, verifier = test_env
    buyer_id = uuid4()
    get_identity_service().upsert_profile(
        user_id=buyer_id,
        email="buyer@example.test",
        display_name="Buyer One",
        roles=frozenset({Role.BUYER}),
    )
    token = verifier.issue_token(user_id=str(buyer_id))
    headers = {"Authorization": f"Bearer {token}"}

    # Extra fields like roles or account_status must be rejected on PATCH /me
    escalation = client.patch(
        "/api/v1/me",
        headers=headers,
        json={"display_name": "Buyer One", "roles": ["admin"]},
    )
    assert escalation.status_code == 422

    # Buyer cannot call admin role assignment or read audit events
    assert (
        client.post(
            f"/api/v1/admin/users/{buyer_id}/roles",
            headers=headers,
            json={"role": "admin", "action": "assign", "reason": "self-escalation attempt"},
        ).status_code
        == 403
    )
    assert client.get("/api/v1/admin/audit-events", headers=headers).status_code == 403


def test_admin_role_assignment_revocation_and_audit_trail(
    test_env: tuple[TestClient, RSAKeyPairVerifier],
) -> None:
    client, verifier = test_env
    identity = get_identity_service()

    admin_id = uuid4()
    target_id = uuid4()
    identity.upsert_profile(
        user_id=admin_id,
        email="admin@example.test",
        display_name="Platform Admin",
        roles=frozenset({Role.ADMIN}),
    )
    identity.upsert_profile(
        user_id=target_id,
        email="staff@example.test",
        display_name="Staff Candidate",
        roles=frozenset({Role.BUYER}),
    )

    admin_headers = {"Authorization": f"Bearer {verifier.issue_token(user_id=str(admin_id))}"}
    target_headers = {"Authorization": f"Bearer {verifier.issue_token(user_id=str(target_id))}"}

    # Assign compliance role
    assign_res = client.post(
        f"/api/v1/admin/users/{target_id}/roles",
        headers=admin_headers,
        json={
            "role": "compliance",
            "action": "assign",
            "reason": "Approved onboarding for compliance review",
        },
    )
    assert assign_res.status_code == 200
    assert "compliance" in assign_res.json()["roles"]

    # Target can now read audit events
    audit_res = client.get("/api/v1/admin/audit-events", headers=target_headers)
    assert audit_res.status_code == 200
    events = audit_res.json()
    assert any(e["action"] == "role.assign" and e["resource_id"] == str(target_id) for e in events)

    # Revoke compliance role -> access is immediately denied
    revoke_res = client.post(
        f"/api/v1/admin/users/{target_id}/roles",
        headers=admin_headers,
        json={
            "role": "compliance",
            "action": "revoke",
            "reason": "Role rotation completed",
        },
    )
    assert revoke_res.status_code == 200
    assert "compliance" not in revoke_res.json()["roles"]
    assert client.get("/api/v1/admin/audit-events", headers=target_headers).status_code == 403


def test_log_redaction_strips_sensitive_keys() -> None:
    sample = {
        "authorization": "Bearer secret-jwt",
        "password": "my-password",
        "nested": {"supabase_service_role_key": "sb-secret"},
        "safe_field": "visible",
    }
    redacted = redact_sensitive(sample)
    assert redacted["authorization"] == "[REDACTED]"
    assert redacted["password"] == "[REDACTED]"  # noqa: S105
    assert redacted["nested"]["supabase_service_role_key"] == "[REDACTED]"
    assert redacted["safe_field"] == "visible"


def test_buyer_registration_persists_occupation_salary_terms_and_signature(
    test_env: tuple[TestClient, RSAKeyPairVerifier],
) -> None:
    client, _ = test_env
    res = client.post(
        "/api/v1/auth/register",
        json={
            "email": "signedbuyer@example.test",
            "password": "StrongPassword123!",
            "display_name": "Jordan Vance",
            "role": "buyer",
            "occupation": "Software Engineer",
            "annual_salary_usd": 185000,
            "terms_accepted": True,
            "e_signature": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==",
        },
    )
    assert res.status_code == 200
    body = res.json()
    profile = body["profile"]
    assert profile["occupation"] == "Software Engineer"
    assert profile["annual_salary_usd"] == 185000
    assert profile["terms_accepted"] is True
    assert profile["terms_accepted_at"] is not None
    assert profile["has_e_signature"] is True

