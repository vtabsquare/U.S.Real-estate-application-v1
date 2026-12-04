"""In-app notification service for workflow, auction, and transaction updates."""

import asyncio
import json
import logging
from collections import defaultdict
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

from fastapi import WebSocket
from pydantic import BaseModel, Field

logger = logging.getLogger(__name__)


class NotificationRecord(BaseModel):
    """In-app notification record (never includes sensitive PII/financial secrets)."""

    id: UUID = Field(default_factory=uuid4)
    user_id: UUID
    category: str
    title: str
    message: str
    resource_type: str | None = None
    resource_id: str | None = None
    is_read: bool = False
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))


class NotificationService:
    """Manages per-user in-app notifications with optional Supabase persistence."""

    def __init__(self, sb_client: Any = None) -> None:
        self._items: list[NotificationRecord] = []
        self._sb = sb_client
        self._ws_connections: dict[UUID, set[tuple[asyncio.AbstractEventLoop, WebSocket]]] = (
            defaultdict(set)
        )
        if self._sb is not None:
            try:
                rows = self._sb.select_rows("notifications", "select=*&order=created_at.asc")
                self._items = [NotificationRecord(**r) for r in rows]
            except Exception as exc:
                logger.warning("Notification Supabase hydration failed: %s", type(exc).__name__)

    def _persist(self, item: NotificationRecord) -> None:
        if self._sb is None:
            return
        self._sb.upsert_row(
            "notifications",
            {
                "id": str(item.id),
                "user_id": str(item.user_id),
                "category": item.category,
                "title": item.title,
                "message": item.message,
                "resource_type": item.resource_type,
                "resource_id": item.resource_id,
                "is_read": item.is_read,
                "created_at": item.created_at.isoformat(),
            },
        )

    def notify(
        self,
        *,
        user_id: UUID,
        category: str,
        title: str,
        message: str,
        resource_type: str | None = None,
        resource_id: str | None = None,
    ) -> NotificationRecord:
        item = NotificationRecord(
            user_id=user_id,
            category=category,
            title=title,
            message=message,
            resource_type=resource_type,
            resource_id=resource_id,
        )
        self._items.append(item)
        self._persist(item)
        self._push_ws(item)
        return item

    async def connect_ws(self, user_id: UUID, websocket: WebSocket) -> None:
        await websocket.accept()
        loop = asyncio.get_running_loop()
        self._ws_connections[user_id].add((loop, websocket))

    def disconnect_ws(self, user_id: UUID, websocket: WebSocket) -> None:
        conns = self._ws_connections.get(user_id)
        if not conns:
            return
        to_remove = {entry for entry in conns if entry[1] is websocket}
        conns.difference_update(to_remove)
        if not conns:
            self._ws_connections.pop(user_id, None)

    def _push_ws(self, item: NotificationRecord) -> None:
        conns = list(self._ws_connections.get(item.user_id, ()))
        if not conns:
            return
        payload = json.dumps(
            {"event": "notification.created", "data": item.model_dump(mode="json")},
            default=str,
        )
        for loop, ws in conns:
            if loop.is_closed():
                self.disconnect_ws(item.user_id, ws)
                continue
            try:
                asyncio.run_coroutine_threadsafe(ws.send_text(payload), loop)
            except Exception:
                self.disconnect_ws(item.user_id, ws)

    def list_for_user(self, user_id: UUID, limit: int = 50) -> list[NotificationRecord]:
        return [
            item
            for item in reversed(self._items)
            if item.user_id == user_id
        ][:limit]

    def mark_read(self, notification_id: UUID, user_id: UUID) -> NotificationRecord | None:
        for idx, item in enumerate(self._items):
            if item.id == notification_id and item.user_id == user_id:
                updated = item.model_copy(update={"is_read": True})
                self._items[idx] = updated
                self._persist(updated)
                return updated
        return None
