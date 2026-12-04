import { ArrowRight, Calendar, CheckCircle2, ClipboardCheck, Crown, Heart, RotateCcw, Search } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  PageTransition,
  SpotlightCard,
  StaggerGrid,
  StaggerItem,
  ToastBanner,
} from "../../components/MotionPrimitives";
import { PropertyImage, resolvePrimaryMediaUrl } from "../../components/PropertyThumb";
import { StatusBadge } from "../../components/StatusBadge";
import { useAuth } from "../auth/AuthContext";
import { useWishlist } from "../../lib/wishlist";
import {
  fetchAuctions,
  fetchAuctionTopBidders,
  fetchMarketplaceProperties,
  fetchMyInterests,
  fetchMyVisitFeedbacks,
  fetchMyVisits,
  findLatestAuctionForProperty,
  formatUsd,
  getEffectiveAuctionStatus,
  markPropertyInterested,
  respondToVisit,
  submitVisitFeedback,
  type BuyerInterestStance,
  type PropertyVisitItem,
  type PublicAuction,
  type PublicListing,
  type RankedBidder,
  type VisitFeedbackItem,
} from "../../lib/api";

function isVisitDayOrPast(isoString: string): boolean {
  const visitDate = new Date(isoString);
  const now = new Date();
  const visitDay = new Date(visitDate.getFullYear(), visitDate.getMonth(), visitDate.getDate());
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return visitDay.getTime() <= today.getTime();
}

export function MarketplaceSection({
  embedded = false,
  externalQuery,
}: {
  embedded?: boolean;
  externalQuery?: string;
}) {
  const { token, profile, effectiveRole } = useAuth();
  const { isWishlisted, toggleWishlist } = useWishlist(profile?.id, token);
  const [searchParams] = useSearchParams();
  const [q, setQ] = useState(externalQuery ?? searchParams.get("q") ?? "");
  const [stateFilter, setStateFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [sort, setSort] = useState<"newest" | "price_asc" | "price_desc">("newest");
  const [listings, setListings] = useState<PublicListing[]>([]);
  const [auctions, setAuctions] = useState<PublicAuction[]>([]);
  const [topBiddersMap, setTopBiddersMap] = useState<Record<string, RankedBidder[]>>({});
  const [interestedIds, setInterestedIds] = useState<Set<string>>(new Set());
  const [visitsByProp, setVisitsByProp] = useState<Record<string, PropertyVisitItem>>({});
  const [feedbackByVisitId, setFeedbackByVisitId] = useState<Record<string, VisitFeedbackItem>>({});
  const [rescheduleCardPropId, setRescheduleCardPropId] = useState<string | null>(null);
  const [rescheduleCardDate, setRescheduleCardDate] = useState("");
  const [openFeedbackVisitId, setOpenFeedbackVisitId] = useState<string | null>(null);
  const [fbCond, setFbCond] = useState(4);
  const [fbLoc, setFbLoc] = useState(4);
  const [fbStance, setFbStance] = useState<BuyerInterestStance>("interested");
  const [fbQuote, setFbQuote] = useState("");
  const [fbFinancing, setFbFinancing] = useState(true);
  const [fbComments, setFbComments] = useState("");
  const [visitBusyId, setVisitBusyId] = useState<string | null>(null);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const isSellerRestricted = Boolean(profile && effectiveRole === "seller");

  const isBuyerUser = Boolean(token && effectiveRole === "buyer");

  useEffect(() => {
    if (externalQuery !== undefined) {
      setQ(externalQuery);
    }
  }, [externalQuery]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [propsData, aucData] = await Promise.all([
        fetchMarketplaceProperties(
          {
            q: q || undefined,
            state: stateFilter || undefined,
            property_type: typeFilter || undefined,
            sort,
          },
          token
        ),
        isSellerRestricted ? Promise.resolve([] as PublicAuction[]) : fetchAuctions(token),
      ]);
      setListings(propsData);
      setAuctions(aucData);
      const relevantAuctions = isSellerRestricted
        ? []
        : propsData
            .map((p) => findLatestAuctionForProperty(aucData, p.id))
            .filter((a): a is PublicAuction => Boolean(a));
      const topEntries = await Promise.all(
        relevantAuctions.map(async (a) => {
          try {
            const top = await fetchAuctionTopBidders(a.id, token);
            return [a.id, top] as const;
          } catch {
            return [a.id, [] as RankedBidder[]] as const;
          }
        })
      );
      setTopBiddersMap(Object.fromEntries(topEntries));
      if (isBuyerUser && token) {
        try {
          const [myInts, myVisits, myFbs] = await Promise.all([
            fetchMyInterests(token),
            fetchMyVisits(token),
            fetchMyVisitFeedbacks(token),
          ]);
          setInterestedIds(new Set(myInts.map((i) => i.property_id)));
          const vMap: Record<string, PropertyVisitItem> = {};
          for (const v of myVisits) {
            if (!vMap[v.property_id]) vMap[v.property_id] = v;
          }
          setVisitsByProp(vMap);
          const fMap: Record<string, VisitFeedbackItem> = {};
          for (const f of myFbs) {
            fMap[f.visit_id] = f;
          }
          setFeedbackByVisitId(fMap);
        } catch {
          // ignore if endpoint unavailable in mock tests
        }
      } else {
        setInterestedIds(new Set());
        setVisitsByProp({});
        setFeedbackByVisitId({});
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load marketplace.");
    } finally {
      setLoading(false);
    }
  }, [isBuyerUser, q, stateFilter, typeFilter, sort, token]);

  const handleCardVisitRespond = async (
    visit: PropertyVisitItem,
    action: "confirm" | "reschedule"
  ) => {
    if (!token) return;
    if (action === "reschedule" && !rescheduleCardDate) {
      setError("Please select a preferred new visit date & time.");
      return;
    }
    setVisitBusyId(visit.id);
    setError(null);
    try {
      const updated = await respondToVisit(token, visit.id, {
        action,
        ...(action === "reschedule"
          ? { requested_reschedule_at: new Date(rescheduleCardDate).toISOString() }
          : {}),
      });
      setVisitsByProp((prev) => ({ ...prev, [visit.property_id]: updated }));
      if (action === "reschedule") {
        setRescheduleCardPropId(null);
        setRescheduleCardDate("");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update visit schedule.");
    } finally {
      setVisitBusyId(null);
    }
  };

  const handleCardSubmitFeedback = async (visit: PropertyVisitItem) => {
    if (!token) return;
    const parsedQuote = Number(fbQuote);
    if (!fbQuote.trim() || !Number.isFinite(parsedQuote) || parsedQuote <= 0) {
      setError("Please enter a valid quotation price in USD.");
      return;
    }
    setVisitBusyId(visit.id);
    setError(null);
    try {
      const fb = await submitVisitFeedback(token, visit.id, {
        has_visited: true,
        condition_rating: fbCond,
        location_rating: fbLoc,
        interest_stance: fbStance,
        quotation_usd: Math.round(parsedQuote),
        financing_ready: fbFinancing,
        comments: fbComments.trim(),
      });
      setFeedbackByVisitId((prev) => ({ ...prev, [visit.id]: fb }));
      setVisitsByProp((prev) => ({
        ...prev,
        [visit.property_id]: { ...visit, status: "completed", has_visited: true },
      }));
      setOpenFeedbackVisitId(null);
      setFbQuote("");
      setFbComments("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit visit feedback.");
    } finally {
      setVisitBusyId(null);
    }
  };

  const handleMarkInterested = async (propertyId: string) => {
    if (!token || !isBuyerUser) return;
    setMarkingId(propertyId);
    setError(null);
    try {
      await markPropertyInterested(token, propertyId);
      setInterestedIds((prev) => new Set([...prev, propertyId]));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not mark property as interested.");
    } finally {
      setMarkingId(null);
    }
  };

  useEffect(() => {
    void load();
    const onLiveUpdate = () => void load();
    window.addEventListener("veritas:live-update", onLiveUpdate);
    return () => window.removeEventListener("veritas:live-update", onLiveUpdate);
  }, [load]);

  const hasFilters = Boolean(q || stateFilter || typeFilter || sort !== "newest");

  return (
    <div id="marketplace-section" className={embedded ? "marketplace-embedded" : ""}>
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
          {embedded && (
            <div className="section-kicker">
              <span className="live-dot" style={{ width: "6px", height: "6px" }} />
              <span>LIVE ACQUISITION EXCHANGE</span>
            </div>
          )}
          <h2 className="page-title" style={{ fontSize: embedded ? "1.85rem" : undefined }}>
            U.S. Property Marketplace &amp; Auctions
          </h2>
          <p className="section-desc" style={{ marginTop: "4px" }}>
            Verified, acquisition-approved properties with live auction telemetry. Private seller
            documents are strictly excluded.
          </p>
        </div>
        <div className="badge badge-emerald tabular-nums">
          <span className="badge-dot" aria-hidden="true" />
          {loading ? "Syncing..." : `${listings.length} ${listings.length === 1 ? "Asset" : "Assets"}`}
        </div>
      </div>

        <section className="filter-toolbar-sticky" aria-label="Marketplace filters">
          <div className="form-grid" style={{ alignItems: "end" }}>
            <div className="form-field">
              <label htmlFor="mp-search" className="form-label">
                Search Keyword
              </label>
              <div style={{ position: "relative" }}>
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
                  id="mp-search"
                  className="input"
                  style={{ paddingLeft: "32px" }}
                  placeholder="City, title, or asset..."
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
              </div>
            </div>
            <div className="form-field">
              <label htmlFor="mp-state" className="form-label">
                State
              </label>
              <select
                id="mp-state"
                className="input"
                value={stateFilter}
                onChange={(e) => setStateFilter(e.target.value)}
              >
                <option value="">All States</option>
                <option value="TX">Texas (TX)</option>
                <option value="FL">Florida (FL)</option>
                <option value="AZ">Arizona (AZ)</option>
                <option value="CA">California (CA)</option>
                <option value="NY">New York (NY)</option>
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="mp-type" className="form-label">
                Property Type
              </label>
              <select
                id="mp-type"
                className="input"
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
              >
                <option value="">All Types</option>
                <option value="Single Family">Single Family</option>
                <option value="Luxury Villa">Luxury Villa</option>
                <option value="Townhouse">Townhouse</option>
                <option value="Condominium">Condominium</option>
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="mp-sort" className="form-label">
                Sort Order
              </label>
              <div style={{ display: "flex", gap: "8px" }}>
                <select
                  id="mp-sort"
                  className="input"
                  value={sort}
                  onChange={(e) =>
                    setSort(e.target.value as "newest" | "price_asc" | "price_desc")
                  }
                >
                  <option value="newest">Newest Listed</option>
                  <option value="price_asc">Price: Low to High</option>
                  <option value="price_desc">Price: High to Low</option>
                </select>
                {hasFilters && (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    title="Reset filters"
                    onClick={() => {
                      setQ("");
                      setStateFilter("");
                      setTypeFilter("");
                      setSort("newest");
                    }}
                  >
                    <RotateCcw size={14} />
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>

        <ToastBanner type="error" message={error} onDismiss={() => setError(null)} />

        {loading ? (
          <div className="listings-grid">
            {[1, 2, 3].map((n) => (
              <div key={n} className="skeleton" style={{ height: "360px" }} />
            ))}
          </div>
        ) : listings.length === 0 ? (
          <div className="empty-state-box">
            <h2 className="section-heading" style={{ marginBottom: "6px" }}>
              No Matching Properties
            </h2>
            <p className="section-desc" style={{ marginBottom: "16px" }}>
              Clear your search filters or check back as new acquisitions are approved.
            </p>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => {
                setQ("");
                setStateFilter("");
                setTypeFilter("");
                setSort("newest");
              }}
            >
              Reset All Filters
            </button>
          </div>
        ) : (
          <StaggerGrid className="listings-grid">
            {listings.map((prop) => {
              const primaryImg = resolvePrimaryMediaUrl(prop.media);
              const auction = findLatestAuctionForProperty(auctions, prop.id);
              const auctionStatus = auction ? getEffectiveAuctionStatus(auction) : undefined;
              const isSold = prop.status === "sold" || auctionStatus === "completed";
              const topBidders = auction ? topBiddersMap[auction.id] ?? [] : [];
              return (
                <StaggerItem key={prop.id}>
                  <SpotlightCard className={`listing-card ${isSold ? "listing-card-sold" : ""}`}>
                    <div className="listing-img-wrap">
                      <Link to={`/properties/${prop.id}`} style={{ display: "block", width: "100%", height: "100%" }}>
                        <PropertyImage src={primaryImg} alt={prop.title} />
                        {primaryImg && <div className="listing-img-gradient" />}
                      </Link>
                      {isSold && (
                        <div className="sold-stamp-overlay" aria-label="Sold">
                          SOLD
                        </div>
                      )}
                      <div className="listing-badges">
                        {!prop.is_showcase_listing && (
                          <StatusBadge status={isSold ? "sold" : (auctionStatus ?? prop.status)} />
                        )}
                        {prop.is_demo_sample && (
                          <span className="badge badge-dark">Local Demo Sample</span>
                        )}
                      </div>
                      <button
                        type="button"
                        className={`wishlist-card-btn ${isWishlisted(prop.id) ? "is-active" : ""}`}
                        aria-label={
                          isWishlisted(prop.id)
                            ? `Remove ${prop.title} from wishlist`
                            : `Save ${prop.title} to wishlist`
                        }
                        onClick={() =>
                          toggleWishlist({
                            id: prop.id,
                            title: prop.title,
                            city: prop.city,
                            state: prop.state,
                            priceCents:
                              auction?.current_highest_bid_cents ?? prop.asking_price_cents,
                            imageUrl: primaryImg,
                          })
                        }
                      >
                        <Heart
                          size={15}
                          fill={isWishlisted(prop.id) ? "currentColor" : "none"}
                        />
                      </button>
                    </div>
                    <div className="listing-body">
                      <div className="listing-price tabular-nums">
                        {prop.hide_price && !auction?.current_highest_bid_cents ? (
                          <span style={{ fontSize: "0.95rem", color: "#5b21b6" }}>
                            Price Pending Acquisition
                          </span>
                        ) : !isSellerRestricted && auction?.current_highest_bid_cents ? (
                          formatUsd(auction.current_highest_bid_cents)
                        ) : (
                          formatUsd(prop.asking_price_cents)
                        )}
                        {prop.hide_price && !auction?.current_highest_bid_cents && (
                          <span className="listing-price-tag">Visit &amp; Quote Open</span>
                        )}
                        {!isSellerRestricted && auction?.current_highest_bid_cents && (
                          <span className="listing-price-tag">
                            {isSold
                              ? "Sold For"
                              : auctionStatus === "active"
                                ? "Current Bid"
                                : "Highest Bid"}
                          </span>
                        )}
                      </div>
                      <Link to={`/properties/${prop.id}`}>
                        <h3 className="listing-title">{prop.title}</h3>
                      </Link>
                      <div className="listing-meta">
                        {prop.city}, {prop.state} · {prop.property_type}
                      </div>
                      <div className="listing-meta tabular-nums">
                        {prop.bedrooms} Beds · {prop.bathrooms} Baths ·{" "}
                        {prop.sqft.toLocaleString()} sq ft
                      </div>

                      {isSold && (
                        <div className="sold-to-banner">
                          Sold to{" "}
                          <strong>{auction?.winner_alias ?? "Winning Bidder"}</strong>
                          {auction?.current_highest_bid_cents
                            ? ` for ${formatUsd(auction.current_highest_bid_cents)}`
                            : ""}
                        </div>
                      )}

                      {!isSold && auctionStatus === "active" && topBidders.length > 0 && (
                        <div
                          style={{
                            marginTop: "10px",
                            padding: "8px 10px",
                            borderRadius: "8px",
                            background: "var(--bg-subtle)",
                            border: "1px solid var(--border-hairline)",
                            display: "grid",
                            gap: "5px",
                          }}
                        >
                          <div className="kpi-label" style={{ fontSize: "0.66rem" }}>
                            Top {topBidders.length} Bids
                          </div>
                          {topBidders.map((rb) => (
                            <div
                              key={`${rb.rank}-${rb.bidder_alias}-${rb.created_at}`}
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                                fontSize: "0.76rem",
                                padding: "4px 8px",
                                borderRadius: "6px",
                                background: rb.rank === 1 ? "var(--emerald-bg)" : "#ffffff",
                                border:
                                  rb.rank === 1
                                    ? "1px solid var(--emerald-border)"
                                    : "1px solid var(--border-hairline)",
                              }}
                            >
                              <span
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: "5px",
                                }}
                              >
                                {rb.rank === 1 && <Crown size={11} color="var(--emerald-text)" />}
                                <strong>#{rb.rank}</strong>
                                <span>{rb.bidder_alias}</span>
                              </span>
                              <strong
                                className="tabular-nums"
                                style={{
                                  color: rb.rank === 1 ? "var(--emerald-text)" : "var(--ink-950)",
                                }}
                              >
                                {formatUsd(rb.amount_cents)}
                              </strong>
                            </div>
                          ))}
                        </div>
                      )}

                      <div style={{ marginTop: "auto", paddingTop: "12px", display: "grid", gap: "8px" }}>
                        {isBuyerUser && visitsByProp[prop.id] && !isSold && (() => {
                          const myVisit = visitsByProp[prop.id];
                          return (
                            <div
                              style={{
                                padding: "8px 10px",
                                borderRadius: "8px",
                                background: "var(--surface-muted, #faf8ff)",
                                border: "1px solid #ddd6fe",
                                fontSize: "0.78rem",
                                display: "grid",
                                gap: "6px",
                              }}
                            >
                              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                                <span style={{ display: "inline-flex", alignItems: "center", gap: "5px", fontWeight: 600, color: "#4c1d95" }}>
                                  <Calendar size={12} />
                                  <span>Visit: {new Date(myVisit.scheduled_at).toLocaleString()}</span>
                                </span>
                                <span className="badge badge-emerald" style={{ fontSize: "0.66rem", textTransform: "capitalize" }}>
                                  {myVisit.status.replace("_", " ")}
                                </span>
                              </div>
                              {myVisit.status === "scheduled" && (
                                <div style={{ display: "flex", gap: "6px" }}>
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-sm"
                                    style={{ flex: 1, padding: "4px 8px", fontSize: "0.74rem" }}
                                    disabled={visitBusyId === myVisit.id}
                                    onClick={() => void handleCardVisitRespond(myVisit, "confirm")}
                                  >
                                    Confirm Visit
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    style={{ flex: 1, padding: "4px 8px", fontSize: "0.74rem" }}
                                    disabled={visitBusyId === myVisit.id}
                                    onClick={() =>
                                      setRescheduleCardPropId(
                                        rescheduleCardPropId === prop.id ? null : prop.id
                                      )
                                    }
                                  >
                                    Reschedule
                                  </button>
                                </div>
                              )}
                              {rescheduleCardPropId === prop.id && (
                                <div style={{ display: "grid", gap: "6px" }}>
                                  <input
                                    type="datetime-local"
                                    className="input"
                                    style={{ fontSize: "0.75rem", padding: "5px 8px" }}
                                    value={rescheduleCardDate}
                                    onChange={(e) => setRescheduleCardDate(e.target.value)}
                                  />
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-sm"
                                    style={{ fontSize: "0.74rem" }}
                                    disabled={visitBusyId === myVisit.id}
                                    onClick={() => void handleCardVisitRespond(myVisit, "reschedule")}
                                  >
                                    Send Reschedule
                                  </button>
                                </div>
                              )}
                              {!feedbackByVisitId[myVisit.id] &&
                                myVisit.status !== "cancelled" &&
                                myVisit.status !== "completed" &&
                                isVisitDayOrPast(myVisit.scheduled_at) && (
                                  <div
                                    style={{
                                      padding: "8px",
                                      borderRadius: "6px",
                                      background: "#ffffff",
                                      border: "1px dashed #8b5cf6",
                                      display: "grid",
                                      gap: "6px",
                                    }}
                                  >
                                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                                      <span style={{ fontWeight: 600, fontSize: "0.74rem" }}>
                                        Have you visited this property?
                                      </span>
                                      {openFeedbackVisitId !== myVisit.id && (
                                        <button
                                          type="button"
                                          className="btn btn-primary btn-sm"
                                          style={{ padding: "3px 8px", fontSize: "0.72rem" }}
                                          onClick={() => setOpenFeedbackVisitId(myVisit.id)}
                                        >
                                          <ClipboardCheck size={12} />
                                          <span>Yes, I Have Visited</span>
                                        </button>
                                      )}
                                    </div>
                                    {openFeedbackVisitId === myVisit.id && (
                                      <div style={{ display: "grid", gap: "6px" }}>
                                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px" }}>
                                          <select
                                            aria-label="Card Condition Rating"
                                            className="input"
                                            style={{ fontSize: "0.74rem", padding: "4px 6px" }}
                                            value={fbCond}
                                            onChange={(e) => setFbCond(Number(e.target.value))}
                                          >
                                            <option value={5}>Cond: 5 (Great)</option>
                                            <option value={4}>Cond: 4 (Good)</option>
                                            <option value={3}>Cond: 3 (Fair)</option>
                                            <option value={2}>Cond: 2 (Low)</option>
                                            <option value={1}>Cond: 1 (Poor)</option>
                                          </select>
                                          <select
                                            aria-label="Card Location Rating"
                                            className="input"
                                            style={{ fontSize: "0.74rem", padding: "4px 6px" }}
                                            value={fbLoc}
                                            onChange={(e) => setFbLoc(Number(e.target.value))}
                                          >
                                            <option value={5}>Loc: 5 (Prime)</option>
                                            <option value={4}>Loc: 4 (Good)</option>
                                            <option value={3}>Loc: 3 (Avg)</option>
                                            <option value={2}>Loc: 2 (Fair)</option>
                                            <option value={1}>Loc: 1 (Poor)</option>
                                          </select>
                                        </div>
                                        <select
                                          aria-label="Card Purchase Intent"
                                          className="input"
                                          style={{ fontSize: "0.74rem", padding: "4px 6px" }}
                                          value={fbStance}
                                          onChange={(e) => setFbStance(e.target.value as BuyerInterestStance)}
                                        >
                                          <option value="interested">Interested to Buy</option>
                                          <option value="oscillating">Oscillating / Need Time</option>
                                          <option value="not_interested">Not Interested</option>
                                        </select>
                                        <input
                                          type="number"
                                          min={1000}
                                          step={5000}
                                          aria-label="Card Quotation USD"
                                          className="input"
                                          style={{ fontSize: "0.74rem", padding: "4px 8px" }}
                                          placeholder="Quotation willing to pay ($ USD)"
                                          value={fbQuote}
                                          onChange={(e) => setFbQuote(e.target.value)}
                                        />
                                        <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "0.72rem" }}>
                                          <input
                                            type="checkbox"
                                            checked={fbFinancing}
                                            onChange={(e) => setFbFinancing(e.target.checked)}
                                          />
                                          <span>Financing ready</span>
                                        </label>
                                        <textarea
                                          rows={2}
                                          className="input"
                                          style={{ fontSize: "0.74rem", padding: "4px 8px" }}
                                          placeholder="Inspection notes..."
                                          value={fbComments}
                                          onChange={(e) => setFbComments(e.target.value)}
                                        />
                                        <div style={{ display: "flex", gap: "6px" }}>
                                          <button
                                            type="button"
                                            className="btn btn-primary btn-sm"
                                            style={{ flex: 1, fontSize: "0.72rem" }}
                                            disabled={visitBusyId === myVisit.id}
                                            onClick={() => void handleCardSubmitFeedback(myVisit)}
                                          >
                                            Submit Feedback &amp; Quote
                                          </button>
                                          <button
                                            type="button"
                                            className="btn btn-secondary btn-sm"
                                            style={{ fontSize: "0.72rem" }}
                                            onClick={() => setOpenFeedbackVisitId(null)}
                                          >
                                            Cancel
                                          </button>
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                )}
                              {feedbackByVisitId[myVisit.id] && (
                                <div style={{ fontSize: "0.74rem", color: "#5b21b6", fontWeight: 600 }}>
                                  Feedback Submitted · Quote: $
                                  {feedbackByVisitId[myVisit.id].quotation_usd.toLocaleString()} (
                                  {feedbackByVisitId[myVisit.id].interest_stance.replace("_", " ")})
                                </div>
                              )}
                            </div>
                          );
                        })()}
                        {isBuyerUser && !isSold && (
                          <button
                            type="button"
                            className={`btn btn-sm ${interestedIds.has(prop.id) ? "btn-secondary" : "btn-outline"}`}
                            style={{ width: "100%" }}
                            disabled={markingId === prop.id || interestedIds.has(prop.id)}
                            onClick={() => void handleMarkInterested(prop.id)}
                          >
                            <CheckCircle2 size={14} />
                            <span>
                              {markingId === prop.id
                                ? "Marking..."
                                : interestedIds.has(prop.id)
                                  ? "Marked as Interested"
                                  : "Mark as Interested"}
                            </span>
                          </button>
                        )}
                        <Link
                          to={`/properties/${prop.id}`}
                          className="btn btn-primary btn-sm"
                          style={{ width: "100%" }}
                        >
                          <span>
                            {auctionStatus === "active" ? "Enter Bidding Room" : "View Listing"}
                          </span>
                          <ArrowRight size={14} />
                        </Link>
                      </div>
                    </div>
                  </SpotlightCard>
                </StaggerItem>
              );
            })}
          </StaggerGrid>
        )}
    </div>
  );
}

export function MarketplacePage() {
  return (
    <PageTransition>
      <main className="container" style={{ padding: "28px 24px 56px" }}>
        <MarketplaceSection />
      </main>
    </PageTransition>
  );
}
