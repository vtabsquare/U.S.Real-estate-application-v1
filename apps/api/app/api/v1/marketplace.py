"""Marketplace, auction bidding, WebSocket updates, notifications, and feedback endpoints."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, WebSocket, WebSocketDisconnect
from pydantic import BaseModel

from app.api.deps import (
    get_auction_service,
    get_auction_ws_manager,
    get_current_user,
    get_feedback_service,
    get_notification_service,
    get_optional_current_user,
    get_property_service,
    get_wishlist_service,
    require_permission,
    verify_ws_token,
)
from app.core.errors import AuthorizationError, NotFoundError
from app.core.policy import Permission, Role
from app.modules.auctions.models import (
    AuctionRecord,
    BidRecord,
    PlaceBidRequest,
    PublicAuctionResponse,
    PublicBidResponse,
    RankedBidderResponse,
    TransactionRecord,
)
from app.modules.properties.models import PropertyRecord, PropertyStatus, PublicListingResponse
from app.modules.auctions.service import AuctionService
from app.modules.auctions.ws import AuctionConnectionManager
from app.modules.feedback.service import (
    CreateFeedbackRequest,
    FeedbackRecord,
    FeedbackService,
)
from app.modules.identity.models import UserProfile
from app.modules.notifications.service import NotificationRecord, NotificationService
from app.modules.properties.service import PropertyService
from app.modules.wishlist.service import WishlistService


class WishlistSyncRequest(BaseModel):
    property_ids: list[UUID]


def _is_seller_only(current_user: UserProfile | None) -> bool:
    return (
        current_user is not None
        and Role.SELLER in current_user.roles
        and Role.ADMIN not in current_user.roles
    )


def _can_view_auction(
    auction: AuctionRecord, current_user: UserProfile | None, prop: PropertyRecord | None
) -> bool:
    if _is_seller_only(current_user):
        return False
    if not auction.invited_buyer_ids:
        return True
    if current_user is None:
        return False
    if Role.ADMIN in current_user.roles:
        return True
    return current_user.id in auction.invited_buyer_ids

router = APIRouter(prefix="/api/v1", tags=["marketplace"])


@router.get("/properties", response_model=list[PublicListingResponse])
def list_published_properties(
    property_service: Annotated[PropertyService, Depends(get_property_service)],
    auction_service: Annotated[AuctionService, Depends(get_auction_service)],
    current_user: Annotated[UserProfile | None, Depends(get_optional_current_user)] = None,
    q: Annotated[str | None, Query(max_length=120)] = None,
    state: Annotated[str | None, Query(max_length=2)] = None,
    property_type: Annotated[str | None, Query(max_length=60)] = None,
    status: PropertyStatus | None = None,
    sort: Annotated[str, Query(pattern="^(newest|price_asc|price_desc)$")] = "newest",
) -> list[PublicListingResponse]:
    """Public/buyer marketplace listing endpoint (sellers see only their own posted properties)."""
    auction_service.process_scheduled_auctions()
    items = property_service.list_public_marketplace(
        q=q, state=state, property_type=property_type, status=status, sort=sort
    )
    if (
        current_user is not None
        and Role.SELLER in current_user.roles
        and Role.ADMIN not in current_user.roles
    ):
        items = [p for p in items if p.seller_id == current_user.id]
    return [PublicListingResponse.from_record(p) for p in items]


@router.get("/properties/{property_id}", response_model=PublicListingResponse)
def get_published_property(
    property_id: UUID,
    property_service: Annotated[PropertyService, Depends(get_property_service)],
    current_user: Annotated[UserProfile | None, Depends(get_optional_current_user)] = None,
) -> PublicListingResponse:
    prop = property_service.get_public_property(property_id)
    if (
        current_user is not None
        and Role.SELLER in current_user.roles
        and Role.ADMIN not in current_user.roles
        and prop.seller_id != current_user.id
    ):
        raise NotFoundError("Property not found.")
    return PublicListingResponse.from_record(prop)


@router.get("/properties/{property_id}/auction", response_model=PublicAuctionResponse | None)
def get_property_auction(
    property_id: UUID,
    property_service: Annotated[PropertyService, Depends(get_property_service)],
    auction_service: Annotated[AuctionService, Depends(get_auction_service)],
    current_user: Annotated[UserProfile | None, Depends(get_optional_current_user)] = None,
) -> PublicAuctionResponse | None:
    prop = property_service.get_public_property(property_id)
    if (
        current_user is not None
        and Role.SELLER in current_user.roles
        and Role.ADMIN not in current_user.roles
        and prop.seller_id != current_user.id
    ):
        raise NotFoundError("Property not found.")
    auction = auction_service.get_by_property_id(property_id)
    if auction is None or not _can_view_auction(auction, current_user, prop):
        return None
    return PublicAuctionResponse.from_record(
        auction, winner_alias=auction_service.resolve_winner_alias(auction)
    )


@router.get("/auctions", response_model=list[PublicAuctionResponse])
def list_auctions(
    auction_service: Annotated[AuctionService, Depends(get_auction_service)],
    property_service: Annotated[PropertyService, Depends(get_property_service)],
    current_user: Annotated[UserProfile | None, Depends(get_optional_current_user)] = None,
) -> list[PublicAuctionResponse]:
    props_by_id = {p.id: p for p in property_service.list_all_for_admin()}
    return [
        PublicAuctionResponse.from_record(
            a, props_by_id.get(a.property_id), winner_alias=auction_service.resolve_winner_alias(a)
        )
        for a in auction_service.list_auctions()
        if _can_view_auction(a, current_user, props_by_id.get(a.property_id))
    ]


@router.get("/auctions/{auction_id}", response_model=PublicAuctionResponse)
def get_auction(
    auction_id: UUID,
    auction_service: Annotated[AuctionService, Depends(get_auction_service)],
    property_service: Annotated[PropertyService, Depends(get_property_service)],
    current_user: Annotated[UserProfile | None, Depends(get_optional_current_user)] = None,
) -> PublicAuctionResponse:
    auction = auction_service.get_auction(auction_id)
    try:
        prop = property_service.get_for_admin(auction.property_id)
    except NotFoundError:
        prop = None
    if not _can_view_auction(auction, current_user, prop):
        raise AuthorizationError("This private auction is restricted to selected buyers.")
    return PublicAuctionResponse.from_record(
        auction, prop, winner_alias=auction_service.resolve_winner_alias(auction)
    )


@router.get("/auctions/{auction_id}/bids", response_model=list[PublicBidResponse])
def get_auction_bids(
    auction_id: UUID,
    auction_service: Annotated[AuctionService, Depends(get_auction_service)],
    current_user: Annotated[UserProfile | None, Depends(get_optional_current_user)] = None,
) -> list[PublicBidResponse]:
    if _is_seller_only(current_user):
        raise AuthorizationError("Sellers are restricted from viewing auction bids.")
    return auction_service.list_bids_public(auction_id)


@router.get("/auctions/{auction_id}/top-bidders", response_model=list[RankedBidderResponse])
def get_auction_top_bidders(
    auction_id: UUID,
    auction_service: Annotated[AuctionService, Depends(get_auction_service)],
    current_user: Annotated[UserProfile | None, Depends(get_optional_current_user)] = None,
) -> list[RankedBidderResponse]:
    """Return top 3 distinct bidders ranked by highest amount, then earliest timestamp."""
    if _is_seller_only(current_user):
        raise AuthorizationError("Sellers are restricted from viewing auction bidders.")
    return auction_service.list_top_bidders(auction_id, limit=3)


@router.post("/auctions/{auction_id}/bids", response_model=BidRecord)
async def place_bid(
    auction_id: UUID,
    payload: PlaceBidRequest,
    buyer: Annotated[UserProfile, Depends(require_permission(Permission.AUCTION_BID))],
    auction_service: Annotated[AuctionService, Depends(get_auction_service)],
    ws_manager: Annotated[AuctionConnectionManager, Depends(get_auction_ws_manager)],
) -> BidRecord:
    """Server-authoritative, concurrency-safe bid placement with real-time broadcast."""
    if Role.SELLER in buyer.roles and Role.ADMIN not in buyer.roles:
        raise AuthorizationError("Sellers cannot participate in bidding.")
    bid = auction_service.place_bid(
        auction_id=auction_id,
        buyer_id=buyer.id,
        amount_cents=payload.amount_cents,
        idempotency_key=payload.idempotency_key,
    )
    updated_auction = PublicAuctionResponse.from_record(auction_service.get_auction(auction_id))
    await ws_manager.broadcast(
        auction_id,
        "auction.highest_bid.updated",
        {
            "auction_id": str(auction_id),
            "current_highest_bid_cents": updated_auction.current_highest_bid_cents,
            "minimum_next_bid_cents": updated_auction.minimum_next_bid_cents,
            "bidder_alias": buyer.display_name or f"Bidder-{str(buyer.id)[:6]}",
            "created_at": bid.created_at.isoformat(),
        },
    )
    return bid


@router.websocket("/ws/auctions/{auction_id}")
async def auction_websocket(
    websocket: WebSocket,
    auction_id: UUID,
    ws_manager: Annotated[AuctionConnectionManager, Depends(get_auction_ws_manager)],
) -> None:
    """Real-time anonymized auction stream."""
    await ws_manager.connect(auction_id, websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        ws_manager.disconnect(auction_id, websocket)


@router.get("/buyers/me/bids", response_model=list[BidRecord])
def list_my_bids(
    buyer: Annotated[UserProfile, Depends(require_permission(Permission.AUCTION_BID))],
    auction_service: Annotated[AuctionService, Depends(get_auction_service)],
) -> list[BidRecord]:
    return auction_service.list_buyer_bids(buyer.id)


@router.get("/buyers/me/transactions", response_model=list[TransactionRecord])
def list_my_transactions(
    buyer: Annotated[UserProfile, Depends(require_permission(Permission.TRANSACTION_READ_OWN))],
    auction_service: Annotated[AuctionService, Depends(get_auction_service)],
) -> list[TransactionRecord]:
    return auction_service.list_transactions_for_buyer(buyer.id)


@router.get("/notifications", response_model=list[NotificationRecord])
def list_my_notifications(
    current_user: Annotated[UserProfile, Depends(get_current_user)],
    notification_service: Annotated[NotificationService, Depends(get_notification_service)],
) -> list[NotificationRecord]:
    return notification_service.list_for_user(current_user.id)


@router.post("/notifications/{notification_id}/read", response_model=NotificationRecord | None)
def mark_notification_read(
    notification_id: UUID,
    current_user: Annotated[UserProfile, Depends(get_current_user)],
    notification_service: Annotated[NotificationService, Depends(get_notification_service)],
) -> NotificationRecord | None:
    return notification_service.mark_read(notification_id, current_user.id)


@router.websocket("/ws/notifications")
async def notifications_websocket(
    websocket: WebSocket,
    notification_service: Annotated[NotificationService, Depends(get_notification_service)],
    token: Annotated[str, Query()],
) -> None:
    """Real-time per-user notification stream."""
    try:
        user_id = verify_ws_token(websocket, token)
    except Exception:
        await websocket.close(code=1008)
        return
    await notification_service.connect_ws(user_id, websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        notification_service.disconnect_ws(user_id, websocket)


@router.get("/properties/{property_id}/feedback", response_model=list[FeedbackRecord])
def list_property_feedback(
    property_id: UUID,
    feedback_service: Annotated[FeedbackService, Depends(get_feedback_service)],
) -> list[FeedbackRecord]:
    return feedback_service.list_for_property(property_id)


@router.post("/feedback", response_model=FeedbackRecord)
def create_feedback(
    payload: CreateFeedbackRequest,
    buyer: Annotated[UserProfile, Depends(require_permission(Permission.LISTING_READ_PUBLISHED))],
    property_service: Annotated[PropertyService, Depends(get_property_service)],
    feedback_service: Annotated[FeedbackService, Depends(get_feedback_service)],
) -> FeedbackRecord:
    property_service.get_for_admin(payload.property_id)
    return feedback_service.create(
        property_id=payload.property_id,
        author_id=buyer.id,
        author_name=buyer.display_name,
        rating=payload.rating,
        comment=payload.comment,
    )


@router.get("/wishlist", response_model=list[UUID])
def get_my_wishlist(
    current_user: Annotated[UserProfile, Depends(get_current_user)],
    wishlist_service: Annotated[WishlistService, Depends(get_wishlist_service)],
) -> list[UUID]:
    return wishlist_service.list_for_user(current_user.id)


@router.post("/wishlist/sync", response_model=list[UUID])
def sync_my_wishlist(
    payload: WishlistSyncRequest,
    current_user: Annotated[UserProfile, Depends(get_current_user)],
    wishlist_service: Annotated[WishlistService, Depends(get_wishlist_service)],
    auction_service: Annotated[AuctionService, Depends(get_auction_service)],
) -> list[UUID]:
    ids = wishlist_service.sync(current_user.id, payload.property_ids)
    auction_service.process_scheduled_auctions()
    return ids


@router.post("/wishlist/{property_id}", response_model=list[UUID])
def add_to_wishlist(
    property_id: UUID,
    current_user: Annotated[UserProfile, Depends(get_current_user)],
    wishlist_service: Annotated[WishlistService, Depends(get_wishlist_service)],
    auction_service: Annotated[AuctionService, Depends(get_auction_service)],
) -> list[UUID]:
    ids = wishlist_service.add(current_user.id, property_id)
    auction_service.process_scheduled_auctions()
    return ids


@router.delete("/wishlist/{property_id}", response_model=list[UUID])
def remove_from_wishlist(
    property_id: UUID,
    current_user: Annotated[UserProfile, Depends(get_current_user)],
    wishlist_service: Annotated[WishlistService, Depends(get_wishlist_service)],
) -> list[UUID]:
    return wishlist_service.remove(current_user.id, property_id)
