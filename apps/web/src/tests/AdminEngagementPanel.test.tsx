import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminDashboard } from "../features/admin/AdminDashboard";
import { AdminEngagementPanel } from "../features/admin/AdminEngagementPanel";
import { AuthProvider } from "../features/auth/AuthContext";
import type { SellerProperty } from "../lib/api";

const mockProperty = {
  id: "prop-1",
  seller_id: "seller-1",
  title: "Vtab square villa",
  description: "Modern villa",
  address_line1: "4/114a anbu nagar",
  city: "COIMBATORE",
  state: "TX",
  zip_code: "78701",
  property_type: "Single Family",
  bedrooms: 3,
  bathrooms: 3,
  sqft: 2600,
  asking_price_cents: 95000000,
  currency: "USD",
  status: "offer_accepted",
  docs_verified: true,
  site_visit_verified: true,
  is_showcase_listing: true,
  hide_price: true,
  ai_suggested_price_cents: 70000000,
  admin_notes: null,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-04T00:00:00Z",
  media: [],
  documents: [],
} as unknown as SellerProperty;

const sampleAnalytics = {
  property_id: "prop-1",
  property_title: "Vtab square villa",
  seller_asking_price_usd: 950000,
  total_interested: 1,
  total_visits: 1,
  total_feedbacks: 1,
  average_quotation_usd: 700000,
  min_quotation_usd: 700000,
  max_quotation_usd: 700000,
  interested_buyers: [
    {
      buyer_id: "buyer-1",
      buyer_name: "Harish Buyer 1",
      buyer_email: "harish@example.com",
      quotation_usd: 700000,
      condition_rating: 5,
      location_rating: 5,
      financing_ready: true,
      comments: "Great property",
      interest_stance: "interested",
    },
  ],
  oscillating_buyers: [],
  not_interested_buyers: [],
  recommended_invite_buyer_ids: ["buyer-1"],
  ai_summary: "Strong buyer interest near $700,000.",
  negotiation_recommendation: "Negotiate near $700,000.",
  ai_grouping_insight: "1 interested buyer ready to proceed.",
  ai_suggested_price_usd: 700000,
  ai_suggested_price_cents: 70000000,
  analysis_source: "gemini",
};

describe("AdminEngagementPanel (AI Analysis & Expandable Scheduling) & Checklist Gating", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it("shows collapsed interested buyer name until arrow clicked, renames heading to AI Analysis, disables button without feedback, and restores cached AI results", async () => {
    let feedbackList: Array<Record<string, unknown>> = [
      {
        id: "fb-1",
        visit_id: "vis-1",
        property_id: "prop-1",
        buyer_id: "buyer-1",
        buyer_name: "Harish Buyer 1",
        has_visited: true,
        condition_rating: 5,
        location_rating: 5,
        interest_stance: "interested",
        quotation_usd: 700000,
        financing_ready: true,
        comments: "Great property",
        created_at: "2026-12-04T09:30:00Z",
      },
    ];
    let savedCache: Record<string, unknown> | null = null;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/v1/admin/buyer-engagement")) {
        return new Response(
          JSON.stringify({
            wishlists: [],
            interests: [
              {
                id: "int-1",
                property_id: "prop-1",
                property_title: "Vtab square villa",
                property_location: "COIMBATORE, TX",
                property_status: "offer_accepted",
                buyer_id: "buyer-1",
                buyer_name: "Harish Buyer 1",
                buyer_email: "harish@example.com",
                created_at: "2026-12-04T09:00:00Z",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/admin/visits/feedbacks")) {
        return new Response(JSON.stringify(feedbackList), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/api/v1/admin/visits")) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("use_cache=true")) {
        return new Response(JSON.stringify(savedCache), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/api/v1/admin/properties/prop-1/visit-analytics")) {
        savedCache = sampleAnalytics;
        return new Response(JSON.stringify(sampleAnalytics), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const onRefreshDashboard = vi.fn().mockResolvedValue(undefined);
    const { unmount } = render(
      <AdminEngagementPanel
        token="test-admin-token"
        properties={[mockProperty]}
        onRefreshDashboard={onRefreshDashboard}
      />
    );

    await waitFor(() => {
      expect(screen.getByText(/Interested Buyers & Visit Scheduling \(1\)/i)).toBeInTheDocument();
    });

    // Collapsed by default: buyer name visible, Schedule Visit hidden until arrow clicked
    expect(screen.getByText("Harish Buyer 1")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Schedule Visit$/i })).toBeNull();

    fireEvent.click(screen.getByLabelText(/Expand scheduling for Harish Buyer 1/i));
    expect(screen.getByRole("button", { name: /^Schedule Visit$/i })).toBeInTheDocument();

    // Heading renamed to AI Analysis & no Set Price & List
    expect(screen.getByRole("heading", { name: /^AI Analysis$/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Set Price & List/i })).toBeNull();

    // Run AI Analysis (enabled because 1 feedback exists)
    const runBtn = screen.getByRole("button", { name: /Run AI Analysis/i });
    expect(runBtn).not.toBeDisabled();
    fireEvent.click(runBtn);

    await waitFor(() => {
      expect(screen.getByText(/Strong buyer interest near \$700,000\./i)).toBeInTheDocument();
    });
    expect(screen.getByText(/AI Suggested Starting Auction Price \(Saved to DB\)/i)).toBeInTheDocument();

    // Simulate page refresh (remount): cached AI Analysis stays visible automatically
    unmount();
    render(
      <AdminEngagementPanel
        token="test-admin-token"
        properties={[mockProperty]}
        onRefreshDashboard={onRefreshDashboard}
      />
    );
    await waitFor(() => {
      expect(screen.getByText(/Strong buyer interest near \$700,000\./i)).toBeInTheDocument();
    });

    // If 0 feedbacks exist, AI Analysis button is disabled
    feedbackList = [];
    savedCache = null;
    render(
      <AdminEngagementPanel
        token="test-admin-token"
        properties={[{ ...mockProperty, id: "prop-empty" }]}
        onRefreshDashboard={onRefreshDashboard}
      />
    );
    await waitFor(() => {
      const disabledBtns = screen.getAllByRole("button", { name: /Run AI Analysis/i });
      expect(disabledBtns.some((btn) => (btn as HTMLButtonElement).disabled)).toBe(true);
    });
  });

  it("hides submitted review actions until Verification Checklist is complete and supports editable AI price on auction launch", async () => {
    const capturedBodies: Array<{ starting_price_cents?: number }> = [];
    sessionStorage.setItem("veritas_session_token", "admin-token");

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/api/v1/me")) {
        return new Response(
          JSON.stringify({
            id: "admin-1",
            email: "admin@example.test",
            display_name: "Platform Admin",
            account_status: "active",
            roles: ["admin"],
            created_at: "2026-12-01T00:00:00Z",
            updated_at: "2026-12-01T00:00:00Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.endsWith("/api/v1/admin/properties")) {
        return new Response(
          JSON.stringify([
            {
              ...mockProperty,
              id: "prop-unverified",
              title: "Pending Checklist Villa",
              status: "submitted",
              docs_verified: true,
              site_visit_verified: false,
              is_showcase_listing: false,
            },
            {
              ...mockProperty,
              id: "prop-launch-1",
              title: "AI Priced Villa",
              status: "approved_for_listing",
              ai_suggested_price_cents: 10000000,
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.endsWith("/api/v1/admin/analytics")) {
        return new Response(
          JSON.stringify({
            total_users: 2,
            total_properties: 2,
            properties_by_status: { submitted: 1, approved_for_listing: 1 },
            total_auctions: 0,
            active_auctions: 0,
            total_bids: 0,
            total_transactions: 0,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.endsWith("/api/v1/admin/auctions") && init?.method === "POST") {
        const body = JSON.parse(String(init.body ?? "{}")) as { starting_price_cents?: number };
        capturedBodies.push(body);
        return new Response(
          JSON.stringify({
            id: "auc-1",
            property_id: "prop-launch-1",
            starting_price_cents: Number(body.starting_price_cents),
            min_increment_cents: 500000,
            current_highest_bid_cents: null,
            minimum_next_bid_cents: Number(body.starting_price_cents),
            currency: "USD",
            starts_at: "2026-12-04T11:00:00Z",
            ends_at: "2026-12-06T11:00:00Z",
            status: "active",
            winner_user_id: null,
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
      <MemoryRouter>
        <AuthProvider>
          <AdminDashboard />
        </AuthProvider>
      </MemoryRouter>
    );

    const queueNav = await screen.findByRole("button", { name: /Review & Acquisition/i });
    fireEvent.click(queueNav);

    await waitFor(() => {
      expect(screen.getByText("Pending Checklist Villa")).toBeInTheDocument();
      expect(screen.getByText("AI Priced Villa")).toBeInTheDocument();
    });

    // Review reason / Approve for Negotiation / Request Info / Reject hidden until checklist complete
    expect(screen.queryByPlaceholderText(/Review reason \/ request/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /Approve for Negotiation/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Request Info/i })).toBeNull();

    // AI Suggested Price visible and editable on launch
    expect(screen.getAllByText(/AI Suggested Price/i).length).toBeGreaterThanOrEqual(1);
    const priceInput = screen.getByLabelText(
      /Starting auction price USD for AI Priced Villa/i
    ) as HTMLInputElement;
    expect(priceInput.value).toBe("100000");

    fireEvent.change(priceInput, { target: { value: "125000" } });
    fireEvent.click(screen.getByRole("button", { name: /Launch Auction/i }));

    await waitFor(() => {
      expect(capturedBodies.length).toBe(1);
    });
    expect(capturedBodies[0]?.starting_price_cents).toBe(12500000);
  });
});
