"""End-to-end test for buyer preferences, showcase (hidden price), visits, Gemini analytics & private auction."""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

from fastapi.testclient import TestClient

from app.api.deps import (
    get_auction_service,
    get_auction_ws_manager,
    get_audit_service,
    get_feedback_service,
    get_identity_service,
    get_notification_service,
    get_property_service,
    get_visit_service,
    get_wishlist_service,
)
from app.api.v1.auth import reset_local_auth_store, seed_local_admin
from app.core.config import Settings
from app.core.policy import Role
from app.main import create_app


def _build_local_client() -> TestClient:
    for fn in (
        get_audit_service,
        get_identity_service,
        get_property_service,
        get_auction_service,
        get_notification_service,
        get_feedback_service,
        get_auction_ws_manager,
        get_wishlist_service,
        get_visit_service,
    ):
        fn.cache_clear()
    reset_local_auth_store()
    settings = Settings(
        APP_ENV="local",
        AUTH_MODE="local",
        FEATURE_AUCTIONS_ENABLED=True,
    )
    app = create_app(settings)
    seed_local_admin(get_identity_service())
    return TestClient(app)


def test_preferences_showcase_visits_gemini_analytics_and_private_auction() -> None:
    client = _build_local_client()

    # 1. Login seeded admin
    admin_login = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@local.test", "password": "AdminLocal123!"},
    )
    assert admin_login.status_code == 200
    admin_headers = {"Authorization": f"Bearer {admin_login.json()['access_token']}"}

    # 2. Register Seller
    seller_reg = client.post(
        "/api/v1/auth/register",
        json={
            "email": "seller1@example.test",
            "password": "Password123!",
            "display_name": "Seller One",
            "role": "seller",
        },
    )
    assert seller_reg.status_code == 200
    seller_headers = {"Authorization": f"Bearer {seller_reg.json()['access_token']}"}

    # 3. Register Buyer 1 with address, occupation, salary, terms, e-signature & preferences
    b1_reg = client.post(
        "/api/v1/auth/register",
        json={
            "email": "buyer1@example.test",
            "password": "Password123!",
            "display_name": "Buyer One",
            "role": "buyer",
            "address": "100 Congress Ave, Austin, TX",
            "occupation": "Architect",
            "annual_salary_usd": 200000,
            "terms_accepted": True,
            "e_signature": "data:image/png;base64,SIG1",
            "preferences": {
                "preferred_areas": ["Austin"],
                "preferred_types": ["Luxury Villa"],
                "min_budget_usd": 800000,
                "max_budget_usd": 1200000,
            },
        },
    )
    assert b1_reg.status_code == 200
    b1_profile = b1_reg.json()["profile"]
    b1_id = b1_profile["id"]
    b1_headers = {"Authorization": f"Bearer {b1_reg.json()['access_token']}"}
    assert b1_profile["address"] == "100 Congress Ave, Austin, TX"
    assert b1_profile["preferences"]["preferred_areas"] == ["Austin"]

    # Update Buyer 1 preferences via landing-page endpoint
    pref_patch = client.patch(
        "/api/v1/me/preferences",
        headers=b1_headers,
        json={"preferred_areas": ["Austin", "TX"], "preferred_types": ["Luxury Villa"]},
    )
    assert pref_patch.status_code == 200
    assert "TX" in pref_patch.json()["preferences"]["preferred_areas"]

    # Register Buyer 2 (will visit & be oscillating, NOT invited to final auction)
    b2_reg = client.post(
        "/api/v1/auth/register",
        json={
            "email": "buyer2@example.test",
            "password": "Password123!",
            "display_name": "Buyer Two",
            "role": "buyer",
            "address": "200 Oak St, Dallas, TX",
            "occupation": "Physician",
            "annual_salary_usd": 250000,
            "terms_accepted": True,
            "e_signature": "data:image/png;base64,SIG2",
            "preferences": {"preferred_areas": ["Austin"], "preferred_types": []},
        },
    )
    assert b2_reg.status_code == 200
    b2_id = b2_reg.json()["profile"]["id"]
    b2_headers = {"Authorization": f"Bearer {b2_reg.json()['access_token']}"}

    # 4. Seller creates & submits a property in Austin
    prop_res = client.post(
        "/api/v1/seller/properties",
        headers=seller_headers,
        json={
            "title": "Austin Crest Villa",
            "address_line1": "77 Ridge Rd",
            "city": "Austin",
            "state": "TX",
            "zip_code": "78701",
            "property_type": "Luxury Villa",
            "bedrooms": 4,
            "bathrooms": 3.5,
            "sqft": 3200,
            "asking_price_cents": 95000000,
            "description": "Architectural hilltop villa with panoramic views.",
            "condition": "Turnkey",
            "occupancy": "Vacant",
        },
    )
    assert prop_res.status_code == 200
    prop_id = prop_res.json()["id"]
    assert client.post(f"/api/v1/seller/properties/{prop_id}/submit", headers=seller_headers).status_code == 200

    # Matching buyers are alerted right when Seller posts a property in their preferred location
    b1_submit_notifs = client.get("/api/v1/notifications", headers=b1_headers).json()
    assert any(
        n["category"] == "preference_match"
        and n["resource_id"] == prop_id
        and "preferred location" in n["message"].lower()
        for n in b1_submit_notifs
    )

    # 5. Admin showcases property BEFORE acquisition with price hidden -> notifies matching buyers!
    showcase = client.post(
        f"/api/v1/admin/properties/{prop_id}/showcase",
        headers=admin_headers,
        json={"hide_price": True, "note": "Open for buyer visits"},
    )
    assert showcase.status_code == 200
    assert showcase.json()["hide_price"] is True

    # Public listing shows property without revealing price
    public_list = client.get("/api/v1/properties").json()
    assert len(public_list) == 1
    assert public_list[0]["hide_price"] is True
    assert public_list[0]["asking_price_cents"] == 0

    # Buyer 1 & Buyer 2 both got preference match notification
    b1_notifs = client.get("/api/v1/notifications", headers=b1_headers).json()
    assert any(n["category"] == "preference_match" and n["resource_id"] == prop_id for n in b1_notifs)

    # 6. Buyer 1 wishlists & marks interested; Buyer 2 marks interested
    assert client.post(f"/api/v1/wishlist/{prop_id}", headers=b1_headers).status_code == 200
    assert client.post(f"/api/v1/properties/{prop_id}/interested", headers=b1_headers).status_code == 200
    assert client.post(f"/api/v1/properties/{prop_id}/interested", headers=b2_headers).status_code == 200

    # Admin sees wishlists & interested buyers
    engagement = client.get("/api/v1/admin/buyer-engagement", headers=admin_headers).json()
    assert any(w["buyer_id"] == b1_id and w["property_id"] == prop_id for w in engagement["wishlists"])
    assert len(engagement["interests"]) == 2

    # 7. Admin schedules visits for Buyer 1 and Buyer 2 (for today so feedback form can open)
    visit_time = datetime.now(UTC).isoformat()
    v1 = client.post(
        "/api/v1/admin/visits",
        headers=admin_headers,
        json={"property_id": prop_id, "buyer_id": b1_id, "scheduled_at": visit_time},
    ).json()
    v2 = client.post(
        "/api/v1/admin/visits",
        headers=admin_headers,
        json={"property_id": prop_id, "buyer_id": b2_id, "scheduled_at": visit_time},
    ).json()

    # Buyer 1 confirms visit; Buyer 2 confirms then both submit feedback + quotation
    assert (
        client.post(f"/api/v1/visits/{v1['id']}/respond", headers=b1_headers, json={"action": "confirm"}).status_code
        == 200
    )
    assert (
        client.post(f"/api/v1/visits/{v2['id']}/respond", headers=b2_headers, json={"action": "confirm"}).status_code
        == 200
    )

    fb1 = client.post(
        f"/api/v1/visits/{v1['id']}/feedback",
        headers=b1_headers,
        json={
            "has_visited": True,
            "condition_rating": 5,
            "location_rating": 5,
            "interest_stance": "interested",
            "quotation_usd": 920000,
            "financing_ready": True,
            "comments": "Ready to bid right away.",
        },
    )
    assert fb1.status_code == 200
    fb2 = client.post(
        f"/api/v1/visits/{v2['id']}/feedback",
        headers=b2_headers,
        json={
            "has_visited": True,
            "condition_rating": 3,
            "location_rating": 4,
            "interest_stance": "oscillating",
            "quotation_usd": 880000,
            "financing_ready": False,
            "comments": "Unsure about kitchen remodel cost.",
        },
    )
    assert fb2.status_code == 200

    # 8. Admin checks Gemini AI analytics -> average quotation = 900,000, Buyer 1 interested, Buyer 2 oscillating
    analytics = client.get(
        f"/api/v1/admin/properties/{prop_id}/visit-analytics", headers=admin_headers
    ).json()
    assert analytics["average_quotation_usd"] == 900000.0
    assert analytics["ai_suggested_price_usd"] > 0
    assert analytics["ai_suggested_price_cents"] == int(
        round(analytics["ai_suggested_price_usd"] * 100)
    )
    assert len(analytics["interested_buyers"]) == 1
    assert analytics["interested_buyers"][0]["buyer_id"] == b1_id
    assert len(analytics["oscillating_buyers"]) == 1
    assert analytics["oscillating_buyers"][0]["buyer_id"] == b2_id

    admin_props_after_ai = client.get("/api/v1/admin/properties", headers=admin_headers).json()
    matched_prop = next(p for p in admin_props_after_ai if p["id"] == prop_id)
    assert matched_prop["ai_suggested_price_cents"] == analytics["ai_suggested_price_cents"]

    # Refresh/reload with use_cache=true preserves the saved AI analysis
    cached_analytics = client.get(
        f"/api/v1/admin/properties/{prop_id}/visit-analytics?use_cache=true",
        headers=admin_headers,
    ).json()
    assert cached_analytics is not None
    assert cached_analytics["total_feedbacks"] == 2
    assert cached_analytics["ai_suggested_price_cents"] == analytics["ai_suggested_price_cents"]

    # 9. Admin sends negotiated offer -> Seller must accept before setting price & auctioning
    blocked_price = client.post(
        f"/api/v1/admin/properties/{prop_id}/price",
        headers=admin_headers,
        json={"asking_price_cents": 90000000, "approve_for_listing": True},
    )
    assert blocked_price.status_code == 400

    assert (
        client.post(
            f"/api/v1/admin/properties/{prop_id}/offers",
            headers=admin_headers,
            json={"offer_amount_cents": 90000000, "note": "Average buyer feedback quote"},
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/api/v1/seller/properties/{prop_id}/offer-response",
            headers=seller_headers,
            json={"accept": True},
        ).status_code
        == 200
    )

    priced = client.post(
        f"/api/v1/admin/properties/{prop_id}/price",
        headers=admin_headers,
        json={"asking_price_cents": 90000000, "approve_for_listing": True},
    )
    assert priced.status_code == 200
    assert priced.json()["hide_price"] is False
    assert priced.json()["asking_price_cents"] == 90000000

    # 10. Admin launches PRIVATE auction inviting ONLY Buyer 1
    auc_res = client.post(
        "/api/v1/admin/auctions",
        headers=admin_headers,
        json={
            "property_id": prop_id,
            "starting_price_cents": 91500000,
            "min_increment_cents": 500000,
            "duration_minutes": 60,
            "invited_buyer_ids": [b1_id],
        },
    )
    assert auc_res.status_code == 200
    auc_id = auc_res.json()["id"]
    assert auc_res.json()["starting_price_cents"] == 91500000
    assert auc_res.json()["is_private"] is True

    admin_props_after_launch = client.get("/api/v1/admin/properties", headers=admin_headers).json()
    launched_prop = next(p for p in admin_props_after_launch if p["id"] == prop_id)
    assert launched_prop["asking_price_cents"] == 91500000
    assert launched_prop["ai_suggested_price_cents"] == analytics["ai_suggested_price_cents"]

    # Only Buyer 1 sees the auction; Buyer 2 (uninvited) gets null & cannot bid
    assert client.get(f"/api/v1/properties/{prop_id}/auction", headers=b1_headers).json()["id"] == auc_id
    assert client.get(f"/api/v1/properties/{prop_id}/auction", headers=b2_headers).json() is None

    uninvited_bid = client.post(
        f"/api/v1/auctions/{auc_id}/bids",
        headers=b2_headers,
        json={"amount_cents": 90000000, "idempotency_key": str(uuid4())},
    )
    assert uninvited_bid.status_code == 403

    invited_bid = client.post(
        f"/api/v1/auctions/{auc_id}/bids",
        headers=b1_headers,
        json={"amount_cents": 91500000, "idempotency_key": str(uuid4())},
    )
    assert invited_bid.status_code == 200


def test_admin_verify_docs_site_visit_then_negotiate_and_seller_accept_to_auction() -> None:
    client = _build_local_client()
    admin_login = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@local.test", "password": "AdminLocal123!"},
    )
    admin_headers = {"Authorization": f"Bearer {admin_login.json()['access_token']}"}

    seller_reg = client.post(
        "/api/v1/auth/register",
        json={
            "email": "sellerverify@example.test",
            "password": "Password123!",
            "display_name": "Seller Verify",
            "role": "seller",
        },
    )
    seller_headers = {"Authorization": f"Bearer {seller_reg.json()['access_token']}"}

    prop = client.post(
        "/api/v1/seller/properties",
        headers=seller_headers,
        json={
            "title": "Verified Estate",
            "address_line1": "10 Main St",
            "city": "Austin",
            "state": "TX",
            "zip_code": "78701",
            "property_type": "Single Family",
            "bedrooms": 3,
            "bathrooms": 2.0,
            "sqft": 2100,
            "asking_price_cents": 80000000,
            "description": "Nice home awaiting verification.",
            "condition": "Turnkey",
            "occupancy": "Vacant",
        },
    ).json()
    prop_id = prop["id"]
    assert client.post(f"/api/v1/seller/properties/{prop_id}/submit", headers=seller_headers).status_code == 200

    # 1. Admin verifies documents
    doc_res = client.post(f"/api/v1/admin/properties/{prop_id}/verify-documents", headers=admin_headers)
    assert doc_res.status_code == 200
    assert doc_res.json()["docs_verified"] is True
    assert doc_res.json()["site_visit_verified"] is False

    # 2. Admin verifies site visit
    site_res = client.post(f"/api/v1/admin/properties/{prop_id}/verify-site-visit", headers=admin_headers)
    assert site_res.status_code == 200
    assert site_res.json()["site_visit_verified"] is True

    # 3. Admin lists without cost (showcase) -> transitions to approved_for_negotiation with hide_price=True
    show_res = client.post(
        f"/api/v1/admin/properties/{prop_id}/showcase",
        headers=admin_headers,
        json={"hide_price": True},
    )
    assert show_res.status_code == 200
    assert show_res.json()["hide_price"] is True

    # 4. Admin sends negotiated offer -> Seller accepts -> Admin notified -> Set price -> Auction
    offer_res = client.post(
        f"/api/v1/admin/properties/{prop_id}/offers",
        headers=admin_headers,
        json={"offer_amount_cents": 76000000, "note": "Average buyer feedback quote"},
    )
    assert offer_res.status_code == 200
    assert offer_res.json()["status"] == "offer_sent"

    accept_res = client.post(
        f"/api/v1/seller/properties/{prop_id}/offer-response",
        headers=seller_headers,
        json={"accept": True},
    )
    assert accept_res.status_code == 200
    assert accept_res.json()["status"] == "offer_accepted"

    admin_notifs = client.get("/api/v1/notifications", headers=admin_headers).json()
    assert any(n["category"] == "offer_response" and n["resource_id"] == prop_id for n in admin_notifs)

    price_res = client.post(
        f"/api/v1/admin/properties/{prop_id}/price",
        headers=admin_headers,
        json={"asking_price_cents": 76000000, "approve_for_listing": True},
    )
    assert price_res.status_code == 200
    assert price_res.json()["hide_price"] is False
    assert price_res.json()["status"] == "approved_for_listing"

    auc_res = client.post(
        "/api/v1/admin/auctions",
        headers=admin_headers,
        json={
            "property_id": prop_id,
            "starting_price_cents": 76000000,
            "min_increment_cents": 500000,
            "duration_minutes": 60,
        },
    )
    assert auc_res.status_code == 200


def test_admin_can_act_as_seller_and_buyer_while_seller_remains_restricted() -> None:
    client = _build_local_client()
    admin_login = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@local.test", "password": "AdminLocal123!"},
    )
    admin_headers = {"Authorization": f"Bearer {admin_login.json()['access_token']}"}

    # Pure seller stays strictly blocked from bidding
    pure_seller = client.post(
        "/api/v1/auth/register",
        json={
            "email": "pureseller@example.test",
            "password": "Password123!",
            "display_name": "Pure Seller",
            "role": "seller",
        },
    )
    seller_headers = {"Authorization": f"Bearer {pure_seller.json()['access_token']}"}

    # Admin updates buyer preferences & acts as Seller to create + submit property
    pref_res = client.patch(
        "/api/v1/me/preferences",
        headers=admin_headers,
        json={"preferred_areas": ["Austin"], "preferred_types": ["Single Family"]},
    )
    assert pref_res.status_code == 200

    prop_res = client.post(
        "/api/v1/seller/properties",
        headers=admin_headers,
        json={
            "title": "Admin Seller-Mode Home",
            "address_line1": "88 Main St",
            "city": "Austin",
            "state": "TX",
            "zip_code": "78701",
            "property_type": "Single Family",
            "bedrooms": 3,
            "bathrooms": 2.0,
            "sqft": 2000,
            "asking_price_cents": 60000000,
            "description": "Created while admin operates in seller mode.",
            "condition": "Turnkey",
            "occupancy": "Vacant",
        },
    )
    assert prop_res.status_code == 200
    prop_id = prop_res.json()["id"]
    assert client.post(f"/api/v1/seller/properties/{prop_id}/submit", headers=admin_headers).status_code == 200

    # Admin approves, accepts seller offer (as same admin owner), sets price, launches auction & bids as user
    assert client.post(f"/api/v1/admin/properties/{prop_id}/verify-documents", headers=admin_headers).status_code == 200
    assert client.post(f"/api/v1/admin/properties/{prop_id}/verify-site-visit", headers=admin_headers).status_code == 200
    assert client.post(f"/api/v1/admin/properties/{prop_id}/showcase", headers=admin_headers, json={"hide_price": True}).status_code == 200
    assert client.post(f"/api/v1/admin/properties/{prop_id}/offers", headers=admin_headers, json={"offer_amount_cents": 60000000, "note": "Admin offer"}).status_code == 200
    assert client.post(f"/api/v1/seller/properties/{prop_id}/offer-response", headers=admin_headers, json={"accept": True}).status_code == 200
    assert client.post(f"/api/v1/admin/properties/{prop_id}/price", headers=admin_headers, json={"asking_price_cents": 60000000, "approve_for_listing": True}).status_code == 200

    auc_res = client.post(
        "/api/v1/admin/auctions",
        headers=admin_headers,
        json={
            "property_id": prop_id,
            "starting_price_cents": 60000000,
            "min_increment_cents": 500000,
            "duration_minutes": 30,
        },
    )
    assert auc_res.status_code == 200
    auc_id = auc_res.json()["id"]

    # Pure seller cannot bid
    assert client.post(f"/api/v1/auctions/{auc_id}/bids", headers=seller_headers, json={"amount_cents": 60000000, "idempotency_key": str(uuid4())}).status_code == 403
    # Admin acting as buyer CAN bid
    assert client.post(f"/api/v1/auctions/{auc_id}/bids", headers=admin_headers, json={"amount_cents": 60000000, "idempotency_key": str(uuid4())}).status_code == 200


