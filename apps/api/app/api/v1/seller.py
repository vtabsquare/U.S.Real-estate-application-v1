"""Seller property submission, media/document upload, and offer response endpoints."""

import base64
from typing import Annotated
from uuid import UUID, uuid4

from fastapi import APIRouter, Body, Depends

from app.api.deps import (
    get_auction_service,
    get_auction_ws_manager,
    get_identity_service,
    get_notification_service,
    get_property_service,
    require_permission,
)
from app.core.config import Settings, get_settings
from app.core.errors import AuthorizationError
from app.core.policy import Permission, Role
from app.integrations.supabase.client import SupabaseBackendClient
from app.modules.auctions.models import (
    PublicAuctionResponse,
    PublicBidResponse,
    SellerAuctionDecisionRequest,
    SellerAuctionLaunchRequest,
)
from app.modules.auctions.service import AuctionService
from app.modules.auctions.ws import AuctionConnectionManager
from app.modules.identity.models import UserProfile
from app.modules.identity.service import IdentityService
from app.modules.notifications.service import NotificationService
from app.modules.properties.models import (
    DocumentUploadRequest,
    MediaUploadRequest,
    PropertyCreateRequest,
    PropertyDocumentItem,
    PropertyMediaItem,
    PropertyUpdateRequest,
    SellerOfferResponseRequest,
    SellerPropertyResponse,
    SubmitPropertyRequest,
)
from app.modules.properties.service import PropertyService

router = APIRouter(prefix="/api/v1/seller", tags=["seller"])


@router.post("/properties", response_model=SellerPropertyResponse)
def create_property_draft(
    payload: PropertyCreateRequest,
    seller: Annotated[UserProfile, Depends(require_permission(Permission.SUBMISSION_CREATE))],
    property_service: Annotated[PropertyService, Depends(get_property_service)],
) -> SellerPropertyResponse:
    record = property_service.create_draft(seller.id, payload)
    return SellerPropertyResponse.from_record(record)


@router.get("/properties", response_model=list[SellerPropertyResponse])
def list_my_properties(
    seller: Annotated[UserProfile, Depends(require_permission(Permission.SUBMISSION_READ_OWN))],
    property_service: Annotated[PropertyService, Depends(get_property_service)],
) -> list[SellerPropertyResponse]:
    return [
        SellerPropertyResponse.from_record(p)
        for p in property_service.list_for_seller(seller.id)
    ]


@router.get("/properties/{property_id}", response_model=SellerPropertyResponse)
def get_my_property(
    property_id: UUID,
    seller: Annotated[UserProfile, Depends(require_permission(Permission.SUBMISSION_READ_OWN))],
    property_service: Annotated[PropertyService, Depends(get_property_service)],
) -> SellerPropertyResponse:
    return SellerPropertyResponse.from_record(
        property_service.get_for_seller(property_id, seller.id)
    )


@router.patch("/properties/{property_id}", response_model=SellerPropertyResponse)
def update_my_property(
    property_id: UUID,
    payload: PropertyUpdateRequest,
    seller: Annotated[UserProfile, Depends(require_permission(Permission.SUBMISSION_CREATE))],
    property_service: Annotated[PropertyService, Depends(get_property_service)],
) -> SellerPropertyResponse:
    return SellerPropertyResponse.from_record(
        property_service.update_draft(property_id, seller.id, payload)
    )


@router.post("/properties/{property_id}/submit", response_model=SellerPropertyResponse)
def submit_my_property(
    property_id: UUID,
    seller: Annotated[UserProfile, Depends(require_permission(Permission.SUBMISSION_CREATE))],
    property_service: Annotated[PropertyService, Depends(get_property_service)],
    identity_service: Annotated[IdentityService, Depends(get_identity_service)],
    notification_service: Annotated[NotificationService, Depends(get_notification_service)],
    payload: Annotated[SubmitPropertyRequest | None, Body()] = None,
) -> SellerPropertyResponse:
    updated = property_service.submit_for_review(
        property_id,
        seller.id,
        response_note=payload.response_note if payload else None,
    )
    matched = identity_service.list_matching_buyers(
        city=updated.city,
        state=updated.state,
        property_type=updated.property_type,
        zip_code=updated.zip_code,
        address_line1=updated.address_line1,
    )
    for buyer in matched:
        if buyer.id == seller.id:
            continue
        notification_service.notify(
            user_id=buyer.id,
            category="preference_match",
            title="Preferred Location Alert: New Property Posted",
            message=(
                f"'{updated.title}' in {updated.city}, {updated.state} ({updated.property_type}) "
                "was just posted and matches your preferred location."
            ),
            resource_type="submitted_property",
            resource_id=str(updated.id),
        )
    return SellerPropertyResponse.from_record(updated)


@router.post("/properties/{property_id}/media/upload-url", response_model=PropertyMediaItem)
def add_property_media(
    property_id: UUID,
    payload: MediaUploadRequest,
    seller: Annotated[UserProfile, Depends(require_permission(Permission.SUBMISSION_CREATE))],
    property_service: Annotated[PropertyService, Depends(get_property_service)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> PropertyMediaItem:
    resolved_payload = payload
    if settings.AUTH_MODE == "supabase" and payload.preview_url.startswith("data:image/"):
        header, b64_data = payload.preview_url.split(",", 1)
        raw_bytes = base64.b64decode(b64_data)
        ext = "jpg" if "jpeg" in header else "png" if "png" in header else "webp"
        object_key = f"properties/{property_id}/images/{uuid4()}.{ext}"
        public_url = SupabaseBackendClient(settings).upload_media_object(
            object_key=object_key,
            content=raw_bytes,
            content_type=payload.content_type,
        )
        resolved_payload = payload.model_copy(update={"preview_url": public_url})
    return property_service.add_media(property_id, seller.id, resolved_payload)


@router.post(
    "/properties/{property_id}/media/{media_id}/primary",
    response_model=SellerPropertyResponse,
)
def set_primary_media(
    property_id: UUID,
    media_id: UUID,
    seller: Annotated[UserProfile, Depends(require_permission(Permission.SUBMISSION_CREATE))],
    property_service: Annotated[PropertyService, Depends(get_property_service)],
) -> SellerPropertyResponse:
    return SellerPropertyResponse.from_record(
        property_service.set_primary_media(property_id, seller.id, media_id)
    )


@router.delete(
    "/properties/{property_id}/media/{media_id}",
    response_model=SellerPropertyResponse,
)
def delete_property_media(
    property_id: UUID,
    media_id: UUID,
    seller: Annotated[UserProfile, Depends(require_permission(Permission.SUBMISSION_CREATE))],
    property_service: Annotated[PropertyService, Depends(get_property_service)],
) -> SellerPropertyResponse:
    return SellerPropertyResponse.from_record(
        property_service.delete_media(property_id, seller.id, media_id)
    )


@router.post("/properties/{property_id}/withdraw", response_model=SellerPropertyResponse)
def withdraw_my_property(
    property_id: UUID,
    seller: Annotated[UserProfile, Depends(require_permission(Permission.SUBMISSION_CREATE))],
    property_service: Annotated[PropertyService, Depends(get_property_service)],
) -> SellerPropertyResponse:
    return SellerPropertyResponse.from_record(
        property_service.withdraw_submission(property_id, seller.id)
    )


@router.post("/properties/{property_id}/documents/upload-url", response_model=PropertyDocumentItem)
def add_property_document(
    property_id: UUID,
    payload: DocumentUploadRequest,
    seller: Annotated[UserProfile, Depends(require_permission(Permission.SUBMISSION_CREATE))],
    property_service: Annotated[PropertyService, Depends(get_property_service)],
) -> PropertyDocumentItem:
    raw_bytes: bytes | None = None
    if payload.file_data_url and "," in payload.file_data_url:
        _, b64_data = payload.file_data_url.split(",", 1)
        raw_bytes = base64.b64decode(b64_data)
    return property_service.add_document(property_id, seller.id, payload, raw_bytes=raw_bytes)


@router.post("/properties/{property_id}/offer-response", response_model=SellerPropertyResponse)
def respond_to_offer(
    property_id: UUID,
    payload: SellerOfferResponseRequest,
    seller: Annotated[UserProfile, Depends(require_permission(Permission.SUBMISSION_CREATE))],
    property_service: Annotated[PropertyService, Depends(get_property_service)],
    identity_service: Annotated[IdentityService, Depends(get_identity_service)],
    notification_service: Annotated[NotificationService, Depends(get_notification_service)],
) -> SellerPropertyResponse:
    updated = property_service.seller_respond_offer(
        property_id=property_id, seller_id=seller.id, accept=payload.accept
    )
    for admin in identity_service.list_profiles():
        if Role.ADMIN in admin.roles:
            notification_service.notify(
                user_id=admin.id,
                category="offer_response",
                title=(
                    "Seller Accepted Negotiated Offer"
                    if payload.accept
                    else "Seller Declined Negotiated Offer"
                ),
                message=(
                    f"{seller.display_name} {'accepted' if payload.accept else 'declined'} "
                    f"the negotiated offer for '{updated.title}'."
                ),
                resource_type="property",
                resource_id=str(property_id),
            )
    return SellerPropertyResponse.from_record(updated)


@router.get("/properties/{property_id}/auction")
def get_my_property_auction(
    property_id: UUID,
    seller: Annotated[UserProfile, Depends(require_permission(Permission.SUBMISSION_READ_OWN))],
    property_service: Annotated[PropertyService, Depends(get_property_service)],
    auction_service: Annotated[AuctionService, Depends(get_auction_service)],
) -> dict[str, object]:
    """Restricted: sellers do not have access to live bidding or bid histories."""
    raise AuthorizationError("Live auction bidding and bid history are restricted for sellers.")


@router.post("/properties/{property_id}/auction/launch", response_model=PublicAuctionResponse)
def seller_launch_auction(
    property_id: UUID,
    payload: SellerAuctionLaunchRequest,
    seller: Annotated[UserProfile, Depends(require_permission(Permission.AUCTION_MANAGE))],
    auction_service: Annotated[AuctionService, Depends(get_auction_service)],
) -> PublicAuctionResponse:
    """Restricted to administrators; sellers cannot launch auctions."""
    auction = auction_service.seller_launch_auction(
        seller_id=seller.id,
        property_id=property_id,
        starting_price_cents=payload.starting_price_cents,
        min_increment_cents=payload.min_increment_cents,
        duration_minutes=payload.duration_minutes,
    )
    return PublicAuctionResponse.from_record(auction)


@router.post("/properties/{property_id}/auction/decision", response_model=PublicAuctionResponse)
async def seller_decide_auction(
    property_id: UUID,
    payload: SellerAuctionDecisionRequest,
    seller: Annotated[UserProfile, Depends(require_permission(Permission.SUBMISSION_CREATE))],
    auction_service: Annotated[AuctionService, Depends(get_auction_service)],
    ws_manager: Annotated[AuctionConnectionManager, Depends(get_auction_ws_manager)],
) -> PublicAuctionResponse:
    """Allow the owning seller to accept or reject the highest bid directly."""
    auction = auction_service.seller_decide_highest_bid(
        seller_id=seller.id,
        property_id=property_id,
        accept=payload.accept,
        note=payload.note,
    )
    res = PublicAuctionResponse.from_record(auction)
    await ws_manager.broadcast(
        auction.id,
        "auction.completed" if payload.accept else "auction.decision_rejected",
        {
            "auction_id": str(auction.id),
            "status": res.status.value,
            "winner_user_id": str(res.winner_user_id) if res.winner_user_id else None,
        },
    )
    return res
