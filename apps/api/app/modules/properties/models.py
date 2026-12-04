"""Property submission, media, document, and public listing schemas."""

from datetime import UTC, datetime
from enum import StrEnum
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict, Field, model_validator


class PropertyStatus(StrEnum):
    """Server-authoritative property lifecycle states."""

    DRAFT = "draft"
    SUBMITTED = "submitted"
    UNDER_REVIEW = "under_review"
    INFORMATION_REQUESTED = "information_requested"
    APPROVED_FOR_NEGOTIATION = "approved_for_negotiation"
    OFFER_SENT = "offer_sent"
    OFFER_ACCEPTED = "offer_accepted"
    OFFER_REJECTED = "offer_rejected"
    ACQUISITION_IN_PROGRESS = "acquisition_in_progress"
    ACQUIRED = "acquired"
    APPROVED_FOR_LISTING = "approved_for_listing"
    AUCTION_SCHEDULED = "auction_scheduled"
    AUCTION_ACTIVE = "auction_active"
    UNDER_CONTRACT = "under_contract"
    SOLD = "sold"
    REJECTED = "rejected"
    WITHDRAWN = "withdrawn"
    CANCELLED = "cancelled"


PUBLIC_VISIBLE_STATUSES = frozenset(
    {
        PropertyStatus.APPROVED_FOR_LISTING,
        PropertyStatus.AUCTION_SCHEDULED,
        PropertyStatus.AUCTION_ACTIVE,
    }
)


class PropertyMediaItem(BaseModel):
    """Public-safe property image metadata."""

    id: UUID = Field(default_factory=uuid4)
    object_key: str
    url: str
    content_type: str
    is_primary: bool = False
    sort_order: int = 0


class PropertyDocumentItem(BaseModel):
    """Restricted supporting document metadata (never exposed publicly)."""

    id: UUID = Field(default_factory=uuid4)
    object_key: str
    category: str
    content_type: str
    file_name: str | None = None
    has_attachment: bool = False
    uploaded_at: datetime = Field(default_factory=lambda: datetime.now(UTC))

    @model_validator(mode="after")
    def _populate_attachment_metadata(self) -> "PropertyDocumentItem":
        parts = self.object_key.split("/")
        if len(parts) >= 5 and parts[2] == "documents":
            if self.file_name is None:
                self.file_name = parts[4]
            self.has_attachment = True
        return self


class PropertyRecord(BaseModel):
    """Internal domain record for a property submission & lifecycle."""

    id: UUID = Field(default_factory=uuid4)
    seller_id: UUID
    title: str
    address_line1: str
    city: str
    state: str
    zip_code: str
    property_type: str
    bedrooms: int
    bathrooms: float
    sqft: int
    asking_price_cents: int
    currency: str = "USD"
    description: str
    condition: str
    occupancy: str
    status: PropertyStatus = PropertyStatus.DRAFT
    review_notes: str | None = None
    offer_amount_cents: int | None = None
    acquisition_evidence_ref: str | None = None
    ai_suggested_price_cents: int | None = None
    ai_suggested_price_note: str | None = None
    media: list[PropertyMediaItem] = Field(default_factory=list)
    documents: list[PropertyDocumentItem] = Field(default_factory=list)
    is_demo_sample: bool = False
    is_showcase_listing: bool = False
    hide_price: bool = False
    docs_verified: bool = False
    docs_verified_at: datetime | None = None
    site_visit_verified: bool = False
    site_visit_verified_at: datetime | None = None
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(UTC))


class SellerPropertyResponse(BaseModel):
    """Full view for the owning seller or authorized admin."""

    id: UUID
    seller_id: UUID
    title: str
    address_line1: str
    city: str
    state: str
    zip_code: str
    property_type: str
    bedrooms: int
    bathrooms: float
    sqft: int
    asking_price_cents: int
    currency: str
    description: str
    condition: str
    occupancy: str
    status: PropertyStatus
    review_notes: str | None
    offer_amount_cents: int | None
    acquisition_evidence_ref: str | None
    ai_suggested_price_cents: int | None = None
    ai_suggested_price_note: str | None = None
    media: list[PropertyMediaItem]
    documents: list[PropertyDocumentItem]
    is_showcase_listing: bool = False
    hide_price: bool = False
    docs_verified: bool = False
    docs_verified_at: datetime | None = None
    site_visit_verified: bool = False
    site_visit_verified_at: datetime | None = None
    created_at: datetime
    updated_at: datetime

    @classmethod
    def from_record(cls, record: PropertyRecord) -> "SellerPropertyResponse":
        return cls(**record.model_dump())


class PublicListingResponse(BaseModel):
    """Public/buyer-safe marketplace view (excludes seller PII and private documents)."""

    id: UUID
    title: str
    city: str
    state: str
    property_type: str
    bedrooms: int
    bathrooms: float
    sqft: int
    asking_price_cents: int
    currency: str
    description: str
    status: PropertyStatus
    media: list[PropertyMediaItem]
    is_demo_sample: bool
    is_showcase_listing: bool = False
    hide_price: bool = False
    created_at: datetime

    @classmethod
    def from_record(cls, record: PropertyRecord) -> "PublicListingResponse":
        return cls(
            id=record.id,
            title=record.title,
            city=record.city,
            state=record.state,
            property_type=record.property_type,
            bedrooms=record.bedrooms,
            bathrooms=record.bathrooms,
            sqft=record.sqft,
            asking_price_cents=0 if record.hide_price else record.asking_price_cents,
            currency=record.currency,
            description=record.description,
            status=record.status,
            media=record.media,
            is_demo_sample=record.is_demo_sample,
            is_showcase_listing=record.is_showcase_listing,
            hide_price=record.hide_price,
            created_at=record.created_at,
        )


class PropertyCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=3, max_length=160)
    address_line1: str = Field(min_length=4, max_length=200)
    city: str = Field(min_length=2, max_length=100)
    state: str = Field(min_length=2, max_length=2)
    zip_code: str = Field(min_length=5, max_length=10)
    property_type: str = Field(min_length=2, max_length=60)
    bedrooms: int = Field(ge=0, le=50)
    bathrooms: float = Field(ge=0, le=50)
    sqft: int = Field(gt=0, le=500_000)
    asking_price_cents: int = Field(gt=0)
    description: str = Field(min_length=10, max_length=4000)
    condition: str = Field(min_length=2, max_length=100)
    occupancy: str = Field(min_length=2, max_length=100)


class PropertyUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str | None = Field(default=None, min_length=3, max_length=160)
    asking_price_cents: int | None = Field(default=None, gt=0)
    description: str | None = Field(default=None, min_length=10, max_length=4000)
    condition: str | None = Field(default=None, min_length=2, max_length=100)
    occupancy: str | None = Field(default=None, min_length=2, max_length=100)


class MediaUploadRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    content_type: str = Field(pattern="^image/(jpeg|png|webp)$")
    preview_url: str = Field(min_length=1, max_length=10_000_000)
    is_primary: bool = False


class DocumentUploadRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    category: str = Field(pattern="^(deed|title_report|tax_record|disclosure|other)$")
    content_type: str = Field(
        pattern=(
            "^(application/pdf|image/jpeg|image/png|image/webp|text/plain|"
            "application/msword|"
            "application/vnd\\.openxmlformats-officedocument\\.wordprocessingml\\.document)$"
        )
    )
    file_name: str | None = Field(default=None, max_length=255)
    file_data_url: str | None = Field(default=None, max_length=15_000_000)


class SubmitPropertyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    response_note: str | None = Field(default=None, max_length=2000)


class AdminReviewDecisionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    decision: str = Field(pattern="^(request_information|approve_for_negotiation|reject)$")
    reason: str = Field(min_length=5, max_length=1000)


class AdminOfferRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    offer_amount_cents: int = Field(gt=0)
    note: str = Field(min_length=3, max_length=1000)


class SellerOfferResponseRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    accept: bool


class AdminAcquisitionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    evidence_ref: str = Field(min_length=3, max_length=255)
    approve_for_listing: bool = True
    asking_price_cents: int | None = Field(default=None, gt=0)


class AdminShowcaseRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    hide_price: bool = True
    note: str | None = Field(default=None, max_length=500)


class AdminSetPriceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    asking_price_cents: int = Field(gt=0)
    approve_for_listing: bool = True
