import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../app/App";

const saveSpy = vi.fn();
const addImageSpy = vi.fn();

vi.mock("jspdf", () => {
  class MockJsPDF {
    internal = { pageSize: { getWidth: () => 612 } };
    setFillColor = vi.fn();
    rect = vi.fn();
    setTextColor = vi.fn();
    setFont = vi.fn();
    setFontSize = vi.fn();
    text = vi.fn();
    setDrawColor = vi.fn();
    roundedRect = vi.fn();
    splitTextToSize = (text: string) => [text];
    line = vi.fn();
    addImage = addImageSpy;
    save = saveSpy;
  }
  return { jsPDF: MockJsPDF };
});

describe("Buyer registration address, occupation, salary, terms, e-signature, preferences & PDF download", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    saveSpy.mockClear();
    addImageSpy.mockClear();
    sessionStorage.clear();
    window.history.pushState({}, "", "/login");

    HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue({
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      lineCap: "round",
      lineJoin: "round",
      font: "",
      textBaseline: "alphabetic",
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      fillText: vi.fn(),
    });
    HTMLCanvasElement.prototype.toDataURL = vi
      .fn()
      .mockReturnValue("data:image/png;base64,MOCKSIGDATA");
  });

  it("collects address, occupation, salary, terms+e-signature, then property preferences before signing up and downloading PDF", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/v1/auth/register")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        return new Response(
          JSON.stringify({
            access_token: "test-token",
            token_type: "bearer",
            profile: {
              id: "11111111-1111-1111-1111-111111111111",
              display_name: body.display_name,
              account_status: "active",
              roles: ["buyer"],
              address: body.address,
              occupation: body.occupation,
              annual_salary_usd: body.annual_salary_usd,
              terms_accepted: body.terms_accepted,
              terms_accepted_at: "2026-12-03T13:30:00Z",
              has_e_signature: true,
              preferences: body.preferences,
              created_at: "2026-12-03T13:30:00Z",
              updated_at: "2026-12-03T13:30:00Z",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/ready")) {
        return new Response(
          JSON.stringify({
            status: "ready",
            environment: "local",
            features: { payments: false, escrow: false, profit_sharing: false, auctions: true },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    vi.stubGlobal("fetch", fetchMock);
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: /create account/i }));

    // Step 1: Account
    fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: "Jordan Vance" } });
    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: "jordan@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: "StrongPass123!" } });
    fireEvent.click(screen.getByRole("button", { name: /next →/i }));

    // Step 2: Profile (Address, Occupation, Salary)
    expect(screen.getByLabelText(/^address$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/occupation/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/annual salary/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^address$/i), {
      target: { value: "123 Congress Ave, Austin, TX" },
    });
    fireEvent.change(screen.getByLabelText(/occupation/i), { target: { value: "Architect" } });
    fireEvent.change(screen.getByLabelText(/annual salary/i), { target: { value: "165000" } });
    fireEvent.click(screen.getByRole("button", { name: /next →/i }));

    // Step 3: Terms & E-Signature
    expect(screen.getByLabelText(/i have read and accept the buyer terms/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/e-signature canvas/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /next →/i }));
    expect(screen.getByText(/please accept the buyer terms & conditions/i)).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(/i have read and accept the buyer terms/i));
    fireEvent.click(screen.getByRole("button", { name: /^type$/i }));
    fireEvent.change(screen.getByLabelText(/typed e-signature/i), {
      target: { value: "Jordan Vance" },
    });
    fireEvent.click(screen.getByRole("button", { name: /next →/i }));

    // Step 4: Preferences
    expect(screen.getByText(/step 4 of 4: property preferences/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Austin" }));
    fireEvent.click(screen.getByRole("button", { name: "Luxury Villa" }));

    fireEvent.click(
      screen.getByRole("button", { name: /create account & download signed pdf/i })
    );

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith("VeritasEstate-Buyer-Terms-jordan-vance.pdf");
    });

    const registerCall = fetchMock.mock.calls.find(([u]) =>
      String(u).includes("/api/v1/auth/register")
    );
    expect(registerCall).toBeDefined();
    const sentPayload = JSON.parse(String(registerCall?.[1]?.body ?? "{}"));
    expect(sentPayload.address).toBe("123 Congress Ave, Austin, TX");
    expect(sentPayload.occupation).toBe("Architect");
    expect(sentPayload.annual_salary_usd).toBe(165000);
    expect(sentPayload.terms_accepted).toBe(true);
    expect(sentPayload.e_signature).toBe("data:image/png;base64,MOCKSIGDATA");
    expect(sentPayload.preferences.preferred_areas).toEqual(["Austin"]);
    expect(sentPayload.preferences.preferred_types).toEqual(["Luxury Villa"]);
  });
});
