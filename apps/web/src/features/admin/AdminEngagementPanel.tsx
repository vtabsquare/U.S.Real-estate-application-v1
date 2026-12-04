import { useCallback, useEffect, useState } from "react";
import { Calendar, ChevronDown, ChevronRight, Heart, Sparkles, TrendingUp, Users } from "lucide-react";
import {
  fetchAdminBuyerEngagement,
  fetchAdminPropertyVisitAnalytics,
  fetchAdminVisitFeedbacks,
  fetchAdminVisits,
  formatUsd,
  scheduleAdminVisit,
  sendAdminOffer,
  type AdminBuyerEngagement,
  type PropertyVisitAnalytics,
  type PropertyVisitItem,
  type SellerProperty,
  type VisitFeedbackItem,
} from "../../lib/api";

interface AdminEngagementPanelProps {
  token: string;
  properties: SellerProperty[];
  onRefreshDashboard: () => Promise<void>;
}

export function AdminEngagementPanel({
  token,
  properties,
  onRefreshDashboard,
}: AdminEngagementPanelProps) {
  const [engagement, setEngagement] = useState<AdminBuyerEngagement>({
    interests: [],
    wishlists: [],
  });
  const [visits, setVisits] = useState<PropertyVisitItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Inline schedule state keyed by `${propertyId}:${buyerId}`
  const [expandedInterestIds, setExpandedInterestIds] = useState<Record<string, boolean>>({});
  const [visitDates, setVisitDates] = useState<Record<string, string>>({});
  const [visitNotes, setVisitNotes] = useState<Record<string, string>>({});

  // AI Analysis state
  const [selectedPropertyId, setSelectedPropertyId] = useState<string>(properties[0]?.id ?? "");
  const [feedbacks, setFeedbacks] = useState<VisitFeedbackItem[]>([]);
  const [analytics, setAnalytics] = useState<PropertyVisitAnalytics | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [negotiatedOfferUsd, setNegotiatedOfferUsd] = useState("");
  const [negotiationNote, setNegotiationNote] = useState(
    "Negotiated offer based on verified buyer visit quotations."
  );

  useEffect(() => {
    if (!selectedPropertyId && properties.length > 0) {
      setSelectedPropertyId(properties[0].id);
    }
  }, [properties, selectedPropertyId]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [eng, vis, fb] = await Promise.all([
        fetchAdminBuyerEngagement(token),
        fetchAdminVisits(token),
        fetchAdminVisitFeedbacks(token).catch(() => [] as VisitFeedbackItem[]),
      ]);
      setEngagement(eng);
      setVisits(vis);
      setFeedbacks(fb);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load buyer engagement data.");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadData();
    const onLive = () => void loadData();
    window.addEventListener("veritas:live-update", onLive);
    return () => window.removeEventListener("veritas:live-update", onLive);
  }, [loadData]);

  const selectedFeedbackCount = feedbacks.filter((f) => f.property_id === selectedPropertyId).length;
  const hasFeedback = selectedFeedbackCount > 0;

  // Restore saved AI Analysis on refresh and auto-refresh if feedback count changed
  useEffect(() => {
    if (!selectedPropertyId) {
      setAnalytics(null);
      return;
    }
    let cancelled = false;
    void fetchAdminPropertyVisitAnalytics(token, selectedPropertyId, { useCache: true })
      .then((res) => {
        if (cancelled) return;
        const valid =
          res &&
          typeof res.property_id === "string" &&
          Array.isArray(res.interested_buyers)
            ? res
            : null;
        setAnalytics(valid);
        if (valid?.average_quotation_usd) {
          setNegotiatedOfferUsd(String(Math.round(valid.average_quotation_usd)));
        }
      })
      .catch(() => {
        // ignore if no saved analytics yet
      });
    return () => {
      cancelled = true;
    };
  }, [token, selectedPropertyId, selectedFeedbackCount]);

  const handleScheduleVisit = async (propertyId: string, buyerId: string, buyerName: string) => {
    const key = `${propertyId}:${buyerId}`;
    const rawDate = visitDates[key];
    if (!rawDate) {
      setError(`Choose a visit date and time for ${buyerName}.`);
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await scheduleAdminVisit(token, {
        property_id: propertyId,
        buyer_id: buyerId,
        scheduled_at: new Date(rawDate).toISOString(),
        admin_notes: visitNotes[key]?.trim() || undefined,
      });
      setNotice(`Scheduled property visit for ${buyerName}. Buyer has been notified.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to schedule visit.");
    } finally {
      setBusy(false);
    }
  };

  const handleRunGeminiAnalysis = async (propId: string) => {
    if (!propId) return;
    setAnalyzing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetchAdminPropertyVisitAnalytics(token, propId);
      setAnalytics(res);
      if (res?.average_quotation_usd) {
        const rounded = String(Math.round(res.average_quotation_usd));
        setNegotiatedOfferUsd(rounded);
      }
      await onRefreshDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to run Gemini analytics.");
    } finally {
      setAnalyzing(false);
    }
  };

  const selectedProperty = properties.find((p) => p.id === selectedPropertyId);
  const checklistComplete = Boolean(
    selectedProperty?.docs_verified &&
      selectedProperty?.site_visit_verified &&
      selectedProperty?.is_showcase_listing
  );

  const handleSendNegotiatedOffer = async () => {
    if (!selectedProperty) return;
    const usd = Number(negotiatedOfferUsd);
    if (!negotiatedOfferUsd.trim() || !Number.isFinite(usd) || usd <= 0) {
      setError("Enter a valid negotiated offer price in USD.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await sendAdminOffer(
        token,
        selectedProperty.id,
        Math.round(usd * 100),
        negotiationNote.trim() || "Negotiated offer based on buyer visit feedback."
      );
      setNotice(`Sent negotiated offer of $${usd.toLocaleString()} to seller. Awaiting seller acceptance.`);
      await onRefreshDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send offer to seller.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: "grid", gap: "20px" }}>
      {notice && (
        <div
          style={{
            padding: "10px 14px",
            borderRadius: "8px",
            background: "var(--surface-muted, #faf8ff)",
            border: "1px solid #a78bfa",
            color: "#5b21b6",
            fontWeight: 600,
            fontSize: "0.86rem",
          }}
        >
          {notice}
        </div>
      )}
      {error && (
        <div
          style={{
            padding: "10px 14px",
            borderRadius: "8px",
            background: "#fef2f2",
            border: "1px solid #fecaca",
            color: "#b91c1c",
            fontWeight: 600,
            fontSize: "0.86rem",
          }}
        >
          {error}
        </div>
      )}

      {/* 1. Buyer Wishlists Visibility */}
      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
          <h2 className="section-heading" style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <Heart size={16} />
            Buyer Wishlisted Properties ({engagement.wishlists.length})
          </h2>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadData()} disabled={loading}>
            Refresh
          </button>
        </div>
        {engagement.wishlists.length === 0 ? (
          <p className="section-desc">No buyers have wishlisted properties yet.</p>
        ) : (
          <div style={{ display: "grid", gap: "8px" }}>
            {engagement.wishlists.map((w) => (
              <div
                key={`${w.property_id}:${w.buyer_id}`}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "10px",
                  padding: "10px 12px",
                  borderRadius: "8px",
                  border: "1px solid var(--border-hairline)",
                  background: "var(--bg-subtle)",
                }}
              >
                <div>
                  <strong>{w.buyer_name}</strong>{" "}
                  {w.buyer_email && <span className="section-desc">({w.buyer_email})</span>}
                  {w.buyer_occupation && (
                    <span className="role-chip" style={{ marginLeft: "8px" }}>
                      {w.buyer_occupation}
                    </span>
                  )}
                  <div className="section-desc">
                    Wishlisted: <strong>{w.property_title}</strong> · {w.property_location}
                  </div>
                </div>
                <span className="badge badge-emerald" style={{ textTransform: "capitalize" }}>
                  {w.property_status.replace(/_/g, " ")}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 2. Interested Buyers & Schedule Visit */}
      <div className="card">
        <h2 className="section-heading" style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "12px" }}>
          <Users size={16} />
          Interested Buyers &amp; Visit Scheduling ({engagement.interests.length})
        </h2>
        {engagement.interests.length === 0 ? (
          <p className="section-desc">No buyers have marked a property as interested yet.</p>
        ) : (
          <div style={{ display: "grid", gap: "10px" }}>
            {engagement.interests.map((item) => {
              const key = `${item.property_id}:${item.buyer_id}`;
              const existingVisit = visits.find(
                (v) => v.property_id === item.property_id && v.buyer_id === item.buyer_id
              );
              const isExpanded = Boolean(expandedInterestIds[item.id]);
              return (
                <div
                  key={item.id}
                  style={{
                    padding: "12px",
                    borderRadius: "8px",
                    border: "1px solid var(--border-hairline)",
                    background: "#ffffff",
                    display: "grid",
                    gap: "10px",
                  }}
                >
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    aria-label={`Expand scheduling for ${item.buyer_name}`}
                    onClick={() =>
                      setExpandedInterestIds((prev) => ({
                        ...prev,
                        [item.id]: !prev[item.id],
                      }))
                    }
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "10px",
                      width: "100%",
                      background: "transparent",
                      border: "none",
                      padding: 0,
                      textAlign: "left",
                      cursor: "pointer",
                      color: "inherit",
                    }}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                      {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                      <strong>{item.buyer_name}</strong>
                    </span>
                    {existingVisit && (
                      <span className="badge badge-emerald" style={{ textTransform: "capitalize" }}>
                        Visit: {existingVisit.status.replace(/_/g, " ")} ·{" "}
                        {new Date(existingVisit.scheduled_at).toLocaleString()}
                      </span>
                    )}
                  </button>

                  {isExpanded && (
                    <div
                      style={{
                        display: "grid",
                        gap: "8px",
                        paddingTop: "8px",
                        borderTop: "1px solid var(--border-hairline)",
                      }}
                    >
                      <div className="section-desc">
                        {item.buyer_email ? `${item.buyer_email} · ` : ""}
                        Property: <strong>{item.property_title}</strong> ({item.property_location})
                      </div>

                      {existingVisit?.status === "reschedule_requested" &&
                        existingVisit.requested_reschedule_at && (
                          <div style={{ fontSize: "0.8rem", color: "#b45309", fontWeight: 600 }}>
                            Buyer requested reschedule to:{" "}
                            {new Date(existingVisit.requested_reschedule_at).toLocaleString()}
                            {existingVisit.buyer_note ? ` — "${existingVisit.buyer_note}"` : ""}
                          </div>
                        )}

                      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                        <input
                          type="datetime-local"
                          aria-label={`Visit DateTime for ${item.buyer_name}`}
                          className="input"
                          style={{ maxWidth: "230px" }}
                          value={visitDates[key] ?? ""}
                          onChange={(e) => setVisitDates((prev) => ({ ...prev, [key]: e.target.value }))}
                        />
                        <input
                          type="text"
                          className="input"
                          style={{ maxWidth: "240px" }}
                          placeholder="Agent contact / meeting instructions"
                          value={visitNotes[key] ?? ""}
                          onChange={(e) => setVisitNotes((prev) => ({ ...prev, [key]: e.target.value }))}
                        />
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={busy}
                          onClick={() =>
                            void handleScheduleVisit(item.property_id, item.buyer_id, item.buyer_name)
                          }
                        >
                          <Calendar size={13} />
                          <span>
                            {existingVisit?.status === "completed"
                              ? "Schedule Visit Again"
                              : existingVisit
                                ? "Re-Schedule Visit"
                                : "Schedule Visit"}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. AI Analysis */}
      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px", marginBottom: "14px" }}>
          <div>
            <h2 className="section-heading" style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <Sparkles size={16} />
              AI Analysis
            </h2>
            <p className="section-desc">
              Analyze buyer quotations &amp; sentiment and get AI suggested pricing once at least one
              visit feedback is received.
            </p>
          </div>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
            <select
              aria-label="Select property for AI Analysis"
              className="input"
              style={{ maxWidth: "260px" }}
              value={selectedPropertyId}
              onChange={(e) => setSelectedPropertyId(e.target.value)}
            >
              {properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} ({p.status.replace(/_/g, " ")})
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={analyzing || !selectedPropertyId || !hasFeedback}
              onClick={() => void handleRunGeminiAnalysis(selectedPropertyId)}
            >
              <TrendingUp size={13} />
              <span>
                {analyzing
                  ? "Analyzing..."
                  : analytics
                    ? "Refresh AI Analysis"
                    : "Run AI Analysis"}
              </span>
            </button>
          </div>
        </div>
        {selectedPropertyId && !hasFeedback && (
          <div
            style={{
              marginBottom: "12px",
              padding: "8px 12px",
              borderRadius: "8px",
              background: "var(--bg-subtle)",
              border: "1px solid var(--border-hairline)",
              fontSize: "0.82rem",
              color: "#b45309",
              fontWeight: 600,
            }}
          >
            AI Analysis unlocks once at least one buyer visit feedback is received for this property.
          </div>
        )}

        {/* Always-accessible Seller Price Negotiation card */}
        {selectedProperty &&
          ["approved_for_negotiation", "offer_rejected", "offer_sent", "offer_accepted"].includes(
            selectedProperty.status
          ) && (
            <div
              style={{
                padding: "12px 14px",
                borderRadius: "8px",
                background: "var(--surface-muted, #faf8ff)",
                border: "1px solid #ddd6fe",
                display: "grid",
                gap: "10px",
                marginBottom: "14px",
              }}
            >
              <div className="kpi-label">
                Seller Price Negotiation (Avg Buyer Quote:{" "}
                {analytics?.average_quotation_usd
                  ? `$${Math.round(analytics.average_quotation_usd).toLocaleString()}`
                  : "Run AI Analysis or enter offer below"}
                )
              </div>

              {selectedProperty.status === "offer_sent" ? (
                <div style={{ fontSize: "0.84rem", color: "#5b21b6", fontWeight: 600 }}>
                  Offer of{" "}
                  {selectedProperty.offer_amount_cents
                    ? formatUsd(selectedProperty.offer_amount_cents)
                    : "negotiated price"}{" "}
                  has been sent to Seller. Auction controls unlock once Seller accepts.
                </div>
              ) : selectedProperty.status === "offer_accepted" ? (
                <div style={{ fontSize: "0.84rem", color: "#047857", fontWeight: 600 }}>
                  ✓ Seller accepted the negotiated offer of{" "}
                  {selectedProperty.offer_amount_cents
                    ? formatUsd(selectedProperty.offer_amount_cents)
                    : "agreed price"}
                  ! Approve listing &amp; edit or confirm the AI suggested price when launching the
                  auction in <strong>Review &amp; Acquisitions</strong>.
                </div>
              ) : (
                <div style={{ display: "grid", gap: "8px" }}>
                  {!checklistComplete && (
                    <div style={{ fontSize: "0.8rem", color: "#b45309", fontWeight: 600 }}>
                      Complete all 3 Verification Checklist steps (Document Verified → Site Visit
                      Verified → List Property Without Cost) before sending a negotiated offer.
                    </div>
                  )}
                  <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                    <input
                      type="number"
                      aria-label="Negotiated Offer Price USD"
                      className="input"
                      style={{ maxWidth: "180px" }}
                      disabled={!checklistComplete}
                      placeholder="900000"
                      value={negotiatedOfferUsd}
                      onChange={(e) => setNegotiatedOfferUsd(e.target.value)}
                    />
                    <input
                      type="text"
                      className="input"
                      style={{ maxWidth: "300px" }}
                      disabled={!checklistComplete}
                      placeholder="Negotiation note for seller..."
                      value={negotiationNote}
                      onChange={(e) => setNegotiationNote(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busy || !checklistComplete}
                      onClick={() => void handleSendNegotiatedOffer()}
                    >
                      Send Negotiated Offer to Seller
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

        {analytics && (
          <div style={{ display: "grid", gap: "16px" }}>
            <div className="kpi-grid">
              <div className="kpi-tile kpi-tile-subtle">
                <div className="kpi-label">Avg Buyer Quotation</div>
                <div className="kpi-value tabular-nums">
                  {analytics.average_quotation_usd
                    ? `$${Math.round(analytics.average_quotation_usd).toLocaleString()}`
                    : "N/A"}
                </div>
                {analytics.min_quotation_usd && analytics.max_quotation_usd && (
                  <div className="section-desc">
                    Range: ${analytics.min_quotation_usd.toLocaleString()} – $
                    {analytics.max_quotation_usd.toLocaleString()}
                  </div>
                )}
              </div>
              <div className="kpi-tile kpi-tile-subtle">
                <div className="kpi-label">Seller Asking Baseline</div>
                <div className="kpi-value tabular-nums">
                  ${Math.round(analytics.seller_asking_price_usd).toLocaleString()}
                </div>
                <div className="section-desc">Feedbacks: {analytics.total_feedbacks}</div>
              </div>
              <div className="kpi-tile kpi-tile-subtle">
                <div className="kpi-label">Buyer Breakdown</div>
                <div className="kpi-value" style={{ fontSize: "0.95rem" }}>
                  {analytics.interested_buyers.length} Interested ·{" "}
                  {analytics.oscillating_buyers.length} Oscillating ·{" "}
                  {analytics.not_interested_buyers.length} Not Interested
                </div>
                <div className="section-desc">Source: {analytics.analysis_source}</div>
              </div>
            </div>

            <div
              style={{
                padding: "12px 14px",
                borderRadius: "8px",
                background: "var(--surface-muted, #faf8ff)",
                border: "1px solid #ddd6fe",
                display: "grid",
                gap: "8px",
                fontSize: "0.84rem",
              }}
            >
              <div>
                <strong>AI Summary:</strong> {analytics.ai_summary}
              </div>
              <div>
                <strong>Seller Negotiation Insight:</strong> {analytics.negotiation_recommendation}
              </div>
              <div>
                <strong>Buyer Grouping Insight:</strong> {analytics.ai_grouping_insight}
              </div>
            </div>

            {/* Buyer Grouping Breakdown from AI Feedback */}
            <div style={{ display: "grid", gap: "10px" }}>
              <div className="kpi-label">Buyer Groups Based on Visit Feedback &amp; AI Analysis</div>
              {(
                [
                  { label: "Interested Buyers", items: analytics.interested_buyers, badge: "#ede9fe" },
                  { label: "Oscillating / Undecided Buyers", items: analytics.oscillating_buyers, badge: "#fef3c7" },
                  { label: "Not Interested Buyers", items: analytics.not_interested_buyers, badge: "#f1f5f9" },
                ] as const
              ).map((group) => (
                <div
                  key={group.label}
                  style={{
                    padding: "10px 12px",
                    borderRadius: "8px",
                    border: "1px solid var(--border-hairline)",
                    background: "#ffffff",
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: "0.82rem", marginBottom: "6px" }}>
                    {group.label} ({group.items.length})
                  </div>
                  {group.items.length === 0 ? (
                    <span className="section-desc">None in this group.</span>
                  ) : (
                    <div style={{ display: "grid", gap: "6px" }}>
                      {group.items.map((b) => (
                        <div
                          key={b.buyer_id}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: "8px",
                            padding: "6px 8px",
                            borderRadius: "6px",
                            background: group.badge,
                            fontSize: "0.82rem",
                          }}
                        >
                          <span>
                            <strong>{b.buyer_name}</strong>{" "}
                            <span>
                              (Cond {b.condition_rating}/5, Loc {b.location_rating}/5
                              {b.comments ? ` — "${b.comments}"` : ""})
                            </span>
                          </span>
                          <strong className="tabular-nums">
                            Quote: ${b.quotation_usd.toLocaleString()}
                          </strong>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* AI Suggested Auction Price (stored in DB, editable when launching auction) */}
            <div
              style={{
                padding: "12px 14px",
                borderRadius: "8px",
                background: "var(--surface-muted, #faf8ff)",
                border: "1px solid #ddd6fe",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "10px",
              }}
            >
              <div>
                <div className="kpi-label">AI Suggested Starting Auction Price (Saved to DB)</div>
                <div style={{ fontSize: "1.15rem", fontWeight: 700, color: "#5b21b6" }} className="tabular-nums">
                  $
                  {Math.round(
                    analytics.ai_suggested_price_usd ??
                      (selectedProperty?.ai_suggested_price_cents
                        ? selectedProperty.ai_suggested_price_cents / 100
                        : analytics.average_quotation_usd ?? analytics.seller_asking_price_usd)
                  ).toLocaleString()}
                </div>
              </div>
              <div className="section-desc" style={{ maxWidth: "460px" }}>
                This AI price suggestion is saved to the property record. Review or edit it directly
                when launching or scheduling the auction in <strong>Review &amp; Acquisitions</strong>.
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
