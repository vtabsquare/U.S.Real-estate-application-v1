"""Restricted administrative endpoints (/api/v1/admin)."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, ConfigDict, Field

from app.api.deps import (
    get_auction_service,
    get_auction_ws_manager,
    get_audit_service,
    get_feedback_service,
    get_identity_service,
    get_notification_service,
    get_property_service,
    require_permission,
)
from app.core.policy import Permission
from app.modules.auctions.models import (
    AuctionCreateRequest,
    AuctionScheduleUpdateRequest,
    PublicAuctionResponse,
    PublicBidResponse,
    TransactionMilestoneRequest,
    TransactionRecord,
)
from app.modules.auctions.service import AuctionService
from app.modules.auctions.ws import AuctionConnectionManager
from app.modules.audit.service import AuditEvent, AuditService
from app.modules.feedback.service import FeedbackRecord, FeedbackService
from app.modules.identity.models import (
    AccountStatus,
    ProfileResponse,
    RoleAssignmentRequest,
    UserProfile,
)
from app.modules.identity.service import IdentityService
from app.modules.notifications.service import NotificationService
from app.modules.properties.models import (
    AdminAcquisitionRequest,
    AdminOfferRequest,
    AdminReviewDecisionRequest,
    AdminSetPriceRequest,
    AdminShowcaseRequest,
    PropertyRecord,
    SellerPropertyResponse,
)
from app.modules.properties.service import PropertyService

router = APIRouter(prefix="/api/v1/admin", tags=["admin"])


class AccountStatusRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: AccountStatus
    reason: str = Field(min_length=5, max_length=500)


class AuctionActionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str = Field(min_length=5, max_length=500)


@router.get("/users", response_model=list[ProfileResponse])
def list_users(
    _actor: Annotated[UserProfile, Depends(require_permission(Permission.USER_READ_ALL))],
    identity_service: Annotated[IdentityService, Depends(get_identity_service)],
) -> list[ProfileResponse]:
    """List user profiles for authorized staff roles."""
    return [ProfileResponse.from_profile(p) for p in identity_service.list_profiles()]


@router.post("/users/{user_id}/roles", response_model=ProfileResponse)
def change_user_role(
    user_id: UUID,
    payload: RoleAssignmentRequest,
    actor: Annotated[UserProfile, Depends(require_permission(Permission.ROLE_ASSIGN))],
    identity_service: Annotated[IdentityService, Depends(get_identity_service)],
) -> ProfileResponse:
    """Assign or revoke a role with mandatory reason capture and audit trail."""
    updated = identity_service.change_role(
        actor_user_id=actor.id,
        target_user_id=user_id,
        role=payload.role,
        action=payload.action,
        reason=payload.reason,
    )
    return ProfileResponse.from_profile(updated)


@router.post("/users/{user_id}/status", response_model=ProfileResponse)
def change_user_status(
    user_id: UUID,
    payload: AccountStatusRequest,
    actor: Annotated[UserProfile, Depends(require_permission(Permission.ROLE_ASSIGN))],
    identity_service: Annotated[IdentityService, Depends(get_identity_service)],
) -> ProfileResponse:
    """Suspend, close, or reactivate a user account with mandatory reason and audit."""
    updated = identity_service.change_account_status(
        actor_user_id=actor.id,
        target_user_id=user_id,
        status=payload.status,
        reason=payload.reason,
    )
    return ProfileResponse.from_profile(updated)


@router.get("/audit-events", response_model=list[AuditEvent])
def list_audit_events(
    _actor: Annotated[UserProfile, Depends(require_permission(Permission.AUDIT_READ))],
    audit_service: Annotated[AuditService, Depends(get_audit_service)],
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
) -> list[AuditEvent]:
    """Return bounded recent audit events for authorized compliance/finance/admin roles."""
    return audit_service.list_events(limit=limit)


@router.get("/analytics")
def get_admin_analytics(
    _actor: Annotated[UserProfile, Depends(require_permission(Permission.SUBMISSION_REVIEW))],
    identity_service: Annotated[IdentityService, Depends(get_identity_service)],
    property_service: Annotated[PropertyService, Depends(get_property_service)],
    auction_service: Annotated[AuctionService, Depends(get_auction_service)],
) -> dict[str, object]:
    """Derive live platform analytics from persisted records."""
    users = identity_service.list_profiles()
    props = property_service.list_all_for_admin()
    auctions = auction_service.list_auctions()
    txs = auction_service.list_all_transactions()

    by_status: dict[str, int] = {}
    for p in props:
        by_status[p.status.value] = by_status.get(p.status.value, 0) + 1

    return {
        "total_users": len(users),
        "total_properties": len(props),
        "properties_by_status": by_status,
        "total_auctions": len(auctions),
        "active_auctions": sum(1 for a in auctions if a.status.value == "active"),
        "total_bids": auction_service.total_bid_count(),
        "total_transactions": len(txs),
    }


@router.get("/properties", response_model=list[SellerPropertyResponse])
def list_all_properties(
    _actor: Annotated[UserProfile, Depends(require_permission(Permission.SUBMISSION_REVIEW))],
    property_service: Annotated[PropertyService, Depends(get_property_service)],
) -> list[SellerPropertyResponse]:
    return [
        SellerPropertyResponse.from_record(p)
        for p in property_service.list_all_for_admin()
    ]


@router.get("/properties/{property_id}/documents/{document_id}/download")
def download_property_document(
    property_id: UUID,
    document_id: UUID,
    _actor: Annotated[UserProfile, Depends(require_permission(Permission.SUBMISSION_REVIEW))],
    property_service: Annotated[PropertyService, Depends(get_property_service)],
) -> Response:
    doc, data = property_service.get_document_bytes(property_id, document_id)
    filename = doc.file_name or f"{doc.category}_{str(doc.id)[:8]}"
    return Response(
        content=data,
        media_type=doc.content_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post("/properties/{property_id}/decision", response_model=SellerPropertyResponse)
def review_property(
    property_id: UUID,
    payload: AdminReviewDecisionRequest,
    actor: Annotated[UserProfile, Depends(require_permission(Permission.SUBMISSION_REVIEW))],
    property_service: Annotated[PropertyService, Depends(get_property_service)],
    identity_service: Annotated[IdentityService, Depends(get_identity_service)],
    notification_service: Annotated[NotificationService, Depends(get_notification_service)],
) -> SellerPropertyResponse:
    updated = property_service.admin_review_decision(
        property_id=property_id,
        admin_id=actor.id,
        decision=payload.decision,
        reason=payload.reason,
    )
    if payload.decision in {"approve_for_negotiation", "approve_for_listing"}:
        _notify_matching_buyers(updated, identity_service, notification_service)
    return SellerPropertyResponse.from_record(updated)


@router.post("/properties/{property_id}/offers", response_model=SellerPropertyResponse)
def send_offer(
    property_id: UUID,
    payload: AdminOfferRequest,
    actor: Annotated[UserProfile, Depends(require_permission(Permission.LISTING_MANAGE))],
    property_service: Annotated[PropertyService, Depends(get_property_service)],
) -> SellerPropertyResponse:
    updated = property_service.admin_send_offer(
        property_id=property_id,
        admin_id=actor.id,
        offer_amount_cents=payload.offer_amount_cents,
        note=payload.note,
    )
    return SellerPropertyResponse.from_record(updated)


def _notify_matching_buyers(
    prop: PropertyRecord,
    identity_service: IdentityService,
    notification_service: NotificationService,
) -> int:
    matched = identity_service.list_matching_buyers(
        city=prop.city,
        state=prop.state,
        property_type=prop.property_type,
        zip_code=prop.zip_code,
        address_line1=prop.address_line1,
    )
    sent = 0
    for buyer in matched:
        existing = notification_service.list_for_user(buyer.id)
        already_listed_alert = any(
            n.category == "preference_match"
            and n.resource_type == "property"
            and n.resource_id == str(prop.id)
            for n in existing
        )
        if already_listed_alert:
            continue
        notification_service.notify(
            user_id=buyer.id,
            category="preference_match",
            title="New Property Matches Your Preferences",
            message=(
                f"'{prop.title}' in {prop.city}, {prop.state} ({prop.property_type}) "
                "matches your saved preferences. View details or mark interested."
            ),
            resource_type="property",
            resource_id=str(prop.id),
        )
        sent += 1
    return sent


@router.post("/properties/{property_id}/verify-documents", response_model=SellerPropertyResponse)
def verify_property_documents(
    property_id: UUID,
    actor: Annotated[UserProfile, Depends(require_permission(Permission.SUBMISSION_REVIEW))],
    property_service: Annotated[PropertyService, Depends(get_property_service)],
) -> SellerPropertyResponse:
    updated = property_service.admin_verify_documents(property_id=property_id, admin_id=actor.id)
    return SellerPropertyResponse.from_record(updated)


@router.post("/properties/{property_id}/verify-site-visit", response_model=SellerPropertyResponse)
def verify_property_site_visit(
    property_id: UUID,
    actor: Annotated[UserProfile, Depends(require_permission(Permission.SUBMISSION_REVIEW))],
    property_service: Annotated[PropertyService, Depends(get_property_service)],
) -> SellerPropertyResponse:
    updated = property_service.admin_verify_site_visit(property_id=property_id, admin_id=actor.id)
    return SellerPropertyResponse.from_record(updated)


@router.post("/properties/{property_id}/showcase", response_model=SellerPropertyResponse)
def publish_property_showcase(
    property_id: UUID,
    payload: AdminShowcaseRequest,
    actor: Annotated[UserProfile, Depends(require_permission(Permission.LISTING_MANAGE))],
    property_service: Annotated[PropertyService, Depends(get_property_service)],
    identity_service: Annotated[IdentityService, Depends(get_identity_service)],
    notification_service: Annotated[NotificationService, Depends(get_notification_service)],
) -> SellerPropertyResponse:
    updated = property_service.admin_publish_showcase(
        property_id=property_id,
        admin_id=actor.id,
        hide_price=payload.hide_price,
        note=payload.note,
    )
    _notify_matching_buyers(updated, identity_service, notification_service)
    return SellerPropertyResponse.from_record(updated)


@router.post("/properties/{property_id}/price", response_model=SellerPropertyResponse)
def set_property_price(
    property_id: UUID,
    payload: AdminSetPriceRequest,
    actor: Annotated[UserProfile, Depends(require_permission(Permission.LISTING_MANAGE))],
    property_service: Annotated[PropertyService, Depends(get_property_service)],
    identity_service: Annotated[IdentityService, Depends(get_identity_service)],
    notification_service: Annotated[NotificationService, Depends(get_notification_service)],
) -> SellerPropertyResponse:
    updated = property_service.admin_set_price_and_list(
        property_id=property_id,
        admin_id=actor.id,
        asking_price_cents=payload.asking_price_cents,
        approve_for_listing=payload.approve_for_listing,
    )
    if payload.approve_for_listing:
        _notify_matching_buyers(updated, identity_service, notification_service)
    return SellerPropertyResponse.from_record(updated)


@router.post("/properties/{property_id}/acquisition", response_model=SellerPropertyResponse)
def record_acquisition(
    property_id: UUID,
    payload: AdminAcquisitionRequest,
    actor: Annotated[UserProfile, Depends(require_permission(Permission.LISTING_MANAGE))],
    property_service: Annotated[PropertyService, Depends(get_property_service)],
    identity_service: Annotated[IdentityService, Depends(get_identity_service)],
    notification_service: Annotated[NotificationService, Depends(get_notification_service)],
) -> SellerPropertyResponse:
    updated = property_service.admin_record_acquisition(
        property_id=property_id,
        admin_id=actor.id,
        evidence_ref=payload.evidence_ref,
        approve_for_listing=payload.approve_for_listing,
        asking_price_cents=payload.asking_price_cents,
    )
    if payload.approve_for_listing:
        _notify_matching_buyers(updated, identity_service, notification_service)
    return SellerPropertyResponse.from_record(updated)


@router.get("/properties/{property_id}/bids", response_model=list[PublicBidResponse])
def list_property_bids_for_admin(
    property_id: UUID,
    _actor: Annotated[UserProfile, Depends(require_permission(Permission.AUCTION_MANAGE))],
    auction_service: Annotated[AuctionService, Depends(get_auction_service)],
) -> list[PublicBidResponse]:
    """Return all bids placed on the property's auction for admin oversight."""
    auction = auction_service.get_by_property_id(property_id)
    if auction is None:
        return []
    return auction_service.list_bids_public(auction.id)


@router.post("/auctions", response_model=PublicAuctionResponse)
def create_auction(
    payload: AuctionCreateRequest,
    actor: Annotated[UserProfile, Depends(require_permission(Permission.AUCTION_MANAGE))],
    auction_service: Annotated[AuctionService, Depends(get_auction_service)],
) -> PublicAuctionResponse:
    auction = auction_service.create_and_publish(actor.id, payload)
    return PublicAuctionResponse.from_record(auction)


@router.patch("/auctions/{auction_id}/schedule", response_model=PublicAuctionResponse)
async def update_scheduled_auction(
    auction_id: UUID,
    payload: AuctionScheduleUpdateRequest,
    actor: Annotated[UserProfile, Depends(require_permission(Permission.AUCTION_MANAGE))],
    auction_service: Annotated[AuctionService, Depends(get_auction_service)],
    ws_manager: Annotated[AuctionConnectionManager, Depends(get_auction_ws_manager)],
) -> PublicAuctionResponse:
    auction = auction_service.update_scheduled_auction(
        auction_id=auction_id,
        admin_id=actor.id,
        starts_at=payload.starts_at,
        duration_minutes=payload.duration_minutes,
    )
    res = PublicAuctionResponse.from_record(auction)
    await ws_manager.broadcast(
        auction_id,
        "auction.rescheduled",
        {"auction_id": str(auction_id), "status": res.status.value},
    )
    return res


@router.delete("/auctions/{auction_id}/schedule")
def delete_scheduled_auction(
    auction_id: UUID,
    actor: Annotated[UserProfile, Depends(require_permission(Permission.AUCTION_MANAGE))],
    auction_service: Annotated[AuctionService, Depends(get_auction_service)],
) -> dict[str, object]:
    auction_service.delete_scheduled_auction(auction_id=auction_id, admin_id=actor.id)
    return {"deleted": True, "auction_id": str(auction_id)}


@router.post("/auctions/{auction_id}/pause", response_model=PublicAuctionResponse)
def pause_auction(
    auction_id: UUID,
    payload: AuctionActionRequest,
    actor: Annotated[UserProfile, Depends(require_permission(Permission.AUCTION_MANAGE))],
    auction_service: Annotated[AuctionService, Depends(get_auction_service)],
) -> PublicAuctionResponse:
    return PublicAuctionResponse.from_record(
        auction_service.pause_auction(
            auction_id=auction_id, admin_id=actor.id, reason=payload.reason
        )
    )


@router.post("/auctions/{auction_id}/resume", response_model=PublicAuctionResponse)
def resume_auction(
    auction_id: UUID,
    payload: AuctionActionRequest,
    actor: Annotated[UserProfile, Depends(require_permission(Permission.AUCTION_MANAGE))],
    auction_service: Annotated[AuctionService, Depends(get_auction_service)],
) -> PublicAuctionResponse:
    return PublicAuctionResponse.from_record(
        auction_service.resume_auction(
            auction_id=auction_id, admin_id=actor.id, reason=payload.reason
        )
    )


@router.post("/auctions/{auction_id}/cancel", response_model=PublicAuctionResponse)
async def cancel_auction(
    auction_id: UUID,
    payload: AuctionActionRequest,
    actor: Annotated[UserProfile, Depends(require_permission(Permission.AUCTION_MANAGE))],
    auction_service: Annotated[AuctionService, Depends(get_auction_service)],
    ws_manager: Annotated[AuctionConnectionManager, Depends(get_auction_ws_manager)],
) -> PublicAuctionResponse:
    auction = auction_service.cancel_auction(
        auction_id=auction_id, admin_id=actor.id, reason=payload.reason
    )
    res = PublicAuctionResponse.from_record(auction)
    await ws_manager.broadcast(
        auction_id,
        "auction.cancelled",
        {"auction_id": str(auction_id), "status": res.status.value},
    )
    return res


@router.post("/auctions/{auction_id}/finalize", response_model=PublicAuctionResponse)
async def finalize_auction(
    auction_id: UUID,
    actor: Annotated[UserProfile, Depends(require_permission(Permission.AUCTION_MANAGE))],
    auction_service: Annotated[AuctionService, Depends(get_auction_service)],
    ws_manager: Annotated[AuctionConnectionManager, Depends(get_auction_ws_manager)],
) -> PublicAuctionResponse:
    auction = auction_service.finalize_auction(auction_id=auction_id, admin_id=actor.id)
    res = PublicAuctionResponse.from_record(auction)
    await ws_manager.broadcast(
        auction_id,
        "auction.completed",
        {
            "auction_id": str(auction_id),
            "status": res.status.value,
            "winner_user_id": str(res.winner_user_id) if res.winner_user_id else None,
        },
    )
    return res


@router.get("/transactions", response_model=list[TransactionRecord])
def list_all_transactions(
    _actor: Annotated[UserProfile, Depends(require_permission(Permission.AUCTION_MANAGE))],
    auction_service: Annotated[AuctionService, Depends(get_auction_service)],
) -> list[TransactionRecord]:
    return auction_service.list_all_transactions()


@router.patch("/transactions/{transaction_id}/milestone", response_model=TransactionRecord)
def update_transaction_milestone(
    transaction_id: UUID,
    payload: TransactionMilestoneRequest,
    actor: Annotated[UserProfile, Depends(require_permission(Permission.AUCTION_MANAGE))],
    auction_service: Annotated[AuctionService, Depends(get_auction_service)],
) -> TransactionRecord:
    return auction_service.update_transaction_milestone(
        transaction_id=transaction_id,
        admin_id=actor.id,
        status=payload.status,
        milestone_note=payload.milestone_note,
    )


@router.get("/feedback", response_model=list[FeedbackRecord])
def list_all_feedback(
    _actor: Annotated[UserProfile, Depends(require_permission(Permission.SUBMISSION_REVIEW))],
    feedback_service: Annotated[FeedbackService, Depends(get_feedback_service)],
) -> list[FeedbackRecord]:
    return feedback_service.list_all()


@router.patch("/feedback/{feedback_id}/visibility", response_model=FeedbackRecord)
def moderate_feedback(
    feedback_id: UUID,
    is_visible: bool,
    _actor: Annotated[UserProfile, Depends(require_permission(Permission.SUBMISSION_REVIEW))],
    feedback_service: Annotated[FeedbackService, Depends(get_feedback_service)],
) -> FeedbackRecord:
    return feedback_service.set_visibility(feedback_id, is_visible)
