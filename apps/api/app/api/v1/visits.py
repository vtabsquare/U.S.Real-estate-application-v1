"""Buyer property interest, visit scheduling, feedback quotation, and Gemini analytics endpoints."""

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query

from app.api.deps import get_visit_service, require_permission
from app.core.policy import Permission
from app.modules.identity.models import UserProfile
from app.modules.visits.service import (
    BuyerVisitResponseRequest,
    MarkInterestedRequest,
    PropertyInterestRecord,
    PropertyVisitAnalyticsResponse,
    PropertyVisitRecord,
    ScheduleVisitRequest,
    VisitFeedbackCreateRequest,
    VisitFeedbackRecord,
    VisitService,
)

router = APIRouter(prefix="/api/v1", tags=["visits"])


@router.post("/properties/{property_id}/interested", response_model=PropertyInterestRecord)
def mark_property_interested(
    property_id: UUID,
    current_user: Annotated[UserProfile, Depends(require_permission(Permission.AUCTION_BID))],
    visit_service: Annotated[VisitService, Depends(get_visit_service)],
    payload: MarkInterestedRequest | None = None,
) -> PropertyInterestRecord:
    """Buyer marks a listed/showcase property as interested, notifying admins."""
    return visit_service.mark_interested(
        property_id=property_id,
        buyer=current_user,
        note=payload.note if payload else None,
    )


@router.get("/me/interests", response_model=list[PropertyInterestRecord])
def list_my_interests(
    current_user: Annotated[UserProfile, Depends(require_permission(Permission.PROFILE_READ_OWN))],
    visit_service: Annotated[VisitService, Depends(get_visit_service)],
) -> list[PropertyInterestRecord]:
    return visit_service.list_interests_for_buyer(current_user.id)


@router.get("/me/visits", response_model=list[PropertyVisitRecord])
def list_my_visits(
    current_user: Annotated[UserProfile, Depends(require_permission(Permission.PROFILE_READ_OWN))],
    visit_service: Annotated[VisitService, Depends(get_visit_service)],
) -> list[PropertyVisitRecord]:
    return visit_service.list_visits_for_buyer(current_user.id)


@router.get("/me/visit-feedbacks", response_model=list[VisitFeedbackRecord])
def list_my_visit_feedbacks(
    current_user: Annotated[UserProfile, Depends(require_permission(Permission.PROFILE_READ_OWN))],
    visit_service: Annotated[VisitService, Depends(get_visit_service)],
) -> list[VisitFeedbackRecord]:
    return visit_service.list_feedbacks_for_buyer(current_user.id)


@router.post("/visits/{visit_id}/respond", response_model=PropertyVisitRecord)
def respond_to_visit(
    visit_id: UUID,
    payload: BuyerVisitResponseRequest,
    current_user: Annotated[UserProfile, Depends(require_permission(Permission.PROFILE_READ_OWN))],
    visit_service: Annotated[VisitService, Depends(get_visit_service)],
) -> PropertyVisitRecord:
    """Buyer confirms or requests reschedule of a scheduled property visit."""
    return visit_service.respond_to_visit(
        visit_id=visit_id, buyer=current_user, payload=payload
    )


@router.post("/visits/{visit_id}/feedback", response_model=VisitFeedbackRecord)
def submit_visit_feedback(
    visit_id: UUID,
    payload: VisitFeedbackCreateRequest,
    current_user: Annotated[UserProfile, Depends(require_permission(Permission.AUCTION_BID))],
    visit_service: Annotated[VisitService, Depends(get_visit_service)],
) -> VisitFeedbackRecord:
    """Buyer confirms they visited and submits structured feedback + willingness-to-pay quote."""
    return visit_service.submit_visit_feedback(
        visit_id=visit_id, buyer=current_user, payload=payload
    )


@router.get("/admin/buyer-engagement")
def list_admin_buyer_engagement(
    _actor: Annotated[UserProfile, Depends(require_permission(Permission.SUBMISSION_REVIEW))],
    visit_service: Annotated[VisitService, Depends(get_visit_service)],
) -> dict[str, Any]:
    """Return all buyer 'interested' marks and wishlisted properties for admin visibility."""
    return visit_service.list_admin_interests_and_wishlists()


@router.get("/admin/visits", response_model=list[PropertyVisitRecord])
def list_admin_visits(
    _actor: Annotated[UserProfile, Depends(require_permission(Permission.SUBMISSION_REVIEW))],
    visit_service: Annotated[VisitService, Depends(get_visit_service)],
    property_id: Annotated[UUID | None, Query()] = None,
) -> list[PropertyVisitRecord]:
    return visit_service.list_admin_visits(property_id=property_id)


@router.post("/admin/visits", response_model=PropertyVisitRecord)
def schedule_property_visit(
    payload: ScheduleVisitRequest,
    actor: Annotated[UserProfile, Depends(require_permission(Permission.LISTING_MANAGE))],
    visit_service: Annotated[VisitService, Depends(get_visit_service)],
) -> PropertyVisitRecord:
    """Admin schedules a property visit for an interested/wishlisted buyer."""
    return visit_service.schedule_visit(admin_id=actor.id, payload=payload)


@router.get("/admin/visits/feedbacks", response_model=list[VisitFeedbackRecord])
def list_admin_feedbacks(
    _actor: Annotated[UserProfile, Depends(require_permission(Permission.SUBMISSION_REVIEW))],
    visit_service: Annotated[VisitService, Depends(get_visit_service)],
    property_id: Annotated[UUID | None, Query()] = None,
) -> list[VisitFeedbackRecord]:
    return visit_service.list_admin_feedbacks(property_id=property_id)


@router.get(
    "/admin/properties/{property_id}/visit-analytics",
    response_model=PropertyVisitAnalyticsResponse | None,
)
def get_property_visit_analytics(
    property_id: UUID,
    _actor: Annotated[UserProfile, Depends(require_permission(Permission.SUBMISSION_REVIEW))],
    visit_service: Annotated[VisitService, Depends(get_visit_service)],
    use_cache: bool = False,
) -> PropertyVisitAnalyticsResponse | None:
    """Analyze buyer visit feedback and price quotations with Gemini API + persistent cache."""
    if use_cache:
        return visit_service.get_saved_analytics_if_any(property_id)
    return visit_service.analyze_property_feedback_with_gemini(property_id)
