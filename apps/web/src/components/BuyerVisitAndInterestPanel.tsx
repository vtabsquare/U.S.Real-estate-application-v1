import { useCallback, useEffect, useState } from "react";
import { Calendar, CheckCircle2, ClipboardCheck, Sparkles } from "lucide-react";
import {
  fetchMyInterests,
  fetchMyVisitFeedbacks,
  fetchMyVisits,
  markPropertyInterested,
  respondToVisit,
  submitVisitFeedback,
  type BuyerInterestStance,
  type PropertyInterestItem,
  type PropertyVisitItem,
  type VisitFeedbackItem,
} from "../lib/api";

interface BuyerVisitAndInterestPanelProps {
  token: string;
  propertyId: string;
  propertyTitle: string;
  isSold: boolean;
}

function isVisitDayOrPast(isoString: string): boolean {
  const visitDate = new Date(isoString);
  const now = new Date();
  const visitDay = new Date(visitDate.getFullYear(), visitDate.getMonth(), visitDate.getDate());
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return visitDay.getTime() <= today.getTime();
}

export function BuyerVisitAndInterestPanel({
  token,
  propertyId,
  propertyTitle: _propertyTitle,
  isSold,
}: BuyerVisitAndInterestPanelProps) {
  const [interest, setInterest] = useState<PropertyInterestItem | null>(null);
  const [visits, setVisits] = useState<PropertyVisitItem[]>([]);
  const [feedbacks, setFeedbacks] = useState<VisitFeedbackItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [rescheduleOpenId, setRescheduleOpenId] = useState<string | null>(null);
  const [rescheduleAt, setRescheduleAt] = useState("");
  const [rescheduleNote, setRescheduleNote] = useState("");

  const [visitedVisitId, setVisitedVisitId] = useState<string | null>(null);
  const [conditionRating, setConditionRating] = useState(4);
  const [locationRating, setLocationRating] = useState(4);
  const [stance, setStance] = useState<BuyerInterestStance>("interested");
  const [quotationUsd, setQuotationUsd] = useState("");
  const [financingReady, setFinancingReady] = useState(true);
  const [comments, setComments] = useState("");

  const loadState = useCallback(async () => {
    try {
      const [allInterests, allVisits, allFeedbacks] = await Promise.all([
        fetchMyInterests(token),
        fetchMyVisits(token),
        fetchMyVisitFeedbacks(token),
      ]);
      setInterest(allInterests.find((i) => i.property_id === propertyId) ?? null);
      setVisits(allVisits.filter((v) => v.property_id === propertyId));
      setFeedbacks(allFeedbacks.filter((f) => f.property_id === propertyId));
    } catch {
      // ignore initial load failures in tests
    }
  }, [propertyId, token]);

  useEffect(() => {
    void loadState();
    const onLive = () => void loadState();
    window.addEventListener("veritas:live-update", onLive);
    return () => window.removeEventListener("veritas:live-update", onLive);
  }, [loadState]);

  if (isSold) return null;

  const handleMarkInterested = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const created = await markPropertyInterested(token, propertyId);
      setInterest(created);
      setNotice("Marked as interested! Admin has been notified to schedule your property visit.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not mark property as interested.");
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmVisit = async (visitId: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await respondToVisit(token, visitId, { action: "confirm" });
      setVisits((prev) => prev.map((v) => (v.id === visitId ? updated : v)));
      setNotice("Visit confirmed! On your scheduled visit day, return here to submit feedback & quotation.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to confirm visit.");
    } finally {
      setBusy(false);
    }
  };

  const handleRequestReschedule = async (visitId: string) => {
    if (!rescheduleAt) {
      setError("Select a preferred new date and time.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await respondToVisit(token, visitId, {
        action: "reschedule",
        requested_reschedule_at: new Date(rescheduleAt).toISOString(),
        buyer_note: rescheduleNote.trim() || undefined,
      });
      setVisits((prev) => prev.map((v) => (v.id === visitId ? updated : v)));
      setRescheduleOpenId(null);
      setRescheduleAt("");
      setRescheduleNote("");
      setNotice("Reschedule request sent to Admin.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to request reschedule.");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitFeedback = async (visitId: string) => {
    const parsedQuote = Number(quotationUsd);
    if (!quotationUsd.trim() || !Number.isFinite(parsedQuote) || parsedQuote <= 0) {
      setError("Please enter a valid quotation amount in USD.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const fb = await submitVisitFeedback(token, visitId, {
        has_visited: true,
        condition_rating: conditionRating,
        location_rating: locationRating,
        interest_stance: stance,
        quotation_usd: Math.round(parsedQuote),
        financing_ready: financingReady,
        comments: comments.trim(),
      });
      setFeedbacks((prev) => [fb, ...prev]);
      setVisits((prev) =>
        prev.map((v) => (v.id === visitId ? { ...v, status: "completed", has_visited: true } : v))
      );
      setVisitedVisitId(null);
      setNotice("Thank you! Your visit feedback and quotation have been submitted for review.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit feedback.");
    } finally {
      setBusy(false);
    }
  };

  const latestVisit = visits[0] ?? null;
  const existingFeedback = latestVisit
    ? feedbacks.find((f) => f.visit_id === latestVisit.id) ?? null
    : null;

  return (
    <div
      className="card"
      style={{
        marginTop: "16px",
        padding: "16px",
        display: "grid",
        gap: "12px",
        border: "1px solid var(--border)",
        background: "var(--surface-muted, #faf8ff)",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "10px",
        }}
      >
        <div>
          <div className="kpi-label" style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            <Sparkles size={13} />
            Buyer Interest &amp; Property Visit
          </div>
          <p className="section-desc" style={{ margin: "4px 0 0", fontSize: "0.82rem" }}>
            Express interest in this property to schedule an on-site visit and submit your quotation.
          </p>
        </div>

        <button
          type="button"
          className={`btn btn-sm ${interest ? "btn-secondary" : "btn-primary"}`}
          disabled={busy || Boolean(interest)}
          onClick={() => void handleMarkInterested()}
        >
          <CheckCircle2 size={14} />
          <span>{interest ? "Marked as Interested" : "Mark as Interested"}</span>
        </button>
      </div>

      {latestVisit && (
        <div
          style={{
            padding: "12px",
            borderRadius: "8px",
            background: "#ffffff",
            border: "1px solid var(--border-hairline)",
            display: "grid",
            gap: "10px",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.85rem" }}>
              <Calendar size={14} />
              <span>
                Scheduled Visit:{" "}
                <strong>{new Date(latestVisit.scheduled_at).toLocaleString()}</strong>
              </span>
            </div>
            <span className="badge badge-emerald" style={{ textTransform: "capitalize" }}>
              {latestVisit.status.replace("_", " ")}
            </span>
          </div>

          {latestVisit.admin_notes && (
            <div style={{ fontSize: "0.8rem", color: "var(--text-secondary)" }}>
              Admin note: {latestVisit.admin_notes}
            </div>
          )}

          {latestVisit.status === "scheduled" && (
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busy}
                onClick={() => void handleConfirmVisit(latestVisit.id)}
              >
                Confirm Visit
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={busy}
                onClick={() =>
                  setRescheduleOpenId(rescheduleOpenId === latestVisit.id ? null : latestVisit.id)
                }
              >
                Reschedule Visit
              </button>
            </div>
          )}

          {rescheduleOpenId === latestVisit.id && (
            <div style={{ display: "grid", gap: "8px", paddingTop: "6px" }}>
              <input
                type="datetime-local"
                aria-label="Preferred Reschedule DateTime"
                className="input"
                value={rescheduleAt}
                onChange={(e) => setRescheduleAt(e.target.value)}
              />
              <input
                type="text"
                className="input"
                placeholder="Reason or preferred window note (optional)"
                value={rescheduleNote}
                onChange={(e) => setRescheduleNote(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busy}
                onClick={() => void handleRequestReschedule(latestVisit.id)}
              >
                Submit Reschedule Request
              </button>
            </div>
          )}

          {!existingFeedback &&
            latestVisit.status !== "cancelled" &&
            latestVisit.status !== "completed" &&
            isVisitDayOrPast(latestVisit.scheduled_at) && (
              <div
                style={{
                  padding: "10px 12px",
                  borderRadius: "8px",
                  background: "var(--surface-muted, #faf8ff)",
                  border: "1px dashed #8b5cf6",
                  display: "grid",
                  gap: "10px",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                  <span style={{ fontSize: "0.84rem", fontWeight: 600 }}>
                    Have you visited this property?
                  </span>
                  {visitedVisitId !== latestVisit.id && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => setVisitedVisitId(latestVisit.id)}
                    >
                      <ClipboardCheck size={14} />
                      <span>Yes, I Have Visited</span>
                    </button>
                  )}
                </div>

                {visitedVisitId === latestVisit.id && (
                  <div style={{ display: "grid", gap: "10px" }}>
                    <div className="form-grid" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "8px" }}>
                      <div className="form-field">
                        <label htmlFor="fb-condition" className="form-label">
                          Condition Rating (1–5)
                        </label>
                        <select
                          id="fb-condition"
                          className="input"
                          value={conditionRating}
                          onChange={(e) => setConditionRating(Number(e.target.value))}
                        >
                          <option value={5}>5 - Excellent</option>
                          <option value={4}>4 - Good</option>
                          <option value={3}>3 - Fair</option>
                          <option value={2}>2 - Needs Work</option>
                          <option value={1}>1 - Poor</option>
                        </select>
                      </div>
                      <div className="form-field">
                        <label htmlFor="fb-location" className="form-label">
                          Location Rating (1–5)
                        </label>
                        <select
                          id="fb-location"
                          className="input"
                          value={locationRating}
                          onChange={(e) => setLocationRating(Number(e.target.value))}
                        >
                          <option value={5}>5 - Prime</option>
                          <option value={4}>4 - Very Good</option>
                          <option value={3}>3 - Average</option>
                          <option value={2}>2 - Below Average</option>
                          <option value={1}>1 - Unfavorable</option>
                        </select>
                      </div>
                    </div>

                    <div className="form-grid" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "8px" }}>
                      <div className="form-field">
                        <label htmlFor="fb-stance" className="form-label">
                          Purchase Intent
                        </label>
                        <select
                          id="fb-stance"
                          className="input"
                          value={stance}
                          onChange={(e) => setStance(e.target.value as BuyerInterestStance)}
                        >
                          <option value="interested">Interested to Buy</option>
                          <option value="oscillating">Oscillating / Need More Time</option>
                          <option value="not_interested">Not Interested</option>
                        </select>
                      </div>
                      <div className="form-field">
                        <label htmlFor="fb-quote" className="form-label">
                          Quotation Willing to Pay (USD)
                        </label>
                        <input
                          id="fb-quote"
                          type="number"
                          min={1000}
                          step={5000}
                          className="input"
                          placeholder="925000"
                          value={quotationUsd}
                          onChange={(e) => setQuotationUsd(e.target.value)}
                        />
                      </div>
                    </div>

                    <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.82rem" }}>
                      <input
                        type="checkbox"
                        checked={financingReady}
                        onChange={(e) => setFinancingReady(e.target.checked)}
                      />
                      <span>Pre-approved / cash financing ready for auction</span>
                    </label>

                    <textarea
                      className="input"
                      rows={2}
                      aria-label="Visit Feedback Notes"
                      placeholder="Share your feedback on property condition, neighborhood, or pricing thoughts..."
                      value={comments}
                      onChange={(e) => setComments(e.target.value)}
                    />

                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busy}
                      onClick={() => void handleSubmitFeedback(latestVisit.id)}
                    >
                      Submit Visit Feedback &amp; Quotation
                    </button>
                  </div>
                )}
              </div>
            )}

          {existingFeedback && (
            <div style={{ fontSize: "0.82rem", color: "#5b21b6", fontWeight: 600 }}>
              Visit Feedback Submitted · Quotation: ${existingFeedback.quotation_usd.toLocaleString()} (
              {existingFeedback.interest_stance.replace("_", " ")})
            </div>
          )}
        </div>
      )}

      {notice && (
        <div style={{ fontSize: "0.82rem", color: "#5b21b6", fontWeight: 600 }}>{notice}</div>
      )}
      {error && (
        <div style={{ fontSize: "0.82rem", color: "#b91c1c", fontWeight: 600 }}>{error}</div>
      )}
    </div>
  );
}
