"""Auction, bid, and post-auction purchase transaction schemas."""

from datetime import UTC, datetime
from enum import StrEnum
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict, Field

from app.modules.properties.models import (
    PUBLIC_VISIBLE_STATUSES,
    PropertyMediaItem,
    PropertyRecord,
    PropertyStatus,
)


class AuctionStatus(StrEnum):
    DRAFT = "draft"
    SCHEDULED = "scheduled"
    ACTIVE = "active"
    CLOSING = "closing"
    AWAITING_SELLER_DECISION = "awaiting_seller_decision"
    COMPLETED = "completed"
    NO_SALE = "no_sale"
    PAUSED = "paused"
    CANCELLED = "cancelled"


class TransactionStatus(StrEnum):
    PROVISIONAL_WIN = "provisional_win"
    CONTRACT_SENT = "contract_sent"
    CLOSING_IN_PROGRESS = "closing_in_progress"
    COMPLETED = "completed"
    CANCELLED = "cancelled"


class BidRecord(BaseModel):
    id: UUID = Field(default_factory=uuid4)
    auction_id: UUID
    bidder_id: UUID
    amount_cents: int
    currency: str = "USD"
    idempotency_key: str
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))


class PublicBidResponse(BaseModel):
    """Anonymized bid history entry (no bidder PII)."""

    id: UUID
    auction_id: UUID
    bidder_alias: str
    amount_cents: int
    currency: str
    created_at: datetime


class RankedBidderResponse(BaseModel):
    """Top-ranked bidder entry with deterministic tie-breaking by earliest time."""

    rank: int
    bidder_alias: str
    amount_cents: int
    currency: str
    created_at: datetime


class AuctionRecord(BaseModel):
    id: UUID = Field(default_factory=uuid4)
    property_id: UUID
    starting_price_cents: int
    min_increment_cents: int
    current_highest_bid_cents: int | None = None
    highest_bidder_id: UUID | None = None
    currency: str = "USD"
    starts_at: datetime
    ends_at: datetime
    status: AuctionStatus = AuctionStatus.ACTIVE
    winner_bid_id: UUID | None = None
    winner_user_id: UUID | None = None
    invited_buyer_ids: list[UUID] = Field(default_factory=list)
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))


class PublicAuctionResponse(BaseModel):
    id: UUID
    property_id: UUID
    starting_price_cents: int
    min_increment_cents: int
    current_highest_bid_cents: int | None
    minimum_next_bid_cents: int
    currency: str
    starts_at: datetime
    ends_at: datetime
    status: AuctionStatus
    winner_user_id: UUID | None
    winner_alias: str | None = None
    highest_bidder_id: UUID | None = None
    is_private: bool = False
    invited_buyer_ids: list[UUID] = Field(default_factory=list)
    property_title: str | None = None
    property_city: str | None = None
    property_state: str | None = None
    property_type: str | None = None
    property_media: list[PropertyMediaItem] = Field(default_factory=list)

    @classmethod
    def from_record(
        cls,
        record: AuctionRecord,
        prop: PropertyRecord | None = None,
        winner_alias: str | None = None,
    ) -> "PublicAuctionResponse":
        next_min = (
            record.current_highest_bid_cents + record.min_increment_cents
            if record.current_highest_bid_cents is not None
            else record.starting_price_cents
        )
        allowed_prop = (
            prop
            if prop is not None
            and prop.status
            in (PUBLIC_VISIBLE_STATUSES | {PropertyStatus.UNDER_CONTRACT, PropertyStatus.SOLD})
            else None
        )
        return cls(
            id=record.id,
            property_id=record.property_id,
            starting_price_cents=record.starting_price_cents,
            min_increment_cents=record.min_increment_cents,
            current_highest_bid_cents=record.current_highest_bid_cents,
            minimum_next_bid_cents=next_min,
            currency=record.currency,
            starts_at=record.starts_at,
            ends_at=record.ends_at,
            status=record.status,
            winner_user_id=record.winner_user_id,
            winner_alias=winner_alias,
            highest_bidder_id=record.highest_bidder_id,
            is_private=bool(record.invited_buyer_ids),
            invited_buyer_ids=list(record.invited_buyer_ids),
            property_title=allowed_prop.title if allowed_prop else None,
            property_city=allowed_prop.city if allowed_prop else None,
            property_state=allowed_prop.state if allowed_prop else None,
            property_type=allowed_prop.property_type if allowed_prop else None,
            property_media=allowed_prop.media if allowed_prop else [],
        )


class TransactionRecord(BaseModel):
    id: UUID = Field(default_factory=uuid4)
    auction_id: UUID
    property_id: UUID
    buyer_id: UUID
    agreed_amount_cents: int
    currency: str = "USD"
    status: TransactionStatus = TransactionStatus.PROVISIONAL_WIN
    milestone_note: str = "Provisional winner selected; awaiting contract & closing steps."
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(UTC))


class AuctionCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    property_id: UUID
    starting_price_cents: int = Field(gt=0)
    min_increment_cents: int = Field(gt=0)
    duration_hours: int | None = Field(default=None, ge=1, le=720)
    duration_minutes: int | None = Field(default=None, ge=1, le=43200)
    starts_at: datetime | None = None
    invited_buyer_ids: list[UUID] = Field(default_factory=list)


class AuctionScheduleUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    starts_at: datetime
    duration_minutes: int | None = Field(default=None, ge=1, le=43200)


class SellerAuctionLaunchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    starting_price_cents: int = Field(gt=0)
    min_increment_cents: int = Field(gt=0)
    duration_minutes: int = Field(ge=1, le=43200)


class SellerAuctionDecisionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    accept: bool
    note: str = Field(default="", max_length=500)


class PlaceBidRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    amount_cents: int = Field(gt=0)
    idempotency_key: str = Field(min_length=4, max_length=128)


class TransactionMilestoneRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: TransactionStatus
    milestone_note: str = Field(min_length=3, max_length=500)
