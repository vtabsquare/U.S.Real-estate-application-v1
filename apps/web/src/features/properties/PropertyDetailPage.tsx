import { AnimatePresence, motion } from "framer-motion";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Crown,
  Maximize2,
  RotateCcw,
  TrendingUp,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { BuyerVisitAndInterestPanel } from "../../components/BuyerVisitAndInterestPanel";
import { LoadingSpinner, PageTransition, ToastBanner } from "../../components/MotionPrimitives";
import { PropertyImage, resolvePrimaryMediaUrl } from "../../components/PropertyThumb";
import { StatusBadge } from "../../components/StatusBadge";
import {
  fetchAuctionBids,
  fetchAuctionTopBidders,
  fetchPropertyAuction,
  fetchPublicProperty,
  formatUsd,
  getAuctionWebSocketUrl,
  placeBid,
  type PublicAuction,
  type PublicBid,
  type PublicListing,
  type RankedBidder,
} from "../../lib/api";
import { useAuth } from "../auth/AuthContext";

function formatCountdown(endsAtIso: string): string {
  const diff = new Date(endsAtIso).getTime() - Date.now();
  if (diff <= 0) return "Ended";
  const hrs = Math.floor(diff / 3_600_000);
  const mins = Math.floor((diff % 3_600_000) / 60_000);
  const secs = Math.floor((diff % 60_000) / 1000);
  return `${hrs}h ${String(mins).padStart(2, "0")}m ${String(secs).padStart(2, "0")}s`;
}

export function PropertyDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { token, profile, effectiveRole } = useAuth();
  const [property, setProperty] = useState<PublicListing | null>(null);
  const [auction, setAuction] = useState<PublicAuction | null>(null);
  const [bids, setBids] = useState<PublicBid[]>([]);
  const [topBidders, setTopBidders] = useState<RankedBidder[]>([]);
  const [activeImage, setActiveImage] = useState<string | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [zoomScale, setZoomScale] = useState(1);
  const [biddingExpanded, setBiddingExpanded] = useState(true);
  const [countdown, setCountdown] = useState<string>("");
  const [wsConnected, setWsConnected] = useState(false);
  const [submittingBid, setSubmittingBid] = useState(false);
  const syncedExpiredAuctionIdRef = useRef<string | null>(null);

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const isSellerRestricted = Boolean(profile && effectiveRole === "seller");

  const loadAll = useCallback(async () => {
    if (!id) return;
    try {
      const [prop, auc] = await Promise.all([
        fetchPublicProperty(id, token),
        isSellerRestricted ? Promise.resolve(null) : fetchPropertyAuction(id, token),
      ]);
      setProperty(prop);
      setAuction(auc);
      setActiveImage((prev) => {
        if (prev) return prev;
        return resolvePrimaryMediaUrl(prop.media);
      });
      if (auc && !isSellerRestricted) {
        const [bList, topList] = await Promise.all([
          fetchAuctionBids(auc.id, token),
          fetchAuctionTopBidders(auc.id, token),
        ]);
        setBids(bList);
        setTopBidders(topList);
      } else {
        setBids([]);
        setTopBidders([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load property details.");
    } finally {
      setLoading(false);
    }
  }, [id, token, isSellerRestricted]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!auction) return;
    const syncCountdown = () => {
      const targetIso = auction.status === "scheduled" ? auction.starts_at : auction.ends_at;
      const text = formatCountdown(targetIso);
      setCountdown(text);
      if (
        auction.status === "scheduled" &&
        new Date(auction.starts_at).getTime() <= Date.now()
      ) {
        void loadAll();
      } else if (
        text === "Ended" &&
        auction.status === "active" &&
        syncedExpiredAuctionIdRef.current !== auction.id
      ) {
        syncedExpiredAuctionIdRef.current = auction.id;
        void loadAll();
      }
    };
    syncCountdown();
    const timer = setInterval(syncCountdown, 1000);
    return () => clearInterval(timer);
  }, [auction, loadAll]);

  useEffect(() => {
    if (!auction) return;
    const ws = new WebSocket(getAuctionWebSocketUrl(auction.id));
    ws.onopen = () => setWsConnected(true);
    ws.onclose = () => setWsConnected(false);
    ws.onmessage = () => {
      void loadAll();
    };
    return () => {
      ws.close();
    };
  }, [auction?.id, loadAll, auction]);

  const handlePlaceBid = async (amountCents: number) => {
    if (!token || !auction) return;
    setError(null);
    setStatusMsg(null);
    setSubmittingBid(true);
    try {
      await placeBid(token, auction.id, amountCents);
      setStatusMsg(`Bid of ${formatUsd(amountCents)} accepted and recorded.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bid rejected.");
      void loadAll();
    } finally {
      setSubmittingBid(false);
    }
  };

  const galleryUrls = useMemo(
    () =>
      property && property.media.length > 0
        ? property.media.map((m) => m.url)
        : activeImage
          ? [activeImage]
          : [],
    [property, activeImage]
  );
  const currentMediaIdx = activeImage ? Math.max(0, galleryUrls.indexOf(activeImage)) : 0;
  const stepLightboxImage = (delta: number) => {
    if (galleryUrls.length <= 1) return;
    const nextIdx = (currentMediaIdx + delta + galleryUrls.length) % galleryUrls.length;
    setActiveImage(galleryUrls[nextIdx]);
    setZoomScale(1);
  };

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setLightboxOpen(false);
        setZoomScale(1);
      } else if (e.key === "ArrowRight" && galleryUrls.length > 1) {
        const nextIdx = (currentMediaIdx + 1) % galleryUrls.length;
        setActiveImage(galleryUrls[nextIdx]);
        setZoomScale(1);
      } else if (e.key === "ArrowLeft" && galleryUrls.length > 1) {
        const prevIdx = (currentMediaIdx - 1 + galleryUrls.length) % galleryUrls.length;
        setActiveImage(galleryUrls[prevIdx]);
        setZoomScale(1);
      } else if (e.key === "+" || e.key === "=") {
        setZoomScale((z) => Math.min(3, Number((z + 0.5).toFixed(2))));
      } else if (e.key === "-") {
        setZoomScale((z) => Math.max(1, Number((z - 0.5).toFixed(2))));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxOpen, currentMediaIdx, galleryUrls]);

  if (loading) {
    return (
      <main className="container" style={{ padding: "28px 24px" }}>
        <div className="skeleton" style={{ height: "420px" }} />
      </main>
    );
  }

  if (!property) {
    return (
      <main className="container" style={{ padding: "36px 24px" }}>
        <div className="card">
          <h1 className="page-title" style={{ marginBottom: "12px" }}>
            Property Not Found
          </h1>
          <Link to="/marketplace" className="btn btn-primary btn-sm">
            Back to Marketplace
          </Link>
        </div>
      </main>
    );
  }

  const isSeller = Boolean(profile && effectiveRole === "seller");
  const isAdmin = Boolean(profile && effectiveRole === "admin");
  const isBuyer = Boolean(profile && effectiveRole === "buyer");

  const isAuctionExpired = Boolean(
    auction && (countdown === "Ended" || new Date(auction.ends_at).getTime() <= Date.now())
  );
  const effectiveAuctionStatus = auction
    ? auction.status === "scheduled"
      ? new Date(auction.starts_at).getTime() <= Date.now()
        ? new Date(auction.ends_at).getTime() <= Date.now()
          ? "no_sale"
          : "active"
        : "scheduled"
      : auction.status === "active" && isAuctionExpired
        ? bids.length > 0 || auction.current_highest_bid_cents !== null
          ? "completed"
          : "no_sale"
        : auction.status
    : undefined;

  return (
    <PageTransition>
      <main className="container" style={{ padding: "24px 24px 56px" }}>
        <div
          style={{
            marginBottom: "16px",
            display: "flex",
            gap: "10px",
            alignItems: "center",
            flexWrap: "wrap",
          }}
        >
          <Link to="/marketplace" className="btn btn-outline btn-sm">
            ← Marketplace
          </Link>
          {!property.is_showcase_listing && (
            <StatusBadge status={effectiveAuctionStatus ?? property.status} />
          )}
          {property.is_demo_sample && <span className="badge badge-dark">Local Demo Sample</span>}
        </div>

        <div className="detail-grid">
          <div>
            <div
              className="gallery-main"
              style={{ position: "relative", cursor: activeImage ? "zoom-in" : "default" }}
              onClick={() => {
                if (!activeImage) return;
                setZoomScale(1);
                setLightboxOpen(true);
              }}
            >
              <PropertyImage
                src={activeImage}
                alt={property.title}
                emptyLabel="No Photos Uploaded"
              />
              {(property.status === "sold" || effectiveAuctionStatus === "completed") && (
                <div className="sold-stamp-overlay" aria-label="Sold">
                  SOLD
                </div>
              )}
              {activeImage && (
                <button
                  type="button"
                  aria-label="Zoom and view full picture"
                  onClick={(e) => {
                    e.stopPropagation();
                    setZoomScale(1);
                    setLightboxOpen(true);
                  }}
                  style={{
                    position: "absolute",
                    right: "12px",
                    bottom: "12px",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    padding: "6px 12px",
                    borderRadius: "8px",
                    border: "1px solid rgba(255,255,255,0.24)",
                    background: "rgba(15, 23, 42, 0.82)",
                    color: "#ffffff",
                    fontSize: "0.76rem",
                    fontWeight: 600,
                    backdropFilter: "blur(6px)",
                    cursor: "pointer",
                  }}
                >
                  <Maximize2 size={13} />
                  Zoom Photo
                </button>
              )}
            </div>
            {property.media.length > 1 && (
              <div className="gallery-thumbs">
                {property.media.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`gallery-thumb ${activeImage === m.url ? "active" : ""}`}
                    onClick={() => setActiveImage(m.url)}
                  >
                    <img src={m.url} alt={`${property.title} view`} />
                  </button>
                ))}
              </div>
            )}

            {/* Left Panel: Highest Bid Value Summary */}
            <div className="left-highest-bid-bar">
              <div>
                <div className="kpi-label">
                  {property.status === "sold" ||
                  (effectiveAuctionStatus === "completed" && auction?.winner_user_id)
                    ? "Sold For"
                    : auction
                      ? auction.current_highest_bid_cents
                        ? "Highest Bid Value"
                        : "Starting Bid Value"
                      : property.hide_price
                        ? "Valuation Status"
                        : "Asking Valuation"}
                </div>
                <div className="kpi-value tabular-nums" style={{ fontSize: "1.65rem", marginTop: "2px" }}>
                  {property.hide_price && !auction ? (
                    <span style={{ fontSize: "1.05rem", color: "#5b21b6" }}>
                      Price Pending Acquisition (Quotation Open)
                    </span>
                  ) : (
                    formatUsd(
                      auction
                        ? auction.current_highest_bid_cents ?? auction.starting_price_cents
                        : property.asking_price_cents
                    )
                  )}
                </div>
              </div>
              {auction && (
                <div className="left-highest-bid-meta tabular-nums">
                  {property.status === "sold" ||
                  (effectiveAuctionStatus === "completed" && auction.winner_user_id) ? (
                    <span>
                      Sold to:{" "}
                      <strong>{auction.winner_alias ?? "Winning Bidder"}</strong>
                    </span>
                  ) : (
                    <>
                      <span>
                        Min Increment: <strong>{formatUsd(auction.min_increment_cents)}</strong>
                      </span>
                      <span>
                        Next Min: <strong>{formatUsd(auction.minimum_next_bid_cents)}</strong>
                      </span>
                      <span className="font-mono" style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
                        <Clock size={12} />
                        {countdown}
                      </span>
                    </>
                  )}
                </div>
              )}
            </div>

            <div className="card" style={{ marginTop: "20px" }}>
              <h1 className="page-title" style={{ marginBottom: "4px" }}>
                {property.title}
              </h1>
              <p className="listing-meta" style={{ margin: 0 }}>
                {property.city}, {property.state} · {property.property_type}
              </p>

              <div className="kpi-grid" style={{ margin: "18px 0" }}>
                <div className="kpi-tile kpi-tile-subtle">
                  <div className="kpi-label">Bedrooms</div>
                  <div className="kpi-value tabular-nums">{property.bedrooms}</div>
                </div>
                <div className="kpi-tile kpi-tile-subtle">
                  <div className="kpi-label">Bathrooms</div>
                  <div className="kpi-value tabular-nums">{property.bathrooms}</div>
                </div>
                <div className="kpi-tile kpi-tile-subtle">
                  <div className="kpi-label">Interior Area</div>
                  <div className="kpi-value tabular-nums">
                    {property.sqft.toLocaleString()} sq ft
                  </div>
                </div>
                <div className="kpi-tile kpi-tile-subtle">
                  <div className="kpi-label">Asking / Base</div>
                  <div className="kpi-value tabular-nums">
                    {property.hide_price && !auction
                      ? "Pending Acquisition"
                      : formatUsd(property.asking_price_cents)}
                  </div>
                </div>
              </div>

              <h3 className="section-heading" style={{ marginBottom: "8px" }}>
                Property Overview
              </h3>
              <p style={{ color: "var(--ink-700)", margin: 0, lineHeight: 1.6 }}>
                {property.description}
              </p>
            </div>

            {token && isBuyer && (
              <BuyerVisitAndInterestPanel
                token={token}
                propertyId={property.id}
                propertyTitle={property.title}
                isSold={property.status === "sold"}
              />
            )}
          </div>

          <aside className="auction-panel">
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "8px",
              }}
            >
              <h2 className="section-heading" style={{ fontSize: "1.1rem" }}>
                Auction Room
              </h2>
              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <span className="badge badge-neutral">
                  <span
                    className="live-dot"
                    style={{ background: wsConnected ? "#8b5cf6" : "#94a3b8" }}
                  />
                  {wsConnected ? "Live WS" : "Sync Ready"}
                </span>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  aria-expanded={biddingExpanded}
                  aria-label={biddingExpanded ? "Collapse bidding engine" : "Expand bidding engine"}
                  onClick={() => setBiddingExpanded((prev) => !prev)}
                >
                  {biddingExpanded ? (
                    <>
                      <span>Collapse</span>
                      <ChevronUp size={14} />
                    </>
                  ) : (
                    <>
                      <span>Expand</span>
                      <ChevronDown size={14} />
                    </>
                  )}
                </button>
              </div>
            </div>

            {!biddingExpanded ? (
              <div
                onClick={() => setBiddingExpanded(true)}
                style={{
                  marginTop: "12px",
                  padding: "12px 14px",
                  borderRadius: "8px",
                  background: "var(--bg-subtle)",
                  border: "1px solid var(--border-hairline)",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "8px",
                  cursor: "pointer",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                  <StatusBadge status={effectiveAuctionStatus ?? property.status} />
                  <span className="listing-meta tabular-nums">
                    {auction
                      ? auction.current_highest_bid_cents
                        ? `Highest: ${formatUsd(auction.current_highest_bid_cents)}`
                        : `Start: ${formatUsd(auction.starting_price_cents)}`
                      : `Asking: ${formatUsd(property.asking_price_cents)}`}
                  </span>
                </div>
                <span style={{ fontSize: "0.78rem", fontWeight: 600, color: "var(--emerald-text)" }}>
                  Open Bidding →
                </span>
              </div>
            ) : (
              <AnimatePresence initial={false}>
                <motion.div
                  key="bidding-engine-body"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.18 }}
                  style={{ overflow: "hidden" }}
                >
                  {isSellerRestricted ? (
                    <div style={{ marginTop: "14px" }}>
                      <p className="section-desc">
                        Bidding activity and bid histories are restricted for seller accounts.
                      </p>
                    </div>
                  ) : !auction ? (
                    <div style={{ marginTop: "14px" }}>
                      <p className="section-desc">
                        No auction is scheduled for this property yet. Base valuation:{" "}
                        <strong className="tabular-nums">
                          {formatUsd(property.asking_price_cents)}
                        </strong>
                        .
                      </p>
                    </div>
                  ) : (
                    <div className="auction-panel-body" style={{ marginTop: "14px", display: "flex", flexDirection: "column", gap: "14px" }}>
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: "8px",
                        }}
                      >
                        <StatusBadge status={effectiveAuctionStatus ?? auction.status} />
                        <span
                          className="font-mono tabular-nums"
                          style={{
                            fontSize: "0.8rem",
                            fontWeight: 600,
                            color: "var(--ink-700)",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "5px",
                          }}
                        >
                          <Clock size={13} />
                          {countdown}
                        </span>
                      </div>

                      <ToastBanner
                        type="success"
                        message={statusMsg}
                        onDismiss={() => setStatusMsg(null)}
                      />
                      <ToastBanner
                        type="error"
                        message={error}
                        onDismiss={() => setError(null)}
                      />

                      {effectiveAuctionStatus === "completed" && !auction.winner_user_id && (
                        <div
                          style={{
                            padding: "12px 14px",
                            borderRadius: "8px",
                            background: "var(--emerald-bg)",
                            border: "1px solid var(--emerald-border)",
                            color: "var(--emerald-text)",
                            fontWeight: 600,
                            fontSize: "0.84rem",
                          }}
                        >
                          Auction ended — Highest bid of{" "}
                          <strong className="tabular-nums">
                            {auction.current_highest_bid_cents
                              ? formatUsd(auction.current_highest_bid_cents)
                              : "N/A"}
                          </strong>{" "}
                          won automatically.
                        </div>
                      )}

                      {effectiveAuctionStatus === "no_sale" && (
                        <div
                          style={{
                            padding: "12px 14px",
                            borderRadius: "8px",
                            background: "var(--danger-bg)",
                            border: "1px solid var(--danger-border)",
                            color: "var(--danger-text)",
                            fontWeight: 600,
                            fontSize: "0.84rem",
                          }}
                        >
                          Auction ended — No sale was completed.
                        </div>
                      )}

                      {effectiveAuctionStatus === "scheduled" && (
                        <div
                          style={{
                            padding: "12px 14px",
                            borderRadius: "8px",
                            background: "var(--bg-subtle)",
                            border: "1px solid var(--emerald-border)",
                            color: "var(--ink-950)",
                            fontWeight: 600,
                            fontSize: "0.84rem",
                          }}
                        >
                          Scheduled Auction — Bidding opens in{" "}
                          <strong className="tabular-nums">{countdown}</strong> (
                          {new Date(auction.starts_at).toLocaleString()}). Save this property to
                          your wishlist to be notified 2 hours before bidding starts.
                        </div>
                      )}

                      {effectiveAuctionStatus === "completed" && auction.winner_user_id && (
                        <div className="governance-banner">
                          {auction.winner_user_id === profile?.id
                            ? `Sold to you (${auction.winner_alias ?? "Buyer"})${
                                auction.current_highest_bid_cents
                                  ? ` for ${formatUsd(auction.current_highest_bid_cents)}`
                                  : ""
                              }! Track closing steps in your Buyer Hub.`
                            : `Sold to ${auction.winner_alias ?? "winning bidder"}${
                                auction.current_highest_bid_cents
                                  ? ` for ${formatUsd(auction.current_highest_bid_cents)}`
                                  : ""
                              }. This auction is closed.`}
                        </div>
                      )}

                      {/* Live Ranked Bidders Leaderboard (shown only while auction is live) */}
                      {effectiveAuctionStatus === "active" && property.status !== "sold" && (
                        <div style={{ display: "grid", gap: "16px" }}>
                        <div>
                          <div
                            className="kpi-label"
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: "6px",
                              marginBottom: "8px",
                            }}
                          >
                            <TrendingUp size={13} />
                            Top 3 Ranked Bidders ({topBidders.length})
                          </div>
                          {topBidders.length === 0 ? (
                            <div
                              style={{
                                padding: "12px 14px",
                                borderRadius: "8px",
                                background: "var(--bg-subtle)",
                                border: "1px dashed var(--border-strong)",
                                fontSize: "0.82rem",
                                color: "var(--ink-500)",
                              }}
                            >
                              No ranked bidders yet. Be the first to set the pace.
                            </div>
                          ) : (
                            <div style={{ display: "grid", gap: "8px" }}>
                              <AnimatePresence initial={false}>
                                {topBidders.map((rb) => {
                                  const isLeader = rb.rank === 1;
                                  const initial = (rb.bidder_alias.trim()[0] ?? "B").toUpperCase();
                                  const leaderAmount =
                                    topBidders[0]?.amount_cents ?? rb.amount_cents;
                                  const gapCents = leaderAmount - rb.amount_cents;
                                  return (
                                    <motion.div
                                      layout
                                      key={rb.bidder_alias}
                                      initial={{ opacity: 0, y: 6 }}
                                      animate={{ opacity: 1, y: 0 }}
                                      exit={{ opacity: 0, y: -6 }}
                                      transition={{ type: "spring", stiffness: 360, damping: 28 }}
                                      style={{
                                        display: "flex",
                                        justifyContent: "space-between",
                                        alignItems: "center",
                                        gap: "10px",
                                        padding: isLeader ? "12px 14px" : "9px 12px",
                                        borderRadius: "10px",
                                        background: isLeader ? "var(--forest-950)" : "#ffffff",
                                        color: isLeader ? "#ffffff" : "var(--ink-950)",
                                        border: isLeader
                                          ? "1px solid var(--accent-emerald)"
                                          : "1px solid var(--border-hairline)",
                                      }}
                                    >
                                      <div
                                        style={{
                                          display: "flex",
                                          alignItems: "center",
                                          gap: "10px",
                                          minWidth: 0,
                                        }}
                                      >
                                        <div
                                          style={{
                                            width: "30px",
                                            height: "30px",
                                            borderRadius: "7px",
                                            display: "grid",
                                            placeItems: "center",
                                            fontWeight: 700,
                                            fontSize: "0.8rem",
                                            flexShrink: 0,
                                            background: isLeader
                                              ? "rgba(221, 214, 254, 0.16)"
                                              : "var(--bg-subtle)",
                                            color: isLeader ? "#ddd6fe" : "var(--ink-700)",
                                            border: isLeader
                                              ? "1px solid rgba(221, 214, 254, 0.35)"
                                              : "1px solid var(--border-hairline)",
                                          }}
                                        >
                                          {initial}
                                        </div>
                                        <div style={{ minWidth: 0 }}>
                                          <div
                                            style={{
                                              display: "flex",
                                              alignItems: "center",
                                              gap: "6px",
                                              flexWrap: "wrap",
                                            }}
                                          >
                                            <span
                                              style={{
                                                display: "inline-flex",
                                                alignItems: "center",
                                                gap: "3px",
                                                padding: "2px 7px",
                                                borderRadius: "5px",
                                                fontSize: "0.68rem",
                                                fontWeight: 700,
                                                background: isLeader
                                                  ? "rgba(253, 230, 138, 0.16)"
                                                  : "var(--bg-subtle)",
                                                color: isLeader ? "#fde68a" : "var(--ink-600)",
                                                border: isLeader
                                                  ? "1px solid rgba(253, 230, 138, 0.3)"
                                                  : "1px solid var(--border-hairline)",
                                              }}
                                            >
                                              {isLeader && <Crown size={10} />}
                                              #{rb.rank} {isLeader ? "Leading" : ""}
                                            </span>
                                            <strong
                                              style={{
                                                fontSize: isLeader ? "0.9rem" : "0.84rem",
                                                whiteSpace: "nowrap",
                                                overflow: "hidden",
                                                textOverflow: "ellipsis",
                                              }}
                                            >
                                              {rb.bidder_alias}
                                            </strong>
                                          </div>
                                          <div
                                            className="tabular-nums"
                                            style={{
                                              fontSize: "0.72rem",
                                              marginTop: "2px",
                                              color: isLeader
                                                ? "rgba(236, 253, 245, 0.72)"
                                                : "var(--ink-500)",
                                            }}
                                          >
                                            {new Date(rb.created_at).toLocaleTimeString()}
                                          </div>
                                        </div>
                                      </div>
                                      <div style={{ textAlign: "right", flexShrink: 0 }}>
                                        <div
                                          className="tabular-nums"
                                          style={{
                                            fontWeight: 700,
                                            fontSize: isLeader ? "1rem" : "0.88rem",
                                            color: isLeader ? "#ffffff" : "var(--ink-950)",
                                          }}
                                        >
                                          {formatUsd(rb.amount_cents)}
                                        </div>
                                        {!isLeader && gapCents > 0 && (
                                          <div
                                            className="tabular-nums"
                                            style={{
                                              fontSize: "0.7rem",
                                              color: "var(--ink-500)",
                                              marginTop: "2px",
                                            }}
                                          >
                                            -{formatUsd(gapCents)} behind
                                          </div>
                                        )}
                                      </div>
                                    </motion.div>
                                  );
                                })}
                              </AnimatePresence>
                            </div>
                          )}
                        </div>

                        <div>
                          <div className="kpi-label" style={{ marginBottom: "8px" }}>
                            Recent Bid Feed ({bids.length})
                          </div>
                          {bids.length === 0 ? (
                            <p className="section-desc">No bids placed yet.</p>
                          ) : (
                            <div
                              style={{
                                display: "grid",
                                gap: "6px",
                                maxHeight: "180px",
                                overflowY: "auto",
                              }}
                            >
                              {bids.map((b, idx) => (
                                <div
                                  key={b.id}
                                  style={{
                                    display: "flex",
                                    justifyContent: "space-between",
                                    alignItems: "center",
                                    fontSize: "0.8rem",
                                    padding: "7px 10px",
                                    borderRadius: "8px",
                                    background: idx === 0 ? "var(--emerald-bg)" : "#ffffff",
                                    border:
                                      idx === 0
                                        ? "1px solid var(--emerald-border)"
                                        : "1px solid var(--border-hairline)",
                                  }}
                                >
                                  <span
                                    style={{ display: "flex", alignItems: "center", gap: "7px" }}
                                  >
                                    <span
                                      style={{
                                        width: "6px",
                                        height: "6px",
                                        borderRadius: "50%",
                                        background:
                                          idx === 0 ? "var(--accent-emerald)" : "var(--ink-300)",
                                        flexShrink: 0,
                                      }}
                                    />
                                    <strong>{b.bidder_alias}</strong>
                                    <span
                                      className="tabular-nums"
                                      style={{ color: "var(--ink-500)", fontSize: "0.73rem" }}
                                    >
                                      {new Date(b.created_at).toLocaleTimeString()}
                                    </span>
                                  </span>
                                  <span className="tabular-nums" style={{ fontWeight: 700 }}>
                                    {formatUsd(b.amount_cents)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                      )}

                      {/* Bottom Docked Quick Bid Section */}
                      {effectiveAuctionStatus === "active" && (
                        <div className="quick-bid-dock">
                          {!profile ? (
                            <Link
                              to="/login"
                              className="btn btn-primary"
                              style={{ width: "100%" }}
                            >
                              Sign In as Buyer to Bid
                            </Link>
                          ) : isSeller ? (
                            <p className="section-desc">
                              Seller accounts cannot participate in bidding.
                            </p>
                          ) : isAdmin ? (
                            <p className="section-desc">
                              Admin accounts cannot participate in bidding.
                            </p>
                          ) : !isBuyer ? (
                            <p className="section-desc">
                              Switch to a Buyer account to participate in auctions.
                            </p>
                          ) : auction.highest_bidder_id === profile.id ? (
                            <div
                              style={{
                                padding: "12px 14px",
                                borderRadius: "8px",
                                background: "var(--emerald-bg)",
                                border: "1px solid var(--emerald-border)",
                                color: "var(--emerald-text)",
                                fontWeight: 600,
                                fontSize: "0.84rem",
                              }}
                            >
                              You hold the current highest bid (
                              <strong className="tabular-nums">
                                {formatUsd(
                                  auction.current_highest_bid_cents ?? auction.starting_price_cents
                                )}
                              </strong>
                              ). You can place another bid only after another buyer bids a higher
                              amount.
                            </div>
                          ) : (
                            <div style={{ display: "grid", gap: "8px" }}>
                              <div className="kpi-label">Quick Bid Options</div>
                              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                                {[0, 1, 2, 3].map((mult) => {
                                  const cents =
                                    auction.minimum_next_bid_cents +
                                    mult * auction.min_increment_cents;
                                  return (
                                    <button
                                      key={mult}
                                      type="button"
                                      className={`btn btn-sm tabular-nums ${
                                        mult === 0 ? "btn-primary" : "btn-outline"
                                      }`}
                                      disabled={submittingBid}
                                      onClick={() => void handlePlaceBid(cents)}
                                    >
                                      {submittingBid && mult === 0 && <LoadingSpinner size={12} />}
                                      <span>Quick Bid {formatUsd(cents)}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>
            )}
          </aside>
        </div>
      </main>

      <AnimatePresence>
        {lightboxOpen && activeImage && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => {
              setLightboxOpen(false);
              setZoomScale(1);
            }}
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 1000,
              background: "rgba(15, 23, 42, 0.94)",
              backdropFilter: "blur(8px)",
              display: "flex",
              flexDirection: "column",
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                padding: "12px 20px",
                borderBottom: "1px solid rgba(255,255,255,0.12)",
                color: "#f8fafc",
                gap: "12px",
                flexWrap: "wrap",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <strong style={{ fontSize: "0.94rem" }}>{property.title}</strong>
                {galleryUrls.length > 1 && (
                  <span
                    className="tabular-nums"
                    style={{ fontSize: "0.8rem", color: "rgba(255,255,255,0.68)" }}
                  >
                    {currentMediaIdx + 1} / {galleryUrls.length}
                  </span>
                )}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <button
                  type="button"
                  aria-label="Zoom out"
                  className="btn btn-outline btn-sm"
                  style={{
                    color: "#fff",
                    borderColor: "rgba(255,255,255,0.22)",
                    background: "rgba(255,255,255,0.08)",
                  }}
                  onClick={() => setZoomScale((z) => Math.max(1, Number((z - 0.5).toFixed(2))))}
                  disabled={zoomScale <= 1}
                >
                  <ZoomOut size={14} />
                </button>
                <span
                  className="tabular-nums font-mono"
                  style={{ fontSize: "0.8rem", minWidth: "46px", textAlign: "center" }}
                >
                  {Math.round(zoomScale * 100)}%
                </span>
                <button
                  type="button"
                  aria-label="Zoom in"
                  className="btn btn-outline btn-sm"
                  style={{
                    color: "#fff",
                    borderColor: "rgba(255,255,255,0.22)",
                    background: "rgba(255,255,255,0.08)",
                  }}
                  onClick={() => setZoomScale((z) => Math.min(3, Number((z + 0.5).toFixed(2))))}
                  disabled={zoomScale >= 3}
                >
                  <ZoomIn size={14} />
                </button>
                <button
                  type="button"
                  aria-label="Reset zoom"
                  className="btn btn-outline btn-sm"
                  style={{
                    color: "#fff",
                    borderColor: "rgba(255,255,255,0.22)",
                    background: "rgba(255,255,255,0.08)",
                  }}
                  onClick={() => setZoomScale(1)}
                  disabled={zoomScale === 1}
                >
                  <RotateCcw size={13} />
                </button>
                <button
                  type="button"
                  aria-label="Close image viewer"
                  className="btn btn-outline btn-sm"
                  style={{
                    color: "#fff",
                    borderColor: "rgba(255,255,255,0.22)",
                    background: "rgba(255,255,255,0.12)",
                  }}
                  onClick={() => {
                    setLightboxOpen(false);
                    setZoomScale(1);
                  }}
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            <div
              style={{
                flex: 1,
                position: "relative",
                overflow: "auto",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "24px",
              }}
            >
              {galleryUrls.length > 1 && (
                <button
                  type="button"
                  aria-label="Previous photo"
                  onClick={(e) => {
                    e.stopPropagation();
                    stepLightboxImage(-1);
                  }}
                  style={{
                    position: "fixed",
                    left: "16px",
                    top: "50%",
                    transform: "translateY(-50%)",
                    zIndex: 1010,
                    width: "40px",
                    height: "40px",
                    borderRadius: "8px",
                    border: "1px solid rgba(255,255,255,0.22)",
                    background: "rgba(15, 23, 42, 0.82)",
                    color: "#fff",
                    display: "grid",
                    placeItems: "center",
                    cursor: "pointer",
                  }}
                >
                  <ChevronLeft size={18} />
                </button>
              )}

              <img
                src={activeImage}
                alt={property.title}
                onClick={(e) => {
                  e.stopPropagation();
                  setZoomScale((z) => (z > 1 ? 1 : 2));
                }}
                style={{
                  maxWidth: zoomScale === 1 ? "90vw" : "none",
                  maxHeight: zoomScale === 1 ? "80vh" : "none",
                  borderRadius: "10px",
                  objectFit: "contain",
                  transform: `scale(${zoomScale})`,
                  transformOrigin: "center center",
                  transition: "transform 0.18s ease",
                  cursor: zoomScale > 1 ? "zoom-out" : "zoom-in",
                  boxShadow: "0 20px 50px rgba(0, 0, 0, 0.55)",
                }}
              />

              {galleryUrls.length > 1 && (
                <button
                  type="button"
                  aria-label="Next photo"
                  onClick={(e) => {
                    e.stopPropagation();
                    stepLightboxImage(1);
                  }}
                  style={{
                    position: "fixed",
                    right: "16px",
                    top: "50%",
                    transform: "translateY(-50%)",
                    zIndex: 1010,
                    width: "40px",
                    height: "40px",
                    borderRadius: "8px",
                    border: "1px solid rgba(255,255,255,0.22)",
                    background: "rgba(15, 23, 42, 0.82)",
                    color: "#fff",
                    display: "grid",
                    placeItems: "center",
                    cursor: "pointer",
                  }}
                >
                  <ChevronRight size={18} />
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </PageTransition>
  );
}
