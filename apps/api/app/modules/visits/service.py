"""Buyer interest, property visit scheduling, feedback quotations, and Gemini analytics."""

import json
import logging
import threading
from datetime import UTC, datetime
from enum import StrEnum
from typing import Any, Literal
from uuid import UUID, uuid4

import httpx
from pydantic import BaseModel, ConfigDict, Field

from app.core.config import Settings
from app.core.errors import AppError, AuthorizationError, NotFoundError
from app.core.policy import Role
from app.core.state_store import load_json_state, save_json_state
from app.modules.audit.service import AuditService
from app.modules.identity.models import UserProfile
from app.modules.identity.service import IdentityService
from app.modules.notifications.service import NotificationService
from app.modules.properties.service import PropertyService
from app.modules.wishlist.service import WishlistService

logger = logging.getLogger(__name__)


class VisitStatus(StrEnum):
    SCHEDULED = "scheduled"
    CONFIRMED = "confirmed"
    RESCHEDULE_REQUESTED = "reschedule_requested"
    COMPLETED = "completed"
    CANCELLED = "cancelled"


class BuyerInterestStance(StrEnum):
    INTERESTED = "interested"
    OSCILLATING = "oscillating"
    NOT_INTERESTED = "not_interested"


class PropertyInterestRecord(BaseModel):
    id: UUID = Field(default_factory=uuid4)
    property_id: UUID
    buyer_id: UUID
    buyer_name: str
    buyer_email: str | None = None
    note: str | None = None
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))


class PropertyVisitRecord(BaseModel):
    id: UUID = Field(default_factory=uuid4)
    property_id: UUID
    property_title: str | None = None
    buyer_id: UUID
    buyer_name: str
    buyer_email: str | None = None
    scheduled_at: datetime
    status: VisitStatus = VisitStatus.SCHEDULED
    admin_notes: str | None = None
    buyer_note: str | None = None
    requested_reschedule_at: datetime | None = None
    has_visited: bool | None = None
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(UTC))


class VisitFeedbackRecord(BaseModel):
    id: UUID = Field(default_factory=uuid4)
    visit_id: UUID
    property_id: UUID
    buyer_id: UUID
    buyer_name: str
    buyer_email: str | None = None
    has_visited: bool = True
    condition_rating: int = Field(ge=1, le=5)
    location_rating: int = Field(ge=1, le=5)
    interest_stance: BuyerInterestStance
    quotation_usd: int = Field(gt=0)
    financing_ready: bool = True
    comments: str = ""
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))


class MarkInterestedRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    note: str | None = Field(default=None, max_length=500)


class ScheduleVisitRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    property_id: UUID
    buyer_id: UUID
    scheduled_at: datetime
    admin_notes: str | None = Field(default=None, max_length=500)


class BuyerVisitResponseRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action: Literal["confirm", "reschedule"]
    requested_reschedule_at: datetime | None = None
    buyer_note: str | None = Field(default=None, max_length=500)


class VisitFeedbackCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    has_visited: bool = True
    condition_rating: int = Field(ge=1, le=5)
    location_rating: int = Field(ge=1, le=5)
    interest_stance: BuyerInterestStance
    quotation_usd: int = Field(gt=0)
    financing_ready: bool = True
    comments: str = Field(default="", max_length=2000)


class PropertyVisitAnalyticsResponse(BaseModel):
    property_id: UUID
    property_title: str
    seller_asking_price_usd: float
    total_interested: int
    total_visits: int
    total_feedbacks: int
    average_quotation_usd: float | None = None
    min_quotation_usd: int | None = None
    max_quotation_usd: int | None = None
    interested_buyers: list[dict[str, Any]] = Field(default_factory=list)
    oscillating_buyers: list[dict[str, Any]] = Field(default_factory=list)
    not_interested_buyers: list[dict[str, Any]] = Field(default_factory=list)
    recommended_invite_buyer_ids: list[UUID] = Field(default_factory=list)
    ai_summary: str
    negotiation_recommendation: str
    ai_grouping_insight: str
    ai_suggested_price_usd: float | None = None
    ai_suggested_price_cents: int | None = None
    analysis_source: Literal["gemini", "local_heuristic"] = "local_heuristic"


class VisitService:
    """Manages buyer property interest, scheduled visits, visit feedback, and AI analytics."""

    def __init__(
        self,
        *,
        property_service: PropertyService,
        identity_service: IdentityService,
        notification_service: NotificationService,
        wishlist_service: WishlistService,
        audit_service: AuditService,
        settings: Settings,
        sb_client: Any = None,
    ) -> None:
        self._properties = property_service
        self._identity = identity_service
        self._notifications = notification_service
        self._wishlist = wishlist_service
        self._audit = audit_service
        self._settings = settings
        self._sb = sb_client
        self._lock = threading.Lock()
        self._interests: dict[tuple[UUID, UUID], PropertyInterestRecord] = {}
        self._visits: dict[UUID, PropertyVisitRecord] = {}
        self._feedbacks: dict[UUID, VisitFeedbackRecord] = {}
        self._analytics_cache: dict[UUID, dict[str, Any]] = {}
        self._hydrate_state()

    def _hydrate_state(self) -> None:
        raw = load_json_state("visit_state")
        if isinstance(raw, dict):
            try:
                for item in raw.get("interests", []):
                    rec = PropertyInterestRecord(**item)
                    self._interests[(rec.property_id, rec.buyer_id)] = rec
                for item in raw.get("visits", []):
                    rec = PropertyVisitRecord(**item)
                    self._visits[rec.id] = rec
                for item in raw.get("feedbacks", []):
                    rec = VisitFeedbackRecord(**item)
                    self._feedbacks[rec.id] = rec
                raw_cache = raw.get("analytics_cache", {})
                if isinstance(raw_cache, dict):
                    for pid_str, cached_payload in raw_cache.items():
                        try:
                            self._analytics_cache[UUID(pid_str)] = dict(cached_payload)
                        except Exception:
                            continue
            except Exception as exc:
                logger.warning("Visit state hydration skipped: %s", type(exc).__name__)
        if self._sb is not None:
            self._hydrate_from_supabase()

    def _hydrate_from_supabase(self) -> None:
        try:
            for row in self._sb.select_rows("property_interests", "select=*"):
                try:
                    rec = PropertyInterestRecord(**row)
                    self._interests[(rec.property_id, rec.buyer_id)] = rec
                except Exception:
                    continue
            for row in self._sb.select_rows("property_visits", "select=*"):
                try:
                    rec = PropertyVisitRecord(**row)
                    self._visits[rec.id] = rec
                except Exception:
                    continue
            for row in self._sb.select_rows("visit_feedbacks", "select=*"):
                try:
                    rec = VisitFeedbackRecord(**row)
                    self._feedbacks[rec.id] = rec
                except Exception:
                    continue
            for row in self._sb.select_rows("visit_analytics_cache", "select=*"):
                try:
                    pid = UUID(str(row["property_id"]))
                    payload = row.get("payload")
                    if isinstance(payload, dict):
                        self._analytics_cache[pid] = payload
                except Exception:
                    continue
        except Exception as exc:
            logger.debug("Visit Supabase hydration skipped: %s", type(exc).__name__)

    def _persist_interest_db(self, rec: PropertyInterestRecord) -> None:
        if self._sb is None:
            return
        try:
            self._sb.upsert_row(
                "property_interests",
                {
                    "id": str(rec.id),
                    "property_id": str(rec.property_id),
                    "buyer_id": str(rec.buyer_id),
                    "buyer_name": rec.buyer_name,
                    "buyer_email": rec.buyer_email,
                    "note": rec.note,
                    "created_at": rec.created_at.isoformat(),
                },
            )
        except Exception as exc:
            logger.debug("Supabase interest sync skipped: %s", type(exc).__name__)

    def _persist_visit_db(self, v: PropertyVisitRecord) -> None:
        if self._sb is None:
            return
        try:
            self._sb.upsert_row(
                "property_visits",
                {
                    "id": str(v.id),
                    "property_id": str(v.property_id),
                    "buyer_id": str(v.buyer_id),
                    "buyer_name": v.buyer_name,
                    "buyer_email": v.buyer_email,
                    "scheduled_at": v.scheduled_at.isoformat(),
                    "status": v.status.value,
                    "admin_notes": v.admin_notes,
                    "buyer_note": v.buyer_note,
                    "requested_reschedule_at": v.requested_reschedule_at.isoformat()
                    if v.requested_reschedule_at
                    else None,
                    "has_visited": v.has_visited,
                    "created_at": v.created_at.isoformat(),
                    "updated_at": v.updated_at.isoformat(),
                },
            )
        except Exception as exc:
            logger.debug("Supabase visit sync skipped: %s", type(exc).__name__)

    def _persist_feedback_db(self, f: VisitFeedbackRecord) -> None:
        if self._sb is None:
            return
        try:
            self._sb.upsert_row(
                "visit_feedbacks",
                {
                    "id": str(f.id),
                    "visit_id": str(f.visit_id),
                    "property_id": str(f.property_id),
                    "buyer_id": str(f.buyer_id),
                    "buyer_name": f.buyer_name,
                    "buyer_email": f.buyer_email,
                    "has_visited": f.has_visited,
                    "condition_rating": f.condition_rating,
                    "location_rating": f.location_rating,
                    "interest_stance": f.interest_stance.value,
                    "quotation_usd": f.quotation_usd,
                    "financing_ready": f.financing_ready,
                    "comments": f.comments,
                    "created_at": f.created_at.isoformat(),
                },
            )
        except Exception as exc:
            logger.debug("Supabase feedback sync skipped: %s", type(exc).__name__)

    def _persist_analytics_db(self, property_id: UUID, payload: dict[str, Any]) -> None:
        if self._sb is None:
            return
        try:
            self._sb.upsert_row(
                "visit_analytics_cache",
                {
                    "property_id": str(property_id),
                    "payload": payload,
                    "updated_at": datetime.now(UTC).isoformat(),
                },
            )
        except Exception as exc:
            logger.debug("Supabase analytics cache sync skipped: %s", type(exc).__name__)

    def _persist_state(self) -> None:
        with self._lock:
            payload = {
                "interests": [r.model_dump(mode="json") for r in self._interests.values()],
                "visits": [v.model_dump(mode="json") for v in self._visits.values()],
                "feedbacks": [f.model_dump(mode="json") for f in self._feedbacks.values()],
                "analytics_cache": {
                    str(pid): data for pid, data in self._analytics_cache.items()
                },
            }
        save_json_state("visit_state", payload)

    def _admin_ids(self) -> list[UUID]:
        return [p.id for p in self._identity.list_profiles() if Role.ADMIN in p.roles]

    def mark_interested(
        self, *, property_id: UUID, buyer: UserProfile, note: str | None = None
    ) -> PropertyInterestRecord:
        prop = self._properties.get_public_property(property_id)
        key = (property_id, buyer.id)
        with self._lock:
            existing = self._interests.get(key)
            if existing is not None:
                if note:
                    updated = existing.model_copy(update={"note": note.strip()})
                    self._interests[key] = updated
                else:
                    return existing
            else:
                record = PropertyInterestRecord(
                    property_id=property_id,
                    buyer_id=buyer.id,
                    buyer_name=buyer.display_name,
                    buyer_email=buyer.email,
                    note=note.strip() if note else None,
                )
                self._interests[key] = record
        self._persist_state()
        self._persist_interest_db(updated if existing is not None else record)
        if existing is not None:
            return updated

        for admin_id in self._admin_ids():
            self._notifications.notify(
                user_id=admin_id,
                category="buyer_interest",
                title="Buyer Marked Interested",
                message=f"{buyer.display_name} marked interest in '{prop.title}'.",
                resource_type="property",
                resource_id=str(property_id),
            )
        self._audit.record(
            actor_user_id=buyer.id,
            action="property.buyer_interested",
            resource_type="property",
            resource_id=str(property_id),
            outcome="success",
        )
        return record

    def list_interests_for_buyer(self, buyer_id: UUID) -> list[PropertyInterestRecord]:
        with self._lock:
            return [r for (_, bid), r in self._interests.items() if bid == buyer_id]

    def list_admin_interests_and_wishlists(self) -> dict[str, Any]:
        with self._lock:
            interests = sorted(
                self._interests.values(), key=lambda r: r.created_at, reverse=True
            )

        interest_items: list[dict[str, Any]] = []
        for item in interests:
            try:
                prop = self._properties.get_for_admin(item.property_id)
                prop_title = prop.title
                prop_city = f"{prop.city}, {prop.state}"
                prop_status = prop.status.value
            except NotFoundError:
                prop_title = "Property"
                prop_city = ""
                prop_status = "unknown"
            interest_items.append(
                {
                    **item.model_dump(mode="json"),
                    "property_title": prop_title,
                    "property_location": prop_city,
                    "property_status": prop_status,
                }
            )

        wishlist_items: list[dict[str, Any]] = []
        for prop in self._properties.list_all_for_admin():
            user_ids = self._wishlist.users_for_property(prop.id)
            for uid in user_ids:
                try:
                    buyer = self._identity.get_profile(uid)
                    buyer_name = buyer.display_name
                    buyer_email = buyer.email
                    occupation = buyer.occupation
                except NotFoundError:
                    buyer_name = f"Buyer {str(uid)[:6]}"
                    buyer_email = None
                    occupation = None
                wishlist_items.append(
                    {
                        "property_id": str(prop.id),
                        "property_title": prop.title,
                        "property_location": f"{prop.city}, {prop.state}",
                        "property_status": prop.status.value,
                        "buyer_id": str(uid),
                        "buyer_name": buyer_name,
                        "buyer_email": buyer_email,
                        "buyer_occupation": occupation,
                    }
                )

        return {"interests": interest_items, "wishlists": wishlist_items}

    def schedule_visit(
        self, *, admin_id: UUID, payload: ScheduleVisitRequest
    ) -> PropertyVisitRecord:
        prop = self._properties.get_for_admin(payload.property_id)
        buyer = self._identity.get_profile(payload.buyer_id)
        now = datetime.now(UTC)
        scheduled_utc = (
            payload.scheduled_at.astimezone(UTC)
            if payload.scheduled_at.tzinfo is not None
            else payload.scheduled_at.replace(tzinfo=UTC)
        )
        visit = PropertyVisitRecord(
            property_id=prop.id,
            property_title=prop.title,
            buyer_id=buyer.id,
            buyer_name=buyer.display_name,
            buyer_email=buyer.email,
            scheduled_at=scheduled_utc,
            status=VisitStatus.SCHEDULED,
            admin_notes=payload.admin_notes.strip() if payload.admin_notes else None,
            created_at=now,
            updated_at=now,
        )
        with self._lock:
            self._visits[visit.id] = visit
        self._persist_state()
        self._persist_visit_db(visit)

        self._notifications.notify(
            user_id=buyer.id,
            category="visit_scheduled",
            title="Property Visit Scheduled",
            message=(
                f"Your visit for '{prop.title}' is scheduled for "
                f"{scheduled_utc.strftime('%Y-%m-%d %H:%M UTC')}. Confirm or reschedule in your Buyer Hub."
            ),
            resource_type="property",
            resource_id=str(prop.id),
        )
        self._audit.record(
            actor_user_id=admin_id,
            action="visit.scheduled",
            resource_type="visit",
            resource_id=str(visit.id),
            outcome="success",
            metadata={"property_id": str(prop.id), "buyer_id": str(buyer.id)},
        )
        return visit

    def respond_to_visit(
        self,
        *,
        visit_id: UUID,
        buyer: UserProfile,
        payload: BuyerVisitResponseRequest,
    ) -> PropertyVisitRecord:
        with self._lock:
            visit = self._visits.get(visit_id)
            if visit is None:
                raise NotFoundError("Visit not found.")
            if visit.buyer_id != buyer.id:
                raise AuthorizationError("You can only respond to your own property visit.")
            if payload.action == "confirm":
                updated = visit.model_copy(
                    update={
                        "status": VisitStatus.CONFIRMED,
                        "buyer_note": payload.buyer_note.strip() if payload.buyer_note else None,
                        "updated_at": datetime.now(UTC),
                    }
                )
            else:
                if payload.requested_reschedule_at is None:
                    raise AppError(
                        code="RESCHEDULE_DATE_REQUIRED",
                        message="Please specify a preferred reschedule date and time.",
                    )
                req_dt = (
                    payload.requested_reschedule_at.astimezone(UTC)
                    if payload.requested_reschedule_at.tzinfo is not None
                    else payload.requested_reschedule_at.replace(tzinfo=UTC)
                )
                updated = visit.model_copy(
                    update={
                        "status": VisitStatus.RESCHEDULE_REQUESTED,
                        "requested_reschedule_at": req_dt,
                        "buyer_note": payload.buyer_note.strip() if payload.buyer_note else None,
                        "updated_at": datetime.now(UTC),
                    }
                )
            self._visits[visit_id] = updated
        self._persist_state()
        self._persist_visit_db(updated)

        for admin_id in self._admin_ids():
            self._notifications.notify(
                user_id=admin_id,
                category="visit_response",
                title=(
                    "Buyer Confirmed Visit"
                    if payload.action == "confirm"
                    else "Buyer Requested Visit Reschedule"
                ),
                message=(
                    f"{buyer.display_name} {'confirmed' if payload.action == 'confirm' else 'requested reschedule for'} "
                    f"visit to '{updated.property_title or updated.property_id}'."
                ),
                resource_type="property",
                resource_id=str(updated.property_id),
            )
        return updated

    def submit_visit_feedback(
        self,
        *,
        visit_id: UUID,
        buyer: UserProfile,
        payload: VisitFeedbackCreateRequest,
    ) -> VisitFeedbackRecord:
        with self._lock:
            visit = self._visits.get(visit_id)
            if visit is None:
                raise NotFoundError("Visit not found.")
            if visit.buyer_id != buyer.id:
                raise AuthorizationError("You can only submit feedback for your own visit.")
            existing = next(
                (f for f in self._feedbacks.values() if f.visit_id == visit_id), None
            )
            if existing is not None:
                raise AppError(
                    code="FEEDBACK_EXISTS",
                    message="Feedback has already been submitted for this visit.",
                )
            updated_visit = visit.model_copy(
                update={
                    "has_visited": payload.has_visited,
                    "status": VisitStatus.COMPLETED,
                    "updated_at": datetime.now(UTC),
                }
            )
            self._visits[visit_id] = updated_visit
            feedback = VisitFeedbackRecord(
                visit_id=visit_id,
                property_id=visit.property_id,
                buyer_id=buyer.id,
                buyer_name=buyer.display_name,
                buyer_email=buyer.email,
                has_visited=payload.has_visited,
                condition_rating=payload.condition_rating,
                location_rating=payload.location_rating,
                interest_stance=payload.interest_stance,
                quotation_usd=payload.quotation_usd,
                financing_ready=payload.financing_ready,
                comments=payload.comments.strip(),
            )
            self._feedbacks[feedback.id] = feedback
        self._persist_state()
        self._persist_visit_db(updated_visit)
        self._persist_feedback_db(feedback)
        with self._lock:
            prop_quotes = [
                f.quotation_usd
                for f in self._feedbacks.values()
                if f.property_id == visit.property_id
            ]
        if prop_quotes:
            baseline_usd = round(sum(prop_quotes) / len(prop_quotes))
            if baseline_usd > 0:
                try:
                    self._properties.set_ai_suggested_price(
                        visit.property_id,
                        baseline_usd * 100,
                        note=f"Baseline AI price suggested from {len(prop_quotes)} buyer quotation(s).",
                    )
                except Exception:
                    pass

        for admin_id in self._admin_ids():
            self._notifications.notify(
                user_id=admin_id,
                category="visit_feedback",
                title="Visit Feedback & Buyer Quotation Submitted",
                message=(
                    f"{buyer.display_name} quoted ${payload.quotation_usd:,} "
                    f"({payload.interest_stance.value.replace('_', ' ')}) for "
                    f"'{visit.property_title or visit.property_id}'."
                ),
                resource_type="property",
                resource_id=str(visit.property_id),
            )
        self._audit.record(
            actor_user_id=buyer.id,
            action="visit.feedback_submitted",
            resource_type="visit",
            resource_id=str(visit_id),
            outcome="success",
            metadata={
                "property_id": str(visit.property_id),
                "quotation_usd": payload.quotation_usd,
                "interest_stance": payload.interest_stance.value,
            },
        )
        return feedback

    def list_visits_for_buyer(self, buyer_id: UUID) -> list[PropertyVisitRecord]:
        with self._lock:
            return sorted(
                (v for v in self._visits.values() if v.buyer_id == buyer_id),
                key=lambda v: v.created_at,
                reverse=True,
            )

    def list_feedbacks_for_buyer(self, buyer_id: UUID) -> list[VisitFeedbackRecord]:
        with self._lock:
            return [f for f in self._feedbacks.values() if f.buyer_id == buyer_id]

    def list_admin_visits(self, property_id: UUID | None = None) -> list[PropertyVisitRecord]:
        with self._lock:
            items = list(self._visits.values())
        if property_id is not None:
            items = [v for v in items if v.property_id == property_id]
        return sorted(items, key=lambda v: v.created_at, reverse=True)

    def list_admin_feedbacks(
        self, property_id: UUID | None = None
    ) -> list[VisitFeedbackRecord]:
        with self._lock:
            items = list(self._feedbacks.values())
        if property_id is not None:
            items = [f for f in items if f.property_id == property_id]
        return sorted(items, key=lambda f: f.created_at, reverse=True)

    def get_saved_analytics_if_any(
        self, property_id: UUID
    ) -> PropertyVisitAnalyticsResponse | None:
        """Return persisted AI analytics if previously run; auto-refresh if new feedbacks arrived."""
        self._properties.get_for_admin(property_id)
        with self._lock:
            cached = self._analytics_cache.get(property_id)
            current_fb_count = sum(
                1 for f in self._feedbacks.values() if f.property_id == property_id
            )
        if cached is None:
            return None
        if cached.get("total_feedbacks") == current_fb_count:
            return PropertyVisitAnalyticsResponse(**cached)
        return self.analyze_property_feedback_with_gemini(property_id)

    def analyze_property_feedback_with_gemini(
        self, property_id: UUID
    ) -> PropertyVisitAnalyticsResponse:
        prop = self._properties.get_for_admin(property_id)
        with self._lock:
            interests = [i for (pid, _), i in self._interests.items() if pid == property_id]
            visits = [v for v in self._visits.values() if v.property_id == property_id]
            feedbacks = [f for f in self._feedbacks.values() if f.property_id == property_id]

        quotes = [f.quotation_usd for f in feedbacks]
        avg_quote = round(sum(quotes) / len(quotes), 2) if quotes else None
        min_quote = min(quotes) if quotes else None
        max_quote = max(quotes) if quotes else None
        seller_ask_usd = round(prop.asking_price_cents / 100.0, 2)

        interested_buyers: list[dict[str, Any]] = []
        oscillating_buyers: list[dict[str, Any]] = []
        not_interested_buyers: list[dict[str, Any]] = []

        for fb in feedbacks:
            entry = {
                "buyer_id": str(fb.buyer_id),
                "buyer_name": fb.buyer_name,
                "buyer_email": fb.buyer_email,
                "quotation_usd": fb.quotation_usd,
                "condition_rating": fb.condition_rating,
                "location_rating": fb.location_rating,
                "financing_ready": fb.financing_ready,
                "comments": fb.comments,
                "interest_stance": fb.interest_stance.value,
            }
            if fb.interest_stance == BuyerInterestStance.INTERESTED:
                interested_buyers.append(entry)
            elif fb.interest_stance == BuyerInterestStance.OSCILLATING:
                oscillating_buyers.append(entry)
            else:
                not_interested_buyers.append(entry)

        recommended_ids = [UUID(b["buyer_id"]) for b in interested_buyers]

        # Heuristic defaults (also used if GEMINI_API_KEY is unset or unreachable)
        if not feedbacks:
            ai_summary = (
                f"No completed visit feedback yet for '{prop.title}'. "
                f"{len(interests)} buyer(s) marked interest and {len(visits)} visit(s) are tracked."
            )
            negotiation_rec = (
                f"Collect buyer visit quotations before anchoring seller negotiation against "
                f"the seller's asking baseline of ${seller_ask_usd:,.0f}."
            )
            grouping_insight = (
                "Once buyers submit visit feedback and price quotes, invite high-intent buyers "
                "into a private auction."
            )
            suggested_price_usd = (
                round(prop.ai_suggested_price_cents / 100.0)
                if prop.ai_suggested_price_cents
                else round(seller_ask_usd)
            )
            source: Literal["gemini", "local_heuristic"] = "local_heuristic"
        else:
            avg_str = f"${avg_quote:,.0f}" if avg_quote is not None else "N/A"
            ai_summary = (
                f"Across {len(feedbacks)} buyer visit(s) for '{prop.title}', the average buyer "
                f"quotation is {avg_str} (range ${min_quote:,}–${max_quote:,}) vs seller asking "
                f"${seller_ask_usd:,.0f}. Buyers: {len(interested_buyers)} interested, "
                f"{len(oscillating_buyers)} oscillating, {len(not_interested_buyers)} not interested."
            )
            suggested_offer = (
                round(avg_quote * 0.94) if avg_quote is not None else round(seller_ask_usd * 0.95)
            )
            suggested_price_usd = (
                round(avg_quote) if avg_quote is not None else round(seller_ask_usd)
            )
            negotiation_rec = (
                f"Anchor seller acquisition negotiation around ${suggested_offer:,} (below the "
                f"{avg_str} average buyer quotation) and suggest an auction starting price near "
                f"${suggested_price_usd:,}."
            )
            grouping_insight = (
                f"Group A (Invite First — {len(interested_buyers)} Interested): Strongest conversion "
                f"candidates ready to bid. Group B (Nurture / Optional Invite — {len(oscillating_buyers)} "
                f"Oscillating): May convert with competitive starting reserve. Exclude "
                f"{len(not_interested_buyers)} not-interested respondents from private auction invites."
            )
            source = "local_heuristic"

            if self._settings.GEMINI_API_KEY:
                gemini_result = self._call_gemini_analysis(
                    prop_title=prop.title,
                    seller_ask_usd=seller_ask_usd,
                    avg_quote=avg_quote,
                    feedbacks=feedbacks,
                )
                if gemini_result is not None:
                    ai_summary = str(gemini_result.get("ai_summary") or ai_summary)
                    negotiation_rec = str(
                        gemini_result.get("negotiation_recommendation") or negotiation_rec
                    )
                    grouping_insight = str(
                        gemini_result.get("ai_grouping_insight") or grouping_insight
                    )
                    raw_suggested = gemini_result.get("suggested_auction_price_usd")
                    if isinstance(raw_suggested, (int, float)) and raw_suggested > 0:
                        suggested_price_usd = round(float(raw_suggested))
                    source = "gemini"

        suggested_price_cents = (
            int(round(suggested_price_usd * 100)) if suggested_price_usd > 0 else None
        )
        if suggested_price_cents is not None:
            self._properties.set_ai_suggested_price(
                property_id, suggested_price_cents, note=negotiation_rec
            )

        response = PropertyVisitAnalyticsResponse(
            property_id=prop.id,
            property_title=prop.title,
            seller_asking_price_usd=seller_ask_usd,
            total_interested=len(interests),
            total_visits=len(visits),
            total_feedbacks=len(feedbacks),
            average_quotation_usd=avg_quote,
            min_quotation_usd=min_quote,
            max_quotation_usd=max_quote,
            interested_buyers=interested_buyers,
            oscillating_buyers=oscillating_buyers,
            not_interested_buyers=not_interested_buyers,
            recommended_invite_buyer_ids=recommended_ids,
            ai_summary=ai_summary,
            negotiation_recommendation=negotiation_rec,
            ai_grouping_insight=grouping_insight,
            ai_suggested_price_usd=float(suggested_price_usd) if suggested_price_usd else None,
            ai_suggested_price_cents=suggested_price_cents,
            analysis_source=source,
        )
        with self._lock:
            self._analytics_cache[property_id] = response.model_dump(mode="json")
        self._persist_state()
        self._persist_analytics_db(property_id, self._analytics_cache[property_id])
        return response

    def _call_gemini_analysis(
        self,
        *,
        prop_title: str,
        seller_ask_usd: float,
        avg_quote: float | None,
        feedbacks: list[VisitFeedbackRecord],
    ) -> dict[str, Any] | None:
        api_key = self._settings.GEMINI_API_KEY
        if not api_key:
            return None
        model = self._settings.GEMINI_MODEL or "gemini-2.5-flash"
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
        payload_data = [
            {
                "buyer": f.buyer_name,
                "quotation_usd": f.quotation_usd,
                "condition_rating": f.condition_rating,
                "location_rating": f.location_rating,
                "interest_stance": f.interest_stance.value,
                "financing_ready": f.financing_ready,
                "comments": f.comments,
            }
            for f in feedbacks
        ]
        prompt = (
            f"You are an institutional real estate acquisition advisor. Analyze buyer visit feedback "
            f"for '{prop_title}' (seller asking ${seller_ask_usd:,.0f}, average buyer quote "
            f"${avg_quote or 0:,.0f}). Feedback JSON: {json.dumps(payload_data)}.\n"
            f"Respond ONLY with valid JSON with keys: "
            f'"ai_summary" (concise overview), '
            f'"negotiation_recommendation" (target acquisition price advice for seller negotiation), '
            f'"ai_grouping_insight" (how to group interested, oscillating, and not interested buyers for a targeted auction), '
            f'"suggested_auction_price_usd" (numeric integer USD recommended auction starting price).'
        )
        try:
            res = httpx.post(
                url,
                json={"contents": [{"parts": [{"text": prompt}]}]},
                timeout=12.0,
            )
            if res.status_code != 200:
                logger.warning("Gemini API returned status %s", res.status_code)
                return None
            data = res.json()
            text = (
                data.get("candidates", [{}])[0]
                .get("content", {})
                .get("parts", [{}])[0]
                .get("text", "")
            )
            cleaned = text.strip().removeprefix("```json").removeprefix("```").removesuffix("```").strip()
            parsed = json.loads(cleaned)
            return parsed if isinstance(parsed, dict) else None
        except Exception as exc:
            logger.warning("Gemini API call fallback due to %s", type(exc).__name__)
            return None
