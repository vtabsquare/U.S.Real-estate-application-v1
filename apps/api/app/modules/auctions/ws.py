"""WebSocket connection manager for real-time auction updates."""

import json
from collections import defaultdict
from typing import Any
from uuid import UUID

from fastapi import WebSocket


class AuctionConnectionManager:
    """Broadcasts anonymized auction events to subscribed WebSocket clients."""

    def __init__(self) -> None:
        self._connections: dict[UUID, set[WebSocket]] = defaultdict(set)

    async def connect(self, auction_id: UUID, websocket: WebSocket) -> None:
        await websocket.accept()
        self._connections[auction_id].add(websocket)

    def disconnect(self, auction_id: UUID, websocket: WebSocket) -> None:
        self._connections[auction_id].discard(websocket)
        if not self._connections[auction_id]:
            self._connections.pop(auction_id, None)

    async def broadcast(self, auction_id: UUID, event_type: str, payload: dict[str, Any]) -> None:
        sockets = list(self._connections.get(auction_id, ()))
        if not sockets:
            return
        message = json.dumps({"event": event_type, "data": payload}, default=str)
        dead: list[WebSocket] = []
        for ws in sockets:
            try:
                await ws.send_text(message)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(auction_id, ws)
