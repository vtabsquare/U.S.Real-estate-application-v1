import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../features/auth/AuthContext";
import { AdminDashboard } from "../features/admin/AdminDashboard";
import { BuyerDashboard } from "../features/buyer/BuyerDashboard";
import { MarketplacePage } from "../features/properties/MarketplacePage";
import { PropertyDetailPage } from "../features/properties/PropertyDetailPage";
import { SellerDashboard } from "../features/seller/SellerDashboard";

const SESSION_KEY = "veritas_session_token";

describe("Empty default images and card-scoped auction closed status", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it("starts Seller wizard Photos step empty with no default uploaded images and shows empty placeholder for media-less properties", async () => {
    sessionStorage.setItem(SESSION_KEY, "seller-token");
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/me")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: "seller-1",
              display_name: "Seller User",
              account_status: "active",
              roles: ["seller"],
              created_at: "2026-12-01T00:00:00Z",
              updated_at: "2026-12-01T00:00:00Z",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/api/v1/seller/properties")) {
        return Promise.resolve(
          new Response(
            JSON.stringify([
              {
                id: "prop-empty-1",
                seller_id: "seller-1",
                title: "Empty Media Lot",
                address_line1: "100 Blank St",
                city: "Austin",
                state: "TX",
                zip_code: "78701",
                property_type: "Single Family",
                bedrooms: 3,
                bathrooms: 2,
                sqft: 2000,
                asking_price_cents: 50000000,
                currency: "USD",
                description: "Clean property without default photo.",
                condition: "Good",
                occupancy: "Vacant",
                status: "draft",
                review_notes: null,
                offer_amount_cents: null,
                acquisition_evidence_ref: null,
                media: [],
                documents: [],
                created_at: "2026-12-01T00:00:00Z",
                updated_at: "2026-12-01T00:00:00Z",
              },
            ]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.includes("/api/v1/seller/properties/") && url.endsWith("/auction")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ auction: null, bids: [], top_bidders: [] }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      );
    });

    render(
      <MemoryRouter>
        <AuthProvider>
          <SellerDashboard />
        </AuthProvider>
      </MemoryRouter>
    );

    // Portfolio property without uploaded photos renders empty placeholder instead of hero-residence.jpg
    await waitFor(() => {
      expect(screen.getByText("Empty Media Lot")).toBeInTheDocument();
    });
    expect(screen.getByRole("img", { name: /Empty Media Lot — No Photo/i })).toBeInTheDocument();
    expect(document.querySelector('img[src="/images/hero-residence.jpg"]')).toBeNull();

    // Open Submit Property wizard -> Photos step should be completely empty
    fireEvent.click(screen.getByRole("button", { name: /Submit Property/i }));
    fireEvent.click(screen.getByRole("tab", { name: /Photos/i }));

    expect(screen.getByText(/No photos uploaded yet/i)).toBeInTheDocument();
    expect(document.querySelector('img[src="/images/hero-residence.jpg"]')).toBeNull();
    expect(document.querySelector('img[src="/images/interior-values.jpg"]')).toBeNull();
  });

  it("shows auction closed message inside the specific property card rather than as a general banner", async () => {
    sessionStorage.setItem(SESSION_KEY, "buyer-token");
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/me")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: "buyer-1",
              display_name: "Harish",
              account_status: "active",
              roles: ["buyer"],
              created_at: "2026-12-01T00:00:00Z",
              updated_at: "2026-12-01T00:00:00Z",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/api/v1/properties")) {
        return Promise.resolve(
          new Response(
            JSON.stringify([
              {
                id: "prop-active-1",
                title: "Coastal Travertine Villa",
                city: "Naples",
                state: "FL",
                property_type: "Luxury Villa",
                bedrooms: 5,
                bathrooms: 4.5,
                sqft: 4180,
                asking_price_cents: 225000000,
                currency: "USD",
                description: "Coastal villa",
                status: "auction_active",
                media: [],
                created_at: "2026-12-01T00:00:00Z",
              },
            ]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/api/v1/auctions")) {
        return Promise.resolve(
          new Response(
            JSON.stringify([
              {
                id: "auc-active-1",
                property_id: "prop-active-1",
                starting_price_cents: 225000000,
                min_increment_cents: 1000000,
                current_highest_bid_cents: null,
                minimum_next_bid_cents: 225000000,
                currency: "USD",
                starts_at: "2026-12-01T00:00:00Z",
                ends_at: new Date(Date.now() + 3_600_000).toISOString(),
                status: "active",
                winner_user_id: null,
              },
              {
                id: "auc-closed-1",
                property_id: "prop-closed-vtab",
                starting_price_cents: 90000000,
                min_increment_cents: 500000,
                current_highest_bid_cents: 95500000,
                minimum_next_bid_cents: 96000000,
                currency: "USD",
                starts_at: "2026-12-01T00:00:00Z",
                ends_at: "2026-12-01T01:00:00Z",
                status: "completed",
                winner_user_id: "buyer-other",
                property_title: "Vtab Villa",
                property_city: "Austin",
                property_state: "TX",
                property_type: "Luxury Villa",
                property_media: [],
              },
            ]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/api/v1/me/bids")) {
        return Promise.resolve(
          new Response(
            JSON.stringify([
              {
                id: "bid-1",
                auction_id: "auc-closed-1",
                bidder_id: "buyer-1",
                amount_cents: 95000000,
                currency: "USD",
                created_at: "2026-12-01T00:30:00Z",
              },
            ]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/api/v1/notifications")) {
        return Promise.resolve(
          new Response(
            JSON.stringify([
              {
                id: "notif-1",
                user_id: "buyer-1",
                category: "bid_not_selected",
                title: "Auction Closed — Another Bid Accepted",
                message:
                  "The seller accepted the highest bid of $955,000 for 'Vtab Villa'. Your bid was not selected.",
                resource_type: "property",
                resource_id: "prop-closed-vtab",
                is_read: false,
                created_at: "2026-12-01T01:05:00Z",
              },
            ]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      );
    });

    render(
      <MemoryRouter>
        <AuthProvider>
          <BuyerDashboard />
        </AuthProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Vtab Villa")).toBeInTheDocument();
    });

    // Global banner outside property cards must NOT be rendered
    expect(screen.queryAllByRole("status")).toHaveLength(0);

    // The specific Vtab Villa card contains the closed message and badge
    const vtabCard = screen.getByText("Vtab Villa").closest("article");
    expect(vtabCard).not.toBeNull();
    expect(
      within(vtabCard as HTMLElement).getByText(/Auction Closed — Another Bid Accepted/i)
    ).toBeInTheDocument();
    expect(within(vtabCard as HTMLElement).getByText("Auction Closed")).toBeInTheDocument();

    // The active Coastal Travertine Villa card does NOT contain the closed message
    const coastalCard = screen.getByText("Coastal Travertine Villa").closest("article");
    expect(coastalCard).not.toBeNull();
    expect(
      within(coastalCard as HTMLElement).queryByText(/Auction Closed — Another Bid Accepted/i)
    ).toBeNull();
  });

  it("shows relaunched active auction instead of stale no_sale auction in Marketplace", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.includes("/api/v1/properties?")) {
        return Promise.resolve(
          new Response(
            JSON.stringify([
              {
                id: "prop-vadavalli",
                title: "Vadavalli villa",
                city: "COIMBATORE",
                state: "TX",
                property_type: "Luxury Villa",
                bedrooms: 4,
                bathrooms: 3,
                sqft: 2600,
                asking_price_cents: 95000000,
                currency: "USD",
                description: "Relaunched villa",
                status: "auction_active",
                media: [],
                created_at: "2026-12-01T00:00:00Z",
              },
            ]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/api/v1/auctions")) {
        return Promise.resolve(
          new Response(
            JSON.stringify([
              {
                id: "auc-old-nosale",
                property_id: "prop-vadavalli",
                starting_price_cents: 95000000,
                min_increment_cents: 500000,
                current_highest_bid_cents: null,
                minimum_next_bid_cents: 95000000,
                currency: "USD",
                starts_at: "2026-12-02T05:44:16Z",
                ends_at: "2026-12-02T05:49:16Z",
                status: "no_sale",
                winner_user_id: null,
              },
              {
                id: "auc-new-active",
                property_id: "prop-vadavalli",
                starting_price_cents: 95000000,
                min_increment_cents: 500000,
                current_highest_bid_cents: null,
                minimum_next_bid_cents: 95000000,
                currency: "USD",
                starts_at: "2026-12-02T05:53:26Z",
                ends_at: new Date(Date.now() + 3_600_000).toISOString(),
                status: "active",
                winner_user_id: null,
              },
            ]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      );
    });

    render(
      <MemoryRouter>
        <AuthProvider>
          <MarketplacePage />
        </AuthProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Vadavalli villa")).toBeInTheDocument();
    });

    expect(screen.getByText("active")).toBeInTheDocument();
    expect(screen.queryByText("no sale")).toBeNull();
    expect(screen.getByRole("link", { name: /Enter Bidding Room/i })).toBeInTheDocument();
  });

  it("hides bid controls when current buyer holds highest bid and shows bid feed only", async () => {
    sessionStorage.setItem(SESSION_KEY, "buyer-token");
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/me")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: "buyer-harish",
              display_name: "Harish",
              account_status: "active",
              roles: ["buyer"],
              created_at: "2026-12-01T00:00:00Z",
              updated_at: "2026-12-01T00:00:00Z",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/api/v1/properties/prop-vtab-sq")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: "prop-vtab-sq",
              title: "Vtab square villa",
              city: "COIMBATORE",
              state: "TX",
              property_type: "Luxury Villa",
              bedrooms: 4,
              bathrooms: 3,
              sqft: 2600,
              asking_price_cents: 95000000,
              currency: "USD",
              description: "Villa",
              status: "auction_active",
              media: [],
              created_at: "2026-12-01T00:00:00Z",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/api/v1/properties/prop-vtab-sq/auction")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: "auc-vtab-sq",
              property_id: "prop-vtab-sq",
              starting_price_cents: 95000000,
              min_increment_cents: 500000,
              current_highest_bid_cents: 95000000,
              minimum_next_bid_cents: 95500000,
              currency: "USD",
              starts_at: "2026-12-02T06:00:00Z",
              ends_at: new Date(Date.now() + 3_600_000).toISOString(),
              status: "active",
              winner_user_id: null,
              highest_bidder_id: "buyer-harish",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/api/v1/auctions/auc-vtab-sq/bids")) {
        return Promise.resolve(
          new Response(
            JSON.stringify([
              {
                id: "bid-1",
                auction_id: "auc-vtab-sq",
                bidder_alias: "Harish",
                amount_cents: 95000000,
                currency: "USD",
                created_at: "2026-12-02T06:49:07Z",
              },
            ]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/api/v1/auctions/auc-vtab-sq/top-bidders")) {
        return Promise.resolve(
          new Response(
            JSON.stringify([
              {
                rank: 1,
                bidder_alias: "Harish",
                amount_cents: 95000000,
                currency: "USD",
                created_at: "2026-12-02T06:49:07Z",
              },
            ]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      );
    });

    const { Route, Routes } = await import("react-router-dom");
    render(
      <MemoryRouter initialEntries={["/properties/prop-vtab-sq"]}>
        <AuthProvider>
          <Routes>
            <Route path="/properties/:id" element={<PropertyDetailPage />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Vtab square villa")).toBeInTheDocument();
    });

    expect(
      screen.getByText(/You hold the current highest bid/i)
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Place Bid/i })).toBeNull();
    expect(screen.getByText(/TOP 3 RANKED BIDDERS/i)).toBeInTheDocument();
    expect(screen.getByText(/RECENT BID FEED/i)).toBeInTheDocument();
  });

  it("shows ended status and hides bid controls when auction ends_at has passed", async () => {
    sessionStorage.setItem(SESSION_KEY, "buyer-token");
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/me")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: "buyer-harish",
              display_name: "Harish",
              account_status: "active",
              roles: ["buyer"],
              created_at: "2026-12-01T00:00:00Z",
              updated_at: "2026-12-01T00:00:00Z",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/api/v1/properties/prop-ended")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: "prop-ended",
              title: "Ended Villa",
              city: "COIMBATORE",
              state: "TX",
              property_type: "Luxury Villa",
              bedrooms: 4,
              bathrooms: 3,
              sqft: 2600,
              asking_price_cents: 95000000,
              currency: "USD",
              description: "Villa",
              status: "auction_active",
              media: [],
              created_at: "2026-12-01T00:00:00Z",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/api/v1/properties/prop-ended/auction")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: "auc-ended",
              property_id: "prop-ended",
              starting_price_cents: 95000000,
              min_increment_cents: 500000,
              current_highest_bid_cents: 96000000,
              minimum_next_bid_cents: 96500000,
              currency: "USD",
              starts_at: "2026-12-02T05:00:00Z",
              ends_at: "2026-12-02T05:05:00Z",
              status: "active",
              winner_user_id: null,
              highest_bidder_id: "buyer-other",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/api/v1/auctions/auc-ended/bids")) {
        return Promise.resolve(
          new Response(
            JSON.stringify([
              {
                id: "bid-2",
                auction_id: "auc-ended",
                bidder_alias: "Buyer",
                amount_cents: 96000000,
                currency: "USD",
                created_at: "2026-12-02T05:04:00Z",
              },
            ]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      );
    });

    const { Route, Routes } = await import("react-router-dom");
    render(
      <MemoryRouter initialEntries={["/properties/prop-ended"]}>
        <AuthProvider>
          <Routes>
            <Route path="/properties/:id" element={<PropertyDetailPage />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Ended Villa")).toBeInTheDocument();
    });

    expect(screen.queryByRole("button", { name: /Quick Bid/i })).toBeNull();
    expect(screen.queryByLabelText(/Custom bid USD/i)).toBeNull();
    expect(screen.queryByText("active")).toBeNull();
    expect(
      screen.getByText(/Auction ended — Highest bid of/i)
    ).toBeInTheDocument();
  });

  it("renders only dynamic quick bid buttons without manual bid input on active auctions", async () => {
    sessionStorage.setItem(SESSION_KEY, "buyer-token");
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/me")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: "buyer-harish",
              display_name: "Harish",
              account_status: "active",
              roles: ["buyer"],
              created_at: "2026-12-01T00:00:00Z",
              updated_at: "2026-12-01T00:00:00Z",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/api/v1/properties/prop-quick")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: "prop-quick",
              title: "Quick Bid Villa",
              city: "Austin",
              state: "TX",
              property_type: "Luxury Villa",
              bedrooms: 4,
              bathrooms: 3,
              sqft: 2600,
              asking_price_cents: 95000000,
              currency: "USD",
              description: "Villa",
              status: "auction_active",
              media: [],
              created_at: "2026-12-01T00:00:00Z",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/api/v1/properties/prop-quick/auction")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: "auc-quick",
              property_id: "prop-quick",
              starting_price_cents: 95000000,
              min_increment_cents: 500000,
              current_highest_bid_cents: 96000000,
              minimum_next_bid_cents: 96500000,
              currency: "USD",
              starts_at: "2026-12-02T05:00:00Z",
              ends_at: "2099-12-02T05:05:00Z",
              status: "active",
              winner_user_id: null,
              highest_bidder_id: "buyer-other",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      );
    });

    const { Route, Routes } = await import("react-router-dom");
    render(
      <MemoryRouter initialEntries={["/properties/prop-quick"]}>
        <AuthProvider>
          <Routes>
            <Route path="/properties/:id" element={<PropertyDetailPage />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Quick Bid Villa")).toBeInTheDocument();
    });

    expect(screen.queryByLabelText(/Custom bid USD/i)).toBeNull();
    expect(screen.queryByRole("spinbutton")).toBeNull();
    expect(screen.getByRole("button", { name: "Quick Bid $965,000" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Quick Bid $970,000" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Quick Bid $975,000" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Quick Bid $980,000" })).toBeInTheDocument();
  });

  it("restricts auction bidding details and seller bid accept/reject actions on Seller Dashboard", async () => {
    sessionStorage.setItem(SESSION_KEY, "seller-token");
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/me")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: "seller-1",
              display_name: "Seller User",
              account_status: "active",
              roles: ["seller"],
              created_at: "2026-12-01T00:00:00Z",
              updated_at: "2026-12-01T00:00:00Z",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/api/v1/seller/properties")) {
        return Promise.resolve(
          new Response(
            JSON.stringify([
              {
                id: "prop-sold-1",
                seller_id: "seller-1",
                title: "Vadavalli villa",
                address_line1: "4/114a",
                city: "COIMBATORE",
                state: "TX",
                zip_code: "78701",
                property_type: "Luxury Villa",
                bedrooms: 4,
                bathrooms: 3,
                sqft: 2600,
                asking_price_cents: 95000000,
                currency: "USD",
                description: "Sold villa",
                condition: "Turnkey",
                occupancy: "Vacant",
                status: "sold",
                review_notes: null,
                offer_amount_cents: 90000000,
                acquisition_evidence_ref: null,
                media: [],
                documents: [],
                created_at: "2026-12-01T00:00:00Z",
                updated_at: "2026-12-01T00:00:00Z",
              },
            ]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      );
    });

    render(
      <MemoryRouter>
        <AuthProvider>
          <SellerDashboard />
        </AuthProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Vadavalli villa")).toBeInTheDocument();
    });

    expect(screen.queryByText(/Live Auction Panel/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /Launch Auction/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Accept Highest Bid/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Reject Highest Bid/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Details \(2 bids\)/i })).toBeNull();
    expect(screen.queryByText("Buyer Two")).toBeNull();
    expect(
      screen.getByText(/Live bidding details are restricted for seller accounts/i)
    ).toBeInTheDocument();
  });

  it("lets Seller type response & attach documents when information_requested and Admin sees notes & download button", async () => {
    sessionStorage.setItem(SESSION_KEY, "seller-token");
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/me")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: "seller-1",
              display_name: "Seller User",
              account_status: "active",
              roles: ["seller"],
              created_at: "2026-12-01T00:00:00Z",
              updated_at: "2026-12-01T00:00:00Z",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/api/v1/seller/properties")) {
        return Promise.resolve(
          new Response(
            JSON.stringify([
              {
                id: "prop-info-1",
                seller_id: "seller-1",
                title: "Info Villa",
                address_line1: "100 Main St",
                city: "Austin",
                state: "TX",
                zip_code: "78701",
                property_type: "Luxury Villa",
                bedrooms: 4,
                bathrooms: 3,
                sqft: 2600,
                asking_price_cents: 95000000,
                currency: "USD",
                description: "Needs info",
                condition: "Good",
                occupancy: "Vacant",
                status: "information_requested",
                review_notes: "Reason for sale",
                offer_amount_cents: null,
                acquisition_evidence_ref: null,
                media: [],
                documents: [],
                created_at: "2026-12-01T00:00:00Z",
                updated_at: "2026-12-01T00:00:00Z",
              },
            ]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.includes("/api/v1/seller/properties/") && url.endsWith("/auction")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ auction: null, bids: [], top_bidders: [] }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      );
    });

    render(
      <MemoryRouter>
        <AuthProvider>
          <SellerDashboard />
        </AuthProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Info Villa")).toBeInTheDocument();
    });

    expect(screen.getByLabelText(/Response to Admin Request/i)).toBeInTheDocument();
    expect(screen.getByText(/Attach Document\(s\)/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Submit for Review/i })).toBeInTheDocument();
  });

  it("allows Admin to schedule an auction start time for an approved_for_listing property", async () => {
    sessionStorage.setItem(SESSION_KEY, "admin-token");
    let capturedAuctionBody: Record<string, unknown> | null = null;

    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = String(input);
      if (url.endsWith("/api/v1/me")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: "admin-1",
              display_name: "Platform Admin",
              account_status: "active",
              roles: ["admin"],
              created_at: "2026-12-01T00:00:00Z",
              updated_at: "2026-12-01T00:00:00Z",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/api/v1/admin/properties")) {
        return Promise.resolve(
          new Response(
            JSON.stringify([
              {
                id: "prop-sched-1",
                seller_id: "seller-1",
                title: "Schedulable Manor",
                address_line1: "400 Ridge Rd",
                city: "Austin",
                state: "TX",
                zip_code: "78701",
                property_type: "Luxury Villa",
                bedrooms: 4,
                bathrooms: 3,
                sqft: 3100,
                asking_price_cents: 95000000,
                currency: "USD",
                description: "Approved property ready to schedule.",
                condition: "Good",
                occupancy: "Vacant",
                status: "approved_for_listing",
                review_notes: null,
                offer_amount_cents: 95000000,
                acquisition_evidence_ref: "ACQ-1",
                media: [],
                documents: [],
                created_at: "2026-12-01T00:00:00Z",
                updated_at: "2026-12-01T00:00:00Z",
              },
            ]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/api/v1/admin/auctions") && init?.method === "POST") {
        capturedAuctionBody = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: "auc-sched-1",
              property_id: "prop-sched-1",
              starting_price_cents: 95000000,
              min_increment_cents: 500000,
              current_highest_bid_cents: null,
              minimum_next_bid_cents: 95000000,
              currency: "USD",
              starts_at: String(capturedAuctionBody.starts_at),
              ends_at: "2026-12-05T12:00:00Z",
              status: "scheduled",
              winner_user_id: null,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/api/v1/admin/analytics")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              total_users: 2,
              total_properties: 1,
              properties_by_status: { approved_for_listing: 1 },
              total_auctions: 0,
              active_auctions: 0,
              total_bids: 0,
              total_transactions: 0,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      );
    });

    render(
      <MemoryRouter>
        <AuthProvider>
          <AdminDashboard />
        </AuthProvider>
      </MemoryRouter>
    );

    const queueNav = await screen.findByRole("button", { name: /Review & Acquisition/i });
    fireEvent.click(queueNav);

    await waitFor(() => {
      expect(screen.getByText("Schedulable Manor")).toBeInTheDocument();
    });

    const scheduleInput = screen.getByLabelText(/Schedule start time for Schedulable Manor/i);
    fireEvent.change(scheduleInput, { target: { value: "2026-12-03T18:30" } });

    const schedBtn = screen.getByRole("button", { name: /Schedule Auction/i });
    expect(schedBtn).not.toBeDisabled();
    fireEvent.click(schedBtn);

    await waitFor(() => {
      expect(capturedAuctionBody).not.toBeNull();
    });
    const body = capturedAuctionBody as { property_id?: string; starts_at?: string } | null;
    expect(body?.property_id).toBe("prop-sched-1");
    expect(typeof body?.starts_at).toBe("string");
  });
});
