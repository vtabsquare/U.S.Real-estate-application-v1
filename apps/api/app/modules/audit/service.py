"""Append-only audit event service."""

import logging
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

from pydantic import BaseModel, Field

from app.core.logging import correlation_id_ctx, redact_sensitive

logger = logging.getLogger(__name__)


class AuditEvent(BaseModel):
    """Immutable audit record for security and administrative actions."""

    id: UUID = Field(default_factory=uuid4)
    actor_user_id: UUID | None
    action: str
    resource_type: str
    resource_id: str
    outcome: str
    reason_code: str | None = None
    correlation_id: str
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    metadata: dict[str, Any] = Field(default_factory=dict)


class AuditService:
    """In-memory append-only audit store for local development & unit testing.

    In PostgreSQL/Supabase deployments, this writes to `public.audit_events`
    using a narrowly scoped backend service client.
    """

    def __init__(self, sb_client: Any = None) -> None:
        self._sb = sb_client
        self._events: list[AuditEvent] = []
        if self._sb is not None:
            self._hydrate_from_supabase()

    def _hydrate_from_supabase(self) -> None:
        try:
            rows = self._sb.select_rows("audit_events", "select=*&order=created_at.asc&limit=500")
            for row in rows:
                try:
                    self._events.append(
                        AuditEvent(
                            id=UUID(str(row["id"])),
                            actor_user_id=UUID(str(row["actor_user_id"])) if row.get("actor_user_id") else None,
                            action=str(row["action"]),
                            resource_type=str(row["resource_type"]),
                            resource_id=str(row["resource_id"]),
                            outcome=str(row["outcome"]),
                            reason_code=row.get("reason_code"),
                            correlation_id=str(row.get("correlation_id") or ""),
                            created_at=row.get("created_at") or datetime.now(UTC),
                            metadata=dict(row.get("metadata") or {}),
                        )
                    )
                except Exception as exc:
                    logger.warning("Skipping malformed audit_events row: %s", exc)
        except Exception as exc:
            logger.warning("Failed to hydrate audit_events from Supabase: %s", exc)

    def _persist_event(self, event: AuditEvent) -> None:
        if self._sb is None:
            return
        try:
            self._sb.upsert_row(
                "audit_events",
                {
                    "id": str(event.id),
                    "actor_user_id": str(event.actor_user_id) if event.actor_user_id else None,
                    "action": event.action,
                    "resource_type": event.resource_type,
                    "resource_id": event.resource_id,
                    "outcome": event.outcome,
                    "reason_code": event.reason_code,
                    "correlation_id": event.correlation_id,
                    "metadata": event.metadata,
                    "created_at": event.created_at.isoformat(),
                },
            )
        except Exception as exc:
            logger.warning("Failed to persist audit_event %s: %s", event.id, exc)

    def record(
        self,
        *,
        actor_user_id: UUID | None,
        action: str,
        resource_type: str,
        resource_id: str,
        outcome: str,
        reason_code: str | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> AuditEvent:
        event = AuditEvent(
            actor_user_id=actor_user_id,
            action=action,
            resource_type=resource_type,
            resource_id=resource_id,
            outcome=outcome,
            reason_code=reason_code,
            correlation_id=correlation_id_ctx.get(),
            metadata=redact_sensitive(metadata or {}),
        )
        self._events.append(event)
        self._persist_event(event)
        return event

    def list_events(self, limit: int = 100) -> list[AuditEvent]:
        """Return recent audit events (read-only copy)."""
        return [event.model_copy(deep=True) for event in reversed(self._events[-limit:])]
