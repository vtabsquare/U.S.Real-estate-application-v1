"""Domain service for seller property submissions, reviews, offers, and listings."""

import logging
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

from app.core.errors import AppError, AuthorizationError, NotFoundError
from app.core.state_store import load_json_state, save_json_state
from app.modules.audit.service import AuditService
from app.modules.notifications.service import NotificationService
from app.modules.properties.models import (
    PUBLIC_VISIBLE_STATUSES,
    DocumentUploadRequest,
    MediaUploadRequest,
    PropertyCreateRequest,
    PropertyDocumentItem,
    PropertyMediaItem,
    PropertyRecord,
    PropertyStatus,
    PropertyUpdateRequest,
)

logger = logging.getLogger(__name__)


class PropertyService:
    """Server-authoritative property lifecycle manager."""

    def __init__(
        self,
        audit_service: AuditService,
        notification_service: NotificationService | None = None,
        sb_client: Any = None,
    ) -> None:
        self._properties: dict[UUID, PropertyRecord] = {}
        self._document_bytes: dict[UUID, bytes] = {}
        self._audit = audit_service
        self._notifications = notification_service
        self._sb = sb_client
        if self._sb is not None:
            self._hydrate_from_supabase()

    def _hydrate_from_supabase(self) -> None:
        try:
            prop_rows = self._sb.select_rows("properties", "select=*")
            media_rows = self._sb.select_rows("property_media", "select=*&order=sort_order.asc")
            doc_rows = self._sb.select_rows("property_documents", "select=*")
            media_by_prop: dict[str, list[PropertyMediaItem]] = {}
            for m in media_rows:
                media_by_prop.setdefault(str(m["property_id"]), []).append(
                    PropertyMediaItem(**m)
                )
            docs_by_prop: dict[str, list[PropertyDocumentItem]] = {}
            for d in doc_rows:
                docs_by_prop.setdefault(str(d["property_id"]), []).append(
                    PropertyDocumentItem(**d)
                )
            flags_map = load_json_state("property_flags")
            if not isinstance(flags_map, dict):
                flags_map = {}
            for row in prop_rows:
                if row.get("is_demo_sample"):
                    continue
                pid = str(row["id"])
                extra_flags = flags_map.get(pid) if isinstance(flags_map.get(pid), dict) else {}
                merged = {
                    **extra_flags,
                    **{k: v for k, v in row.items() if v is not None},
                }
                rec = PropertyRecord(
                    **merged,
                    media=media_by_prop.get(pid, []),
                    documents=docs_by_prop.get(pid, []),
                )
                self._properties[rec.id] = rec
        except Exception as exc:
            logger.warning("Property Supabase hydration failed: %s", type(exc).__name__)

    def _save_flags(self) -> None:
        flags = {
            str(pid): {
                "is_showcase_listing": rec.is_showcase_listing,
                "hide_price": rec.hide_price,
                "docs_verified": rec.docs_verified,
                "docs_verified_at": rec.docs_verified_at.isoformat() if rec.docs_verified_at else None,
                "site_visit_verified": rec.site_visit_verified,
                "site_visit_verified_at": rec.site_visit_verified_at.isoformat()
                if rec.site_visit_verified_at
                else None,
                "ai_suggested_price_cents": rec.ai_suggested_price_cents,
                "ai_suggested_price_note": rec.ai_suggested_price_note,
            }
            for pid, rec in self._properties.items()
            if (
                rec.is_showcase_listing
                or rec.hide_price
                or rec.docs_verified
                or rec.site_visit_verified
                or rec.ai_suggested_price_cents is not None
            )
        }
        save_json_state("property_flags", flags)

    def _persist_property(self, record: PropertyRecord) -> None:
        self._save_flags()
        if self._sb is None:
            return
        base_payload = {
            "id": str(record.id),
            "seller_id": str(record.seller_id),
            "title": record.title,
            "address_line1": record.address_line1,
            "city": record.city,
            "state": record.state,
            "zip_code": record.zip_code,
            "property_type": record.property_type,
            "bedrooms": record.bedrooms,
            "bathrooms": float(record.bathrooms),
            "sqft": record.sqft,
            "asking_price_cents": record.asking_price_cents,
            "currency": record.currency,
            "description": record.description,
            "condition": record.condition,
            "occupancy": record.occupancy,
            "status": record.status.value,
            "review_notes": record.review_notes,
            "offer_amount_cents": record.offer_amount_cents,
            "acquisition_evidence_ref": record.acquisition_evidence_ref,
            "is_demo_sample": record.is_demo_sample,
            "created_at": record.created_at.isoformat(),
            "updated_at": record.updated_at.isoformat(),
        }
        full_payload = {
            **base_payload,
            "is_showcase_listing": record.is_showcase_listing,
            "hide_price": record.hide_price,
            "docs_verified": record.docs_verified,
            "docs_verified_at": record.docs_verified_at.isoformat() if record.docs_verified_at else None,
            "site_visit_verified": record.site_visit_verified,
            "site_visit_verified_at": record.site_visit_verified_at.isoformat()
            if record.site_visit_verified_at
            else None,
            "ai_suggested_price_cents": record.ai_suggested_price_cents,
            "ai_suggested_price_note": record.ai_suggested_price_note,
        }
        try:
            self._sb.upsert_row("properties", full_payload)
        except Exception:
            self._sb.upsert_row("properties", base_payload)

    def _persist_media(self, property_id: UUID, item: PropertyMediaItem) -> None:
        if self._sb is None:
            return
        self._sb.upsert_row(
            "property_media",
            {
                "id": str(item.id),
                "property_id": str(property_id),
                "object_key": item.object_key,
                "url": item.url,
                "content_type": item.content_type,
                "is_primary": item.is_primary,
                "sort_order": item.sort_order,
            },
        )

    def _persist_document(self, property_id: UUID, doc: PropertyDocumentItem) -> None:
        if self._sb is None:
            return
        self._sb.upsert_row(
            "property_documents",
            {
                "id": str(doc.id),
                "property_id": str(property_id),
                "object_key": doc.object_key,
                "category": doc.category,
                "content_type": doc.content_type,
                "uploaded_at": doc.uploaded_at.isoformat(),
            },
        )

    def create_draft(
        self,
        seller_id: UUID,
        payload: PropertyCreateRequest,
        *,
        is_demo_sample: bool = False,
    ) -> PropertyRecord:
        record = PropertyRecord(
            seller_id=seller_id,
            title=payload.title.strip(),
            address_line1=payload.address_line1.strip(),
            city=payload.city.strip(),
            state=payload.state.upper(),
            zip_code=payload.zip_code.strip(),
            property_type=payload.property_type.strip(),
            bedrooms=payload.bedrooms,
            bathrooms=payload.bathrooms,
            sqft=payload.sqft,
            asking_price_cents=payload.asking_price_cents,
            description=payload.description.strip(),
            condition=payload.condition.strip(),
            occupancy=payload.occupancy.strip(),
            status=PropertyStatus.DRAFT,
            is_demo_sample=is_demo_sample,
        )
        self._properties[record.id] = record
        self._persist_property(record)
        self._audit.record(
            actor_user_id=seller_id,
            action="property.create_draft",
            resource_type="property",
            resource_id=str(record.id),
            outcome="success",
        )
        return record

    def get_for_seller(self, property_id: UUID, seller_id: UUID) -> PropertyRecord:
        record = self._properties.get(property_id)
        if record is None:
            raise NotFoundError("Property not found.")
        if record.seller_id != seller_id:
            raise AuthorizationError("You do not own this property submission.")
        return record

    def get_for_admin(self, property_id: UUID) -> PropertyRecord:
        record = self._properties.get(property_id)
        if record is None:
            raise NotFoundError("Property not found.")
        return record

    def list_for_seller(self, seller_id: UUID) -> list[PropertyRecord]:
        return sorted(
            (p for p in self._properties.values() if p.seller_id == seller_id),
            key=lambda p: (p.created_at, p.updated_at),
            reverse=True,
        )

    def list_all_for_admin(self) -> list[PropertyRecord]:
        return sorted(
            self._properties.values(),
            key=lambda p: (p.created_at, p.updated_at),
            reverse=True,
        )

    def list_public_marketplace(
        self,
        *,
        q: str | None = None,
        state: str | None = None,
        property_type: str | None = None,
        status: PropertyStatus | None = None,
        sort: str = "newest",
    ) -> list[PropertyRecord]:
        now = datetime.now(UTC)
        sold_cutoff = now - timedelta(days=7)

        def _is_visible(p: PropertyRecord) -> bool:
            if p.status in PUBLIC_VISIBLE_STATUSES:
                return True
            if p.is_showcase_listing and p.status not in {
                PropertyStatus.DRAFT,
                PropertyStatus.REJECTED,
                PropertyStatus.WITHDRAWN,
                PropertyStatus.CANCELLED,
            }:
                return True
            if p.status == PropertyStatus.SOLD:
                updated = (
                    p.updated_at.astimezone(UTC)
                    if p.updated_at.tzinfo is not None
                    else p.updated_at.replace(tzinfo=UTC)
                )
                return updated >= sold_cutoff
            return False

        items = [p for p in self._properties.values() if _is_visible(p)]
        if q:
            needle = q.strip().lower()
            items = [
                p
                for p in items
                if needle in p.title.lower()
                or needle in p.city.lower()
                or needle in p.state.lower()
                or needle in p.description.lower()
            ]
        if state:
            st = state.strip().upper()
            items = [p for p in items if p.state == st]
        if property_type:
            pt = property_type.strip().lower()
            items = [p for p in items if p.property_type.lower() == pt]
        if status:
            items = [p for p in items if p.status == status]

        if sort == "price_asc":
            items.sort(key=lambda p: p.asking_price_cents)
        elif sort == "price_desc":
            items.sort(key=lambda p: p.asking_price_cents, reverse=True)
        else:
            items.sort(key=lambda p: p.created_at, reverse=True)
        return items

    def get_public_property(self, property_id: UUID) -> PropertyRecord:
        record = self._properties.get(property_id)
        allowed = PUBLIC_VISIBLE_STATUSES | {
            PropertyStatus.UNDER_CONTRACT,
            PropertyStatus.SOLD,
        }
        is_showcase = record is not None and record.is_showcase_listing and record.status not in {
            PropertyStatus.DRAFT,
            PropertyStatus.REJECTED,
            PropertyStatus.WITHDRAWN,
            PropertyStatus.CANCELLED,
        }
        if record is None or (record.status not in allowed and not is_showcase):
            raise NotFoundError("Published property not found.")
        return record

    def update_draft(
        self, property_id: UUID, seller_id: UUID, payload: PropertyUpdateRequest
    ) -> PropertyRecord:
        record = self.get_for_seller(property_id, seller_id)
        if record.status not in {PropertyStatus.DRAFT, PropertyStatus.INFORMATION_REQUESTED}:
            raise AppError(
                code="INVALID_STATE",
                message="Property can only be edited in draft or information_requested state.",
            )
        updates = payload.model_dump(exclude_none=True)
        updates["updated_at"] = datetime.now(UTC)
        updated = record.model_copy(update=updates)
        self._properties[property_id] = updated
        self._persist_property(updated)
        return updated

    def add_media(
        self, property_id: UUID, seller_id: UUID, payload: MediaUploadRequest
    ) -> PropertyMediaItem:
        record = self.get_for_seller(property_id, seller_id)
        file_id = uuid4()
        object_key = f"properties/{property_id}/images/{file_id}"
        media_list = list(record.media)
        if payload.is_primary:
            media_list = [m.model_copy(update={"is_primary": False}) for m in media_list]
        item = PropertyMediaItem(
            id=file_id,
            object_key=object_key,
            url=payload.preview_url,
            content_type=payload.content_type,
            is_primary=payload.is_primary or len(media_list) == 0,
            sort_order=len(media_list),
        )
        media_list.append(item)
        self._properties[property_id] = record.model_copy(
            update={"media": media_list, "updated_at": datetime.now(UTC)}
        )
        self._persist_media(property_id, item)
        return item

    def set_primary_media(
        self, property_id: UUID, seller_id: UUID, media_id: UUID
    ) -> PropertyRecord:
        record = self.get_for_seller(property_id, seller_id)
        found = any(m.id == media_id for m in record.media)
        if not found:
            raise NotFoundError("Media item not found.")
        updated_media = [
            m.model_copy(update={"is_primary": m.id == media_id}) for m in record.media
        ]
        updated = record.model_copy(
            update={"media": updated_media, "updated_at": datetime.now(UTC)}
        )
        self._properties[property_id] = updated
        for m in updated_media:
            self._persist_media(property_id, m)
        return updated

    def delete_media(
        self, property_id: UUID, seller_id: UUID, media_id: UUID
    ) -> PropertyRecord:
        record = self.get_for_seller(property_id, seller_id)
        remaining = [m for m in record.media if m.id != media_id]
        if len(remaining) == len(record.media):
            raise NotFoundError("Media item not found.")
        if remaining and not any(m.is_primary for m in remaining):
            remaining[0] = remaining[0].model_copy(update={"is_primary": True})
        updated = record.model_copy(
            update={"media": remaining, "updated_at": datetime.now(UTC)}
        )
        self._properties[property_id] = updated
        if self._sb is not None:
            self._sb.delete_row("property_media", f"id=eq.{media_id}")
        return updated

    def add_document(
        self,
        property_id: UUID,
        seller_id: UUID,
        payload: DocumentUploadRequest,
        *,
        raw_bytes: bytes | None = None,
    ) -> PropertyDocumentItem:
        record = self.get_for_seller(property_id, seller_id)
        file_id = uuid4()
        safe_name: str | None = None
        if payload.file_name:
            cleaned = "".join(
                ch if ch.isalnum() or ch in "._-" else "_"
                for ch in payload.file_name.strip().replace("\\", "/").split("/")[-1]
            )
            safe_name = cleaned[:120] or "attachment"
        object_key = (
            f"properties/{property_id}/documents/{file_id}/{safe_name}"
            if safe_name
            else f"properties/{property_id}/documents/{file_id}"
        )
        if raw_bytes is not None:
            if not safe_name:
                safe_name = "attachment"
                object_key = f"properties/{property_id}/documents/{file_id}/{safe_name}"
            self._document_bytes[file_id] = raw_bytes
            if self._sb is not None:
                self._sb.upload_media_object(
                    object_key=object_key,
                    content=raw_bytes,
                    content_type=payload.content_type,
                )
        doc = PropertyDocumentItem(
            id=file_id,
            object_key=object_key,
            category=payload.category,
            content_type=payload.content_type,
            file_name=safe_name,
            has_attachment=raw_bytes is not None,
        )
        docs = [*record.documents, doc]
        self._properties[property_id] = record.model_copy(
            update={"documents": docs, "updated_at": datetime.now(UTC)}
        )
        self._persist_document(property_id, doc)
        return doc

    def get_document_bytes(
        self, property_id: UUID, document_id: UUID
    ) -> tuple[PropertyDocumentItem, bytes]:
        record = self.get_for_admin(property_id)
        doc = next((d for d in record.documents if d.id == document_id), None)
        if doc is None:
            raise NotFoundError("Document not found.")
        cached = self._document_bytes.get(document_id)
        if cached is not None:
            return doc, cached
        if self._sb is not None and doc.has_attachment:
            data = self._sb.download_storage_object(object_key=doc.object_key)
            self._document_bytes[document_id] = data
            return doc, data
        raise NotFoundError("No file attachment was uploaded for this document.")

    def submit_for_review(
        self, property_id: UUID, seller_id: UUID, *, response_note: str | None = None
    ) -> PropertyRecord:
        record = self.get_for_seller(property_id, seller_id)
        if record.status not in {PropertyStatus.DRAFT, PropertyStatus.INFORMATION_REQUESTED}:
            raise AppError(
                code="INVALID_STATE",
                message="Only draft or information_requested properties can be submitted.",
            )
        next_notes = record.review_notes
        cleaned_response = (response_note or "").strip()
        if cleaned_response:
            next_notes = (
                f"{record.review_notes} | Seller Response: {cleaned_response}"
                if record.review_notes
                else f"Seller Response: {cleaned_response}"
            )
        updated = record.model_copy(
            update={
                "status": PropertyStatus.SUBMITTED,
                "review_notes": next_notes,
                "updated_at": datetime.now(UTC),
            }
        )
        self._properties[property_id] = updated
        self._persist_property(updated)
        self._audit.record(
            actor_user_id=seller_id,
            action="property.submit",
            resource_type="property",
            resource_id=str(property_id),
            outcome="success",
        )
        if self._notifications:
            self._notifications.notify(
                user_id=seller_id,
                category="submission",
                title="Property Submitted for Review",
                message=f"'{record.title}' has entered the administrative review queue.",
                resource_type="property",
                resource_id=str(property_id),
            )
        return updated

    def withdraw_submission(self, property_id: UUID, seller_id: UUID) -> PropertyRecord:
        record = self.get_for_seller(property_id, seller_id)
        if record.status in {
            PropertyStatus.ACQUIRED,
            PropertyStatus.APPROVED_FOR_LISTING,
            PropertyStatus.AUCTION_ACTIVE,
            PropertyStatus.UNDER_CONTRACT,
            PropertyStatus.SOLD,
        }:
            raise AppError(
                code="INVALID_STATE",
                message="Cannot withdraw a property after acquisition or active listing.",
            )
        updated = record.model_copy(
            update={"status": PropertyStatus.WITHDRAWN, "updated_at": datetime.now(UTC)}
        )
        self._properties[property_id] = updated
        self._persist_property(updated)
        self._audit.record(
            actor_user_id=seller_id,
            action="property.withdraw",
            resource_type="property",
            resource_id=str(property_id),
            outcome="success",
        )
        return updated

    def admin_review_decision(
        self, *, property_id: UUID, admin_id: UUID, decision: str, reason: str
    ) -> PropertyRecord:
        record = self.get_for_admin(property_id)
        if record.status not in {PropertyStatus.SUBMITTED, PropertyStatus.UNDER_REVIEW}:
            raise AppError(
                code="INVALID_STATE",
                message="Property must be submitted or under_review to record a review decision.",
            )
        next_status = {
            "request_information": PropertyStatus.INFORMATION_REQUESTED,
            "approve_for_negotiation": PropertyStatus.APPROVED_FOR_NEGOTIATION,
            "reject": PropertyStatus.REJECTED,
        }[decision]
        updated = record.model_copy(
            update={
                "status": next_status,
                "review_notes": reason,
                "updated_at": datetime.now(UTC),
            }
        )
        self._properties[property_id] = updated
        self._persist_property(updated)
        self._audit.record(
            actor_user_id=admin_id,
            action=f"property.review.{decision}",
            resource_type="property",
            resource_id=str(property_id),
            outcome="success",
            reason_code=reason,
        )
        if self._notifications:
            self._notifications.notify(
                user_id=record.seller_id,
                category="review",
                title=f"Review Update: {next_status.value.replace('_', ' ').title()}",
                message=f"Admin note for '{record.title}': {reason}",
                resource_type="property",
                resource_id=str(property_id),
            )
        return updated

    def admin_send_offer(
        self, *, property_id: UUID, admin_id: UUID, offer_amount_cents: int, note: str
    ) -> PropertyRecord:
        record = self.get_for_admin(property_id)
        if record.status not in {
            PropertyStatus.APPROVED_FOR_NEGOTIATION,
            PropertyStatus.OFFER_REJECTED,
        }:
            raise AppError(
                code="INVALID_STATE",
                message="Property is not in a negotiable state.",
            )
        updated = record.model_copy(
            update={
                "status": PropertyStatus.OFFER_SENT,
                "offer_amount_cents": offer_amount_cents,
                "review_notes": note,
                "updated_at": datetime.now(UTC),
            }
        )
        self._properties[property_id] = updated
        self._persist_property(updated)
        self._audit.record(
            actor_user_id=admin_id,
            action="property.offer_sent",
            resource_type="property",
            resource_id=str(property_id),
            outcome="success",
            metadata={"offer_amount_cents": offer_amount_cents},
        )
        if self._notifications:
            self._notifications.notify(
                user_id=record.seller_id,
                category="offer",
                title="New Acquisition Offer Received",
                message=(
                    f"An offer of ${offer_amount_cents / 100:,.0f} was sent for '{record.title}'."
                ),
                resource_type="property",
                resource_id=str(property_id),
            )
        return updated

    def seller_respond_offer(
        self, *, property_id: UUID, seller_id: UUID, accept: bool
    ) -> PropertyRecord:
        record = self.get_for_seller(property_id, seller_id)
        if record.status != PropertyStatus.OFFER_SENT:
            raise AppError(code="INVALID_STATE", message="No pending offer to respond to.")
        next_status = PropertyStatus.OFFER_ACCEPTED if accept else PropertyStatus.OFFER_REJECTED
        updated = record.model_copy(
            update={"status": next_status, "updated_at": datetime.now(UTC)}
        )
        self._properties[property_id] = updated
        self._persist_property(updated)
        self._audit.record(
            actor_user_id=seller_id,
            action=f"property.offer_{'accepted' if accept else 'rejected'}",
            resource_type="property",
            resource_id=str(property_id),
            outcome="success",
        )
        return updated

    def admin_verify_documents(
        self, *, property_id: UUID, admin_id: UUID
    ) -> PropertyRecord:
        record = self.get_for_admin(property_id)
        now = datetime.now(UTC)
        updated = record.model_copy(
            update={"docs_verified": True, "docs_verified_at": now, "updated_at": now}
        )
        self._properties[property_id] = updated
        self._persist_property(updated)
        self._audit.record(
            actor_user_id=admin_id,
            action="property.documents_verified",
            resource_type="property",
            resource_id=str(property_id),
            outcome="success",
        )
        if self._notifications:
            self._notifications.notify(
                user_id=record.seller_id,
                category="review",
                title="Property Documents Verified",
                message=f"All uploaded documents for '{record.title}' have been verified by Admin.",
                resource_type="property",
                resource_id=str(property_id),
            )
        return updated

    def admin_verify_site_visit(
        self, *, property_id: UUID, admin_id: UUID
    ) -> PropertyRecord:
        record = self.get_for_admin(property_id)
        now = datetime.now(UTC)
        updated = record.model_copy(
            update={"site_visit_verified": True, "site_visit_verified_at": now, "updated_at": now}
        )
        self._properties[property_id] = updated
        self._persist_property(updated)
        self._audit.record(
            actor_user_id=admin_id,
            action="property.site_visit_verified",
            resource_type="property",
            resource_id=str(property_id),
            outcome="success",
        )
        if self._notifications:
            self._notifications.notify(
                user_id=record.seller_id,
                category="review",
                title="Site Visit Verification Completed",
                message=f"Site visit verification for '{record.title}' is complete.",
                resource_type="property",
                resource_id=str(property_id),
            )
        return updated

    def admin_publish_showcase(
        self,
        *,
        property_id: UUID,
        admin_id: UUID,
        hide_price: bool = True,
        note: str | None = None,
    ) -> PropertyRecord:
        """List a submitted/review/negotiation property on Marketplace for buyer visits without showing price."""
        record = self.get_for_admin(property_id)
        if record.status in {
            PropertyStatus.DRAFT,
            PropertyStatus.REJECTED,
            PropertyStatus.WITHDRAWN,
            PropertyStatus.CANCELLED,
            PropertyStatus.SOLD,
        }:
            raise AppError(
                code="INVALID_STATE",
                message="Property cannot be published for buyer showcase in its current state.",
            )
        next_status = (
            PropertyStatus.APPROVED_FOR_NEGOTIATION
            if record.status in {PropertyStatus.SUBMITTED, PropertyStatus.UNDER_REVIEW}
            else record.status
        )
        updated = record.model_copy(
            update={
                "status": next_status,
                "is_showcase_listing": True,
                "hide_price": hide_price,
                "review_notes": note.strip() if note else record.review_notes,
                "updated_at": datetime.now(UTC),
            }
        )
        self._properties[property_id] = updated
        self._persist_property(updated)
        self._audit.record(
            actor_user_id=admin_id,
            action="property.showcase_published",
            resource_type="property",
            resource_id=str(property_id),
            outcome="success",
            metadata={"hide_price": hide_price},
        )
        return updated

    def admin_set_price_and_list(
        self,
        *,
        property_id: UUID,
        admin_id: UUID,
        asking_price_cents: int,
        approve_for_listing: bool = True,
    ) -> PropertyRecord:
        """Set final valuation/price once acquired and make property price visible for auctioning."""
        record = self.get_for_admin(property_id)
        if record.is_showcase_listing and record.status not in {
            PropertyStatus.OFFER_ACCEPTED,
            PropertyStatus.ACQUIRED,
            PropertyStatus.APPROVED_FOR_LISTING,
        }:
            raise AppError(
                code="SELLER_ACCEPTANCE_REQUIRED",
                message=(
                    "Seller must accept the negotiated offer before setting the final "
                    "price and starting the auction."
                ),
            )
        next_status = (
            PropertyStatus.APPROVED_FOR_LISTING
            if approve_for_listing
            and record.status
            in {
                PropertyStatus.ACQUIRED,
                PropertyStatus.OFFER_ACCEPTED,
                PropertyStatus.APPROVED_FOR_NEGOTIATION,
                PropertyStatus.ACQUISITION_IN_PROGRESS,
                PropertyStatus.APPROVED_FOR_LISTING,
            }
            else record.status
        )
        updated = record.model_copy(
            update={
                "asking_price_cents": asking_price_cents,
                "hide_price": False,
                "is_showcase_listing": False,
                "status": next_status,
                "updated_at": datetime.now(UTC),
            }
        )
        self._properties[property_id] = updated
        self._persist_property(updated)
        self._audit.record(
            actor_user_id=admin_id,
            action="property.price_set",
            resource_type="property",
            resource_id=str(property_id),
            outcome="success",
            metadata={
                "asking_price_cents": asking_price_cents,
                "approved_for_listing": approve_for_listing,
            },
        )
        return updated

    def admin_record_acquisition(
        self,
        *,
        property_id: UUID,
        admin_id: UUID,
        evidence_ref: str,
        approve_for_listing: bool,
        asking_price_cents: int | None = None,
    ) -> PropertyRecord:
        record = self.get_for_admin(property_id)
        if record.status not in {
            PropertyStatus.APPROVED_FOR_NEGOTIATION,
            PropertyStatus.OFFER_ACCEPTED,
            PropertyStatus.ACQUISITION_IN_PROGRESS,
            PropertyStatus.ACQUIRED,
        }:
            raise AppError(
                code="INVALID_STATE",
                message=(
                    "Property must be verified or have an accepted offer "
                    "before recording acquisition."
                ),
            )
        next_status = (
            PropertyStatus.APPROVED_FOR_LISTING
            if approve_for_listing
            else PropertyStatus.ACQUIRED
        )
        updated = record.model_copy(
            update={
                "status": next_status,
                "asking_price_cents": asking_price_cents or record.asking_price_cents,
                "offer_amount_cents": record.offer_amount_cents or record.asking_price_cents,
                "acquisition_evidence_ref": evidence_ref,
                "hide_price": False if asking_price_cents or approve_for_listing else record.hide_price,
                "is_showcase_listing": False if approve_for_listing else record.is_showcase_listing,
                "updated_at": datetime.now(UTC),
            }
        )
        self._properties[property_id] = updated
        self._persist_property(updated)
        self._audit.record(
            actor_user_id=admin_id,
            action="property.acquisition_recorded",
            resource_type="property",
            resource_id=str(property_id),
            outcome="success",
            reason_code=evidence_ref,
            metadata={"approved_for_listing": approve_for_listing},
        )
        if self._notifications:
            self._notifications.notify(
                user_id=record.seller_id,
                category="acquisition",
                title="Acquisition Progress Recorded",
                message=f"Acquisition reference {evidence_ref} recorded for '{record.title}'.",
                resource_type="property",
                resource_id=str(property_id),
            )
        return updated

    def set_auction_status(self, property_id: UUID, status: PropertyStatus) -> PropertyRecord:
        record = self.get_for_admin(property_id)
        updated = record.model_copy(update={"status": status, "updated_at": datetime.now(UTC)})
        self._properties[property_id] = updated
        self._persist_property(updated)
        return updated

    def set_ai_suggested_price(
        self,
        property_id: UUID,
        ai_suggested_price_cents: int,
        note: str | None = None,
    ) -> PropertyRecord:
        """Store AI-suggested auction starting price on the property record."""
        record = self.get_for_admin(property_id)
        updated = record.model_copy(
            update={
                "ai_suggested_price_cents": ai_suggested_price_cents,
                "ai_suggested_price_note": note if note is not None else record.ai_suggested_price_note,
                "updated_at": datetime.now(UTC),
            }
        )
        self._properties[property_id] = updated
        self._persist_property(updated)
        return updated

    def update_auction_starting_price(
        self,
        property_id: UUID,
        starting_price_cents: int,
    ) -> PropertyRecord:
        """Persist final chosen auction starting price into property DB record."""
        record = self.get_for_admin(property_id)
        updated = record.model_copy(
            update={
                "asking_price_cents": starting_price_cents,
                "hide_price": False,
                "is_showcase_listing": False,
                "updated_at": datetime.now(UTC),
            }
        )
        self._properties[property_id] = updated
        self._persist_property(updated)
        return updated
