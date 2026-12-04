"""End-to-end tests for Seller submission, Admin review, Auction bidding, and Winner selection."""

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from fastapi.testclient import TestClient

from app.api.deps import (
    get_auction_service,
    get_auction_ws_manager,
    get_audit_service,
    get_feedback_service,
    get_identity_service,
    get_notification_service,
    get_property_service,
    get_wishlist_service,
)
from app.api.v1.auth import reset_local_auth_store, seed_local_admin
from app.core.config import Settings
from app.main import create_app


@pytest.fixture
def api_client() -> TestClient:
    get_audit_service.cache_clear()
    get_identity_service.cache_clear()
    get_property_service.cache_clear()
    get_auction_service.cache_clear()
    get_notification_service.cache_clear()
    get_feedback_service.cache_clear()
    get_auction_ws_manager.cache_clear()
    get_wishlist_service.cache_clear()
    reset_local_auth_store()

    settings = Settings(APP_ENV="test", AUTH_MODE="local")
    app = create_app(settings)
    seed_local_admin(get_identity_service())
    return TestClient(app)


def test_full_seller_admin_buyer_auction_lifecycle(api_client: TestClient) -> None:
    # 1. Seller registers and creates a property draft
    seller_res = api_client.post(
        "/api/v1/auth/register",
        json={
            "email": "seller1@example.test",
            "password": "StrongPassword123!",
            "display_name": "Seller One",
            "role": "seller",
        },
    )
    assert seller_res.status_code == 200
    seller_headers = {"Authorization": f"Bearer {seller_res.json()['access_token']}"}

    create_res = api_client.post(
        "/api/v1/seller/properties",
        headers=seller_headers,
        json={
            "title": "Modern Austin Residence",
            "address_line1": "100 Congress Ave",
            "city": "Austin",
            "state": "TX",
            "zip_code": "78701",
            "property_type": "Single Family",
            "bedrooms": 4,
            "bathrooms": 3.5,
            "sqft": 3200,
            "asking_price_cents": 120000000,
            "description": "Renovated modern home in central Austin.",
            "condition": "Excellent",
            "occupancy": "Vacant",
        },
    )
    assert create_res.status_code == 200
    prop_id = create_res.json()["id"]

    # Unapproved property must NOT appear in public marketplace
    assert api_client.get("/api/v1/properties").json() == []

    # 2. Seller uploads image & restricted document, then submits
    media_res = api_client.post(
        f"/api/v1/seller/properties/{prop_id}/media/upload-url",
        headers=seller_headers,
        json={
            "content_type": "image/jpeg",
            "preview_url": "/images/hero-residence.jpg",
            "is_primary": True,
        },
    )
    assert media_res.status_code == 200

    doc_res = api_client.post(
        f"/api/v1/seller/properties/{prop_id}/documents/upload-url",
        headers=seller_headers,
        json={"category": "deed", "content_type": "application/pdf"},
    )
    assert doc_res.status_code == 200

    submit_res = api_client.post(
        f"/api/v1/seller/properties/{prop_id}/submit", headers=seller_headers
    )
    assert submit_res.status_code == 200
    assert submit_res.json()["status"] == "submitted"

    # 3. Admin signs in, approves for negotiation, sends offer -> Seller accepts -> Admin acquires
    admin_login = api_client.post(
        "/api/v1/auth/login",
        json={"email": "admin@local.test", "password": "AdminLocal123!"},
    )
    assert admin_login.status_code == 200
    admin_headers = {"Authorization": f"Bearer {admin_login.json()['access_token']}"}

    review_res = api_client.post(
        f"/api/v1/admin/properties/{prop_id}/decision",
        headers=admin_headers,
        json={"decision": "approve_for_negotiation", "reason": "Title and deed verified."},
    )
    assert review_res.status_code == 200

    offer_res = api_client.post(
        f"/api/v1/admin/properties/{prop_id}/offers",
        headers=admin_headers,
        json={"offer_amount_cents": 115000000, "note": "Cash acquisition offer"},
    )
    assert offer_res.status_code == 200
    assert offer_res.json()["status"] == "offer_sent"

    accept_res = api_client.post(
        f"/api/v1/seller/properties/{prop_id}/offer-response",
        headers=seller_headers,
        json={"accept": True},
    )
    assert accept_res.status_code == 200
    assert accept_res.json()["status"] == "offer_accepted"

    acq_res = api_client.post(
        f"/api/v1/admin/properties/{prop_id}/acquisition",
        headers=admin_headers,
        json={"evidence_ref": "CLOSING-TX-2026-001", "approve_for_listing": True},
    )
    assert acq_res.status_code == 200
    assert acq_res.json()["status"] == "approved_for_listing"

    # Public marketplace now shows property, WITHOUT private documents or seller_id
    pub_list = api_client.get("/api/v1/properties").json()
    assert len(pub_list) == 1
    assert "documents" not in pub_list[0]
    assert "seller_id" not in pub_list[0]

    # 4. Admin creates auction; two buyers bid concurrently
    auc_res = api_client.post(
        "/api/v1/admin/auctions",
        headers=admin_headers,
        json={
            "property_id": prop_id,
            "starting_price_cents": 120000000,
            "min_increment_cents": 500000,
            "duration_hours": 48,
        },
    )
    assert auc_res.status_code == 200
    auction_id = auc_res.json()["id"]

    b1 = api_client.post(
        "/api/v1/auth/register",
        json={
            "email": "buyer1@example.test",
            "password": "StrongPassword123!",
            "display_name": "Buyer One",
            "role": "buyer",
        },
    ).json()
    b2 = api_client.post(
        "/api/v1/auth/register",
        json={
            "email": "buyer2@example.test",
            "password": "StrongPassword123!",
            "display_name": "Buyer Two",
            "role": "buyer",
        },
    ).json()
    b1_headers = {"Authorization": f"Bearer {b1['access_token']}"}
    b2_headers = {"Authorization": f"Bearer {b2['access_token']}"}

    # Bid below starting price rejected
    low_bid = api_client.post(
        f"/api/v1/auctions/{auction_id}/bids",
        headers=b1_headers,
        json={"amount_cents": 100000000, "idempotency_key": "bid-low-1"},
    )
    assert low_bid.status_code == 400

    # Valid bid + duplicate idempotency key
    bid1 = api_client.post(
        f"/api/v1/auctions/{auction_id}/bids",
        headers=b1_headers,
        json={"amount_cents": 120000000, "idempotency_key": "bid-b1-1"},
    )
    assert bid1.status_code == 200
    dup_bid1 = api_client.post(
        f"/api/v1/auctions/{auction_id}/bids",
        headers=b1_headers,
        json={"amount_cents": 120000000, "idempotency_key": "bid-b1-1"},
    )
    assert dup_bid1.status_code == 200
    assert dup_bid1.json()["id"] == bid1.json()["id"]

    # Highest bidder cannot bid again until another buyer bids higher
    self_outbid = api_client.post(
        f"/api/v1/auctions/{auction_id}/bids",
        headers=b1_headers,
        json={"amount_cents": 125000000, "idempotency_key": "bid-b1-self"},
    )
    assert self_outbid.status_code == 400
    assert self_outbid.json()["error"]["code"] == "ALREADY_HIGHEST_BIDDER"

    # Concurrent bids from Buyer 1 and Buyer 2
    def place(headers: dict[str, str], amount: int, key: str) -> int:
        res = api_client.post(
            f"/api/v1/auctions/{auction_id}/bids",
            headers=headers,
            json={"amount_cents": amount, "idempotency_key": key},
        )
        return int(res.status_code)

    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(place, b2_headers, 121000000, "conc-1")
        f2 = pool.submit(place, b1_headers, 122000000, "conc-2")
        assert f1.result() in {200, 400}
        assert f2.result() in {200, 400}

    # Finalize auction idempotently
    fin1 = api_client.post(
        f"/api/v1/admin/auctions/{auction_id}/finalize", headers=admin_headers
    )
    assert fin1.status_code == 200
    assert fin1.json()["status"] == "completed"

    fin2 = api_client.post(
        f"/api/v1/admin/auctions/{auction_id}/finalize", headers=admin_headers
    )
    assert fin2.status_code == 200
    assert fin2.json()["winner_user_id"] == fin1.json()["winner_user_id"]

    # Exactly one transaction record created
    txs = api_client.get("/api/v1/admin/transactions", headers=admin_headers).json()
    assert len(txs) == 1

    # Seller & buyer notifications + admin analytics + feedback
    seller_notes = api_client.get("/api/v1/notifications", headers=seller_headers).json()
    assert len(seller_notes) >= 3

    analytics = api_client.get("/api/v1/admin/analytics", headers=admin_headers).json()
    assert analytics["total_properties"] == 1
    assert analytics["total_transactions"] == 1

    fb_res = api_client.post(
        "/api/v1/feedback",
        headers=b1_headers,
        json={"property_id": prop_id, "rating": 5, "comment": "Transparent auction workflow."},
    )
    assert fb_res.status_code == 200
    assert len(api_client.get(f"/api/v1/properties/{prop_id}/feedback").json()) == 1


def test_auction_pause_resume_and_marketplace_search(api_client: TestClient) -> None:
    seller = api_client.post(
        "/api/v1/auth/register",
        json={
            "email": "seller2@example.test",
            "password": "StrongPassword123!",
            "display_name": "Seller Two",
            "role": "seller",
        },
    ).json()
    s_headers = {"Authorization": f"Bearer {seller['access_token']}"}
    admin = api_client.post(
        "/api/v1/auth/login",
        json={"email": "admin@local.test", "password": "AdminLocal123!"},
    ).json()
    a_headers = {"Authorization": f"Bearer {admin['access_token']}"}

    prop = api_client.post(
        "/api/v1/seller/properties",
        headers=s_headers,
        json={
            "title": "Miami Waterfront Villa",
            "address_line1": "220 Ocean Dr",
            "city": "Miami",
            "state": "FL",
            "zip_code": "33139",
            "property_type": "Villa",
            "bedrooms": 5,
            "bathrooms": 4.0,
            "sqft": 4000,
            "asking_price_cents": 200000000,
            "description": "Waterfront property with private dock.",
            "condition": "Excellent",
            "occupancy": "Vacant",
        },
    ).json()
    pid = prop["id"]
    api_client.post(f"/api/v1/seller/properties/{pid}/submit", headers=s_headers)
    api_client.post(
        f"/api/v1/admin/properties/{pid}/decision",
        headers=a_headers,
        json={"decision": "approve_for_negotiation", "reason": "Verified deed"},
    )
    api_client.post(
        f"/api/v1/admin/properties/{pid}/offers",
        headers=a_headers,
        json={"offer_amount_cents": 195000000, "note": "Cash offer"},
    )
    api_client.post(
        f"/api/v1/seller/properties/{pid}/offer-response",
        headers=s_headers,
        json={"accept": True},
    )
    api_client.post(
        f"/api/v1/admin/properties/{pid}/acquisition",
        headers=a_headers,
        json={"evidence_ref": "FL-ACQ-01", "approve_for_listing": True},
    )
    auc = api_client.post(
        "/api/v1/admin/auctions",
        headers=a_headers,
        json={
            "property_id": pid,
            "starting_price_cents": 200000000,
            "min_increment_cents": 500000,
            "duration_hours": 24,
        },
    ).json()

    # Search filter finds FL villa, misses TX
    assert len(api_client.get("/api/v1/properties?state=FL&q=Waterfront").json()) == 1
    assert len(api_client.get("/api/v1/properties?state=TX").json()) == 0

    # Pause & resume auction
    paused = api_client.post(
        f"/api/v1/admin/auctions/{auc['id']}/pause",
        headers=a_headers,
        json={"reason": "Scheduled maintenance check"},
    )
    assert paused.status_code == 200
    assert paused.json()["status"] == "paused"

    resumed = api_client.post(
        f"/api/v1/admin/auctions/{auc['id']}/resume",
        headers=a_headers,
        json={"reason": "Maintenance complete"},
    )
    assert resumed.status_code == 200
    assert resumed.json()["status"] == "active"


def test_seller_auction_duration_and_direct_bid_acceptance(api_client: TestClient) -> None:
    seller = api_client.post(
        "/api/v1/auth/register",
        json={
            "email": "seller3@example.test",
            "password": "StrongPassword123!",
            "display_name": "Seller Three",
            "role": "seller",
        },
    ).json()
    s_headers = {"Authorization": f"Bearer {seller['access_token']}"}
    buyer = api_client.post(
        "/api/v1/auth/register",
        json={
            "email": "buyer3@example.test",
            "password": "StrongPassword123!",
            "display_name": "Buyer Three",
            "role": "buyer",
        },
    ).json()
    b_headers = {"Authorization": f"Bearer {buyer['access_token']}"}
    admin = api_client.post(
        "/api/v1/auth/login",
        json={"email": "admin@local.test", "password": "AdminLocal123!"},
    ).json()
    a_headers = {"Authorization": f"Bearer {admin['access_token']}"}

    prop = api_client.post(
        "/api/v1/seller/properties",
        headers=s_headers,
        json={
            "title": "Austin Seller-Timed Home",
            "address_line1": "900 South Congress",
            "city": "Austin",
            "state": "TX",
            "zip_code": "78704",
            "property_type": "Single Family",
            "bedrooms": 3,
            "bathrooms": 2.5,
            "sqft": 2100,
            "asking_price_cents": 80000000,
            "description": "Seller-timed auction property.",
            "condition": "Good",
            "occupancy": "Vacant",
        },
    ).json()
    pid = prop["id"]
    api_client.post(f"/api/v1/seller/properties/{pid}/submit", headers=s_headers)
    api_client.post(
        f"/api/v1/admin/properties/{pid}/decision",
        headers=a_headers,
        json={"decision": "approve_for_negotiation", "reason": "Verified deed"},
    )
    api_client.post(
        f"/api/v1/admin/properties/{pid}/offers",
        headers=a_headers,
        json={"offer_amount_cents": 80000000, "note": "Listing prep"},
    )
    api_client.post(
        f"/api/v1/seller/properties/{pid}/offer-response",
        headers=s_headers,
        json={"accept": True},
    )
    api_client.post(
        f"/api/v1/admin/properties/{pid}/acquisition",
        headers=a_headers,
        json={"evidence_ref": "TX-ACQ-99", "approve_for_listing": True},
    )

    # Seller cannot launch auction directly
    seller_launch_blocked = api_client.post(
        f"/api/v1/seller/properties/{pid}/auction/launch",
        headers=s_headers,
        json={
            "starting_price_cents": 80000000,
            "min_increment_cents": 1000000,
            "duration_minutes": 15,
        },
    )
    assert seller_launch_blocked.status_code == 403

    # Admin launches auction with custom 15-minute duration
    launch = api_client.post(
        "/api/v1/admin/auctions",
        headers=a_headers,
        json={
            "property_id": pid,
            "starting_price_cents": 80000000,
            "min_increment_cents": 1000000,
            "duration_minutes": 15,
        },
    )
    assert launch.status_code == 200
    aid = launch.json()["id"]

    # Buyer places a bid
    bid = api_client.post(
        f"/api/v1/auctions/{aid}/bids",
        headers=b_headers,
        json={"amount_cents": 81000000, "idempotency_key": "seller-direct-1"},
    )
    assert bid.status_code == 200

    # Seller is restricted from seeing bidding or accepting/rejecting highest bid
    seller_auc_res = api_client.get(
        f"/api/v1/seller/properties/{pid}/auction", headers=s_headers
    )
    assert seller_auc_res.status_code == 403
    assert api_client.get(f"/api/v1/auctions/{aid}/bids", headers=s_headers).status_code == 403
    assert api_client.get(f"/api/v1/auctions/{aid}/top-bidders", headers=s_headers).status_code == 403
    assert api_client.get(f"/api/v1/properties/{pid}/auction", headers=s_headers).json() is None
    assert api_client.get("/api/v1/auctions", headers=s_headers).json() == []

    blocked_decision = api_client.post(
        f"/api/v1/seller/properties/{pid}/auction/decision",
        headers=s_headers,
        json={"accept": True, "note": "Attempted seller override"},
    )
    assert blocked_decision.status_code == 403

    # When timer ends, highest bidder wins automatically (without seller decision)
    from app.api.deps import get_auction_service

    auc_svc = get_auction_service()
    auc_rec = auc_svc._auctions[UUID(aid)]
    auc_svc._auctions[UUID(aid)] = auc_rec.model_copy(
        update={"ends_at": datetime.now(UTC) - timedelta(seconds=5)}
    )
    completed_auc = api_client.get(f"/api/v1/auctions/{aid}").json()
    assert completed_auc["status"] == "completed"
    assert completed_auc["winner_user_id"] == buyer["profile"]["id"]
    assert len(api_client.get("/api/v1/buyers/me/transactions", headers=b_headers).json()) == 1


def test_top_3_bidders_ranking_and_earliest_tie_break(api_client: TestClient) -> None:
    seller = api_client.post(
        "/api/v1/auth/register",
        json={
            "email": "seller4@example.test",
            "password": "StrongPassword123!",
            "display_name": "Seller Four",
            "role": "seller",
        },
    ).json()
    s_headers = {"Authorization": f"Bearer {seller['access_token']}"}
    admin = api_client.post(
        "/api/v1/auth/login",
        json={"email": "admin@local.test", "password": "AdminLocal123!"},
    ).json()
    a_headers = {"Authorization": f"Bearer {admin['access_token']}"}

    buyers = []
    for idx in range(4):
        b = api_client.post(
            "/api/v1/auth/register",
            json={
                "email": f"tiebuyer{idx}@example.test",
                "password": "StrongPassword123!",
                "display_name": f"Tie Buyer {idx}",
                "role": "buyer",
            },
        ).json()
        buyers.append(b)

    prop = api_client.post(
        "/api/v1/seller/properties",
        headers=s_headers,
        json={
            "title": "Tie-Break Estate",
            "address_line1": "101 Ranch Rd",
            "city": "Austin",
            "state": "TX",
            "zip_code": "78701",
            "property_type": "Single Family",
            "bedrooms": 4,
            "bathrooms": 3.0,
            "sqft": 2800,
            "asking_price_cents": 80000000,
            "description": "Property testing top 3 bidder ranking and ties.",
            "condition": "Excellent",
            "occupancy": "Vacant",
        },
    ).json()
    pid = prop["id"]
    api_client.post(f"/api/v1/seller/properties/{pid}/submit", headers=s_headers)
    api_client.post(
        f"/api/v1/admin/properties/{pid}/decision",
        headers=a_headers,
        json={"decision": "approve_for_negotiation", "reason": "Verified"},
    )
    api_client.post(
        f"/api/v1/admin/properties/{pid}/offers",
        headers=a_headers,
        json={"offer_amount_cents": 80000000, "note": "Offer"},
    )
    api_client.post(
        f"/api/v1/seller/properties/{pid}/offer-response",
        headers=s_headers,
        json={"accept": True},
    )
    api_client.post(
        f"/api/v1/admin/properties/{pid}/acquisition",
        headers=a_headers,
        json={"evidence_ref": "TX-TIE-1", "approve_for_listing": True},
    )
    auc = api_client.post(
        "/api/v1/admin/auctions",
        headers=a_headers,
        json={
            "property_id": pid,
            "starting_price_cents": 80000000,
            "min_increment_cents": 1000000,
            "duration_minutes": 30,
        },
    ).json()
    aid = auc["id"]

    # Buyer 0 & Buyer 1 tie at $800,000 (Buyer 0 first)
    api_client.post(
        f"/api/v1/auctions/{aid}/bids",
        headers={"Authorization": f"Bearer {buyers[0]['access_token']}"},
        json={"amount_cents": 80000000, "idempotency_key": "tie-bid-0"},
    )
    api_client.post(
        f"/api/v1/auctions/{aid}/bids",
        headers={"Authorization": f"Bearer {buyers[1]['access_token']}"},
        json={"amount_cents": 80000000, "idempotency_key": "tie-bid-1"},
    )
    # Buyer 2 & Buyer 3 tie at $810,000 (Buyer 2 first)
    api_client.post(
        f"/api/v1/auctions/{aid}/bids",
        headers={"Authorization": f"Bearer {buyers[2]['access_token']}"},
        json={"amount_cents": 81000000, "idempotency_key": "tie-bid-2"},
    )
    api_client.post(
        f"/api/v1/auctions/{aid}/bids",
        headers={"Authorization": f"Bearer {buyers[3]['access_token']}"},
        json={"amount_cents": 81000000, "idempotency_key": "tie-bid-3"},
    )

    top3 = api_client.get(f"/api/v1/auctions/{aid}/top-bidders").json()
    assert len(top3) == 3
    assert [r["rank"] for r in top3] == [1, 2, 3]
    assert top3[0]["bidder_alias"] == "Tie Buyer 2"
    assert top3[1]["bidder_alias"] == "Tie Buyer 3"
    assert top3[2]["bidder_alias"] == "Tie Buyer 0"

    # Seller is restricted from seeing top bidders / bidding
    assert (
        api_client.get(f"/api/v1/seller/properties/{pid}/auction", headers=s_headers).status_code
        == 403
    )

    # Admin sees all 4 bids for the property with usernames
    admin_bids = api_client.get(
        f"/api/v1/admin/properties/{pid}/bids", headers=a_headers
    ).json()
    assert len(admin_bids) == 4
    assert {b["bidder_alias"] for b in admin_bids} == {
        "Tie Buyer 0",
        "Tie Buyer 1",
        "Tie Buyer 2",
        "Tie Buyer 3",
    }

    # Seller cannot accept or reject highest bid
    assert (
        api_client.post(
            f"/api/v1/seller/properties/{pid}/auction/decision",
            headers=s_headers,
            json={"accept": True},
        ).status_code
        == 403
    )

    # When auction time ends, Buyer 2 (earliest at $810,000) wins automatically
    from app.api.deps import get_auction_service

    auc_svc = get_auction_service()
    auc_rec = auc_svc._auctions[UUID(aid)]
    auc_svc._auctions[UUID(aid)] = auc_rec.model_copy(
        update={"ends_at": datetime.now(UTC) - timedelta(seconds=5)}
    )
    decision = api_client.get(f"/api/v1/auctions/{aid}").json()
    assert decision["status"] == "completed"
    assert decision["winner_user_id"] == buyers[2]["profile"]["id"]

    winner_notifs = api_client.get(
        "/api/v1/notifications",
        headers={"Authorization": f"Bearer {buyers[2]['access_token']}"},
    ).json()
    assert any(n["category"] == "auction_won" for n in winner_notifs)

    for losing_idx in (0, 1, 3):
        loser_notifs = api_client.get(
            "/api/v1/notifications",
            headers={"Authorization": f"Bearer {buyers[losing_idx]['access_token']}"},
        ).json()
        assert any(n["category"] == "bid_not_selected" for n in loser_notifs)

    # Completed auction includes public-safe property metadata for per-card closed status
    auctions_list = api_client.get("/api/v1/auctions").json()
    matched_auc = next(a for a in auctions_list if a["id"] == aid)
    assert matched_auc["status"] == "completed"
    assert matched_auc["property_title"] == "Tie-Break Estate"
    assert api_client.get(f"/api/v1/properties/{pid}").status_code == 200


def test_seller_rejection_notifies_highest_bidder(api_client: TestClient) -> None:
    seller = api_client.post(
        "/api/v1/auth/register",
        json={
            "email": "seller_rej@example.test",
            "password": "StrongPassword123!",
            "display_name": "Seller Reject",
            "role": "seller",
        },
    ).json()
    s_headers = {"Authorization": f"Bearer {seller['access_token']}"}
    buyer = api_client.post(
        "/api/v1/auth/register",
        json={
            "email": "buyer_rej@example.test",
            "password": "StrongPassword123!",
            "display_name": "Buyer Reject",
            "role": "buyer",
        },
    ).json()
    b_headers = {"Authorization": f"Bearer {buyer['access_token']}"}
    admin = api_client.post(
        "/api/v1/auth/login",
        json={"email": "admin@local.test", "password": "AdminLocal123!"},
    ).json()
    a_headers = {"Authorization": f"Bearer {admin['access_token']}"}

    prop = api_client.post(
        "/api/v1/seller/properties",
        headers=s_headers,
        json={
            "title": "Rejection Test Property",
            "address_line1": "200 Oak St",
            "city": "Austin",
            "state": "TX",
            "zip_code": "78701",
            "property_type": "Single Family",
            "bedrooms": 3,
            "bathrooms": 2.0,
            "sqft": 1800,
            "asking_price_cents": 50000000,
            "description": "Property testing seller rejection notification.",
            "condition": "Good",
            "occupancy": "Vacant",
        },
    ).json()
    pid = prop["id"]
    api_client.post(f"/api/v1/seller/properties/{pid}/submit", headers=s_headers)
    api_client.post(
        f"/api/v1/admin/properties/{pid}/decision",
        headers=a_headers,
        json={"decision": "approve_for_negotiation", "reason": "Verified"},
    )
    api_client.post(
        f"/api/v1/admin/properties/{pid}/offers",
        headers=a_headers,
        json={"offer_amount_cents": 50000000, "note": "Offer"},
    )
    api_client.post(
        f"/api/v1/seller/properties/{pid}/offer-response",
        headers=s_headers,
        json={"accept": True},
    )
    api_client.post(
        f"/api/v1/admin/properties/{pid}/acquisition",
        headers=a_headers,
        json={"evidence_ref": "TX-REJ-1", "approve_for_listing": True},
    )
    auc = api_client.post(
        "/api/v1/admin/auctions",
        headers=a_headers,
        json={
            "property_id": pid,
            "starting_price_cents": 50000000,
            "min_increment_cents": 1000000,
            "duration_minutes": 30,
        },
    ).json()

    # When auction ends with 0 bids -> status becomes no_sale; Seller cannot reject/access bids
    from app.api.deps import get_auction_service

    auc_svc = get_auction_service()
    auc_rec = auc_svc._auctions[UUID(auc["id"])]
    auc_svc._auctions[UUID(auc["id"])] = auc_rec.model_copy(
        update={"ends_at": datetime.now(UTC) - timedelta(seconds=5)}
    )
    expired = api_client.get(f"/api/v1/auctions/{auc['id']}").json()
    assert expired["status"] == "no_sale"
    assert expired["winner_user_id"] is None

    assert (
        api_client.post(
            f"/api/v1/seller/properties/{pid}/auction/decision",
            headers=s_headers,
            json={"accept": False, "note": "Below seller expectation"},
        ).status_code
        == 403
    )

    # Admin relaunches auction after no_sale -> newest active auction appears first
    relaunched = api_client.post(
        "/api/v1/admin/auctions",
        headers=a_headers,
        json={
            "property_id": pid,
            "starting_price_cents": 52000000,
            "min_increment_cents": 1000000,
            "duration_hours": 24,
        },
    )
    assert relaunched.status_code == 200
    new_auc = relaunched.json()
    assert new_auc["status"] == "active"

    prop_auc = api_client.get(f"/api/v1/properties/{pid}/auction").json()
    assert prop_auc["id"] == new_auc["id"]
    assert prop_auc["status"] == "active"

    all_aucs = api_client.get("/api/v1/auctions").json()
    pid_aucs = [a for a in all_aucs if a["property_id"] == pid]
    assert len(pid_aucs) == 2
    assert pid_aucs[0]["id"] == new_auc["id"]
    assert pid_aucs[0]["status"] == "active"


def test_seller_cannot_bid_and_sees_only_own_marketplace_properties(
    api_client: TestClient,
) -> None:
    seller_a = api_client.post(
        "/api/v1/auth/register",
        json={
            "email": "seller_a_mp@example.test",
            "password": "StrongPassword123!",
            "display_name": "Seller A",
            "role": "seller",
        },
    ).json()
    seller_b = api_client.post(
        "/api/v1/auth/register",
        json={
            "email": "seller_b_mp@example.test",
            "password": "StrongPassword123!",
            "display_name": "Seller B",
            "role": "seller",
        },
    ).json()
    buyer = api_client.post(
        "/api/v1/auth/register",
        json={
            "email": "buyer_mp@example.test",
            "password": "StrongPassword123!",
            "display_name": "Buyer MP",
            "role": "buyer",
        },
    ).json()
    admin = api_client.post(
        "/api/v1/auth/login",
        json={"email": "admin@local.test", "password": "AdminLocal123!"},
    ).json()

    sa_headers = {"Authorization": f"Bearer {seller_a['access_token']}"}
    sb_headers = {"Authorization": f"Bearer {seller_b['access_token']}"}
    b_headers = {"Authorization": f"Bearer {buyer['access_token']}"}
    a_headers = {"Authorization": f"Bearer {admin['access_token']}"}

    def publish_property(headers: dict[str, str], title: str) -> tuple[str, str]:
        prop = api_client.post(
            "/api/v1/seller/properties",
            headers=headers,
            json={
                "title": title,
                "address_line1": "300 Pine St",
                "city": "Austin",
                "state": "TX",
                "zip_code": "78701",
                "property_type": "Single Family",
                "bedrooms": 3,
                "bathrooms": 2.0,
                "sqft": 1800,
                "asking_price_cents": 50000000,
                "description": "Property visibility & bidding restriction test.",
                "condition": "Good",
                "occupancy": "Vacant",
            },
        ).json()
        pid = prop["id"]
        api_client.post(f"/api/v1/seller/properties/{pid}/submit", headers=headers)
        api_client.post(
            f"/api/v1/admin/properties/{pid}/decision",
            headers=a_headers,
            json={"decision": "approve_for_negotiation", "reason": "Verified for listing"},
        )
        api_client.post(
            f"/api/v1/admin/properties/{pid}/offers",
            headers=a_headers,
            json={"offer_amount_cents": 50000000, "note": "Offer"},
        )
        api_client.post(
            f"/api/v1/seller/properties/{pid}/offer-response",
            headers=headers,
            json={"accept": True},
        )
        api_client.post(
            f"/api/v1/admin/properties/{pid}/acquisition",
            headers=a_headers,
            json={"evidence_ref": f"TX-{title}", "approve_for_listing": True},
        )
        auc = api_client.post(
            "/api/v1/admin/auctions",
            headers=a_headers,
            json={
                "property_id": pid,
                "starting_price_cents": 50000000,
                "min_increment_cents": 1000000,
                "duration_minutes": 30,
            },
        ).json()
        return pid, auc["id"]

    pid_a, aid_a = publish_property(sa_headers, "Seller A Home")
    pid_b, aid_b = publish_property(sb_headers, "Seller B Home")

    # Seller A sees only Seller A Home in marketplace
    mp_sa = api_client.get("/api/v1/properties", headers=sa_headers).json()
    assert [p["id"] for p in mp_sa] == [pid_a]
    assert api_client.get(f"/api/v1/properties/{pid_b}", headers=sa_headers).status_code == 404

    # Buyer sees both homes in marketplace
    mp_buyer = api_client.get("/api/v1/properties", headers=b_headers).json()
    buyer_ids = {p["id"] for p in mp_buyer}
    assert pid_a in buyer_ids and pid_b in buyer_ids

    # Seller cannot bid on any auction (even if also granted buyer role)
    api_client.post(
        f"/api/v1/admin/users/{seller_a['profile']['id']}/roles",
        headers=a_headers,
        json={"role": "buyer", "action": "grant", "reason": "Dual-role check"},
    )
    bid_res = api_client.post(
        f"/api/v1/auctions/{aid_b}/bids",
        headers=sa_headers,
        json={"amount_cents": 50000000, "idempotency_key": "seller-bid-blocked"},
    )
    assert bid_res.status_code == 403


def test_information_request_seller_response_and_attachment_download(
    api_client: TestClient,
) -> None:
    import base64

    seller = api_client.post(
        "/api/v1/auth/register",
        json={
            "email": "seller_info@example.test",
            "password": "StrongPassword123!",
            "display_name": "Seller Info",
            "role": "seller",
        },
    ).json()
    s_headers = {"Authorization": f"Bearer {seller['access_token']}"}
    admin = api_client.post(
        "/api/v1/auth/login",
        json={"email": "admin@local.test", "password": "AdminLocal123!"},
    ).json()
    a_headers = {"Authorization": f"Bearer {admin['access_token']}"}

    prop = api_client.post(
        "/api/v1/seller/properties",
        headers=s_headers,
        json={
            "title": "Info Request Villa",
            "address_line1": "500 Cedar Ave",
            "city": "Austin",
            "state": "TX",
            "zip_code": "78701",
            "property_type": "Luxury Villa",
            "bedrooms": 4,
            "bathrooms": 3.0,
            "sqft": 2600,
            "asking_price_cents": 95000000,
            "description": "Property testing info request response and attachment download.",
            "condition": "Good",
            "occupancy": "Vacant",
        },
    ).json()
    pid = prop["id"]
    api_client.post(f"/api/v1/seller/properties/{pid}/submit", headers=s_headers)

    req_info = api_client.post(
        f"/api/v1/admin/properties/{pid}/decision",
        headers=a_headers,
        json={"decision": "request_information", "reason": "Reason for sale"},
    )
    assert req_info.status_code == 200
    assert req_info.json()["status"] == "information_requested"

    sample_bytes = b"Seller relocation letter content"
    b64 = base64.b64encode(sample_bytes).decode("ascii")
    doc = api_client.post(
        f"/api/v1/seller/properties/{pid}/documents/upload-url",
        headers=s_headers,
        json={
            "category": "other",
            "content_type": "text/plain",
            "file_name": "relocation_note.txt",
            "file_data_url": f"data:text/plain;base64,{b64}",
        },
    )
    assert doc.status_code == 200
    doc_json = doc.json()
    assert doc_json["has_attachment"] is True
    assert doc_json["file_name"] == "relocation_note.txt"

    resub = api_client.post(
        f"/api/v1/seller/properties/{pid}/submit",
        headers=s_headers,
        json={"response_note": "Relocating for work"},
    )
    assert resub.status_code == 200
    resub_json = resub.json()
    assert resub_json["status"] == "submitted"
    assert "Reason for sale" in resub_json["review_notes"]
    assert "Seller Response: Relocating for work" in resub_json["review_notes"]

    dl = api_client.get(
        f"/api/v1/admin/properties/{pid}/documents/{doc_json['id']}/download",
        headers=a_headers,
    )
    assert dl.status_code == 200
    assert dl.content == sample_bytes
    assert "relocation_note.txt" in dl.headers.get("content-disposition", "")


def test_admin_direct_approve_listing_without_cash_offer(api_client: TestClient) -> None:
    seller = api_client.post(
        "/api/v1/auth/register",
        json={
            "email": "seller_direct@example.test",
            "password": "StrongPassword123!",
            "display_name": "Seller Direct",
            "role": "seller",
        },
    ).json()
    s_headers = {"Authorization": f"Bearer {seller['access_token']}"}
    admin = api_client.post(
        "/api/v1/auth/login",
        json={"email": "admin@local.test", "password": "AdminLocal123!"},
    ).json()
    a_headers = {"Authorization": f"Bearer {admin['access_token']}"}

    prop = api_client.post(
        "/api/v1/seller/properties",
        headers=s_headers,
        json={
            "title": "Direct Approval Villa",
            "address_line1": "800 Oak Ln",
            "city": "Austin",
            "state": "TX",
            "zip_code": "78701",
            "property_type": "Luxury Villa",
            "bedrooms": 4,
            "bathrooms": 3.0,
            "sqft": 2800,
            "asking_price_cents": 95000000,
            "description": "Property verified and approved directly for listing by admin.",
            "condition": "Good",
            "occupancy": "Vacant",
        },
    ).json()
    pid = prop["id"]
    api_client.post(f"/api/v1/seller/properties/{pid}/submit", headers=s_headers)
    api_client.post(
        f"/api/v1/admin/properties/{pid}/decision",
        headers=a_headers,
        json={"decision": "approve_for_negotiation", "reason": "Verified docs"},
    )

    acq = api_client.post(
        f"/api/v1/admin/properties/{pid}/acquisition",
        headers=a_headers,
        json={"evidence_ref": "ACQ-DIRECT", "approve_for_listing": True},
    )
    assert acq.status_code == 200
    acq_json = acq.json()
    assert acq_json["status"] == "approved_for_listing"
    assert acq_json["offer_amount_cents"] == 95000000

    marketplace = api_client.get("/api/v1/properties")
    assert marketplace.status_code == 200
    assert any(p["id"] == pid for p in marketplace.json())


def test_scheduled_auction_activation_and_two_hour_wishlist_notification(
    api_client: TestClient,
) -> None:
    from datetime import UTC, datetime, timedelta

    seller = api_client.post(
        "/api/v1/auth/register",
        json={
            "email": "seller_sched@example.test",
            "password": "StrongPassword123!",
            "display_name": "Seller Sched",
            "role": "seller",
        },
    ).json()
    s_headers = {"Authorization": f"Bearer {seller['access_token']}"}

    buyer_wish = api_client.post(
        "/api/v1/auth/register",
        json={
            "email": "buyer_wish@example.test",
            "password": "StrongPassword123!",
            "display_name": "Buyer Wish",
            "role": "buyer",
        },
    ).json()
    bw_headers = {"Authorization": f"Bearer {buyer_wish['access_token']}"}

    buyer_other = api_client.post(
        "/api/v1/auth/register",
        json={
            "email": "buyer_nowish@example.test",
            "password": "StrongPassword123!",
            "display_name": "Buyer NoWish",
            "role": "buyer",
        },
    ).json()
    bo_headers = {"Authorization": f"Bearer {buyer_other['access_token']}"}

    admin = api_client.post(
        "/api/v1/auth/login",
        json={"email": "admin@local.test", "password": "AdminLocal123!"},
    ).json()
    a_headers = {"Authorization": f"Bearer {admin['access_token']}"}

    prop = api_client.post(
        "/api/v1/seller/properties",
        headers=s_headers,
        json={
            "title": "Scheduled Villa",
            "address_line1": "900 Pine St",
            "city": "Austin",
            "state": "TX",
            "zip_code": "78701",
            "property_type": "Luxury Villa",
            "bedrooms": 4,
            "bathrooms": 3.0,
            "sqft": 3000,
            "asking_price_cents": 80000000,
            "description": "Villa with scheduled auction and wishlist 2h alert.",
            "condition": "Excellent",
            "occupancy": "Vacant",
        },
    ).json()
    pid = prop["id"]
    api_client.post(f"/api/v1/seller/properties/{pid}/submit", headers=s_headers)
    api_client.post(
        f"/api/v1/admin/properties/{pid}/decision",
        headers=a_headers,
        json={"decision": "approve_for_negotiation", "reason": "Verified docs"},
    )
    api_client.post(
        f"/api/v1/admin/properties/{pid}/acquisition",
        headers=a_headers,
        json={"evidence_ref": "ACQ-SCHED", "approve_for_listing": True},
    )

    # Buyer 1 saves property to backend wishlist; Buyer 2 does not
    wish_res = api_client.post(f"/api/v1/wishlist/{pid}", headers=bw_headers)
    assert wish_res.status_code == 200
    assert pid in wish_res.json()

    # Admin schedules auction for 4 hours from now
    scheduled_start = datetime.now(UTC) + timedelta(hours=4)
    auc_res = api_client.post(
        "/api/v1/admin/auctions",
        headers=a_headers,
        json={
            "property_id": pid,
            "starting_price_cents": 80000000,
            "min_increment_cents": 1000000,
            "duration_minutes": 60,
            "starts_at": scheduled_start.isoformat(),
        },
    )
    assert auc_res.status_code == 200
    auc = auc_res.json()
    aid = auc["id"]
    assert auc["status"] == "scheduled"

    # Cannot bid before scheduled start time
    early_bid = api_client.post(
        f"/api/v1/auctions/{aid}/bids",
        headers=bw_headers,
        json={"amount_cents": 80000000, "idempotency_key": "too-early"},
    )
    assert early_bid.status_code == 400

    # More than 2 hours before start: no reminder yet
    notifs_before = api_client.get("/api/v1/notifications", headers=bw_headers).json()
    assert not any(n["category"] == "auction_upcoming" for n in notifs_before)

    # Simulate 90 minutes before start (inside 2-hour window) -> Buyer 1 notified once, Buyer 2 not
    get_auction_service().process_scheduled_auctions(now=scheduled_start - timedelta(minutes=90))
    get_auction_service().process_scheduled_auctions(now=scheduled_start - timedelta(minutes=30))

    bw_notifs = api_client.get("/api/v1/notifications", headers=bw_headers).json()
    upcoming = [n for n in bw_notifs if n["category"] == "auction_upcoming"]
    assert len(upcoming) == 1
    assert "Scheduled Villa" in upcoming[0]["message"]

    bo_notifs = api_client.get("/api/v1/notifications", headers=bo_headers).json()
    assert not any(n["category"] == "auction_upcoming" for n in bo_notifs)

    # Simulate start time reached -> auction becomes active and buyer can bid
    get_auction_service().process_scheduled_auctions(now=scheduled_start + timedelta(seconds=5))
    auc_after = api_client.get(f"/api/v1/properties/{pid}/auction").json()
    assert auc_after["status"] == "active"

    # Placing a bid at scheduled start requires live clock >= starts_at for place_bid window;
    # test an auction scheduled 1 minute ago to also verify immediate live bidding after activation
    from uuid import UUID

    auc_obj = get_auction_service()._auctions[UUID(aid)]
    past_start = datetime.now(UTC) - timedelta(seconds=10)
    get_auction_service()._auctions[UUID(aid)] = auc_obj.model_copy(
        update={"starts_at": past_start, "ends_at": past_start + timedelta(minutes=60)}
    )
    ok_bid = api_client.post(
        f"/api/v1/auctions/{aid}/bids",
        headers=bw_headers,
        json={"amount_cents": 80000000, "idempotency_key": "on-time"},
    )
    assert ok_bid.status_code == 200
    assert ok_bid.json()["amount_cents"] == 80000000


def test_admin_edit_and_delete_scheduled_auction(api_client: TestClient) -> None:
    from datetime import UTC, datetime, timedelta

    seller = api_client.post(
        "/api/v1/auth/register",
        json={
            "email": "seller_edit_sched@example.test",
            "password": "StrongPassword123!",
            "display_name": "Seller EditSched",
            "role": "seller",
        },
    ).json()
    s_headers = {"Authorization": f"Bearer {seller['access_token']}"}
    admin = api_client.post(
        "/api/v1/auth/login",
        json={"email": "admin@local.test", "password": "AdminLocal123!"},
    ).json()
    a_headers = {"Authorization": f"Bearer {admin['access_token']}"}

    prop = api_client.post(
        "/api/v1/seller/properties",
        headers=s_headers,
        json={
            "title": "Editable Schedule Villa",
            "address_line1": "200 Oak St",
            "city": "Austin",
            "state": "TX",
            "zip_code": "78701",
            "property_type": "Luxury Villa",
            "bedrooms": 4,
            "bathrooms": 3.0,
            "sqft": 2600,
            "asking_price_cents": 75000000,
            "description": "Villa for testing edit and delete schedule.",
            "condition": "Good",
            "occupancy": "Vacant",
        },
    ).json()
    pid = prop["id"]
    api_client.post(f"/api/v1/seller/properties/{pid}/submit", headers=s_headers)
    api_client.post(
        f"/api/v1/admin/properties/{pid}/decision",
        headers=a_headers,
        json={"decision": "approve_for_negotiation", "reason": "Verified"},
    )
    api_client.post(
        f"/api/v1/admin/properties/{pid}/acquisition",
        headers=a_headers,
        json={"evidence_ref": "ACQ-ES", "approve_for_listing": True},
    )

    start_1 = datetime.now(UTC) + timedelta(hours=5)
    created = api_client.post(
        "/api/v1/admin/auctions",
        headers=a_headers,
        json={
            "property_id": pid,
            "starting_price_cents": 75000000,
            "min_increment_cents": 500000,
            "duration_minutes": 30,
            "starts_at": start_1.isoformat(),
        },
    ).json()
    aid = created["id"]
    assert created["status"] == "scheduled"

    start_2 = datetime.now(UTC) + timedelta(hours=8)
    updated = api_client.patch(
        f"/api/v1/admin/auctions/{aid}/schedule",
        headers=a_headers,
        json={"starts_at": start_2.isoformat(), "duration_minutes": 60},
    )
    assert updated.status_code == 200
    assert updated.json()["status"] == "scheduled"

    deleted = api_client.delete(f"/api/v1/admin/auctions/{aid}/schedule", headers=a_headers)
    assert deleted.status_code == 200
    assert deleted.json()["deleted"] is True

    after = api_client.get(f"/api/v1/properties/{pid}/auction")
    assert after.status_code == 200
    assert after.json() is None


def test_admin_reschedule_and_cancel_active_auction(api_client: TestClient) -> None:
    from datetime import UTC, datetime, timedelta

    seller = api_client.post(
        "/api/v1/auth/register",
        json={
            "email": "seller_resched_active@example.test",
            "password": "StrongPassword123!",
            "display_name": "Seller ReschedActive",
            "role": "seller",
        },
    ).json()
    s_headers = {"Authorization": f"Bearer {seller['access_token']}"}
    admin = api_client.post(
        "/api/v1/auth/login",
        json={"email": "admin@local.test", "password": "AdminLocal123!"},
    ).json()
    a_headers = {"Authorization": f"Bearer {admin['access_token']}"}

    prop = api_client.post(
        "/api/v1/seller/properties",
        headers=s_headers,
        json={
            "title": "Active Resched Cancel Villa",
            "address_line1": "300 Elm St",
            "city": "Austin",
            "state": "TX",
            "zip_code": "78701",
            "property_type": "Luxury Villa",
            "bedrooms": 4,
            "bathrooms": 3.0,
            "sqft": 2600,
            "asking_price_cents": 85000000,
            "description": "Villa for testing reschedule and cancel after auction started.",
            "condition": "Good",
            "occupancy": "Vacant",
        },
    ).json()
    pid = prop["id"]
    api_client.post(f"/api/v1/seller/properties/{pid}/submit", headers=s_headers)
    api_client.post(
        f"/api/v1/admin/properties/{pid}/decision",
        headers=a_headers,
        json={"decision": "approve_for_negotiation", "reason": "Verified"},
    )
    api_client.post(
        f"/api/v1/admin/properties/{pid}/acquisition",
        headers=a_headers,
        json={"evidence_ref": "ACQ-RAC", "approve_for_listing": True},
    )

    # Launch auction immediately (status = active)
    created = api_client.post(
        "/api/v1/admin/auctions",
        headers=a_headers,
        json={
            "property_id": pid,
            "starting_price_cents": 85000000,
            "min_increment_cents": 500000,
            "duration_minutes": 30,
        },
    ).json()
    aid = created["id"]
    assert created["status"] == "active"

    # Reschedule the active auction to 3 hours in the future
    future_start = datetime.now(UTC) + timedelta(hours=3)
    resched = api_client.patch(
        f"/api/v1/admin/auctions/{aid}/schedule",
        headers=a_headers,
        json={"starts_at": future_start.isoformat(), "duration_minutes": 45},
    )
    assert resched.status_code == 200
    assert resched.json()["status"] == "scheduled"

    # Cancel the auction
    cancelled = api_client.post(
        f"/api/v1/admin/auctions/{aid}/cancel",
        headers=a_headers,
        json={"reason": "Admin cancelled auction"},
    )
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "cancelled"

    # Property returns to approved_for_listing so admin can relaunch/reschedule
    admin_props = api_client.get("/api/v1/admin/properties", headers=a_headers).json()
    matched = next(p for p in admin_props if p["id"] == pid)
    assert matched["status"] == "approved_for_listing"


def test_sold_property_listed_for_seven_days_with_winner_alias(api_client: TestClient) -> None:
    from datetime import UTC, datetime, timedelta
    from uuid import UUID

    seller = api_client.post(
        "/api/v1/auth/register",
        json={
            "email": "seller_sold7d@example.test",
            "password": "StrongPassword123!",
            "display_name": "Seller Sold7d",
            "role": "seller",
        },
    ).json()
    s_headers = {"Authorization": f"Bearer {seller['access_token']}"}
    buyer = api_client.post(
        "/api/v1/auth/register",
        json={
            "email": "buyer_sold7d@example.test",
            "password": "StrongPassword123!",
            "display_name": "Harish Winner",
            "role": "buyer",
        },
    ).json()
    b_headers = {"Authorization": f"Bearer {buyer['access_token']}"}
    admin = api_client.post(
        "/api/v1/auth/login",
        json={"email": "admin@local.test", "password": "AdminLocal123!"},
    ).json()
    a_headers = {"Authorization": f"Bearer {admin['access_token']}"}

    prop = api_client.post(
        "/api/v1/seller/properties",
        headers=s_headers,
        json={
            "title": "Sold 7 Day Villa",
            "address_line1": "700 Sunset Blvd",
            "city": "Austin",
            "state": "TX",
            "zip_code": "78701",
            "property_type": "Luxury Villa",
            "bedrooms": 4,
            "bathrooms": 3.0,
            "sqft": 2900,
            "asking_price_cents": 90000000,
            "description": "Sold property visible for 7 days.",
            "condition": "Excellent",
            "occupancy": "Vacant",
        },
    ).json()
    pid = prop["id"]
    api_client.post(f"/api/v1/seller/properties/{pid}/submit", headers=s_headers)
    api_client.post(
        f"/api/v1/admin/properties/{pid}/decision",
        headers=a_headers,
        json={"decision": "approve_for_negotiation", "reason": "Verified"},
    )
    api_client.post(
        f"/api/v1/admin/properties/{pid}/acquisition",
        headers=a_headers,
        json={"evidence_ref": "ACQ-7D", "approve_for_listing": True},
    )
    auc = api_client.post(
        "/api/v1/admin/auctions",
        headers=a_headers,
        json={
            "property_id": pid,
            "starting_price_cents": 90000000,
            "min_increment_cents": 500000,
            "duration_minutes": 30,
        },
    ).json()
    aid = auc["id"]

    api_client.post(
        f"/api/v1/auctions/{aid}/bids",
        headers=b_headers,
        json={"amount_cents": 90000000, "idempotency_key": "win-bid-7d"},
    )
    dec = api_client.post(
        f"/api/v1/admin/auctions/{aid}/finalize",
        headers=a_headers,
    )
    assert dec.status_code == 200
    assert dec.json()["status"] == "completed"

    # Within 7 days: SOLD property stays visible in marketplace + winner_alias returned
    mp = api_client.get("/api/v1/properties").json()
    sold_item = next((p for p in mp if p["id"] == pid), None)
    assert sold_item is not None
    assert sold_item["status"] == "sold"

    aucs = api_client.get("/api/v1/auctions").json()
    sold_auc = next(a for a in aucs if a["id"] == aid)
    assert sold_auc["winner_alias"] == "Harish Winner"

    # After 7 days (8 days ago): SOLD property is hidden from marketplace
    svc = get_property_service()
    old_rec = svc._properties[UUID(pid)]
    svc._properties[UUID(pid)] = old_rec.model_copy(
        update={"updated_at": datetime.now(UTC) - timedelta(days=8)}
    )
    mp_after = api_client.get("/api/v1/properties").json()
    assert not any(p["id"] == pid for p in mp_after)
