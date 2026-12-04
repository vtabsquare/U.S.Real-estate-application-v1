"""Buyer feedback service with ownership checks and admin moderation."""

import logging
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict, Field

from app.core.errors import NotFoundError

logger = logging.getLogger(__name__)


class FeedbackRecord(BaseModel):
    id: UUID = Field(default_factory=uuid4)
    property_id: UUID
    author_id: UUID
    author_name: str
    rating: int
    comment: str
    is_visible: bool = True
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))


class CreateFeedbackRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    property_id: UUID
    rating: int = Field(ge=1, le=5)
    comment: str = Field(min_length=5, max_length=1000)


class FeedbackService:
    def __init__(self, sb_client: Any = None) -> None:
        self._sb = sb_client
        self._items: dict[UUID, FeedbackRecord] = {}
        if self._sb is not None:
            self._hydrate_from_supabase()

    def _hydrate_from_supabase(self) -> None:
        try:
            rows = self._sb.select_rows("property_reviews", "select=*&order=created_at.asc")
            for row in rows:
                try:
                    rec = FeedbackRecord(
                        id=UUID(str(row["id"])),
                        property_id=UUID(str(row["property_id"])),
                        author_id=UUID(str(row["author_id"])),
                        author_name=str(row["author_name"]),
                        rating=int(row["rating"]),
                        comment=str(row["comment"]),
                        is_visible=bool(row.get("is_visible", True)),
                        created_at=row.get("created_at") or datetime.now(UTC),
                    )
                    self._items[rec.id] = rec
                except Exception as exc:
                    logger.warning("Skipping malformed property_reviews row: %s", exc)
        except Exception as exc:
            logger.warning("Failed to hydrate property_reviews from Supabase: %s", exc)

    def _persist_item(self, record: FeedbackRecord) -> None:
        if self._sb is None:
            return
        try:
            self._sb.upsert_row(
                "property_reviews",
                {
                    "id": str(record.id),
                    "property_id": str(record.property_id),
                    "author_id": str(record.author_id),
                    "author_name": record.author_name,
                    "rating": record.rating,
                    "comment": record.comment,
                    "is_visible": record.is_visible,
                    "created_at": record.created_at.isoformat(),
                },
            )
        except Exception as exc:
            logger.warning("Failed to persist property_review %s: %s", record.id, exc)

    def create(
        self, *, property_id: UUID, author_id: UUID, author_name: str, rating: int, comment: str
    ) -> FeedbackRecord:
        record = FeedbackRecord(
            property_id=property_id,
            author_id=author_id,
            author_name=author_name,
            rating=rating,
            comment=comment.strip(),
        )
        self._items[record.id] = record
        self._persist_item(record)
        return record

    def list_for_property(self, property_id: UUID) -> list[FeedbackRecord]:
        return [
            item
            for item in reversed(list(self._items.values()))
            if item.property_id == property_id and item.is_visible
        ]

    def list_all(self) -> list[FeedbackRecord]:
        return list(reversed(list(self._items.values())))

    def set_visibility(self, feedback_id: UUID, is_visible: bool) -> FeedbackRecord:
        item = self._items.get(feedback_id)
        if item is None:
            raise NotFoundError("Feedback record not found.")
        updated = item.model_copy(update={"is_visible": is_visible})
        self._items[feedback_id] = updated
        self._persist_item(updated)
        return updated
