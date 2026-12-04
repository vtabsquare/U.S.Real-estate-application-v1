"""Concurrency-safe auction engine and post-auction transaction service."""

import logging
import threading
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from app.core.errors import AppError, AuthorizationError, NotFoundError
from app.core.state_store import load_json_state, save_json_state
from app.modules.auctions.models import (
    AuctionCreateRequest,
    AuctionRecord,
    AuctionStatus,
    BidRecord,
    PublicBidResponse,
    RankedBidderResponse,
    TransactionRecord,
    TransactionStatus,
)
from app.modules.audit.service import AuditService
from app.modules.identity.service import IdentityService
from app.modules.notifications.service import NotificationService
from app.modules.properties.models import PropertyStatus
from app.modules.properties.service import PropertyService
from app.modules.wishlist.service import WishlistService

logger = logging.getLogger(__name__)


class AuctionService:
    """Server-authoritative auction and transaction manager."""

    def __init__(
        self,
        property_service: PropertyService,
        audit_service: AuditService,
        notification_service: NotificationService | None = None,
        sb_client: Any = None,
        identity_service: IdentityService | None = None,
        wishlist_service: WishlistService | None = None,
    ) -> None:
        self._properties = property_service
        self._audit = audit_service
        self._notifications = notification_service
        self._sb = sb_client
        self._identity = identity_service
        self._wishlist = wishlist_service
        self._bidder_names: dict[UUID, str] = {}
        self._auctions: dict[UUID, AuctionRecord] = {}
        self._bids: dict[UUID, list[BidRecord]] = {}
        self._idempotency: dict[tuple[UUID, UUID, str], BidRecord] = {}
        self._transactions: dict[UUID, TransactionRecord] = {}
        self._notified_upcoming: set[tuple[UUID, UUID]] = set()
        self._locks: dict[UUID, threading.Lock] = {}
        self._global_lock = threading.Lock()
        if self._sb is not None:
            self._hydrate_from_supabase()

    def _hydrate_from_supabase(self) -> None:
        try:
            for p in self._sb.select_rows("profiles", "select=id,display_name"):
                name = str(p.get("display_name") or "").strip()
                if name and p.get("id"):
                    self._bidder_names[UUID(str(p["id"]))] = name
            invites_map = load_json_state("auction_invites")
            if not isinstance(invites_map, dict):
                invites_map = {}
            for r in self._sb.select_rows("auctions", "select=*"):
                a = AuctionRecord(**r)
                if not a.invited_buyer_ids:
                    raw_invites = invites_map.get(str(a.id))
                    if isinstance(raw_invites, list) and raw_invites:
                        a = a.model_copy(update={"invited_buyer_ids": [UUID(str(u)) for u in raw_invites]})
                try:
                    prop = self._properties.get_for_admin(a.property_id)
                except NotFoundError:
                    continue
                if prop.is_demo_sample:
                    continue
                self._auctions[a.id] = a
                self._bids.setdefault(a.id, [])
            for r in self._sb.select_rows("bids", "select=*&order=created_at.asc"):
                b = BidRecord(**r)
                if b.auction_id not in self._auctions:
                    continue
                self._bids.setdefault(b.auction_id, []).append(b)
                self._idempotency[(b.auction_id, b.bidder_id, b.idempotency_key)] = b
            for r in self._sb.select_rows("transactions", "select=*"):
                tx = TransactionRecord(**r)
                if tx.auction_id not in self._auctions:
                    continue
                self._transactions[tx.id] = tx
        except Exception as exc:
            logger.warning("Auction Supabase hydration failed: %s", type(exc).__name__)

    def _persist_auction(self, a: AuctionRecord) -> None:
        invites = {
            str(aid): [str(u) for u in rec.invited_buyer_ids]
            for aid, rec in self._auctions.items()
            if rec.invited_buyer_ids
        }
        save_json_state("auction_invites", invites)
        if self._sb is None:
            return
        base_payload = {
            "id": str(a.id),
            "property_id": str(a.property_id),
            "starting_price_cents": a.starting_price_cents,
            "min_increment_cents": a.min_increment_cents,
            "current_highest_bid_cents": a.current_highest_bid_cents,
            "highest_bidder_id": str(a.highest_bidder_id) if a.highest_bidder_id else None,
            "currency": a.currency,
            "starts_at": a.starts_at.isoformat(),
            "ends_at": a.ends_at.isoformat(),
            "status": a.status.value,
            "winner_bid_id": str(a.winner_bid_id) if a.winner_bid_id else None,
            "winner_user_id": str(a.winner_user_id) if a.winner_user_id else None,
            "created_at": a.created_at.isoformat(),
        }
        full_payload = {
            **base_payload,
            "invited_buyer_ids": [str(u) for u in a.invited_buyer_ids],
        }
        try:
            self._sb.upsert_row("auctions", full_payload)
        except Exception:
            self._sb.upsert_row("auctions", base_payload)

    def _persist_bid(self, b: BidRecord) -> None:
        if self._sb is None:
            return
        self._sb.upsert_row(
            "bids",
            {
                "id": str(b.id),
                "auction_id": str(b.auction_id),
                "bidder_id": str(b.bidder_id),
                "amount_cents": b.amount_cents,
                "currency": b.currency,
                "idempotency_key": b.idempotency_key,
                "created_at": b.created_at.isoformat(),
            },
        )

    def _persist_tx(self, tx: TransactionRecord) -> None:
        if self._sb is None:
            return
        self._sb.upsert_row(
            "transactions",
            {
                "id": str(tx.id),
                "auction_id": str(tx.auction_id),
                "property_id": str(tx.property_id),
                "buyer_id": str(tx.buyer_id),
                "agreed_amount_cents": tx.agreed_amount_cents,
                "currency": tx.currency,
                "status": tx.status.value,
                "milestone_note": tx.milestone_note,
                "created_at": tx.created_at.isoformat(),
                "updated_at": tx.updated_at.isoformat(),
            },
        )

    def _get_lock(self, auction_id: UUID) -> threading.Lock:
        with self._global_lock:
            if auction_id not in self._locks:
                self._locks[auction_id] = threading.Lock()
            return self._locks[auction_id]

    def create_and_publish(self, admin_id: UUID, payload: AuctionCreateRequest) -> AuctionRecord:
        prop = self._properties.get_for_admin(payload.property_id)
        if prop.status != PropertyStatus.APPROVED_FOR_LISTING:
            raise AppError(
                code="PROPERTY_NOT_ELIGIBLE",
                message="Property must be approved_for_listing before creating an auction.",
            )
        now = datetime.now(UTC)
        delta = (
            timedelta(minutes=payload.duration_minutes)
            if payload.duration_minutes is not None
            else timedelta(hours=payload.duration_hours or 48)
        )
        scheduled_start: datetime | None = None
        if payload.starts_at is not None:
            scheduled_start = (
                payload.starts_at.astimezone(UTC)
                if payload.starts_at.tzinfo is not None
                else payload.starts_at.replace(tzinfo=UTC)
            )
            if scheduled_start < now - timedelta(minutes=1):
                raise AppError(
                    code="INVALID_SCHEDULE",
                    message="Scheduled auction start time cannot be in the past.",
                )

        is_future = scheduled_start is not None and scheduled_start > now
        start_time = scheduled_start if is_future and scheduled_start is not None else now
        initial_status = AuctionStatus.SCHEDULED if is_future else AuctionStatus.ACTIVE

        auction = AuctionRecord(
            property_id=payload.property_id,
            starting_price_cents=payload.starting_price_cents,
            min_increment_cents=payload.min_increment_cents,
            starts_at=start_time,
            ends_at=start_time + delta,
            status=initial_status,
            invited_buyer_ids=list(payload.invited_buyer_ids),
        )
        self._auctions[auction.id] = auction
        self._bids[auction.id] = []
        self._persist_auction(auction)
        self._properties.update_auction_starting_price(
            payload.property_id, payload.starting_price_cents
        )
        if not is_future:
            self._properties.set_auction_status(
                payload.property_id, PropertyStatus.AUCTION_ACTIVE
            )
        else:
            self.process_scheduled_auctions(now=now)
        if payload.invited_buyer_ids and self._notifications is not None:
            mode_label = "scheduled" if is_future else "live now"
            for uid in set(payload.invited_buyer_ids):
                self._notifications.notify(
                    user_id=uid,
                    category="private_auction_invite",
                    title="Invited to Private Auction",
                    message=(
                        f"You have been selected to participate in the private auction for "
                        f"'{prop.title}' ({mode_label})."
                    ),
                    resource_type="property",
                    resource_id=str(prop.id),
                )
        self._audit.record(
            actor_user_id=admin_id,
            action="auction.scheduled" if is_future else "auction.create_and_publish",
            resource_type="auction",
            resource_id=str(auction.id),
            outcome="success",
            metadata={
                "property_id": str(payload.property_id),
                "starts_at": start_time.isoformat(),
                "status": initial_status.value,
                "private_invite_count": len(payload.invited_buyer_ids),
            },
        )
        return self._auctions[auction.id]

    def process_scheduled_auctions(self, now: datetime | None = None) -> list[AuctionRecord]:
        """Activate due scheduled auctions and send 2-hour pre-start wishlist notifications."""
        current_time = now or datetime.now(UTC)
        changed: list[AuctionRecord] = []
        for auction_id, auction in list(self._auctions.items()):
            if auction.status != AuctionStatus.SCHEDULED:
                continue

            notify_window_start = auction.starts_at - timedelta(hours=2)
            if notify_window_start <= current_time < auction.starts_at:
                if self._wishlist is not None and self._notifications is not None:
                    try:
                        prop_title = self._properties.get_for_admin(auction.property_id).title
                    except NotFoundError:
                        prop_title = "Wishlisted Property"
                    mins_left = max(
                        1, int((auction.starts_at - current_time).total_seconds() // 60)
                    )
                    target_users = (
                        list(auction.invited_buyer_ids)
                        if auction.invited_buyer_ids
                        else self._wishlist.users_for_property(auction.property_id)
                    )
                    for uid in target_users:
                        if (auction.id, uid) in self._notified_upcoming:
                            continue
                        self._notified_upcoming.add((auction.id, uid))
                        self._notifications.notify(
                            user_id=uid,
                            category="auction_upcoming",
                            title="Auction Starting Soon",
                            message=(
                                f"Scheduled auction for '{prop_title}' from your wishlist "
                                f"starts in ~{mins_left} min "
                                f"({auction.starts_at.strftime('%Y-%m-%d %H:%M UTC')})."
                            ),
                            resource_type="property",
                            resource_id=str(auction.property_id),
                        )

            if current_time >= auction.starts_at:
                activated = auction.model_copy(update={"status": AuctionStatus.ACTIVE})
                self._auctions[auction_id] = activated
                self._persist_auction(activated)
                self._properties.set_auction_status(
                    auction.property_id, PropertyStatus.AUCTION_ACTIVE
                )
                self._audit.record(
                    actor_user_id=None,
                    action="auction.scheduled_started",
                    resource_type="auction",
                    resource_id=str(auction_id),
                    outcome="success",
                    metadata={"property_id": str(auction.property_id)},
                )
                changed.append(activated)
        return changed

    def update_scheduled_auction(
        self,
        *,
        auction_id: UUID,
        admin_id: UUID,
        starts_at: datetime,
        duration_minutes: int | None = None,
    ) -> AuctionRecord:
        auction = self._auctions.get(auction_id)
        if auction is None:
            raise NotFoundError("Auction not found.")
        if auction.status not in {
            AuctionStatus.SCHEDULED,
            AuctionStatus.ACTIVE,
            AuctionStatus.PAUSED,
        }:
            raise AppError(
                code="INVALID_STATE",
                message="Only scheduled, active, or paused auctions can be rescheduled.",
            )
        now = datetime.now(UTC)
        scheduled_start = (
            starts_at.astimezone(UTC)
            if starts_at.tzinfo is not None
            else starts_at.replace(tzinfo=UTC)
        )
        if scheduled_start < now - timedelta(minutes=1):
            raise AppError(
                code="INVALID_SCHEDULE",
                message="Scheduled auction start time cannot be in the past.",
            )
        duration = (
            timedelta(minutes=duration_minutes)
            if duration_minutes is not None
            else (auction.ends_at - auction.starts_at)
        )
        is_future = scheduled_start > now
        next_status = AuctionStatus.SCHEDULED if is_future else AuctionStatus.ACTIVE
        updated = auction.model_copy(
            update={
                "starts_at": scheduled_start,
                "ends_at": scheduled_start + duration,
                "status": next_status,
            }
        )
        self._auctions[auction_id] = updated
        self._persist_auction(updated)
        self._properties.set_auction_status(
            auction.property_id,
            PropertyStatus.APPROVED_FOR_LISTING if is_future else PropertyStatus.AUCTION_ACTIVE,
        )
        self._notified_upcoming = {
            (aid, uid) for (aid, uid) in self._notified_upcoming if aid != auction_id
        }
        self.process_scheduled_auctions(now=now)
        self._audit.record(
            actor_user_id=admin_id,
            action="auction.rescheduled",
            resource_type="auction",
            resource_id=str(auction_id),
            outcome="success",
            metadata={"starts_at": scheduled_start.isoformat(), "status": next_status.value},
        )
        return self._auctions.get(auction_id, updated)

    def delete_scheduled_auction(self, *, auction_id: UUID, admin_id: UUID) -> None:
        auction = self._auctions.get(auction_id)
        if auction is None:
            raise NotFoundError("Auction not found.")
        if auction.status != AuctionStatus.SCHEDULED:
            raise AppError(
                code="INVALID_STATE",
                message="Only scheduled auctions can be deleted.",
            )
        self._auctions.pop(auction_id, None)
        self._bids.pop(auction_id, None)
        self._notified_upcoming = {
            (aid, uid) for (aid, uid) in self._notified_upcoming if aid != auction_id
        }
        if self._sb is not None:
            try:
                self._sb.delete_row("auctions", f"id=eq.{auction_id}")
            except Exception as exc:
                logger.warning("Failed deleting scheduled auction from Supabase: %s", exc)
        self._audit.record(
            actor_user_id=admin_id,
            action="auction.schedule_deleted",
            resource_type="auction",
            resource_id=str(auction_id),
            outcome="success",
            metadata={"property_id": str(auction.property_id)},
        )

    def _sync_expiration(
        self, auction: AuctionRecord, now: datetime | None = None
    ) -> AuctionRecord:
        """Sync scheduled activation and expiration transitions for an auction."""
        current_time = now or datetime.now(UTC)
        self.process_scheduled_auctions(now=current_time)
        auction = self._auctions.get(auction.id, auction)
        if auction.status != AuctionStatus.ACTIVE or current_time < auction.ends_at:
            return auction
        bid_list = self._bids.get(auction.id, [])
        if not bid_list:
            updated = auction.model_copy(update={"status": AuctionStatus.NO_SALE})
            self._auctions[auction.id] = updated
            self._persist_auction(updated)
            latest = sorted(
                (a for a in self._auctions.values() if a.property_id == auction.property_id),
                key=lambda a: (a.created_at, a.starts_at),
                reverse=True,
            )[0]
            if latest.id == auction.id:
                self._properties.set_auction_status(
                    auction.property_id, PropertyStatus.APPROVED_FOR_LISTING
                )
            return updated

        highest = max(bid_list, key=lambda b: (b.amount_cents, -b.created_at.timestamp()))
        updated = auction.model_copy(
            update={
                "status": AuctionStatus.COMPLETED,
                "winner_bid_id": highest.id,
                "winner_user_id": highest.bidder_id,
            }
        )
        self._auctions[auction.id] = updated
        self._persist_auction(updated)
        self._properties.set_auction_status(auction.property_id, PropertyStatus.SOLD)
        tx = next((t for t in self._transactions.values() if t.auction_id == auction.id), None)
        if tx is None:
            tx = TransactionRecord(
                auction_id=auction.id,
                property_id=auction.property_id,
                buyer_id=highest.bidder_id,
                agreed_amount_cents=highest.amount_cents,
                milestone_note="Auction ended; highest bidder won automatically.",
            )
            self._transactions[tx.id] = tx
            self._persist_tx(tx)
        self._audit.record(
            actor_user_id=None,
            action="auction.auto_finalized",
            resource_type="auction",
            resource_id=str(auction.id),
            outcome="success",
            metadata={
                "winner_user_id": str(highest.bidder_id),
                "winning_amount_cents": highest.amount_cents,
                "transaction_id": str(tx.id),
            },
        )
        prop = self._properties.get_for_admin(auction.property_id)
        if self._notifications:
            self._notifications.notify(
                user_id=highest.bidder_id,
                category="auction_won",
                title="Auction Won — Highest Bidder",
                message=(
                    f"Congratulations! Your highest bid of ${highest.amount_cents / 100:,.0f} "
                    f"won the auction for '{prop.title}'."
                ),
                resource_type="transaction",
                resource_id=str(tx.id),
            )
            other_bidders = {b.bidder_id for b in bid_list if b.bidder_id != highest.bidder_id}
            for other_id in other_bidders:
                self._notifications.notify(
                    user_id=other_id,
                    category="bid_not_selected",
                    title="Auction Closed — Another Bid Won",
                    message=(
                        f"The auction for '{prop.title}' has ended. "
                        "Another buyer held the highest bid at close."
                    ),
                    resource_type="property",
                    resource_id=str(auction.property_id),
                )
        return updated

    def list_auctions(self) -> list[AuctionRecord]:
        synced = [self._sync_expiration(a) for a in self._auctions.values()]
        return sorted(synced, key=lambda a: (a.created_at, a.starts_at), reverse=True)

    def get_auction(self, auction_id: UUID) -> AuctionRecord:
        auction = self._auctions.get(auction_id)
        if auction is None:
            raise NotFoundError("Auction not found.")
        return self._sync_expiration(auction)

    def get_by_property_id(self, property_id: UUID) -> AuctionRecord | None:
        matches = [a for a in self._auctions.values() if a.property_id == property_id]
        if not matches:
            return None
        latest = sorted(matches, key=lambda a: (a.created_at, a.starts_at), reverse=True)[0]
        return self._sync_expiration(latest)

    def _resolve_bidder_name(self, bidder_id: UUID) -> str:
        cached = self._bidder_names.get(bidder_id)
        if cached:
            return cached
        if self._identity is not None:
            try:
                profile = self._identity.get_profile(bidder_id)
                if profile.display_name.strip():
                    self._bidder_names[bidder_id] = profile.display_name.strip()
                    return self._bidder_names[bidder_id]
            except Exception as exc:
                logger.debug("Identity profile lookup skipped: %s", type(exc).__name__)
        if self._sb is not None:
            try:
                rows = self._sb.select_rows(
                    "profiles", f"id=eq.{bidder_id}&select=id,display_name"
                )
                if rows:
                    name = str(rows[0].get("display_name") or "").strip()
                    if name:
                        self._bidder_names[bidder_id] = name
                        return name
            except Exception as exc:
                logger.debug("Supabase profile lookup skipped: %s", type(exc).__name__)
        return f"Bidder-{str(bidder_id)[:6]}"

    def resolve_winner_alias(self, auction: AuctionRecord) -> str | None:
        if auction.winner_user_id is None:
            return None
        return self._resolve_bidder_name(auction.winner_user_id)

    def list_bids_public(self, auction_id: UUID) -> list[PublicBidResponse]:
        self.get_auction(auction_id)
        return [
            PublicBidResponse(
                id=b.id,
                auction_id=b.auction_id,
                bidder_alias=self._resolve_bidder_name(b.bidder_id),
                amount_cents=b.amount_cents,
                currency=b.currency,
                created_at=b.created_at,
            )
            for b in reversed(self._bids.get(auction_id, []))
        ]

    def list_top_bidders(self, auction_id: UUID, limit: int = 3) -> list[RankedBidderResponse]:
        """Rank distinct bidders by highest amount desc, then earliest timestamp asc."""
        self.get_auction(auction_id)
        best_by_bidder: dict[UUID, BidRecord] = {}
        for bid in self._bids.get(auction_id, []):
            existing = best_by_bidder.get(bid.bidder_id)
            if existing is None or bid.amount_cents > existing.amount_cents:
                best_by_bidder[bid.bidder_id] = bid

        ranked = sorted(
            best_by_bidder.values(),
            key=lambda b: (-b.amount_cents, b.created_at),
        )[:limit]

        return [
            RankedBidderResponse(
                rank=idx + 1,
                bidder_alias=self._resolve_bidder_name(b.bidder_id),
                amount_cents=b.amount_cents,
                currency=b.currency,
                created_at=b.created_at,
            )
            for idx, b in enumerate(ranked)
        ]

    def list_buyer_bids(self, buyer_id: UUID) -> list[BidRecord]:
        result: list[BidRecord] = []
        for bid_list in self._bids.values():
            result.extend(b for b in bid_list if b.bidder_id == buyer_id)
        return list(reversed(result))

    def total_bid_count(self) -> int:
        return sum(len(v) for v in self._bids.values())

    def place_bid(
        self,
        *,
        auction_id: UUID,
        buyer_id: UUID,
        amount_cents: int,
        idempotency_key: str,
    ) -> BidRecord:
        lock = self._get_lock(auction_id)
        with lock:
            auction = self.get_auction(auction_id)
            idem_key = (auction_id, buyer_id, idempotency_key)
            if idem_key in self._idempotency:
                return self._idempotency[idem_key]

            now = datetime.now(UTC)
            if auction.invited_buyer_ids and buyer_id not in auction.invited_buyer_ids:
                raise AuthorizationError(
                    "This private auction is invite-only for selected buyers."
                )
            if auction.status != AuctionStatus.ACTIVE:
                raise AppError(code="AUCTION_NOT_ACTIVE", message="Auction is not active.")
            if now < auction.starts_at or now > auction.ends_at:
                raise AppError(
                    code="OUTSIDE_AUCTION_WINDOW",
                    message="Bid is outside the auction time window.",
                )
            if auction.highest_bidder_id == buyer_id:
                raise AppError(
                    code="ALREADY_HIGHEST_BIDDER",
                    message=(
                        "You are already the highest bidder. "
                        "Wait for another buyer to place a higher bid before bidding again."
                    ),
                )

            is_matching_top_bid = (
                auction.current_highest_bid_cents is not None
                and amount_cents == auction.current_highest_bid_cents
            )
            required_min = (
                auction.current_highest_bid_cents + auction.min_increment_cents
                if auction.current_highest_bid_cents is not None
                else auction.starting_price_cents
            )
            if not is_matching_top_bid and amount_cents < required_min:
                raise AppError(
                    code="BID_TOO_LOW",
                    message=f"Bid must be at least {required_min} cents.",
                )

            previous_highest_bidder = auction.highest_bidder_id
            bid = BidRecord(
                auction_id=auction_id,
                bidder_id=buyer_id,
                amount_cents=amount_cents,
                idempotency_key=idempotency_key,
                created_at=now,
            )
            self._bids[auction_id].append(bid)
            self._idempotency[idem_key] = bid
            self._persist_bid(bid)
            # Only update highest_bidder_id if strictly higher amount (tie goes to earlier bidder)
            if (
                auction.current_highest_bid_cents is None
                or amount_cents > auction.current_highest_bid_cents
            ):
                updated_auc = auction.model_copy(
                    update={
                        "current_highest_bid_cents": amount_cents,
                        "highest_bidder_id": buyer_id,
                    }
                )
                self._auctions[auction_id] = updated_auc
                self._persist_auction(updated_auc)
            self._audit.record(
                actor_user_id=buyer_id,
                action="auction.bid_accepted",
                resource_type="auction",
                resource_id=str(auction_id),
                outcome="success",
                metadata={"amount_cents": amount_cents},
            )
            if (
                self._notifications
                and previous_highest_bidder is not None
                and previous_highest_bidder != buyer_id
            ):
                outbidder_name = self._resolve_bidder_name(buyer_id)
                try:
                    prop_title = self._properties.get_for_admin(auction.property_id).title
                    target_label = f" on '{prop_title}'"
                except Exception:
                    target_label = ""
                self._notifications.notify(
                    user_id=previous_highest_bidder,
                    category="outbid",
                    title="You Have Been Outbid",
                    message=(
                        f"{outbidder_name} placed a higher bid of "
                        f"${amount_cents / 100:,.0f}{target_label}."
                    ),
                    resource_type="auction",
                    resource_id=str(auction_id),
                )
            return bid

    def pause_auction(self, *, auction_id: UUID, admin_id: UUID, reason: str) -> AuctionRecord:
        lock = self._get_lock(auction_id)
        with lock:
            auction = self.get_auction(auction_id)
            if auction.status != AuctionStatus.ACTIVE:
                raise AppError(code="INVALID_STATE", message="Only active auctions can be paused.")
            updated = auction.model_copy(update={"status": AuctionStatus.PAUSED})
            self._auctions[auction_id] = updated
            self._audit.record(
                actor_user_id=admin_id,
                action="auction.paused",
                resource_type="auction",
                resource_id=str(auction_id),
                outcome="success",
                reason_code=reason,
            )
            return updated

    def resume_auction(self, *, auction_id: UUID, admin_id: UUID, reason: str) -> AuctionRecord:
        lock = self._get_lock(auction_id)
        with lock:
            auction = self.get_auction(auction_id)
            if auction.status != AuctionStatus.PAUSED:
                raise AppError(code="INVALID_STATE", message="Only paused auctions can be resumed.")
            updated = auction.model_copy(update={"status": AuctionStatus.ACTIVE})
            self._auctions[auction_id] = updated
            self._audit.record(
                actor_user_id=admin_id,
                action="auction.resumed",
                resource_type="auction",
                resource_id=str(auction_id),
                outcome="success",
                reason_code=reason,
            )
            return updated

    def cancel_auction(self, *, auction_id: UUID, admin_id: UUID, reason: str) -> AuctionRecord:
        lock = self._get_lock(auction_id)
        with lock:
            auction = self.get_auction(auction_id)
            if auction.status in {AuctionStatus.COMPLETED, AuctionStatus.CANCELLED}:
                return auction
            updated = auction.model_copy(update={"status": AuctionStatus.CANCELLED})
            self._auctions[auction_id] = updated
            self._persist_auction(updated)
            self._properties.set_auction_status(
                auction.property_id, PropertyStatus.APPROVED_FOR_LISTING
            )
            self._audit.record(
                actor_user_id=admin_id,
                action="auction.cancelled",
                resource_type="auction",
                resource_id=str(auction_id),
                outcome="success",
                reason_code=reason,
            )
            return updated

    def finalize_auction(self, *, auction_id: UUID, admin_id: UUID) -> AuctionRecord:
        lock = self._get_lock(auction_id)
        with lock:
            auction = self.get_auction(auction_id)
            if auction.status in {AuctionStatus.COMPLETED, AuctionStatus.NO_SALE}:
                return auction
            if auction.status == AuctionStatus.CANCELLED:
                raise AppError(code="INVALID_STATE", message="Cancelled auction cannot finalize.")

            bid_list = self._bids.get(auction_id, [])
            if not bid_list:
                closed = auction.model_copy(update={"status": AuctionStatus.NO_SALE})
                self._auctions[auction_id] = closed
                self._properties.set_auction_status(
                    auction.property_id, PropertyStatus.APPROVED_FOR_LISTING
                )
                return closed

            winning_bid = max(
                bid_list, key=lambda b: (b.amount_cents, -b.created_at.timestamp())
            )
            closed = auction.model_copy(
                update={
                    "status": AuctionStatus.COMPLETED,
                    "winner_bid_id": winning_bid.id,
                    "winner_user_id": winning_bid.bidder_id,
                }
            )
            self._auctions[auction_id] = closed
            self._persist_auction(closed)
            self._properties.set_auction_status(
                auction.property_id, PropertyStatus.SOLD
            )
            tx = next((t for t in self._transactions.values() if t.auction_id == auction_id), None)
            if tx is None:
                tx = TransactionRecord(
                    auction_id=auction_id,
                    property_id=auction.property_id,
                    buyer_id=winning_bid.bidder_id,
                    agreed_amount_cents=winning_bid.amount_cents,
                )
                self._transactions[tx.id] = tx
                self._persist_tx(tx)
            self._audit.record(
                actor_user_id=admin_id,
                action="auction.finalized",
                resource_type="auction",
                resource_id=str(auction_id),
                outcome="success",
                metadata={
                    "winner_user_id": str(winning_bid.bidder_id),
                    "winning_amount_cents": winning_bid.amount_cents,
                    "transaction_id": str(tx.id),
                },
            )
            if self._notifications:
                self._notifications.notify(
                    user_id=winning_bid.bidder_id,
                    category="auction_won",
                    title="Provisional Auction Winner",
                    message=(
                        f"Your bid of ${winning_bid.amount_cents / 100:,.0f} is the highest "
                        "valid bid. Proceed to purchase milestones."
                    ),
                    resource_type="transaction",
                    resource_id=str(tx.id),
                )
            return closed

    def list_transactions_for_buyer(self, buyer_id: UUID) -> list[TransactionRecord]:
        return [tx for tx in self._transactions.values() if tx.buyer_id == buyer_id]

    def list_all_transactions(self) -> list[TransactionRecord]:
        return list(self._transactions.values())

    def update_transaction_milestone(
        self,
        *,
        transaction_id: UUID,
        admin_id: UUID,
        status: TransactionStatus,
        milestone_note: str,
    ) -> TransactionRecord:
        tx = self._transactions.get(transaction_id)
        if tx is None:
            raise NotFoundError("Transaction not found.")
        updated = tx.model_copy(
            update={
                "status": status,
                "milestone_note": milestone_note,
                "updated_at": datetime.now(UTC),
            }
        )
        self._transactions[transaction_id] = updated
        self._persist_tx(updated)
        if status == TransactionStatus.COMPLETED:
            self._properties.set_auction_status(tx.property_id, PropertyStatus.SOLD)
        self._audit.record(
            actor_user_id=admin_id,
            action="transaction.milestone_updated",
            resource_type="transaction",
            resource_id=str(transaction_id),
            outcome="success",
            reason_code=milestone_note,
            metadata={"status": status.value},
        )
        if self._notifications:
            self._notifications.notify(
                user_id=tx.buyer_id,
                category="transaction",
                title=f"Closing Update: {status.value.replace('_', ' ').title()}",
                message=milestone_note,
                resource_type="transaction",
                resource_id=str(transaction_id),
            )
        return updated

    def seller_launch_auction(
        self,
        *,
        seller_id: UUID,
        property_id: UUID,
        starting_price_cents: int,
        min_increment_cents: int,
        duration_minutes: int,
    ) -> AuctionRecord:
        """Allow owning seller to configure and launch an auction with custom duration."""
        prop = self._properties.get_for_seller(property_id, seller_id)
        if prop.status != PropertyStatus.APPROVED_FOR_LISTING:
            raise AppError(
                code="PROPERTY_NOT_ELIGIBLE",
                message="Property must be approved_for_listing before launching an auction.",
            )
        now = datetime.now(UTC)
        auction = AuctionRecord(
            property_id=property_id,
            starting_price_cents=starting_price_cents,
            min_increment_cents=min_increment_cents,
            starts_at=now,
            ends_at=now + timedelta(minutes=duration_minutes),
            status=AuctionStatus.ACTIVE,
        )
        self._auctions[auction.id] = auction
        self._bids[auction.id] = []
        self._persist_auction(auction)
        self._properties.set_auction_status(property_id, PropertyStatus.AUCTION_ACTIVE)
        self._audit.record(
            actor_user_id=seller_id,
            action="auction.seller_launched",
            resource_type="auction",
            resource_id=str(auction.id),
            outcome="success",
            metadata={"property_id": str(property_id), "duration_minutes": duration_minutes},
        )
        return auction

    def seller_decide_highest_bid(
        self, *, seller_id: UUID, property_id: UUID, accept: bool, note: str = ""
    ) -> AuctionRecord:
        """Sellers cannot view bidding or accept/reject highest bids; winner is highest bid at close."""
        raise AuthorizationError(
            "Auction winner is determined solely by the highest bid when time ends; "
            "sellers cannot accept, reject, or view bidding."
        )
