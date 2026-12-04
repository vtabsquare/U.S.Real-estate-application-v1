"""Identity and role-management domain service."""

import logging
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from app.core.errors import NotFoundError
from app.core.policy import Role
from app.core.state_store import load_json_state, save_json_state
from app.modules.audit.service import AuditService
from app.modules.identity.models import AccountStatus, BuyerPreferences, UserProfile

logger = logging.getLogger(__name__)


class IdentityService:
    """Manages user profiles and server-side role assignments."""

    def __init__(
        self, audit_service: AuditService, supabase_client: Any = None
    ) -> None:
        self._profiles: dict[UUID, UserProfile] = {}
        self._audit = audit_service
        self._sb = supabase_client
        self._hydrate_state()

    def _hydrate_state(self) -> None:
        raw = load_json_state("identity_state")
        if isinstance(raw, list):
            for item in raw:
                try:
                    rec = UserProfile(**item)
                    self._profiles[rec.id] = rec
                except Exception:
                    continue
        if self._sb is not None:
            self._hydrate_from_supabase()

    def _hydrate_from_supabase(self) -> None:
        try:
            role_code_by_id: dict[Any, Role] = {}
            for r in self._sb.select_rows("roles", "select=id,code"):
                try:
                    role_code_by_id[r["id"]] = Role(str(r["code"]))
                except Exception:
                    continue
            roles_by_user: dict[UUID, set[Role]] = {}
            for ur in self._sb.select_rows("user_roles", "select=user_id,role_id"):
                try:
                    uid = UUID(str(ur["user_id"]))
                    role = role_code_by_id.get(ur["role_id"])
                    if role is not None:
                        roles_by_user.setdefault(uid, set()).add(role)
                except Exception:
                    continue
            for row in self._sb.select_rows("profiles", "select=*"):
                try:
                    uid = UUID(str(row["id"]))
                    existing = self._profiles.get(uid)
                    prefs_raw = row.get("preferences")
                    prefs = (
                        BuyerPreferences(**prefs_raw)
                        if isinstance(prefs_raw, dict) and prefs_raw
                        else (existing.preferences if existing else BuyerPreferences())
                    )
                    user_roles = roles_by_user.get(uid)
                    if not user_roles and existing:
                        user_roles = set(existing.roles)
                    if not user_roles:
                        user_roles = {Role.BUYER}
                    rec = UserProfile(
                        id=uid,
                        display_name=str(row.get("display_name") or (existing.display_name if existing else "User")),
                        email=row.get("email") if row.get("email") is not None else (existing.email if existing else None),
                        roles=frozenset(user_roles),
                        account_status=AccountStatus(str(row.get("account_status") or "active")),
                        address=row.get("address") if row.get("address") is not None else (existing.address if existing else None),
                        occupation=row.get("occupation") if row.get("occupation") is not None else (existing.occupation if existing else None),
                        annual_salary_usd=row.get("annual_salary_usd") if row.get("annual_salary_usd") is not None else (existing.annual_salary_usd if existing else None),
                        terms_accepted=bool(row.get("terms_accepted")) if row.get("terms_accepted") is not None else (existing.terms_accepted if existing else False),
                        terms_accepted_at=row.get("terms_accepted_at") if row.get("terms_accepted_at") is not None else (existing.terms_accepted_at if existing else None),
                        e_signature=row.get("e_signature") if row.get("e_signature") is not None else (existing.e_signature if existing else None),
                        preferences=prefs,
                        created_at=row.get("created_at") or datetime.now(UTC),
                        updated_at=row.get("updated_at") or datetime.now(UTC),
                    )
                    self._profiles[uid] = rec
                except Exception as exc:
                    logger.debug("Skipping malformed profile row: %s", exc)
        except Exception as exc:
            logger.debug("Supabase profile hydration skipped: %s", type(exc).__name__)

    def _persist_state(self) -> None:
        save_json_state(
            "identity_state",
            [p.model_dump(mode="json") for p in self._profiles.values()],
        )

    def _persist_profile_db(self, profile: UserProfile) -> None:
        self._persist_state()
        if self._sb is None:
            return
        base_payload = {
            "id": str(profile.id),
            "display_name": profile.display_name,
            "account_status": profile.account_status.value,
            "created_at": profile.created_at.isoformat(),
            "updated_at": profile.updated_at.isoformat(),
        }
        full_payload = {
            **base_payload,
            "email": profile.email,
            "address": profile.address,
            "occupation": profile.occupation,
            "annual_salary_usd": profile.annual_salary_usd,
            "terms_accepted": profile.terms_accepted,
            "terms_accepted_at": profile.terms_accepted_at.isoformat() if profile.terms_accepted_at else None,
            "e_signature": profile.e_signature,
            "preferences": profile.preferences.model_dump(mode="json")
            if profile.preferences is not None
            else None,
        }
        try:
            self._sb.upsert_row("profiles", full_payload)
        except Exception:
            try:
                self._sb.upsert_row("profiles", base_payload)
            except Exception as exc:
                logger.debug("Supabase profile sync skipped: %s", type(exc).__name__)

    def upsert_profile(
        self,
        *,
        user_id: UUID,
        email: str | None,
        display_name: str,
        account_status: AccountStatus = AccountStatus.ACTIVE,
        roles: frozenset[Role] = frozenset({Role.BUYER}),
        address: str | None = None,
        occupation: str | None = None,
        annual_salary_usd: int | None = None,
        terms_accepted: bool = False,
        terms_accepted_at: datetime | None = None,
        e_signature: str | None = None,
        preferences: BuyerPreferences | None = None,
    ) -> UserProfile:
        profile = UserProfile(
            id=user_id,
            email=email,
            display_name=display_name,
            account_status=account_status,
            roles=roles,
            address=address,
            occupation=occupation,
            annual_salary_usd=annual_salary_usd,
            terms_accepted=terms_accepted,
            terms_accepted_at=terms_accepted_at,
            e_signature=e_signature,
            preferences=preferences,
        )
        self._profiles[user_id] = profile
        self._persist_profile_db(profile)
        return profile

    def get_profile(self, user_id: UUID) -> UserProfile:
        profile = self._profiles.get(user_id)
        if profile is None:
            raise NotFoundError("User profile not found.")
        return profile

    def list_profiles(self) -> list[UserProfile]:
        return list(self._profiles.values())

    def update_own_display_name(self, user_id: UUID, display_name: str) -> UserProfile:
        profile = self.get_profile(user_id)
        updated = profile.model_copy(
            update={"display_name": display_name.strip(), "updated_at": datetime.now(UTC)}
        )
        self._profiles[user_id] = updated
        self._persist_profile_db(updated)
        self._audit.record(
            actor_user_id=user_id,
            action="profile.update_own",
            resource_type="profile",
            resource_id=str(user_id),
            outcome="success",
        )
        return updated

    def update_own_preferences(
        self, user_id: UUID, preferences: BuyerPreferences
    ) -> UserProfile:
        profile = self.get_profile(user_id)
        cleaned = BuyerPreferences(
            preferred_areas=[a.strip() for a in preferences.preferred_areas if a.strip()],
            preferred_types=[t.strip() for t in preferences.preferred_types if t.strip()],
            min_budget_usd=preferences.min_budget_usd,
            max_budget_usd=preferences.max_budget_usd,
            min_bedrooms=preferences.min_bedrooms,
            notes=preferences.notes.strip() if preferences.notes else None,
        )
        updated = profile.model_copy(
            update={"preferences": cleaned, "updated_at": datetime.now(UTC)}
        )
        self._profiles[user_id] = updated
        self._persist_profile_db(updated)
        self._audit.record(
            actor_user_id=user_id,
            action="profile.preferences_updated",
            resource_type="profile",
            resource_id=str(user_id),
            outcome="success",
        )
        return updated

    _STATE_NAMES: dict[str, str] = {
        "al": "alabama", "ak": "alaska", "az": "arizona", "ar": "arkansas",
        "ca": "california", "co": "colorado", "ct": "connecticut", "de": "delaware",
        "fl": "florida", "ga": "georgia", "hi": "hawaii", "id": "idaho",
        "il": "illinois", "in": "indiana", "ia": "iowa", "ks": "kansas",
        "ky": "kentucky", "la": "louisiana", "me": "maine", "md": "maryland",
        "ma": "massachusetts", "mi": "michigan", "mn": "minnesota", "ms": "mississippi",
        "mo": "missouri", "mt": "montana", "ne": "nebraska", "nv": "nevada",
        "nh": "new hampshire", "nj": "new jersey", "nm": "new mexico", "ny": "new york",
        "nc": "north carolina", "nd": "north dakota", "oh": "ohio", "ok": "oklahoma",
        "or": "oregon", "pa": "pennsylvania", "ri": "rhode island", "sc": "south carolina",
        "sd": "south dakota", "tn": "tennessee", "tx": "texas", "ut": "utah",
        "vt": "vermont", "va": "virginia", "wa": "washington", "wv": "west virginia",
        "wi": "wisconsin", "wy": "wyoming", "dc": "district of columbia",
    }

    def list_matching_buyers(
        self,
        *,
        city: str,
        state: str,
        property_type: str,
        zip_code: str = "",
        address_line1: str = "",
    ) -> list[UserProfile]:
        """Return active buyer profiles whose preferences match location (city/state/zip/address) or type."""
        city_l = city.strip().lower()
        state_l = state.strip().lower()
        zip_l = zip_code.strip().lower()
        addr_l = address_line1.strip().lower()
        type_l = property_type.strip().lower()
        state_full = self._STATE_NAMES.get(state_l, "")
        location_tokens = [
            tok
            for tok in (city_l, state_l, state_full, zip_l, addr_l, f"{city_l}, {state_l}")
            if tok
        ]
        matches: list[UserProfile] = []
        for profile in self._profiles.values():
            if profile.account_status != AccountStatus.ACTIVE:
                continue
            if (Role.BUYER not in profile.roles and Role.ADMIN not in profile.roles) or profile.preferences is None:
                continue
            raw_areas = [a.strip().lower() for a in profile.preferences.preferred_areas if a.strip()]
            areas: list[str] = []
            for entry in raw_areas:
                areas.append(entry)
                for part in entry.split(","):
                    cleaned_part = part.strip()
                    if cleaned_part and cleaned_part not in areas:
                        areas.append(cleaned_part)
            types = [t.strip().lower() for t in profile.preferences.preferred_types if t.strip()]
            area_match = any(
                a == tok or (len(a) >= 2 and (a in tok or (len(tok) >= 2 and tok in a)))
                for a in areas
                for tok in location_tokens
            )
            type_match = any(t == type_l or t in type_l or type_l in t for t in types)
            if area_match or type_match:
                matches.append(profile)
        return matches

    def change_role(
        self,
        *,
        actor_user_id: UUID,
        target_user_id: UUID,
        role: Role,
        action: str,
        reason: str,
    ) -> UserProfile:
        profile = self.get_profile(target_user_id)
        new_roles = set(profile.roles)
        if action == "assign":
            new_roles.add(role)
        else:
            new_roles.discard(role)

        updated = profile.model_copy(
            update={"roles": frozenset(new_roles), "updated_at": datetime.now(UTC)}
        )
        self._profiles[target_user_id] = updated
        self._persist_profile_db(updated)
        self._audit.record(
            actor_user_id=actor_user_id,
            action=f"role.{action}",
            resource_type="profile",
            resource_id=str(target_user_id),
            outcome="success",
            reason_code=reason,
            metadata={"role": role.value},
        )
        return updated

    def change_account_status(
        self,
        *,
        actor_user_id: UUID,
        target_user_id: UUID,
        status: AccountStatus,
        reason: str,
    ) -> UserProfile:
        profile = self.get_profile(target_user_id)
        updated = profile.model_copy(
            update={"account_status": status, "updated_at": datetime.now(UTC)}
        )
        self._profiles[target_user_id] = updated
        self._persist_profile_db(updated)
        self._audit.record(
            actor_user_id=actor_user_id,
            action="profile.status_changed",
            resource_type="profile",
            resource_id=str(target_user_id),
            outcome="success",
            reason_code=reason,
            metadata={"account_status": status.value},
        )
        return updated
