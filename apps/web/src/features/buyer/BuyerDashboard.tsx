import { useCallback, useEffect, useState } from "react";
import {
  Award,
  CheckCircle2,
  CheckSquare,
  Gavel,
  History,
  TrendingUp,
} from "lucide-react";
import { Link } from "react-router-dom";
import { AppShell } from "../../components/AppShell";
import {
  AnimatedCounter,
  KpiSparkline,
  SpotlightCard,
  LoadingSpinner,
  PageTransition,
  StaggerGrid,
  StaggerItem,
  ToastBanner,
} from "../../components/MotionPrimitives";
import { PropertyImage, resolvePrimaryMediaUrl } from "../../components/PropertyThumb";
import { StatusBadge } from "../../components/StatusBadge";
import {
  fetchAuctions,
  fetchMarketplaceProperties,
  fetchMyBids,
  fetchMyTransactions,
  fetchNotifications,
  findLatestAuctionForProperty,
  formatUsd,
  getAuctionWebSocketUrl,
  getEffectiveAuctionStatus,
  placeBid,
  type BidRecord,
  type NotificationItem,
  type PublicAuction,
  type PublicListing,
  type TransactionRecord,
} from "../../lib/api";
import { useAuth } from "../auth/AuthContext";

const CLOSING_STEPS = [
  { key: "provisional_win", label: "Provisional Win" },
  { key: "contract_sent", label: "Contract Sent" },
  { key: "closing_in_progress", label: "Closing / Docs" },
  { key: "completed", label: "Closed" },
];

export function BuyerDashboard() {
  const { token, profile } = useAuth();
  const [view, setView] = useState<"auctions" | "bids" | "closing">("auctions");
  const [listings, setListings] = useState<PublicListing[]>([]);
  const [auctions, setAuctions] = useState<PublicAuction[]>([]);
  const [myBids, setMyBids] = useState<BidRecord[]>([]);
  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [biddingAuctionId, setBiddingAuctionId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const [propsData, aucData, bidsData, txData, notifData] = await Promise.all([
        fetchMarketplaceProperties({}, token),
        fetchAuctions(token),
        fetchMyBids(token),
        fetchMyTransactions(token),
        fetchNotifications(token),
      ]);
      setListings(propsData);
      setAuctions(aucData);
      setMyBids(bidsData);
      setTransactions(txData);
      setNotifications(notifData);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load buyer data.");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
    const onLiveUpdate = () => void load();
    window.addEventListener("veritas:live-update", onLiveUpdate);
    return () => window.removeEventListener("veritas:live-update", onLiveUpdate);
  }, [load]);

  const watchAuctionIds = auctions
    .filter((a) => a.status === "active")
    .map((a) => a.id)
    .join(",");

  useEffect(() => {
    if (!watchAuctionIds) return;
    const sockets = watchAuctionIds.split(",").map((id) => {
      const ws = new WebSocket(getAuctionWebSocketUrl(id));
      ws.onmessage = () => {
        void load();
      };
      return ws;
    });
    return () => {
      sockets.forEach((ws) => ws.close());
    };
  }, [watchAuctionIds, load]);

  const handlePlaceBid = async (auction: PublicAuction, amountCents: number) => {
    if (!token) return;
    setError(null);
    setFeedback(null);
    if (!Number.isFinite(amountCents) || amountCents < auction.minimum_next_bid_cents) {
      setError(`Bid must be at least ${formatUsd(auction.minimum_next_bid_cents)}.`);
      return;
    }
    setBiddingAuctionId(auction.id);
    try {
      await placeBid(token, auction.id, amountCents);
      setFeedback(`Bid of ${formatUsd(amountCents)} accepted and recorded.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bid rejected.");
      void load();
    } finally {
      setBiddingAuctionId(null);
    }
  };

  const activeCount = auctions.filter((a) => getEffectiveAuctionStatus(a) === "active").length;
  const winsCount = auctions.filter((a) => a.winner_user_id === profile?.id).length;

  return (
    <AppShell
      variant="buyer"
      portalTag="Buyer & Investor"
      portalTitle="Buyer Hub"
      userName={profile?.display_name ?? "Buyer"}
      userRoleLabel="Buyer Account"
      activeId={view}
      onSelect={(id) => setView(id as "auctions" | "bids" | "closing")}
      items={[
        {
          id: "auctions",
          label: "Live Auctions",
          icon: <Gavel size={16} />,
          badge: activeCount,
          group: "Acquisitions",
        },
        {
          id: "bids",
          label: "My Bid History",
          icon: <History size={16} />,
          badge: myBids.length,
          group: "Acquisitions",
        },
        {
          id: "closing",
          label: "Closing Tracker",
          icon: <CheckSquare size={16} />,
          badge: transactions.length,
          group: "Settlement",
        },
      ]}
      quickSummary={
        <>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <span>Active Auctions</span>
            <strong className="tabular-nums">{activeCount}</strong>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <span>Won Acquisitions</span>
            <strong className="tabular-nums">{winsCount}</strong>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <span>Active Closings</span>
            <strong className="tabular-nums">{transactions.length}</strong>
          </div>
        </>
      }
    >
      <PageTransition>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-end",
            flexWrap: "wrap",
            gap: "12px",
            marginBottom: "20px",
          }}
        >
          <div>
            <h1 className="page-title">Buyer &amp; Investor Hub</h1>
            <p className="section-desc" style={{ marginTop: "4px" }}>
              Monitor live auctions, execute competitive bids, and track acquisition closings.
            </p>
          </div>
          <Link to="/" className="btn btn-outline btn-sm">
            <span>← Back to Marketplace</span>
          </Link>
        </div>

        <StaggerGrid className="kpi-grid" style={{ marginBottom: "20px" }}>
          <StaggerItem>
            <SpotlightCard className="kpi-tile">
              <div className="kpi-top-row">
                <span className="kpi-label">Active Auctions</span>
                <span className="kpi-icon-box">
                  <Gavel size={14} />
                </span>
              </div>
              <div className="kpi-bottom-row"><div><div className="kpi-value">
                <AnimatedCounter value={activeCount} />
              </div>
              <span className="kpi-sub">Open for live bidding</span></div><KpiSparkline points={[18, 28, 24, 42, 38, 56, 62, 74]} color="#8b5cf6" /></div>
            </SpotlightCard>
          </StaggerItem>
          <StaggerItem>
            <SpotlightCard className="kpi-tile">
              <div className="kpi-top-row">
                <span className="kpi-label">My Placed Bids</span>
                <span className="kpi-icon-box">
                  <TrendingUp size={14} />
                </span>
              </div>
              <div className="kpi-bottom-row"><div><div className="kpi-value">
                <AnimatedCounter value={myBids.length} />
              </div>
              <span className="kpi-sub">Submitted offers</span></div><KpiSparkline points={[30, 26, 38, 44, 52, 48, 66, 70]} color="#0ea5e9" /></div>
            </SpotlightCard>
          </StaggerItem>
          <StaggerItem>
            <SpotlightCard className="kpi-tile">
              <div className="kpi-top-row">
                <span className="kpi-label">Won Acquisitions</span>
                <span className="kpi-icon-box">
                  <Award size={14} />
                </span>
              </div>
              <div className="kpi-bottom-row"><div><div className="kpi-value">
                <AnimatedCounter value={winsCount} />
              </div>
              <span className="kpi-sub">Seller-accepted wins</span></div><KpiSparkline points={[14, 22, 32, 28, 46, 54, 60, 78]} color="#f59e0b" /></div>
            </SpotlightCard>
          </StaggerItem>
          <StaggerItem>
            <SpotlightCard className="kpi-tile">
              <div className="kpi-top-row">
                <span className="kpi-label">Active Closings</span>
                <span className="kpi-icon-box">
                  <CheckCircle2 size={14} />
                </span>
              </div>
              <div className="kpi-bottom-row"><div><div className="kpi-value">
                <AnimatedCounter value={transactions.length} />
              </div>
              <span className="kpi-sub">In settlement pipeline</span></div><KpiSparkline points={[24, 32, 30, 40, 48, 58, 64, 72]} color="#6366f1" /></div>
            </SpotlightCard>
          </StaggerItem>
        </StaggerGrid>

        <ToastBanner type="success" message={feedback} onDismiss={() => setFeedback(null)} />
        <ToastBanner type="error" message={error} onDismiss={() => setError(null)} />

        {view === "auctions" && (
          <section className="card">
            <div className="card-header">
              <div>
                <h2 className="section-heading">Live &amp; Recent Auctions</h2>
                <p className="listing-meta" style={{ marginTop: "2px" }}>
                  Execute quick-increment bids or enter the full auction room for real-time feeds.
                </p>
              </div>
              <Link to="/" className="btn btn-outline btn-sm">
                Full Marketplace
              </Link>
            </div>

            {loading ? (
              <div style={{ display: "grid", gap: "12px" }}>
                {[1, 2].map((n) => (
                  <div key={n} className="skeleton" style={{ height: "130px" }} />
                ))}
              </div>
            ) : auctions.length === 0 ? (
              <div className="empty-state-box">
                <p className="section-desc">No active auctions right now.</p>
              </div>
            ) : (
              <div style={{ display: "grid", gap: "14px" }}>
                {Array.from(new Set(auctions.map((a) => a.property_id)))
                  .map((propId) => findLatestAuctionForProperty(auctions, propId))
                  .filter((a): a is PublicAuction => Boolean(a))
                  .sort((x, y) => {
                    const startDiff =
                      new Date(y.starts_at).getTime() - new Date(x.starts_at).getTime();
                    if (startDiff !== 0) return startDiff;
                    return new Date(y.ends_at).getTime() - new Date(x.ends_at).getTime();
                  })
                  .map((a) => {
                  const prop = listings.find((l) => l.id === a.property_id);
                  const propTitle =
                    prop?.title ?? a.property_title ?? `Property ${a.property_id.slice(0, 8)}`;
                  const propCity = prop?.city ?? a.property_city;
                  const propState = prop?.state ?? a.property_state;
                  const propType = prop?.property_type ?? a.property_type;
                  const propMedia = prop?.media ?? a.property_media ?? [];
                  const thumb = resolvePrimaryMediaUrl(propMedia);
                  const isSubmitting = biddingAuctionId === a.id;
                  const hasUserBid = myBids.some((b) => b.auction_id === a.id);
                  const propertyTxIds = new Set(
                    transactions.filter((t) => t.property_id === a.property_id).map((t) => t.id)
                  );
                  const wonNotif = notifications.find(
                    (n) =>
                      n.category === "auction_won" &&
                      ((n.resource_type === "transaction" &&
                        n.resource_id &&
                        propertyTxIds.has(n.resource_id)) ||
                        (n.resource_type === "property" && n.resource_id === a.property_id))
                  );
                  const closedLossNotif = notifications.find(
                    (n) =>
                      (n.category === "bid_not_selected" || n.category === "bid_declined") &&
                      n.resource_type === "property" &&
                      n.resource_id === a.property_id
                  );
                  const effectiveStatus = getEffectiveAuctionStatus(a);
                  const cardStatusLabel =
                    effectiveStatus === "completed"
                      ? a.winner_user_id === profile?.id
                        ? "Auction Won"
                        : "Auction Closed"
                      : effectiveStatus === "no_sale"
                        ? "Auction Closed"
                        : effectiveStatus;

                  return (
                    <article key={a.id} className="entity-card">
                      <div className="entity-card-row">
                        <PropertyImage
                          src={thumb}
                          alt={propTitle}
                          className="entity-thumb"
                        />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "flex-start",
                              gap: "10px",
                              flexWrap: "wrap",
                            }}
                          >
                            <div>
                              <Link
                                to={`/properties/${a.property_id}`}
                                style={{
                                  fontWeight: 650,
                                  fontSize: "0.96rem",
                                  color: "var(--ink-950)",
                                }}
                              >
                                {propTitle}
                              </Link>
                              {(propCity || propState || propType) && (
                                <div className="listing-meta">
                                  {[
                                    propCity && propState
                                      ? `${propCity}, ${propState}`
                                      : propCity || propState,
                                    propType,
                                  ]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </div>
                              )}
                            </div>
                            <StatusBadge status={cardStatusLabel} />
                          </div>

                          <div className="valuation-strip tabular-nums">
                            <span>
                              <span style={{ color: "var(--ink-500)" }}>Starting: </span>
                              <strong>{formatUsd(a.starting_price_cents)}</strong>
                            </span>
                            <span>
                              <span style={{ color: "var(--ink-500)" }}>Current Highest: </span>
                              <strong style={{ color: "var(--emerald-text)" }}>
                                {a.current_highest_bid_cents
                                  ? formatUsd(a.current_highest_bid_cents)
                                  : "No Bids Yet"}
                              </strong>
                            </span>
                            <span>
                              <span style={{ color: "var(--ink-500)" }}>Min Increment: </span>
                              <strong>{formatUsd(a.min_increment_cents)}</strong>
                            </span>
                            <span>
                              <span style={{ color: "var(--ink-500)" }}>Next Minimum: </span>
                              <strong>{formatUsd(a.minimum_next_bid_cents)}</strong>
                            </span>
                          </div>

                          {effectiveStatus === "active" &&
                            (a.highest_bidder_id && a.highest_bidder_id === profile?.id ? (
                              <div
                                style={{
                                  display: "flex",
                                  gap: "10px",
                                  marginTop: "12px",
                                  flexWrap: "wrap",
                                  alignItems: "center",
                                  justifyContent: "space-between",
                                  padding: "10px 14px",
                                  borderRadius: "8px",
                                  background: "var(--emerald-bg)",
                                  border: "1px solid var(--emerald-border)",
                                  color: "var(--emerald-text)",
                                  fontWeight: 600,
                                  fontSize: "0.84rem",
                                }}
                              >
                                <span>
                                  You hold the highest bid. You can bid again only after another
                                  buyer bids a higher amount.
                                </span>
                                <Link
                                  to={`/properties/${a.property_id}`}
                                  className="btn btn-outline btn-sm"
                                >
                                  Auction Room →
                                </Link>
                              </div>
                            ) : (
                              <div
                                style={{
                                  display: "flex",
                                  gap: "8px",
                                  marginTop: "12px",
                                  flexWrap: "wrap",
                                  alignItems: "center",
                                }}
                              >
                                {[0, 1, 2].map((mult) => {
                                  const quickCents =
                                    a.minimum_next_bid_cents + mult * a.min_increment_cents;
                                  return (
                                    <button
                                      key={mult}
                                      type="button"
                                      className={`btn btn-sm tabular-nums ${
                                        mult === 0 ? "btn-primary" : "btn-outline"
                                      }`}
                                      disabled={isSubmitting}
                                      onClick={() => void handlePlaceBid(a, quickCents)}
                                    >
                                      {isSubmitting && mult === 0 && <LoadingSpinner size={12} />}
                                      <span>Quick Bid {formatUsd(quickCents)}</span>
                                    </button>
                                  );
                                })}
                                <Link
                                  to={`/properties/${a.property_id}`}
                                  className="btn btn-outline btn-sm"
                                >
                                  Auction Room →
                                </Link>
                              </div>
                            ))}

                          {effectiveStatus === "completed" && a.winner_user_id === profile?.id && (
                            <div
                              style={{
                                marginTop: "12px",
                                padding: "10px 14px",
                                borderRadius: "8px",
                                background: "var(--emerald-bg)",
                                border: "1px solid var(--emerald-border)",
                                color: "var(--emerald-text)",
                                fontWeight: 600,
                                fontSize: "0.84rem",
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                                flexWrap: "wrap",
                                gap: "8px",
                              }}
                            >
                              <span>
                                {wonNotif
                                  ? `${wonNotif.title} ${wonNotif.message}`
                                  : "Accepted by Seller (Won) — You are the provisional winner."}
                              </span>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => setView("closing")}
                              >
                                View Closing Tracker →
                              </button>
                            </div>
                          )}

                          {effectiveStatus === "completed" &&
                            a.winner_user_id !== profile?.id &&
                            (hasUserBid || closedLossNotif ? (
                              <div
                                style={{
                                  marginTop: "12px",
                                  padding: "10px 14px",
                                  borderRadius: "8px",
                                  background: "var(--danger-bg)",
                                  border: "1px solid var(--danger-border)",
                                  color: "var(--danger-text)",
                                  fontWeight: 600,
                                  fontSize: "0.84rem",
                                }}
                              >
                                {closedLossNotif
                                  ? `${closedLossNotif.title}: ${closedLossNotif.message}`
                                  : "Auction Closed — Another Bid Accepted. Your offer was not chosen by the seller."}
                              </div>
                            ) : (
                              <div
                                style={{
                                  marginTop: "12px",
                                  padding: "10px 14px",
                                  borderRadius: "8px",
                                  background: "var(--neutral-bg)",
                                  border: "1px solid var(--neutral-border)",
                                  color: "var(--neutral-text)",
                                  fontWeight: 600,
                                  fontSize: "0.84rem",
                                }}
                              >
                                Auction Closed — Another bid was accepted by the seller.
                              </div>
                            ))}

                          {effectiveStatus === "no_sale" &&
                            (myBids.some(
                              (b) =>
                                b.auction_id === a.id &&
                                b.amount_cents === a.current_highest_bid_cents
                            ) || closedLossNotif ? (
                              <div
                                style={{
                                  marginTop: "12px",
                                  padding: "10px 14px",
                                  borderRadius: "8px",
                                  background: "var(--danger-bg)",
                                  border: "1px solid var(--danger-border)",
                                  color: "var(--danger-text)",
                                  fontWeight: 600,
                                  fontSize: "0.84rem",
                                }}
                              >
                                {closedLossNotif
                                  ? `${closedLossNotif.title}: ${closedLossNotif.message}`
                                  : "Auction Closed — Rejected by Seller. The seller declined the highest bid."}
                              </div>
                            ) : (
                              <div
                                style={{
                                  marginTop: "12px",
                                  padding: "10px 14px",
                                  borderRadius: "8px",
                                  background: "var(--neutral-bg)",
                                  border: "1px solid var(--neutral-border)",
                                  color: "var(--neutral-text)",
                                  fontWeight: 600,
                                  fontSize: "0.84rem",
                                }}
                              >
                                Auction Closed — Ended with no sale.
                              </div>
                            ))}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {view === "bids" && (
          <section className="card">
            <div className="card-header">
              <div>
                <h2 className="section-heading">My Bid History ({myBids.length})</h2>
                <p className="listing-meta" style={{ marginTop: "2px" }}>
                  Audit-ready ledger of every bid placed across VeritasEstate auctions.
                </p>
              </div>
            </div>
            {myBids.length === 0 ? (
              <div className="empty-state-box">
                <p className="section-desc">No bids placed yet.</p>
              </div>
            ) : (
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Property / Auction</th>
                      <th>Bid Amount</th>
                      <th>Outcome</th>
                      <th>Timestamp</th>
                    </tr>
                  </thead>
                  <tbody>
                    {myBids.map((b) => {
                      const auc = auctions.find((a) => a.id === b.auction_id);
                      const prop = auc ? listings.find((l) => l.id === auc.property_id) : undefined;
                      const isHighest = auc?.current_highest_bid_cents === b.amount_cents;
                      let statusLabel = isHighest ? "Leading Highest Bid" : "Outbid";
                      let badgeClass = isHighest ? "badge-emerald" : "badge-amber";
                      if (auc?.status === "completed") {
                        if (auc.winner_user_id === profile?.id && isHighest) {
                          statusLabel = "Accepted by Seller (Won)";
                          badgeClass = "badge-emerald";
                        } else {
                          statusLabel = "Not Selected — Another Bid Accepted";
                          badgeClass = "badge-danger";
                        }
                      } else if (auc?.status === "no_sale") {
                        if (isHighest) {
                          statusLabel = "Rejected by Seller";
                          badgeClass = "badge-danger";
                        } else {
                          statusLabel = "Closed (No Sale)";
                          badgeClass = "badge-neutral";
                        }
                      }
                      return (
                        <tr key={b.id}>
                          <td>
                            {auc ? (
                              <Link
                                to={`/properties/${auc.property_id}`}
                                style={{ fontWeight: 600, color: "var(--accent-emerald)" }}
                              >
                                {prop?.title ?? auc.property_title ?? `Auction ${b.auction_id.slice(0, 8)}`}
                              </Link>
                            ) : (
                              <span className="font-mono">{b.auction_id.slice(0, 8)}</span>
                            )}
                          </td>
                          <td className="tabular-nums" style={{ fontWeight: 700 }}>
                            {formatUsd(b.amount_cents)}
                          </td>
                          <td>
                            <span className={`badge ${badgeClass}`}>
                              <span className="badge-dot" aria-hidden="true" />
                              <span>{statusLabel}</span>
                            </span>
                          </td>
                          <td className="tabular-nums" style={{ color: "var(--ink-500)" }}>
                            {new Date(b.created_at).toLocaleString()}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {view === "closing" && (
          <section className="card">
            <div className="card-header">
              <div>
                <h2 className="section-heading">
                  Purchase &amp; Closing Tracker ({transactions.length})
                </h2>
                <p className="listing-meta" style={{ marginTop: "2px" }}>
                  Horizontal settlement milestones with audit-ready closing notes.
                </p>
              </div>
            </div>
            {transactions.length === 0 ? (
              <div className="empty-state-box">
                <p className="section-desc">
                  No active purchase transactions yet. Win an auction to begin closing milestones.
                </p>
              </div>
            ) : (
              <div style={{ display: "grid", gap: "14px" }}>
                {transactions.map((tx) => {
                  const prop = listings.find((l) => l.id === tx.property_id);
                  const txAuc = findLatestAuctionForProperty(auctions, tx.property_id);
                  const currentIdx = Math.max(
                    0,
                    CLOSING_STEPS.findIndex((s) => s.key === tx.status)
                  );
                  return (
                    <div key={tx.id} className="entity-card">
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          flexWrap: "wrap",
                          gap: "8px",
                        }}
                      >
                        <div>
                          <strong>
                            {prop?.title ?? txAuc?.property_title ?? `Transaction ${tx.id.slice(0, 8)}`}
                          </strong>{" "}
                          ·{" "}
                          <strong className="tabular-nums" style={{ color: "var(--emerald-text)" }}>
                            {formatUsd(tx.agreed_amount_cents)}
                          </strong>
                        </div>
                        <StatusBadge status={tx.status} />
                      </div>
                      <p className="listing-meta" style={{ margin: "6px 0 12px" }}>
                        {tx.milestone_note}
                      </p>
                      <div className="workflow-stepper">
                        {CLOSING_STEPS.map((st, idx) => (
                          <div
                            key={st.key}
                            className={`workflow-step ${
                              idx < currentIdx
                                ? "is-done"
                                : idx === currentIdx
                                  ? "is-current"
                                  : ""
                            }`}
                          >
                            {st.label}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </PageTransition>
    </AppShell>
  );
}
