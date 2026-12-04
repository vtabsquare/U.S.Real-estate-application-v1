import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../features/auth/AuthContext";
import { MarketplacePage } from "../features/properties/MarketplacePage";
import { PropertyDetailPage } from "../features/properties/PropertyDetailPage";

describe("Sold property hides bidding history and shows buyer + sold amount only", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it("shows Sold to + sold amount on sold marketplace cards and hides Top Bids unless auction is live", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/auctions")) {
        return new Response(
          JSON.stringify([
            {
              id: "auc-sold",
              property_id: "prop-sold",
              starting_price_cents: 95000000,
              min_increment_cents: 500000,
              current_highest_bid_cents: 100500000,
              minimum_next_bid_cents: 101000000,
              currency: "USD",
              starts_at: "2026-12-02T05:00:00Z",
              ends_at: "2026-12-03T05:00:00Z",
              status: "completed",
              winner_user_id: "buyer-harish",
              winner_alias: "Harish",
            },
            {
              id: "auc-live",
              property_id: "prop-live",
              starting_price_cents: 90000000,
              min_increment_cents: 500000,
              current_highest_bid_cents: 92000000,
              minimum_next_bid_cents: 92500000,
              currency: "USD",
              starts_at: "2026-12-02T05:00:00Z",
              ends_at: "2099-12-03T05:00:00Z",
              status: "active",
              winner_user_id: null,
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.endsWith("/api/v1/auctions/auc-sold/top-bidders")) {
        return new Response(
          JSON.stringify([
            {
              rank: 1,
              bidder_alias: "Harish",
              amount_cents: 100500000,
              currency: "USD",
              created_at: "2026-12-02T06:00:00Z",
            },
            {
              rank: 2,
              bidder_alias: "RunnerUpSoldOnly",
              amount_cents: 100000000,
              currency: "USD",
              created_at: "2026-12-02T05:55:00Z",
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/auctions/auc-live/top-bidders")) {
        return new Response(
          JSON.stringify([
            {
              rank: 1,
              bidder_alias: "LiveLeader",
              amount_cents: 92000000,
              currency: "USD",
              created_at: "2026-12-02T06:00:00Z",
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/properties")) {
        return new Response(
          JSON.stringify([
            {
              id: "prop-sold",
              title: "Sold Villa",
              city: "Austin",
              state: "TX",
              property_type: "Luxury Villa",
              bedrooms: 4,
              bathrooms: 3,
              sqft: 2600,
              asking_price_cents: 95000000,
              currency: "USD",
              description: "Sold property",
              status: "sold",
              media: [],
              created_at: "2026-12-01T00:00:00Z",
            },
            {
              id: "prop-live",
              title: "Live Villa",
              city: "Dallas",
              state: "TX",
              property_type: "Luxury Villa",
              bedrooms: 4,
              bathrooms: 3,
              sqft: 2800,
              asking_price_cents: 90000000,
              currency: "USD",
              description: "Live property",
              status: "auction_active",
              media: [],
              created_at: "2026-12-01T00:00:00Z",
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    render(
      <MemoryRouter>
        <AuthProvider>
          <MarketplacePage />
        </AuthProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Sold Villa")).toBeInTheDocument();
      expect(screen.getByText("Live Villa")).toBeInTheDocument();
      expect(screen.getByText(/Sold For/i)).toBeInTheDocument();
      expect(screen.getByText(/for \$1,005,000/i)).toBeInTheDocument();
      expect(screen.getByText(/Top 1 Bids/i)).toBeInTheDocument();
    });

    // Sold card displays buyer and sold amount, but NOT runner-up / bidding history
    expect(screen.queryByText("RunnerUpSoldOnly")).toBeNull();
    expect(screen.queryByText(/Top 2 Bids/i)).toBeNull();

    // Live auction card STILL displays Top 1 Bids and current leader
    expect(screen.getByText("LiveLeader")).toBeInTheDocument();
  });

  it("hides Top 3 Ranked Bidders and Recent Bid Feed on PropertyDetailPage when sold", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/properties/prop-sold")) {
        return new Response(
          JSON.stringify({
            id: "prop-sold",
            title: "Sold Detail Villa",
            city: "Austin",
            state: "TX",
            property_type: "Luxury Villa",
            bedrooms: 4,
            bathrooms: 3,
            sqft: 2600,
            asking_price_cents: 95000000,
            currency: "USD",
            description: "Sold property",
            status: "sold",
            media: [],
            created_at: "2026-12-01T00:00:00Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.endsWith("/api/v1/properties/prop-sold/auction")) {
        return new Response(
          JSON.stringify({
            id: "auc-sold",
            property_id: "prop-sold",
            starting_price_cents: 95000000,
            min_increment_cents: 500000,
            current_highest_bid_cents: 100500000,
            minimum_next_bid_cents: 101000000,
            currency: "USD",
            starts_at: "2026-12-02T05:00:00Z",
            ends_at: "2026-12-03T05:00:00Z",
            status: "completed",
            winner_user_id: "buyer-harish",
            winner_alias: "Harish",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    render(
      <MemoryRouter initialEntries={["/properties/prop-sold"]}>
        <AuthProvider>
          <Routes>
            <Route path="/properties/:id" element={<PropertyDetailPage />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Sold Detail Villa")).toBeInTheDocument();
    });

    expect(screen.getByText(/Sold to Harish for \$1,005,000/i)).toBeInTheDocument();
    expect(screen.queryByText(/Top 3 Ranked Bidders/i)).toBeNull();
    expect(screen.queryByText(/Recent Bid Feed/i)).toBeNull();
  });
});
