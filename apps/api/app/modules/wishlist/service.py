"""Per-user property wishlist service with optional Supabase persistence."""

import logging
import threading
from collections import defaultdict
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from app.core.state_store import load_json_state, save_json_state

logger = logging.getLogger(__name__)


class WishlistService:
    """Tracks user property wishlists in memory (and optional Supabase table)."""

    def __init__(self, sb_client: Any = None) -> None:
        self._sb = sb_client
        self._lock = threading.Lock()
        self._by_user: dict[UUID, set[UUID]] = defaultdict(set)
        self._by_property: dict[UUID, set[UUID]] = defaultdict(set)
        self._hydrate_local()
        if self._sb is not None:
            self._hydrate_from_supabase()

    def _hydrate_local(self) -> None:
        raw = load_json_state("wishlist_state")
        if not isinstance(raw, dict):
            return
        try:
            with self._lock:
                for uid_str, pid_list in raw.items():
                    uid = UUID(str(uid_str))
                    for pid_str in pid_list:
                        pid = UUID(str(pid_str))
                        self._by_user[uid].add(pid)
                        self._by_property[pid].add(uid)
        except Exception as exc:
            logger.warning("Wishlist local hydration skipped: %s", type(exc).__name__)

    def _save_local(self) -> None:
        with self._lock:
            payload = {str(uid): [str(p) for p in pids] for uid, pids in self._by_user.items() if pids}
        save_json_state("wishlist_state", payload)

    def _hydrate_from_supabase(self) -> None:
        try:
            rows = self._sb.select_rows("wishlists", "select=user_id,property_id")
            with self._lock:
                for row in rows:
                    uid = UUID(str(row["user_id"]))
                    pid = UUID(str(row["property_id"]))
                    self._by_user[uid].add(pid)
                    self._by_property[pid].add(uid)
        except Exception as exc:
            logger.debug("Wishlist Supabase hydration skipped: %s", type(exc).__name__)

    def _persist_add(self, user_id: UUID, property_id: UUID) -> None:
        if self._sb is None:
            return
        try:
            self._sb.upsert_row(
                "wishlists",
                {
                    "user_id": str(user_id),
                    "property_id": str(property_id),
                    "created_at": datetime.now(UTC).isoformat(),
                },
            )
        except Exception as exc:
            logger.debug("Wishlist Supabase upsert skipped: %s", type(exc).__name__)

    def list_for_user(self, user_id: UUID) -> list[UUID]:
        with self._lock:
            return list(self._by_user.get(user_id, ()))

    def add(self, user_id: UUID, property_id: UUID) -> list[UUID]:
        with self._lock:
            self._by_user[user_id].add(property_id)
            self._by_property[property_id].add(user_id)
            result = list(self._by_user[user_id])
        self._save_local()
        self._persist_add(user_id, property_id)
        return result

    def remove(self, user_id: UUID, property_id: UUID) -> list[UUID]:
        with self._lock:
            if user_id in self._by_user:
                self._by_user[user_id].discard(property_id)
            if property_id in self._by_property:
                self._by_property[property_id].discard(user_id)
            result = list(self._by_user.get(user_id, ()))
        self._save_local()
        return result

    def sync(self, user_id: UUID, property_ids: list[UUID]) -> list[UUID]:
        wanted = set(property_ids)
        with self._lock:
            existing = self._by_user.get(user_id, set())
            for removed in existing - wanted:
                if removed in self._by_property:
                    self._by_property[removed].discard(user_id)
            self._by_user[user_id] = set(wanted)
            for pid in wanted:
                self._by_property[pid].add(user_id)
            result = list(self._by_user[user_id])
        self._save_local()
        for pid in wanted:
            self._persist_add(user_id, pid)
        return result

    def users_for_property(self, property_id: UUID) -> list[UUID]:
        with self._lock:
            return list(self._by_property.get(property_id, ()))
