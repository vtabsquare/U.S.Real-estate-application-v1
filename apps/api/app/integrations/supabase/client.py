"""Backend-only Supabase Auth & PostgREST client (uses service_role key on server only)."""

import threading
import time
from typing import Any
from uuid import UUID

import httpx

from app.core.config import Settings
from app.core.errors import AppError, AuthenticationError
from app.core.policy import Role
from app.modules.identity.models import AccountStatus, UserProfile

_HTTP_CLIENTS: dict[tuple[str, str], httpx.Client] = {}
_HTTP_CLIENTS_LOCK = threading.Lock()
_PROFILE_CACHE: dict[tuple[str, UUID], tuple[UserProfile, float]] = {}
_PROFILE_CACHE_TTL_SECONDS = 15.0
_VERIFIED_BUCKETS: set[tuple[str, str]] = set()


def _get_pooled_client(base_url: str, service_key: str) -> httpx.Client:
    key = (base_url, service_key)
    with _HTTP_CLIENTS_LOCK:
        client = _HTTP_CLIENTS.get(key)
        if client is None or client.is_closed:
            client = httpx.Client(
                timeout=15.0,
                limits=httpx.Limits(max_keepalive_connections=20, max_connections=50),
            )
            _HTTP_CLIENTS[key] = client
        return client


class SupabaseBackendClient:
    """Thin, backend-only HTTP client for Supabase Auth & PostgREST."""

    def __init__(self, settings: Settings) -> None:
        self._base_url = settings.SUPABASE_URL.rstrip("/")
        self._anon_key = settings.SUPABASE_ANON_KEY
        self._service_key = settings.SUPABASE_SERVICE_ROLE_KEY
        self._media_bucket = settings.SUPABASE_MEDIA_BUCKET
        self._http = _get_pooled_client(self._base_url, self._service_key)

    def _service_headers(self) -> dict[str, str]:
        return {
            "apikey": self._service_key,
            "Authorization": f"Bearer {self._service_key}",
            "Content-Type": "application/json",
        }

    def create_auth_user(self, *, email: str, password: str, display_name: str) -> UUID:
        """Create a confirmed user in Supabase Auth via admin API."""
        res = self._http.post(
            f"{self._base_url}/auth/v1/admin/users",
            headers=self._service_headers(),
            json={
                "email": email,
                "password": password,
                "email_confirm": True,
                "user_metadata": {"display_name": display_name},
            },
            timeout=15.0,
        )
        if res.status_code >= 400:
            detail = res.json().get("msg") or res.json().get("message") or "Registration failed."
            raise AppError(code="SUPABASE_AUTH_ERROR", message=str(detail), status_code=400)
        return UUID(str(res.json()["id"]))

    def sign_in_with_password(self, *, email: str, password: str) -> tuple[str, UUID]:
        """Sign in via Supabase Auth password grant and return (access_token, user_id)."""
        res = self._http.post(
            f"{self._base_url}/auth/v1/token?grant_type=password",
            headers={"apikey": self._anon_key, "Content-Type": "application/json"},
            json={"email": email, "password": password},
            timeout=15.0,
        )
        if res.status_code >= 400:
            raise AuthenticationError("Invalid email or password.")
        data = res.json()
        return str(data["access_token"]), UUID(str(data["user"]["id"]))

    def upsert_profile_and_role(
        self,
        *,
        user_id: UUID,
        display_name: str,
        role: Role,
        account_status: AccountStatus = AccountStatus.ACTIVE,
    ) -> UserProfile:
        """Persist profile and initial role in public.profiles and public.user_roles."""
        _PROFILE_CACHE.pop((self._base_url, user_id), None)
        prof_res = self._http.post(
            f"{self._base_url}/rest/v1/profiles",
            headers={
                **self._service_headers(),
                "Prefer": "resolution=merge-duplicates,return=representation",
            },
            json={
                "id": str(user_id),
                "display_name": display_name,
                "account_status": account_status.value,
            },
            timeout=15.0,
        )
        prof_res.raise_for_status()

        role_res = self._http.get(
            f"{self._base_url}/rest/v1/roles?code=eq.{role.value}&select=id",
            headers=self._service_headers(),
            timeout=15.0,
        )
        role_res.raise_for_status()
        role_rows = role_res.json()
        if role_rows:
            role_id = role_rows[0]["id"]
            self._http.post(
                f"{self._base_url}/rest/v1/user_roles",
                headers={**self._service_headers(), "Prefer": "resolution=ignore-duplicates"},
                json={"user_id": str(user_id), "role_id": role_id},
                timeout=15.0,
            ).raise_for_status()

        return self.get_profile(user_id, bypass_cache=True)

    def get_profile(self, user_id: UUID, *, bypass_cache: bool = False) -> UserProfile:
        """Load profile + active roles from Supabase PostgreSQL with short-lived caching."""
        cache_key = (self._base_url, user_id)
        if not bypass_cache:
            cached = _PROFILE_CACHE.get(cache_key)
            if cached is not None and (time.monotonic() - cached[1]) < _PROFILE_CACHE_TTL_SECONDS:
                return cached[0]

        res = self._http.get(
            f"{self._base_url}/rest/v1/profiles?id=eq.{user_id}&select=id,display_name,account_status,created_at,updated_at",
            headers=self._service_headers(),
            timeout=15.0,
        )
        res.raise_for_status()
        rows: list[dict[str, Any]] = res.json()
        if not rows:
            raise AuthenticationError("User profile not found in Supabase.")

        row = rows[0]
        roles_res = self._http.get(
            f"{self._base_url}/rest/v1/user_roles?user_id=eq.{user_id}&revoked_at=is.null&select=roles(code)",
            headers=self._service_headers(),
            timeout=15.0,
        )
        roles_res.raise_for_status()
        assigned_roles: set[Role] = set()
        for item in roles_res.json():
            role_obj = item.get("roles")
            if isinstance(role_obj, dict) and role_obj.get("code"):
                assigned_roles.add(Role(str(role_obj["code"])))
        if not assigned_roles:
            assigned_roles.add(Role.BUYER)

        profile = UserProfile(
            id=UUID(str(row["id"])),
            display_name=str(row["display_name"]),
            account_status=AccountStatus(str(row["account_status"])),
            roles=frozenset(assigned_roles),
            created_at=row["created_at"],
            updated_at=row["updated_at"],
        )
        _PROFILE_CACHE[cache_key] = (profile, time.monotonic())
        return profile

    def record_audit_event(
        self,
        *,
        actor_user_id: UUID | None,
        action: str,
        resource_type: str,
        resource_id: str,
        outcome: str,
        correlation_id: str,
        reason_code: str | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> None:
        """Append an audit event to public.audit_events."""
        self._http.post(
            f"{self._base_url}/rest/v1/audit_events",
            headers=self._service_headers(),
            json={
                "actor_user_id": str(actor_user_id) if actor_user_id else None,
                "action": action,
                "resource_type": resource_type,
                "resource_id": resource_id,
                "outcome": outcome,
                "reason_code": reason_code,
                "correlation_id": correlation_id,
                "metadata": metadata or {},
            },
            timeout=10.0,
        )

    def ensure_media_bucket(self) -> None:
        """Ensure the public-listing image bucket exists in Supabase Storage."""
        bucket_key = (self._base_url, self._media_bucket)
        if bucket_key in _VERIFIED_BUCKETS:
            return
        res = self._http.get(
            f"{self._base_url}/storage/v1/bucket/{self._media_bucket}",
            headers=self._service_headers(),
            timeout=10.0,
        )
        if res.status_code == 200:
            _VERIFIED_BUCKETS.add(bucket_key)
            return
        self._http.post(
            f"{self._base_url}/storage/v1/bucket",
            headers=self._service_headers(),
            json={"id": self._media_bucket, "name": self._media_bucket, "public": True},
            timeout=10.0,
        )
        _VERIFIED_BUCKETS.add(bucket_key)

    def upload_media_object(
        self, *, object_key: str, content: bytes, content_type: str
    ) -> str:
        """Upload image bytes to Supabase Storage and return its public URL."""
        self.ensure_media_bucket()
        res = self._http.post(
            f"{self._base_url}/storage/v1/object/{self._media_bucket}/{object_key}",
            headers={
                "apikey": self._service_key,
                "Authorization": f"Bearer {self._service_key}",
                "Content-Type": content_type,
                "x-upsert": "true",
            },
            content=content,
            timeout=30.0,
        )
        if res.status_code >= 400:
            raise AppError(
                code="STORAGE_UPLOAD_FAILED",
                message="Failed to upload image to Supabase Storage.",
                status_code=502,
            )
        return f"{self._base_url}/storage/v1/object/public/{self._media_bucket}/{object_key}"

    def download_storage_object(self, *, object_key: str) -> bytes:
        """Download object bytes from Supabase Storage using service_role credentials."""
        res = self._http.get(
            f"{self._base_url}/storage/v1/object/{self._media_bucket}/{object_key}",
            headers={
                "apikey": self._service_key,
                "Authorization": f"Bearer {self._service_key}",
            },
            timeout=30.0,
        )
        if res.status_code >= 400:
            raise AppError(
                code="STORAGE_DOWNLOAD_FAILED",
                message="Document attachment could not be retrieved from storage.",
                status_code=404,
            )
        return bytes(res.content)

    # ------------------------------------------------------------------
    # Generic PostgREST helpers for domain persistence
    # ------------------------------------------------------------------
    def select_rows(self, table: str, query: str = "select=*") -> list[dict[str, Any]]:
        res = self._http.get(
            f"{self._base_url}/rest/v1/{table}?{query}",
            headers=self._service_headers(),
            timeout=15.0,
        )
        res.raise_for_status()
        data: list[dict[str, Any]] = res.json()
        return data

    def upsert_row(self, table: str, payload: dict[str, Any]) -> None:
        res = self._http.post(
            f"{self._base_url}/rest/v1/{table}",
            headers={**self._service_headers(), "Prefer": "resolution=merge-duplicates"},
            json=payload,
            timeout=15.0,
        )
        res.raise_for_status()

    def delete_row(self, table: str, match_query: str) -> None:
        res = self._http.delete(
            f"{self._base_url}/rest/v1/{table}?{match_query}",
            headers=self._service_headers(),
            timeout=15.0,
        )
        res.raise_for_status()
