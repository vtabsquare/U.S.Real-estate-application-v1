import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../app/App";

describe("App shell, marketplace, and security posture", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it("renders unified landing hero, marketplace, and readiness ticker from backend", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith("/ready")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              status: "ready",
              environment: "local",
              features: {
                payments: false,
                escrow: false,
                profit_sharing: false,
                auctions: false,
              },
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

    window.history.pushState({}, "", "/");
    render(<App />);

    expect(
      screen.getByRole("heading", { name: /U\.S\. Property Marketplace & Auctions/i })
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getAllByText("READY").length).toBeGreaterThan(0);
    });
  });

  it("redirects unauthenticated user from /admin to /login", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    window.history.pushState({}, "", "/admin");

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Sign In/i })).toBeInTheDocument();
    });
  });

  it("shows User | Seller | Admin switcher for Admin accounts and hides it for non-admins", async () => {
    sessionStorage.setItem("veritas_session_token", "admin-token");
    let mockRoles: string[] = ["admin"];

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/me")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: "user-1",
              display_name: "Platform Admin",
              account_status: "active",
              roles: mockRoles,
              created_at: "2026-12-01T00:00:00Z",
              updated_at: "2026-12-01T00:00:00Z",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/api/v1/admin/analytics")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              total_users: 1,
              total_properties: 0,
              properties_by_status: {},
              total_auctions: 0,
              active_auctions: 0,
              total_bids: 0,
              total_transactions: 0,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/ready")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              status: "ready",
              environment: "local",
              features: { payments: false, escrow: false, profit_sharing: false, auctions: false },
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

    window.history.pushState({}, "", "/");
    const { unmount } = render(<App />);

    const switcher = await screen.findByRole("group", { name: /Admin role mode switcher/i });
    expect(switcher).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^User$/i }));
    await waitFor(() => {
      expect(screen.getByText(/Admin · User/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /^Seller$/i }));
    await waitFor(() => {
      expect(screen.getByText(/Admin · Seller/i)).toBeInTheDocument();
    });

    unmount();
    sessionStorage.setItem("veritas_session_token", "buyer-token");
    mockRoles = ["buyer"];
    window.history.pushState({}, "", "/");
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Buyer")).toBeInTheDocument();
    });
    expect(screen.queryByRole("group", { name: /Admin role mode switcher/i })).toBeNull();
  });
});
