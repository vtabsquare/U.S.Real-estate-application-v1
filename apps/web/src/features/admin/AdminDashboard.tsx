import { useCallback, useEffect, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Download,
  FileText,
  Gavel,
  LayoutDashboard,
  Receipt,
  Search,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  Users,
} from "lucide-react";
import { AdminEngagementPanel } from "./AdminEngagementPanel";
import { AppShell } from "../../components/AppShell";
import {
  AnimatedCounter,
  KpiSparkline,
  SpotlightCard,
  ConfirmModal,
  PageTransition,
  StaggerGrid,
  StaggerItem,
  ToastBanner,
} from "../../components/MotionPrimitives";
import { PipelineChart } from "../../components/PipelineChart";
import { PropertyImage, resolvePrimaryMediaUrl } from "../../components/PropertyThumb";
import { StatusBadge } from "../../components/StatusBadge";
import {
  cancelAdminAuction,
  changeUserStatus,
  createAdminAuction,
  deleteAdminAuctionSchedule,
  downloadAdminPropertyDocument,
  fetchAdminAnalytics,
  fetchAdminProperties,
  fetchAdminPropertyVisitAnalytics,
  fetchAdminTransactions,
  fetchAdminUsers,
  fetchAdminVisitFeedbacks,
  fetchAuctionBids,
  fetchAuctions,
  fetchAuctionTopBidders,
  fetchAuditEvents,
  finalizeAdminAuction,
  findLatestAuctionForProperty,
  formatUsd,
  pauseAdminAuction,
  publishAdminShowcase,
  recordAdminAcquisition,
  resumeAdminAuction,
  reviewPropertyDecision,
  sendAdminOffer,
  verifyAdminPropertyDocuments,
  verifyAdminPropertySiteVisit,
  updateAdminAuctionSchedule,
  updateTransactionMilestone,
  type AdminAnalytics,
  type AuditEvent,
  type PropertyVisitAnalytics,
  type PublicAuction,
  type PublicBid,
  type RankedBidder,
  type SellerProperty,
  type TransactionRecord,
  type UserProfile,
  type VisitFeedbackItem,
} from "../../lib/api";
import { useAuth } from "../auth/AuthContext";

type AdminTab = "overview" | "queue" | "engagement" | "auctions" | "transactions" | "users" | "audit";

function toLocalDateTimeInputValue(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export function AdminDashboard() {
  const { token, profile } = useAuth();
  const [tab, setTab] = useState<AdminTab>("queue");
  const [analytics, setAnalytics] = useState<AdminAnalytics | null>(null);
  const [properties, setProperties] = useState<SellerProperty[]>([]);
  const [auctions, setAuctions] = useState<PublicAuction[]>([]);
  const [bidsByAuction, setBidsByAuction] = useState<Record<string, PublicBid[]>>({});
  const [topByAuction, setTopByAuction] = useState<Record<string, RankedBidder[]>>({});
  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [visitFeedbacks, setVisitFeedbacks] = useState<VisitFeedbackItem[]>([]);
  const [audienceModal, setAudienceModal] = useState<{
    property: SellerProperty;
    startsAtIso?: string;
    durationMinutes: number;
    analytics: PropertyVisitAnalytics;
    mode: "interested" | "interested_oscillating" | "all";
    selectedIds: string[];
    startingPriceUsd: string;
    aiSuggestedPriceUsd: number | null;
  } | null>(null);
  const [reasonInputs, setReasonInputs] = useState<Record<string, string>>({});
  const [offerInputs, setOfferInputs] = useState<Record<string, string>>({});
  const [startingPriceInputs, setStartingPriceInputs] = useState<Record<string, string>>({});
  const [durationInputs, setDurationInputs] = useState<Record<string, number>>({});
  const [scheduleInputs, setScheduleInputs] = useState<Record<string, string>>({});
  const [expandedBidsPropId, setExpandedBidsPropId] = useState<Record<string, boolean>>({});
  const [userSearch, setUserSearch] = useState("");
  const [auditSearch, setAuditSearch] = useState("");
  const [busyAction, setBusyAction] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: string;
    confirmLabel?: string;
    danger?: boolean;
    onConfirm: () => void;
  } | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const [anData, propsData, aucData, txData, usrData, auditData, fbData] = await Promise.all([
        fetchAdminAnalytics(token),
        fetchAdminProperties(token),
        fetchAuctions(token),
        fetchAdminTransactions(token),
        fetchAdminUsers(token),
        fetchAuditEvents(token),
        fetchAdminVisitFeedbacks(token).catch(() => [] as VisitFeedbackItem[]),
      ]);
      setAnalytics(anData);
      setProperties(propsData);
      setAuctions(aucData);
      setTransactions(txData);
      setUsers(usrData);
      setAuditEvents(auditData);
      setVisitFeedbacks(fbData);

      const bidEntries = await Promise.all(
        aucData.map(async (a) => {
          try {
            const [bList, topList] = await Promise.all([
              fetchAuctionBids(a.id),
              fetchAuctionTopBidders(a.id),
            ]);
            return { id: a.id, bids: bList, top: topList };
          } catch {
            return { id: a.id, bids: [] as PublicBid[], top: [] as RankedBidder[] };
          }
        })
      );
      setBidsByAuction(Object.fromEntries(bidEntries.map((e) => [e.id, e.bids])));
      setTopByAuction(Object.fromEntries(bidEntries.map((e) => [e.id, e.top])));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load admin data.");
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!token) return;
    const timer = setInterval(() => {
      if (!busyAction && document.visibilityState !== "hidden") {
        void load();
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [token, busyAction, load]);

  const runAction = async (fn: () => Promise<unknown>, successMsg: string) => {
    setError(null);
    setFeedback(null);
    setBusyAction(true);
    try {
      await fn();
      setFeedback(successMsg);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed.");
    } finally {
      setBusyAction(false);
    }
  };

  const getAiSuggestedPriceUsd = (prop: SellerProperty): number | null => {
    if (prop.ai_suggested_price_cents != null && prop.ai_suggested_price_cents > 0) {
      return Math.round(prop.ai_suggested_price_cents / 100);
    }
    const quotes = visitFeedbacks
      .filter((f) => f.property_id === prop.id && f.quotation_usd > 0)
      .map((f) => f.quotation_usd);
    if (quotes.length > 0) {
      return Math.round(quotes.reduce((sum, q) => sum + q, 0) / quotes.length);
    }
    return null;
  };

  const getInitialStartingPriceUsd = (prop: SellerProperty): number => {
    const aiUsd = getAiSuggestedPriceUsd(prop);
    return aiUsd ?? Math.round(prop.asking_price_cents / 100);
  };

  const initiateAuctionLaunch = async (
    prop: SellerProperty,
    durationMinutes: number,
    startsAtIso?: string
  ) => {
    if (!token) return;
    const rawPriceStr = startingPriceInputs[prop.id];
    const aiUsd = getAiSuggestedPriceUsd(prop);
    const effectiveUsd =
      rawPriceStr !== undefined && rawPriceStr.trim() !== ""
        ? Number(rawPriceStr)
        : getInitialStartingPriceUsd(prop);
    if (!Number.isFinite(effectiveUsd) || effectiveUsd <= 0) {
      setError("Enter a valid starting auction price in USD.");
      return;
    }
    const chosenStartingCents = Math.round(effectiveUsd * 100);

    const hasFeedbacks = visitFeedbacks.some((f) => f.property_id === prop.id);
    if (!hasFeedbacks) {
      await runAction(
        () =>
          createAdminAuction(
            token,
            prop.id,
            chosenStartingCents,
            500000,
            durationMinutes,
            startsAtIso
          ),
        startsAtIso
          ? "Auction scheduled. Wishlisted users will be notified 2 hours before start."
          : "Auction created and published."
      );
      return;
    }

    setBusyAction(true);
    setError(null);
    try {
      const aiAnalytics = await fetchAdminPropertyVisitAnalytics(token, prop.id);
      if (!aiAnalytics) {
        throw new Error("AI analytics unavailable.");
      }
      const interestedIds = aiAnalytics.interested_buyers.map((b) => b.buyer_id);
      const oscIds = aiAnalytics.oscillating_buyers.map((b) => b.buyer_id);
      const defaultSelected =
        interestedIds.length > 0 ? interestedIds : [...interestedIds, ...oscIds];
      const modalAiSuggestedUsd =
        aiAnalytics.ai_suggested_price_usd != null && aiAnalytics.ai_suggested_price_usd > 0
          ? Math.round(aiAnalytics.ai_suggested_price_usd)
          : aiUsd;
      const modalStartUsd =
        rawPriceStr !== undefined && rawPriceStr.trim() !== ""
          ? rawPriceStr
          : String(modalAiSuggestedUsd ?? Math.round(prop.asking_price_cents / 100));
      setAudienceModal({
        property: prop,
        startsAtIso,
        durationMinutes,
        analytics: aiAnalytics,
        mode: interestedIds.length > 0 ? "interested" : "interested_oscillating",
        selectedIds: defaultSelected,
        startingPriceUsd: modalStartUsd,
        aiSuggestedPriceUsd: modalAiSuggestedUsd,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load AI buyer feedback.");
    } finally {
      setBusyAction(false);
    }
  };

  const pendingReviewsCount = properties.filter((p) =>
    ["submitted", "under_review", "information_requested"].includes(p.status)
  ).length;

  const chartData = Object.entries(analytics?.properties_by_status ?? {}).map(([k, v]) => ({
    label: k.replace(/_/g, " "),
    value: v,
  }));

  const filteredUsers = users.filter((u) => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      u.display_name.toLowerCase().includes(q) ||
      u.roles.join(" ").toLowerCase().includes(q) ||
      u.account_status.toLowerCase().includes(q)
    );
  });

  const filteredAudit = auditEvents.filter((ev) => {
    const q = auditSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      ev.id.toLowerCase().includes(q) ||
      ev.action.toLowerCase().includes(q) ||
      ev.resource_type.toLowerCase().includes(q) ||
      ev.outcome.toLowerCase().includes(q) ||
      (ev.actor_user_id ?? "").toLowerCase().includes(q) ||
      (ev.reason_code ?? "").toLowerCase().includes(q)
    );
  });

  return (
    <AppShell
      variant="admin"
      portalTag="Operations Console"
      portalTitle="Command Center"
      userName={profile?.display_name ?? "Admin"}
      userRoleLabel="Administrator"
      activeId={tab}
      onSelect={(id) => setTab(id as AdminTab)}
      items={[
        {
          id: "overview",
          label: "Overview & Analytics",
          icon: <LayoutDashboard size={16} />,
          group: "Operations",
        },
        {
          id: "queue",
          label: "Review & Acquisitions",
          icon: <ClipboardCheck size={16} />,
          badge: properties.length,
          group: "Operations",
        },
        {
          id: "engagement",
          label: "Buyer Visits & AI",
          icon: <Sparkles size={16} />,
          group: "Operations",
        },
        {
          id: "auctions",
          label: "Auction Control",
          icon: <Gavel size={16} />,
          badge: auctions.length,
          group: "Operations",
        },
        {
          id: "transactions",
          label: "Transactions",
          icon: <Receipt size={16} />,
          badge: transactions.length,
          group: "Operations",
        },
        {
          id: "users",
          label: "User Governance",
          icon: <Users size={16} />,
          badge: users.length,
          group: "Governance",
        },
        {
          id: "audit",
          label: "Audit Log",
          icon: <ShieldAlert size={16} />,
          badge: auditEvents.length,
          group: "Governance",
        },
      ]}
      quickSummary={
        <>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <span>Pending Reviews</span>
            <strong className="tabular-nums">{pendingReviewsCount}</strong>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <span>Active Auctions</span>
            <strong className="tabular-nums">{analytics?.active_auctions ?? 0}</strong>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <span>Audit Events</span>
            <strong className="tabular-nums">{auditEvents.length}</strong>
          </div>
        </>
      }
    >
      <PageTransition>
        <div style={{ marginBottom: "20px" }}>
          <h1 className="page-title">Admin Command Center</h1>
          <p className="section-desc" style={{ marginTop: "4px" }}>
            Underwrite submissions, manage live auctions, advance closing milestones, and audit
            platform governance.
          </p>
        </div>

        {analytics && (
          <StaggerGrid className="kpi-grid" style={{ marginBottom: "20px" }}>
            <StaggerItem>
              <SpotlightCard className="kpi-tile">
                <div className="kpi-top-row">
                  <span className="kpi-label">Pending Reviews</span>
                  <span className="kpi-icon-box">
                    <ClipboardCheck size={14} />
                  </span>
                </div>
                <div className="kpi-bottom-row"><div><div className="kpi-value">
                  <AnimatedCounter value={pendingReviewsCount} />
                </div>
                <span className="kpi-sub">Of {analytics.total_properties} properties</span></div><KpiSparkline points={[18, 28, 24, 42, 38, 56, 62, 74]} color="#8b5cf6" /></div>
              </SpotlightCard>
          </StaggerItem>
            <StaggerItem>
              <SpotlightCard className="kpi-tile">
                <div className="kpi-top-row">
                  <span className="kpi-label">Active Auctions</span>
                  <span className="kpi-icon-box">
                    <Gavel size={14} />
                  </span>
                </div>
                <div className="kpi-bottom-row"><div><div className="kpi-value">
                  <AnimatedCounter value={analytics.active_auctions} />
                </div>
                <span className="kpi-sub">Of {analytics.total_auctions} total</span></div><KpiSparkline points={[30, 26, 38, 44, 52, 48, 66, 70]} color="#0ea5e9" /></div>
              </SpotlightCard>
          </StaggerItem>
            <StaggerItem>
              <SpotlightCard className="kpi-tile">
                <div className="kpi-top-row">
                  <span className="kpi-label">Total Bid Volume</span>
                  <span className="kpi-icon-box">
                    <TrendingUp size={14} />
                  </span>
                </div>
                <div className="kpi-bottom-row"><div><div className="kpi-value">
                  <AnimatedCounter value={analytics.total_bids} />
                </div>
                <span className="kpi-sub">Recorded bids</span></div><KpiSparkline points={[14, 22, 32, 28, 46, 54, 60, 78]} color="#f59e0b" /></div>
              </SpotlightCard>
          </StaggerItem>
            <StaggerItem>
              <SpotlightCard className="kpi-tile">
                <div className="kpi-top-row">
                  <span className="kpi-label">Transaction Pipeline</span>
                  <span className="kpi-icon-box">
                    <Receipt size={14} />
                  </span>
                </div>
                <div className="kpi-bottom-row"><div><div className="kpi-value">
                  <AnimatedCounter value={analytics.total_transactions} />
                </div>
                <span className="kpi-sub">{analytics.total_users} registered users</span></div><KpiSparkline points={[24, 32, 30, 40, 48, 58, 64, 72]} color="#6366f1" /></div>
              </SpotlightCard>
          </StaggerItem>
          </StaggerGrid>
        )}

        <ToastBanner type="success" message={feedback} onDismiss={() => setFeedback(null)} />
        <ToastBanner type="error" message={error} onDismiss={() => setError(null)} />

        {tab === "overview" && (
          <div style={{ display: "grid", gap: "16px" }}>
            <PipelineChart
              title="Platform Property Pipeline"
              subtitle="Live count of properties across review, acquisition, auction, and closing states"
              data={chartData}
              accentColor="#5B21B6"
            />
          </div>
        )}

        {tab === "queue" && (
          <section className="card">
            <div className="card-header">
              <div>
                <h2 className="section-heading">Property Review &amp; Acquisition Queue</h2>
                <p className="listing-meta" style={{ marginTop: "2px" }}>
                  Inspect media, verify private ownership documents, issue offers, and oversee live
                  bidding.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={busyAction}
                onClick={() => void load()}
              >
                Refresh Queue
              </button>
            </div>
            {properties.length === 0 && (
              <div className="empty-state-box">
                <p className="section-desc">No property submissions yet.</p>
              </div>
            )}
            <div style={{ display: "grid", gap: "14px" }}>
              {properties.map((p) => {
                const note = reasonInputs[p.id] ?? "Reviewed and verified documentation";
                const propAuction = findLatestAuctionForProperty(auctions, p.id);
                const propBids = propAuction ? bidsByAuction[propAuction.id] ?? [] : [];
                const propTop = propAuction ? topByAuction[propAuction.id] ?? [] : [];
                const propTx = transactions.find((t) => t.property_id === p.id);
                const bidsOpen = Boolean(expandedBidsPropId[p.id]);
                const thumb = resolvePrimaryMediaUrl(p.media);

                return (
                  <article key={p.id} className="entity-card">
                    <div className="entity-card-row">
                      <PropertyImage src={thumb} alt={p.title} className="entity-thumb" />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "flex-start",
                            gap: "8px",
                            flexWrap: "wrap",
                          }}
                        >
                          <div>
                            <strong style={{ fontSize: "0.96rem", color: "var(--ink-950)" }}>
                              {p.title}
                            </strong>
                            <div className="listing-meta">
                              {p.address_line1}, {p.city}, {p.state} {p.zip_code} ·{" "}
                              {p.property_type}
                            </div>
                          </div>
                          <StatusBadge
                            status={p.status === "under_contract" ? "sold" : p.status}
                          />
                        </div>

                        <div className="valuation-strip tabular-nums">
                          <span>
                            <span style={{ color: "var(--ink-500)" }}>Asking: </span>
                            <strong>{formatUsd(p.asking_price_cents)}</strong>
                          </span>
                          {p.offer_amount_cents && (
                            <span>
                              <span style={{ color: "var(--ink-500)" }}>Offer: </span>
                              <strong style={{ color: "var(--emerald-text)" }}>
                                {formatUsd(p.offer_amount_cents)}
                              </strong>
                            </span>
                          )}
                          {getAiSuggestedPriceUsd(p) != null && (
                            <span>
                              <span style={{ color: "var(--ink-500)" }}>AI Suggested Price: </span>
                              <strong style={{ color: "#5b21b6" }} className="tabular-nums">
                                ${getAiSuggestedPriceUsd(p)!.toLocaleString()}
                              </strong>
                            </span>
                          )}
                          <span>
                            <span style={{ color: "var(--ink-500)" }}>Media: </span>
                            <strong>{p.media.length}</strong>
                          </span>
                          <span>
                            <span style={{ color: "var(--ink-500)" }}>Private Docs: </span>
                            <strong>{p.documents.length}</strong>
                          </span>
                          {p.acquisition_evidence_ref && (
                            <span className="font-mono" style={{ fontSize: "0.76rem" }}>
                              Ref: {p.acquisition_evidence_ref}
                            </span>
                          )}
                        </div>

                        {p.review_notes && (
                          <div
                            style={{
                              marginTop: "10px",
                              padding: "8px 12px",
                              borderRadius: "8px",
                              background: "var(--bg-subtle)",
                              border: "1px solid var(--border-hairline)",
                              fontSize: "0.82rem",
                              color: "var(--ink-800)",
                            }}
                          >
                            <strong>Review &amp; Seller Notes:</strong> {p.review_notes}
                          </div>
                        )}

                        {p.documents.length > 0 && (
                          <div
                            style={{
                              display: "flex",
                              gap: "6px",
                              flexWrap: "wrap",
                              marginTop: "10px",
                              alignItems: "center",
                            }}
                          >
                            <span className="kpi-label" style={{ marginRight: "4px" }}>
                              Vault Docs:
                            </span>
                            {p.documents.map((doc) =>
                              doc.has_attachment && token ? (
                                <button
                                  key={doc.id}
                                  type="button"
                                  className="btn btn-outline btn-sm"
                                  style={{ padding: "3px 10px", fontSize: "0.75rem" }}
                                  onClick={() =>
                                    void downloadAdminPropertyDocument(
                                      token,
                                      p.id,
                                      doc.id,
                                      doc.file_name ?? `${doc.category}.pdf`
                                    ).catch((err) =>
                                      setError(
                                        err instanceof Error ? err.message : "Download failed."
                                      )
                                    )
                                  }
                                >
                                  <Download size={11} />
                                  <span>
                                    {doc.file_name ?? doc.category.replace(/_/g, " ")} (
                                    {doc.category.replace(/_/g, " ")})
                                  </span>
                                </button>
                              ) : (
                                <span key={doc.id} className="role-chip">
                                  <FileText size={11} style={{ marginRight: "4px" }} />
                                  {doc.category.replace(/_/g, " ")}
                                </span>
                              )
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {propAuction && (
                      <div
                        style={{
                          marginTop: "12px",
                          padding: "12px 14px",
                          borderRadius: "8px",
                          background: "var(--bg-subtle)",
                          border: "1px solid var(--border-hairline)",
                          fontSize: "0.82rem",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            flexWrap: "wrap",
                            gap: "8px",
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                            <strong>Auction Oversight</strong>
                            <StatusBadge status={propAuction.status} />
                            <span>
                              Highest:{" "}
                              <strong className="tabular-nums">
                                {propAuction.current_highest_bid_cents
                                  ? formatUsd(propAuction.current_highest_bid_cents)
                                  : "None"}
                              </strong>{" "}
                              ({propBids.length} {propBids.length === 1 ? "bid" : "bids"})
                            </span>
                          </div>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={() =>
                              setExpandedBidsPropId((prev) => ({
                                ...prev,
                                [p.id]: !prev[p.id],
                              }))
                            }
                          >
                            <span>{bidsOpen ? "Hide Bid Oversight" : "Inspect Bids & Top 3"}</span>
                            {bidsOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                          </button>
                        </div>

                        {bidsOpen && (
                          <div style={{ marginTop: "10px", display: "grid", gap: "10px" }}>
                            {propTop.length > 0 && (
                              <div>
                                <div className="kpi-label" style={{ marginBottom: "6px" }}>
                                  Top 3 Ranked Bidders
                                </div>
                                <div style={{ display: "grid", gap: "5px" }}>
                                  {propTop.map((rb) => (
                                    <div
                                      key={`${rb.rank}-${rb.bidder_alias}-${rb.created_at}`}
                                      style={{
                                        display: "flex",
                                        justifyContent: "space-between",
                                        padding: "6px 10px",
                                        borderRadius: "6px",
                                        background: "#ffffff",
                                        border: "1px solid var(--border-hairline)",
                                      }}
                                    >
                                      <span>
                                        <strong>
                                          #{rb.rank} {rb.bidder_alias}
                                        </strong>{" "}
                                        <span className="listing-meta tabular-nums">
                                          · {new Date(rb.created_at).toLocaleTimeString()}
                                        </span>
                                      </span>
                                      <strong className="tabular-nums">
                                        {formatUsd(rb.amount_cents)}
                                      </strong>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}

                            {propBids.length > 0 && (
                              <div>
                                <div className="kpi-label" style={{ marginBottom: "6px" }}>
                                  All Bids ({propBids.length})
                                </div>
                                <div
                                  style={{
                                    maxHeight: "170px",
                                    overflowY: "auto",
                                    display: "grid",
                                    gap: "4px",
                                  }}
                                >
                                  {propBids.map((b) => (
                                    <div
                                      key={b.id}
                                      style={{
                                        display: "flex",
                                        justifyContent: "space-between",
                                        alignItems: "center",
                                        padding: "6px 10px",
                                        borderRadius: "6px",
                                        background: "#ffffff",
                                        border: "1px solid var(--border-hairline)",
                                      }}
                                    >
                                      <span>
                                        <strong>{b.bidder_alias}</strong> ·{" "}
                                        <span className="listing-meta tabular-nums">
                                          {new Date(b.created_at).toLocaleString()}
                                        </span>
                                      </span>
                                      <strong className="tabular-nums">
                                        {formatUsd(b.amount_cents)}
                                      </strong>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        {propTx && (
                          <p
                            style={{
                              margin: "8px 0 0",
                              color: "var(--emerald-text)",
                              fontWeight: 600,
                            }}
                          >
                            Transaction: {formatUsd(propTx.agreed_amount_cents)} ({propTx.status}) —{" "}
                            {propTx.milestone_note}
                          </p>
                        )}
                      </div>
                    )}

                    {token &&
                      ["submitted", "under_review", "approved_for_negotiation"].includes(p.status) && (
                        <div
                          style={{
                            marginTop: "12px",
                            padding: "10px 12px",
                            borderRadius: "8px",
                            background: "var(--surface-muted, #faf8ff)",
                            border: "1px solid var(--border)",
                            display: "flex",
                            gap: "8px",
                            flexWrap: "wrap",
                            alignItems: "center",
                          }}
                        >
                          <span className="kpi-label" style={{ marginRight: "4px" }}>
                            Verification Checklist:
                          </span>
                          <button
                            type="button"
                            className={`btn btn-sm ${p.docs_verified ? "btn-secondary" : "btn-primary"}`}
                            disabled={busyAction || Boolean(p.docs_verified)}
                            onClick={() =>
                              void runAction(
                                () => verifyAdminPropertyDocuments(token, p.id),
                                "Property documents marked as verified."
                              )
                            }
                          >
                            {p.docs_verified ? "✓ Document Verified" : "1. Document Verified"}
                          </button>
                          <button
                            type="button"
                            className={`btn btn-sm ${p.site_visit_verified ? "btn-secondary" : "btn-primary"}`}
                            disabled={
                              busyAction || !p.docs_verified || Boolean(p.site_visit_verified)
                            }
                            onClick={() =>
                              void runAction(
                                () => verifyAdminPropertySiteVisit(token, p.id),
                                "Site visit marked as verified."
                              )
                            }
                          >
                            {p.site_visit_verified ? "✓ Site Visit Verified" : "2. Site Visit Verified"}
                          </button>
                          <button
                            type="button"
                            className={`btn btn-sm ${p.is_showcase_listing ? "btn-secondary" : "btn-primary"}`}
                            disabled={
                              busyAction ||
                              !p.docs_verified ||
                              !p.site_visit_verified ||
                              Boolean(p.is_showcase_listing)
                            }
                            onClick={() =>
                              void runAction(
                                () => publishAdminShowcase(token, p.id, true),
                                "Listed without cost for buyer visits & quotations."
                              )
                            }
                          >
                            {p.is_showcase_listing
                              ? "✓ Listed Without Cost (Buyer Visits Open)"
                              : "3. List Property Without Cost"}
                          </button>
                        </div>
                      )}

                    {token && (
                      <div
                        style={{
                          display: "flex",
                          gap: "8px",
                          flexWrap: "wrap",
                          marginTop: "12px",
                          alignItems: "center",
                        }}
                      >
                        {p.status === "submitted" &&
                          Boolean(
                            p.docs_verified && p.site_visit_verified && p.is_showcase_listing
                          ) && (
                            <>
                            <input
                              className="input"
                              style={{ maxWidth: "260px" }}
                              placeholder="Review reason / request..."
                              value={reasonInputs[p.id] ?? ""}
                              onChange={(e) =>
                                setReasonInputs((prev) => ({ ...prev, [p.id]: e.target.value }))
                              }
                            />
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={busyAction}
                              onClick={() =>
                                void runAction(
                                  () =>
                                    reviewPropertyDecision(
                                      token,
                                      p.id,
                                      "approve_for_negotiation",
                                      note
                                    ),
                                  "Approved for negotiation."
                                )
                              }
                            >
                              Approve for Negotiation
                            </button>
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              disabled={busyAction}
                              onClick={() =>
                                void runAction(
                                  () =>
                                    reviewPropertyDecision(
                                      token,
                                      p.id,
                                      "request_information",
                                      note
                                    ),
                                  "Requested additional information."
                                )
                              }
                            >
                              Request Info
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              disabled={busyAction}
                              onClick={() =>
                                setConfirmState({
                                  title: `Reject "${p.title}"?`,
                                  description: `Rejection reason: "${note}"`,
                                  confirmLabel: "Reject Submission",
                                  danger: true,
                                  onConfirm: () => {
                                    setConfirmState(null);
                                    void runAction(
                                      () => reviewPropertyDecision(token, p.id, "reject", note),
                                      "Submission rejected."
                                    );
                                  },
                                })
                              }
                            >
                              Reject
                            </button>
                          </>
                        )}
                        {(p.status === "offer_rejected" || p.status === "withdrawn") && (
                          <div
                            style={{
                              flexBasis: "100%",
                              marginTop: "6px",
                              padding: "8px 12px",
                              borderRadius: "8px",
                              background: "var(--danger-bg)",
                              border: "1px solid var(--danger-border)",
                              color: "var(--danger-text)",
                              fontSize: "0.82rem",
                              fontWeight: 600,
                            }}
                          >
                            {p.status === "offer_rejected"
                              ? "Offer Rejected by Seller — You can send a revised cash offer below."
                              : "Withdrawn by Seller — This property submission was withdrawn."}
                          </div>
                        )}
                        {(p.status === "approved_for_negotiation" || p.status === "offer_rejected") && (() => {
                          const checklistComplete = Boolean(
                            p.docs_verified && p.site_visit_verified && p.is_showcase_listing
                          );
                          return (
                            <>
                              <input
                                type="number"
                                className="input"
                                style={{ maxWidth: "155px" }}
                                disabled={!checklistComplete}
                                placeholder={`Offer USD (e.g. ${Math.round(p.asking_price_cents / 100)})`}
                                value={offerInputs[p.id] ?? String(Math.round(p.asking_price_cents / 100))}
                                onChange={(e) =>
                                  setOfferInputs((prev) => ({ ...prev, [p.id]: e.target.value }))
                                }
                              />
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                disabled={busyAction || !checklistComplete}
                                title={
                                  checklistComplete
                                    ? "Send offer to seller"
                                    : "Complete all 3 Verification Checklist steps first"
                                }
                                onClick={() => {
                                  const usd = Number(
                                    offerInputs[p.id] ?? Math.round(p.asking_price_cents / 100)
                                  );
                                  if (!Number.isFinite(usd) || usd <= 0) {
                                    setError("Enter a valid offer amount in USD.");
                                    return;
                                  }
                                  void runAction(
                                    () =>
                                      sendAdminOffer(
                                        token,
                                        p.id,
                                        Math.round(usd * 100),
                                        "Negotiated offer based on underwriting & buyer feedback."
                                      ),
                                    `Sent offer of $${usd.toLocaleString()} to seller.`
                                  );
                                }}
                              >
                                Send Offer to Seller
                              </button>
                              {!checklistComplete && (
                                <span className="section-desc" style={{ fontSize: "0.76rem" }}>
                                  (Complete step 3: List Property Without Cost to unlock Send Offer)
                                </span>
                              )}
                              {!p.is_showcase_listing && (
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  disabled={busyAction}
                                  onClick={() =>
                                    void runAction(
                                      () =>
                                        recordAdminAcquisition(
                                          token,
                                          p.id,
                                          `ACQ-${p.id.slice(0, 6)}`
                                        ),
                                      "Seller offer accepted & approved for listing."
                                    )
                                  }
                                >
                                  Accept Seller Offer &amp; Approve Listing
                                </button>
                              )}
                            </>
                          );
                        })()}
                        {p.status === "offer_sent" && (
                          <div
                            style={{
                              flexBasis: "100%",
                              padding: "8px 12px",
                              borderRadius: "8px",
                              background: "var(--surface-muted, #faf8ff)",
                              border: "1px solid #ddd6fe",
                              color: "#5b21b6",
                              fontSize: "0.82rem",
                              fontWeight: 600,
                            }}
                          >
                            Offer of{" "}
                            {p.offer_amount_cents
                              ? formatUsd(p.offer_amount_cents)
                              : "negotiated price"}{" "}
                            sent to Seller — awaiting Seller acceptance before setting final price
                            &amp; starting auction.
                          </div>
                        )}
                        {p.status === "offer_accepted" && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={busyAction}
                            onClick={() =>
                              void runAction(
                                () =>
                                  recordAdminAcquisition(token, p.id, `ACQ-${p.id.slice(0, 6)}`),
                                "Acquisition recorded & approved for listing."
                              )
                            }
                          >
                            Record Acquisition &amp; Approve Listing
                          </button>
                        )}
                        {p.status === "approved_for_listing" &&
                          (propAuction?.status === "scheduled" ? (
                            <>
                              <select
                                className="input"
                                style={{ maxWidth: "170px" }}
                                aria-label="Auction duration"
                                value={
                                  durationInputs[p.id] ??
                                  Math.max(
                                    1,
                                    Math.round(
                                      (new Date(propAuction.ends_at).getTime() -
                                        new Date(propAuction.starts_at).getTime()) /
                                        60000
                                    )
                                  )
                                }
                                onChange={(e) =>
                                  setDurationInputs((prev) => ({
                                    ...prev,
                                    [p.id]: Number(e.target.value),
                                  }))
                                }
                              >
                                <option value={1}>1 Min (Quick Test)</option>
                                <option value={5}>5 Minutes</option>
                                <option value={15}>15 Minutes</option>
                                <option value={60}>1 Hour</option>
                                <option value={1440}>24 Hours</option>
                                <option value={2880}>48 Hours</option>
                              </select>
                              <input
                                type="datetime-local"
                                className="input"
                                style={{ maxWidth: "215px" }}
                                aria-label={`Edit scheduled start time for ${p.title}`}
                                value={
                                  scheduleInputs[p.id] ??
                                  toLocalDateTimeInputValue(propAuction.starts_at)
                                }
                                onChange={(e) =>
                                  setScheduleInputs((prev) => ({
                                    ...prev,
                                    [p.id]: e.target.value,
                                  }))
                                }
                              />
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                disabled={busyAction}
                                onClick={() => {
                                  const raw =
                                    scheduleInputs[p.id] ??
                                    toLocalDateTimeInputValue(propAuction.starts_at);
                                  if (!raw) return;
                                  const iso = new Date(raw).toISOString();
                                  void runAction(
                                    () =>
                                      updateAdminAuctionSchedule(
                                        token,
                                        propAuction.id,
                                        iso,
                                        durationInputs[p.id]
                                      ),
                                    "Scheduled auction updated."
                                  );
                                }}
                              >
                                Update Schedule
                              </button>
                              <button
                                type="button"
                                className="btn btn-danger btn-sm"
                                disabled={busyAction}
                                onClick={() =>
                                  void runAction(
                                    () => deleteAdminAuctionSchedule(token, propAuction.id),
                                    "Scheduled auction deleted."
                                  )
                                }
                              >
                                Delete Schedule
                              </button>
                            </>
                          ) : (() => {
                            const aiSuggestedUsd = getAiSuggestedPriceUsd(p);
                            const startVal =
                              startingPriceInputs[p.id] ??
                              String(aiSuggestedUsd ?? Math.round(p.asking_price_cents / 100));
                            return (
                              <>
                                <div
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: "6px",
                                    flexWrap: "wrap",
                                  }}
                                >
                                  <span
                                    className="role-chip"
                                    style={{
                                      background: aiSuggestedUsd != null ? "#f5f3ff" : undefined,
                                      color: aiSuggestedUsd != null ? "#5b21b6" : undefined,
                                      borderColor: aiSuggestedUsd != null ? "#ddd6fe" : undefined,
                                    }}
                                  >
                                    {aiSuggestedUsd != null
                                      ? `AI Suggested Price: $${aiSuggestedUsd.toLocaleString()}`
                                      : "Starting Price ($)"}
                                  </span>
                                  <input
                                    type="number"
                                    className="input"
                                    style={{ maxWidth: "150px" }}
                                    aria-label={`Starting auction price USD for ${p.title}`}
                                    value={startVal}
                                    onChange={(e) =>
                                      setStartingPriceInputs((prev) => ({
                                        ...prev,
                                        [p.id]: e.target.value,
                                      }))
                                    }
                                    placeholder={String(Math.round(p.asking_price_cents / 100))}
                                  />
                                  {aiSuggestedUsd != null &&
                                    startingPriceInputs[p.id] !== undefined &&
                                    startingPriceInputs[p.id] !== String(aiSuggestedUsd) && (
                                      <button
                                        type="button"
                                        className="btn btn-secondary btn-sm"
                                        onClick={() =>
                                          setStartingPriceInputs((prev) => ({
                                            ...prev,
                                            [p.id]: String(aiSuggestedUsd),
                                          }))
                                        }
                                      >
                                        Use AI (${aiSuggestedUsd.toLocaleString()})
                                      </button>
                                    )}
                                </div>
                                <select
                                  className="input"
                                  style={{ maxWidth: "170px" }}
                                  aria-label="Auction duration"
                                  value={durationInputs[p.id] ?? 2880}
                                  onChange={(e) =>
                                    setDurationInputs((prev) => ({
                                      ...prev,
                                      [p.id]: Number(e.target.value),
                                    }))
                                  }
                                >
                                  <option value={1}>1 Min (Quick Test)</option>
                                  <option value={5}>5 Minutes</option>
                                  <option value={15}>15 Minutes</option>
                                  <option value={60}>1 Hour</option>
                                  <option value={1440}>24 Hours</option>
                                  <option value={2880}>48 Hours</option>
                                </select>
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  disabled={busyAction}
                                  onClick={() =>
                                    void initiateAuctionLaunch(p, durationInputs[p.id] ?? 2880)
                                  }
                                >
                                  Launch Auction
                                </button>
                                <input
                                  type="datetime-local"
                                  className="input"
                                  style={{ maxWidth: "215px" }}
                                  aria-label={`Schedule start time for ${p.title}`}
                                  value={scheduleInputs[p.id] ?? ""}
                                  onChange={(e) =>
                                    setScheduleInputs((prev) => ({
                                      ...prev,
                                      [p.id]: e.target.value,
                                    }))
                                  }
                                />
                                <button
                                  type="button"
                                  className="btn btn-outline btn-sm"
                                  disabled={busyAction || !scheduleInputs[p.id]}
                                  onClick={() => {
                                    const raw = scheduleInputs[p.id];
                                    if (!raw) return;
                                    const iso = new Date(raw).toISOString();
                                    void initiateAuctionLaunch(p, durationInputs[p.id] ?? 2880, iso);
                                  }}
                                >
                                  Schedule Auction
                                </button>
                              </>
                            );
                          })())}
                        {p.status === "auction_active" &&
                          propAuction &&
                          (propAuction.status === "active" || propAuction.status === "paused") && (
                            <>
                              <select
                                className="input"
                                style={{ maxWidth: "170px" }}
                                aria-label={`Reschedule duration for ${p.title}`}
                                value={
                                  durationInputs[p.id] ??
                                  Math.max(
                                    1,
                                    Math.round(
                                      (new Date(propAuction.ends_at).getTime() -
                                        new Date(propAuction.starts_at).getTime()) /
                                        60000
                                    )
                                  )
                                }
                                onChange={(e) =>
                                  setDurationInputs((prev) => ({
                                    ...prev,
                                    [p.id]: Number(e.target.value),
                                  }))
                                }
                              >
                                <option value={1}>1 Min (Quick Test)</option>
                                <option value={5}>5 Minutes</option>
                                <option value={15}>15 Minutes</option>
                                <option value={60}>1 Hour</option>
                                <option value={1440}>24 Hours</option>
                                <option value={2880}>48 Hours</option>
                              </select>
                              <input
                                type="datetime-local"
                                className="input"
                                style={{ maxWidth: "215px" }}
                                aria-label={`Reschedule start time for ${p.title}`}
                                value={
                                  scheduleInputs[p.id] ??
                                  toLocalDateTimeInputValue(propAuction.starts_at)
                                }
                                onChange={(e) =>
                                  setScheduleInputs((prev) => ({
                                    ...prev,
                                    [p.id]: e.target.value,
                                  }))
                                }
                              />
                              <button
                                type="button"
                                className="btn btn-outline btn-sm"
                                disabled={busyAction}
                                onClick={() => {
                                  const raw =
                                    scheduleInputs[p.id] ??
                                    toLocalDateTimeInputValue(propAuction.starts_at);
                                  if (!raw) return;
                                  void runAction(
                                    () =>
                                      updateAdminAuctionSchedule(
                                        token,
                                        propAuction.id,
                                        new Date(raw).toISOString(),
                                        durationInputs[p.id]
                                      ),
                                    "Auction rescheduled."
                                  );
                                }}
                              >
                                Reschedule Auction
                              </button>
                              <button
                                type="button"
                                className="btn btn-danger btn-sm"
                                disabled={busyAction}
                                onClick={() =>
                                  setConfirmState({
                                    title: "Cancel Active Auction?",
                                    description:
                                      "Cancelling ends the active auction immediately and returns the property to Approved For Listing.",
                                    confirmLabel: "Cancel Auction",
                                    danger: true,
                                    onConfirm: () => {
                                      setConfirmState(null);
                                      void runAction(
                                        () =>
                                          cancelAdminAuction(
                                            token,
                                            propAuction.id,
                                            "Admin cancelled active auction"
                                          ),
                                        "Auction cancelled."
                                      );
                                    },
                                  })
                                }
                              >
                                Cancel Auction
                              </button>
                            </>
                          )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {tab === "engagement" && token && (
          <AdminEngagementPanel
            token={token}
            properties={properties}
            onRefreshDashboard={load}
          />
        )}

        {tab === "auctions" && (
          <section className="card">
            <div className="card-header">
              <div>
                <h2 className="section-heading">Auction Control Room</h2>
                <p className="listing-meta" style={{ marginTop: "2px" }}>
                  Pause, resume, finalize, or cancel live auctions with audit-logged controls.
                </p>
              </div>
            </div>
            {auctions.length === 0 ? (
              <div className="empty-state-box">
                <p className="section-desc">No auctions have been created yet.</p>
              </div>
            ) : (
              <div style={{ display: "grid", gap: "12px" }}>
                {auctions.map((a) => {
                  const prop = properties.find((p) => p.id === a.property_id);
                  const aucBids = bidsByAuction[a.id] ?? [];
                  return (
                    <div key={a.id} className="entity-card">
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "flex-start",
                          flexWrap: "wrap",
                          gap: "12px",
                        }}
                      >
                        <div style={{ flex: 1, minWidth: "240px" }}>
                          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                            <strong>{prop?.title ?? `Auction ${a.id.slice(0, 8)}`}</strong>
                            <StatusBadge status={a.status} />
                            <span className="tabular-nums" style={{ fontSize: "0.84rem" }}>
                              Highest:{" "}
                              <strong>
                                {a.current_highest_bid_cents
                                  ? formatUsd(a.current_highest_bid_cents)
                                  : "None"}
                              </strong>{" "}
                              ({aucBids.length} {aucBids.length === 1 ? "bid" : "bids"})
                            </span>
                          </div>
                          {a.status === "scheduled" && (
                            <div style={{ marginTop: "8px" }}>
                              <div className="listing-meta tabular-nums">
                                Scheduled Start:{" "}
                                <strong>{new Date(a.starts_at).toLocaleString()}</strong> · Ends{" "}
                                {new Date(a.ends_at).toLocaleString()}
                              </div>
                            </div>
                          )}
                          {aucBids.length > 0 && (
                            <div style={{ marginTop: "8px" }}>
                              <div className="listing-meta tabular-nums">
                                Leading Bidder: <strong>{aucBids[0].bidder_alias}</strong> ·{" "}
                                {formatUsd(aucBids[0].amount_cents)} · Ends{" "}
                                {new Date(a.ends_at).toLocaleString()}
                              </div>
                            </div>
                          )}
                        </div>
                        {token && (
                          <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                            {a.status === "scheduled" && (
                              <>
                                <input
                                  type="datetime-local"
                                  className="input"
                                  style={{ maxWidth: "215px" }}
                                  aria-label={`Control room schedule time for ${prop?.title ?? a.id}`}
                                  value={
                                    scheduleInputs[a.id] ?? toLocalDateTimeInputValue(a.starts_at)
                                  }
                                  onChange={(e) =>
                                    setScheduleInputs((prev) => ({
                                      ...prev,
                                      [a.id]: e.target.value,
                                    }))
                                  }
                                />
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  disabled={busyAction}
                                  onClick={() => {
                                    const raw =
                                      scheduleInputs[a.id] ??
                                      toLocalDateTimeInputValue(a.starts_at);
                                    if (!raw) return;
                                    void runAction(
                                      () =>
                                        updateAdminAuctionSchedule(
                                          token,
                                          a.id,
                                          new Date(raw).toISOString()
                                        ),
                                      "Scheduled auction updated."
                                    );
                                  }}
                                >
                                  Update Schedule
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-danger btn-sm"
                                  disabled={busyAction}
                                  onClick={() =>
                                    void runAction(
                                      () => deleteAdminAuctionSchedule(token, a.id),
                                      "Scheduled auction deleted."
                                    )
                                  }
                                >
                                  Delete Schedule
                                </button>
                              </>
                            )}
                            {a.status === "active" && (
                              <>
                                <button
                                  type="button"
                                  className="btn btn-outline btn-sm"
                                  disabled={busyAction}
                                  onClick={() =>
                                    void runAction(
                                      () => pauseAdminAuction(token, a.id, "Admin paused auction"),
                                      "Auction paused."
                                    )
                                  }
                                >
                                  Pause
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  disabled={busyAction}
                                  onClick={() =>
                                    setConfirmState({
                                      title: "Finalize Auction & Select Winner?",
                                      description:
                                        "Finalizing closes bidding immediately and locks in the highest bidder.",
                                      confirmLabel: "Finalize Auction",
                                      onConfirm: () => {
                                        setConfirmState(null);
                                        void runAction(
                                          () => finalizeAdminAuction(token, a.id),
                                          "Auction finalized & winner selected."
                                        );
                                      },
                                    })
                                  }
                                >
                                  Finalize &amp; Select Winner
                                </button>
                              </>
                            )}
                            {a.status === "paused" && (
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                disabled={busyAction}
                                onClick={() =>
                                  void runAction(
                                    () => resumeAdminAuction(token, a.id, "Admin resumed auction"),
                                    "Auction resumed."
                                  )
                                }
                              >
                                Resume
                              </button>
                            )}
                            {(a.status === "active" || a.status === "paused") && (
                              <>
                                <input
                                  type="datetime-local"
                                  className="input"
                                  style={{ maxWidth: "215px" }}
                                  aria-label={`Reschedule time for ${prop?.title ?? a.id}`}
                                  value={
                                    scheduleInputs[a.id] ?? toLocalDateTimeInputValue(a.starts_at)
                                  }
                                  onChange={(e) =>
                                    setScheduleInputs((prev) => ({
                                      ...prev,
                                      [a.id]: e.target.value,
                                    }))
                                  }
                                />
                                <button
                                  type="button"
                                  className="btn btn-outline btn-sm"
                                  disabled={busyAction}
                                  onClick={() => {
                                    const raw =
                                      scheduleInputs[a.id] ??
                                      toLocalDateTimeInputValue(a.starts_at);
                                    if (!raw) return;
                                    void runAction(
                                      () =>
                                        updateAdminAuctionSchedule(
                                          token,
                                          a.id,
                                          new Date(raw).toISOString()
                                        ),
                                      "Auction rescheduled."
                                    );
                                  }}
                                >
                                  Reschedule Auction
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-danger btn-sm"
                                  disabled={busyAction}
                                onClick={() =>
                                  setConfirmState({
                                    title: "Cancel Auction?",
                                    description:
                                      "Cancelling stops bidding and restores the property to approved listing status.",
                                    confirmLabel: "Cancel Auction",
                                    danger: true,
                                    onConfirm: () => {
                                      setConfirmState(null);
                                      void runAction(
                                        () =>
                                          cancelAdminAuction(token, a.id, "Admin cancelled auction"),
                                        "Auction cancelled."
                                      );
                                    },
                                  })
                                }
                              >
                                Cancel
                              </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {tab === "transactions" && (
          <section className="card">
            <div className="card-header">
              <div>
                <h2 className="section-heading">Post-Auction Transactions &amp; Closing</h2>
                <p className="listing-meta" style={{ marginTop: "2px" }}>
                  Advance buyer closing milestones with verified staff audit notes.
                </p>
              </div>
            </div>
            {transactions.length === 0 ? (
              <div className="empty-state-box">
                <p className="section-desc">No transactions created yet.</p>
              </div>
            ) : (
              <div style={{ display: "grid", gap: "12px" }}>
                {transactions.map((tx) => {
                  const prop = properties.find((p) => p.id === tx.property_id);
                  return (
                    <div
                      key={tx.id}
                      className="entity-card"
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: "12px",
                      }}
                    >
                      <div>
                        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                          <span className="font-mono" style={{ fontSize: "0.78rem", color: "var(--ink-500)" }}>
                            {tx.id.slice(0, 8)}
                          </span>
                          <strong>{prop?.title ?? "Property Transaction"}</strong>
                          <strong className="tabular-nums" style={{ color: "var(--emerald-text)" }}>
                            {formatUsd(tx.agreed_amount_cents)}
                          </strong>
                          <StatusBadge status={tx.status} />
                        </div>
                        <div className="listing-meta" style={{ marginTop: "4px" }}>
                          {tx.milestone_note}
                        </div>
                      </div>
                      {token && tx.status !== "completed" && (
                        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            disabled={busyAction}
                            onClick={() =>
                              void runAction(
                                () =>
                                  updateTransactionMilestone(
                                    token,
                                    tx.id,
                                    "contract_sent",
                                    "Purchase agreement sent to winning bidder"
                                  ),
                                "Marked Contract Sent."
                              )
                            }
                          >
                            Contract Sent
                          </button>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            disabled={busyAction}
                            onClick={() =>
                              void runAction(
                                () =>
                                  updateTransactionMilestone(
                                    token,
                                    tx.id,
                                    "closing_in_progress",
                                    "Inspection, title, and closing docs in progress"
                                  ),
                                "Marked Closing In Progress."
                              )
                            }
                          >
                            Closing In Progress
                          </button>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={busyAction}
                            onClick={() =>
                              void runAction(
                                () =>
                                  updateTransactionMilestone(
                                    token,
                                    tx.id,
                                    "completed",
                                    "Closing confirmed by authorized staff"
                                  ),
                                "Closing Completed."
                              )
                            }
                          >
                            Mark Completed
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {tab === "users" && (
          <section className="card">
            <div className="card-header">
              <div>
                <h2 className="section-heading">User &amp; Role Governance</h2>
                <p className="listing-meta" style={{ marginTop: "2px" }}>
                  Search accounts, review assigned roles, and manage access status.
                </p>
              </div>
              <div style={{ position: "relative", minWidth: "240px" }}>
                <Search
                  size={14}
                  style={{
                    position: "absolute",
                    left: "10px",
                    top: "50%",
                    transform: "translateY(-50%)",
                    color: "var(--ink-400)",
                    pointerEvents: "none",
                  }}
                />
                <input
                  className="input"
                  style={{ paddingLeft: "32px" }}
                  placeholder="Search user, role, or status..."
                  aria-label="Search users"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                />
              </div>
            </div>
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Account ID</th>
                    <th>Display Name</th>
                    <th>Roles</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredUsers.map((u) => (
                    <tr key={u.id}>
                      <td className="font-mono" style={{ fontSize: "0.76rem", color: "var(--ink-500)" }}>
                        {u.id.slice(0, 8)}
                      </td>
                      <td style={{ fontWeight: 600 }}>{u.display_name}</td>
                      <td>
                        <div style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
                          {u.roles.map((r) => (
                            <span key={r} className="role-chip">
                              {r}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td>
                        <StatusBadge status={u.account_status} />
                      </td>
                      <td>
                        {token && u.id !== profile?.id && (
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            disabled={busyAction}
                            onClick={() =>
                              setConfirmState({
                                title: `${
                                  u.account_status === "active" ? "Suspend" : "Activate"
                                } ${u.display_name}?`,
                                description:
                                  "Account status changes are permanently recorded in the audit log.",
                                confirmLabel:
                                  u.account_status === "active" ? "Suspend User" : "Activate User",
                                danger: u.account_status === "active",
                                onConfirm: () => {
                                  setConfirmState(null);
                                  void runAction(
                                    () =>
                                      changeUserStatus(
                                        token,
                                        u.id,
                                        u.account_status === "active" ? "suspended" : "active",
                                        "Administrative account status review"
                                      ),
                                    "User account status updated."
                                  );
                                },
                              })
                            }
                          >
                            {u.account_status === "active" ? "Suspend" : "Activate"}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {filteredUsers.length === 0 && (
                    <tr>
                      <td colSpan={5} style={{ textAlign: "center", color: "var(--ink-500)" }}>
                        No users match &ldquo;{userSearch}&rdquo;.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {tab === "audit" && (
          <section className="card">
            <div className="card-header">
              <div>
                <h2 className="section-heading">Immutable Audit Log ({filteredAudit.length})</h2>
                <p className="listing-meta" style={{ marginTop: "2px" }}>
                  Searchable compliance trail of all system mutations and RBAC decisions.
                </p>
              </div>
              <div style={{ position: "relative", minWidth: "260px" }}>
                <Search
                  size={14}
                  style={{
                    position: "absolute",
                    left: "10px",
                    top: "50%",
                    transform: "translateY(-50%)",
                    color: "var(--ink-400)",
                    pointerEvents: "none",
                  }}
                />
                <input
                  className="input"
                  style={{ paddingLeft: "32px" }}
                  placeholder="Filter by event ID, action, outcome..."
                  aria-label="Search audit log"
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                />
              </div>
            </div>
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Event ID</th>
                    <th>Actor</th>
                    <th>Action</th>
                    <th>Resource</th>
                    <th>Outcome</th>
                    <th>Timestamp</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredAudit.map((ev) => (
                    <tr key={ev.id}>
                      <td className="font-mono" style={{ fontSize: "0.75rem", color: "var(--ink-500)" }}>
                        {ev.id.slice(0, 8)}
                      </td>
                      <td className="font-mono" style={{ fontSize: "0.75rem", color: "var(--ink-600)" }}>
                        {ev.actor_user_id ? ev.actor_user_id.slice(0, 8) : "system"}
                      </td>
                      <td>
                        <strong style={{ fontSize: "0.82rem" }}>{ev.action}</strong>
                        {ev.reason_code && (
                          <div className="listing-meta" style={{ fontSize: "0.74rem" }}>
                            {ev.reason_code}
                          </div>
                        )}
                      </td>
                      <td className="font-mono" style={{ fontSize: "0.76rem" }}>
                        {ev.resource_type}:{ev.resource_id.slice(0, 8)}
                      </td>
                      <td>
                        <StatusBadge status={ev.outcome} />
                      </td>
                      <td className="tabular-nums" style={{ color: "var(--ink-500)", whiteSpace: "nowrap" }}>
                        {new Date(ev.created_at).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                  {filteredAudit.length === 0 && (
                    <tr>
                      <td colSpan={6} style={{ textAlign: "center", color: "var(--ink-500)" }}>
                        No audit events match &ldquo;{auditSearch}&rdquo;.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {audienceModal && token && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Select Auction Buyers Based on AI Feedback"
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 1000,
              background: "rgba(15, 23, 42, 0.55)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "16px",
            }}
          >
            <div
              className="card"
              style={{
                width: "100%",
                maxWidth: "560px",
                maxHeight: "90vh",
                overflowY: "auto",
                display: "grid",
                gap: "14px",
              }}
            >
              <div>
                <h3 className="section-heading">
                  Select Auction Participants — {audienceModal.property.title}
                </h3>
                <p className="section-desc" style={{ marginTop: "4px" }}>
                  Choose who can view, participate, and bid based on Gemini AI visit feedback, or
                  open the auction to all buyers.
                </p>
              </div>

              <div
                style={{
                  padding: "10px 12px",
                  borderRadius: "8px",
                  background: "var(--surface-muted, #faf8ff)",
                  border: "1px solid #ddd6fe",
                  fontSize: "0.82rem",
                }}
              >
                <strong>AI Insight:</strong> {audienceModal.analytics.ai_grouping_insight}
              </div>

              <div
                style={{
                  padding: "10px 12px",
                  borderRadius: "8px",
                  background: "var(--bg-subtle)",
                  border: "1px solid var(--border-hairline)",
                  display: "grid",
                  gap: "8px",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
                  <span className="kpi-label">
                    {audienceModal.aiSuggestedPriceUsd != null
                      ? `AI Suggested Price: $${audienceModal.aiSuggestedPriceUsd.toLocaleString()} (Editable)`
                      : "Auction Starting Price USD"}
                  </span>
                  {audienceModal.aiSuggestedPriceUsd != null && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() =>
                        setAudienceModal((prev) =>
                          prev && prev.aiSuggestedPriceUsd != null
                            ? { ...prev, startingPriceUsd: String(prev.aiSuggestedPriceUsd) }
                            : prev
                        )
                      }
                    >
                      Use AI Price (${audienceModal.aiSuggestedPriceUsd.toLocaleString()})
                    </button>
                  )}
                </div>
                <input
                  type="number"
                  aria-label="Modal Auction Starting Price USD"
                  className="input"
                  value={audienceModal.startingPriceUsd}
                  onChange={(e) =>
                    setAudienceModal((prev) =>
                      prev ? { ...prev, startingPriceUsd: e.target.value } : null
                    )
                  }
                  placeholder="100000"
                />
              </div>

              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className={`btn btn-sm ${audienceModal.mode === "interested" ? "btn-primary" : "btn-secondary"}`}
                  onClick={() =>
                    setAudienceModal((prev) =>
                      prev
                        ? {
                            ...prev,
                            mode: "interested",
                            selectedIds: prev.analytics.interested_buyers.map((b) => b.buyer_id),
                          }
                        : null
                    )
                  }
                >
                  Interested to Buy ({audienceModal.analytics.interested_buyers.length})
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${audienceModal.mode === "interested_oscillating" ? "btn-primary" : "btn-secondary"}`}
                  onClick={() =>
                    setAudienceModal((prev) =>
                      prev
                        ? {
                            ...prev,
                            mode: "interested_oscillating",
                            selectedIds: [
                              ...prev.analytics.interested_buyers.map((b) => b.buyer_id),
                              ...prev.analytics.oscillating_buyers.map((b) => b.buyer_id),
                            ],
                          }
                        : null
                    )
                  }
                >
                  Interested + Oscillating (
                  {audienceModal.analytics.interested_buyers.length +
                    audienceModal.analytics.oscillating_buyers.length}
                  )
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${audienceModal.mode === "all" ? "btn-primary" : "btn-secondary"}`}
                  onClick={() =>
                    setAudienceModal((prev) =>
                      prev ? { ...prev, mode: "all", selectedIds: [] } : null
                    )
                  }
                >
                  All Buyers (Open Auction)
                </button>
              </div>

              {audienceModal.mode !== "all" && (
                <div style={{ display: "grid", gap: "8px" }}>
                  {[
                    ...audienceModal.analytics.interested_buyers.map((b) => ({
                      ...b,
                      tag: "Interested",
                    })),
                    ...audienceModal.analytics.oscillating_buyers.map((b) => ({
                      ...b,
                      tag: "Oscillating",
                    })),
                    ...audienceModal.analytics.not_interested_buyers.map((b) => ({
                      ...b,
                      tag: "Not Interested",
                    })),
                  ].map((b) => (
                    <label
                      key={b.buyer_id}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        padding: "8px 10px",
                        borderRadius: "6px",
                        border: "1px solid var(--border-hairline)",
                        background: "#ffffff",
                        fontSize: "0.82rem",
                        cursor: "pointer",
                      }}
                    >
                      <span style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                        <input
                          type="checkbox"
                          checked={audienceModal.selectedIds.includes(b.buyer_id)}
                          onChange={() =>
                            setAudienceModal((prev) => {
                              if (!prev) return null;
                              const exists = prev.selectedIds.includes(b.buyer_id);
                              return {
                                ...prev,
                                selectedIds: exists
                                  ? prev.selectedIds.filter((id) => id !== b.buyer_id)
                                  : [...prev.selectedIds, b.buyer_id],
                              };
                            })
                          }
                        />
                        <strong>{b.buyer_name}</strong>
                        <span className="role-chip">{b.tag}</span>
                      </span>
                      <strong className="tabular-nums">
                        Quote: ${b.quotation_usd.toLocaleString()}
                      </strong>
                    </label>
                  ))}
                </div>
              )}

              <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px" }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busyAction}
                  onClick={() => setAudienceModal(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={
                    busyAction ||
                    !Number.isFinite(Number(audienceModal.startingPriceUsd)) ||
                    Number(audienceModal.startingPriceUsd) <= 0 ||
                    (audienceModal.mode !== "all" && audienceModal.selectedIds.length === 0)
                  }
                  onClick={() => {
                    const modal = audienceModal;
                    const priceUsd = Number(modal.startingPriceUsd);
                    if (!Number.isFinite(priceUsd) || priceUsd <= 0) {
                      setError("Enter a valid starting auction price in USD.");
                      return;
                    }
                    const inviteIds = modal.mode === "all" ? undefined : modal.selectedIds;
                    setAudienceModal(null);
                    void runAction(
                      () =>
                        createAdminAuction(
                          token,
                          modal.property.id,
                          Math.round(priceUsd * 100),
                          500000,
                          modal.durationMinutes,
                          modal.startsAtIso,
                          inviteIds
                        ),
                      modal.mode === "all"
                        ? modal.startsAtIso
                          ? "Open auction scheduled."
                          : "Open auction launched."
                        : `Auction ${modal.startsAtIso ? "scheduled" : "launched"} at $${Math.round(priceUsd).toLocaleString()} for ${inviteIds?.length ?? 0} selected buyer(s).`
                    );
                  }}
                >
                  {audienceModal.startsAtIso ? "Confirm & Schedule Auction" : "Confirm & Launch Auction"}
                </button>
              </div>
            </div>
          </div>
        )}

        <ConfirmModal
          open={Boolean(confirmState)}
          title={confirmState?.title ?? ""}
          description={confirmState?.description ?? ""}
          confirmLabel={confirmState?.confirmLabel}
          danger={confirmState?.danger}
          loading={busyAction}
          onConfirm={() => confirmState?.onConfirm()}
          onCancel={() => setConfirmState(null)}
        />
      </PageTransition>
    </AppShell>
  );
}
