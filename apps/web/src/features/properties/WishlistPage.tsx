import { ArrowRight, Heart } from "lucide-react";
import { Link } from "react-router-dom";
import {
  PageTransition,
  SpotlightCard,
  StaggerGrid,
  StaggerItem,
} from "../../components/MotionPrimitives";
import { PropertyImage } from "../../components/PropertyThumb";
import { formatUsd } from "../../lib/api";
import { useWishlist } from "../../lib/wishlist";
import { useAuth } from "../auth/AuthContext";

export function WishlistPage() {
  const { token, profile } = useAuth();
  const { items, removeFromWishlist } = useWishlist(profile?.id, token);

  return (
    <PageTransition>
      <main className="container" style={{ padding: "28px 24px 56px" }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-end",
            flexWrap: "wrap",
            gap: "12px",
            marginBottom: "22px",
          }}
        >
          <div>
            <div className="section-kicker">
              <Heart size={12} />
              <span>{profile ? `${profile.display_name}'s Saved Portfolio` : "Guest Wishlist"}</span>
            </div>
            <h1 className="page-title">Saved Wishlist</h1>
            <p className="section-desc" style={{ marginTop: "4px" }}>
              Properties you have bookmarked for quick access and live auction tracking.
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <span className="badge badge-emerald tabular-nums">
              {items.length} {items.length === 1 ? "Property" : "Properties"}
            </span>
            <Link to="/" className="btn btn-outline btn-sm">
              ← Back to Marketplace
            </Link>
          </div>
        </div>

        {items.length === 0 ? (
          <div className="empty-state-box">
            <h2 className="section-heading" style={{ marginBottom: "6px" }}>
              Your Wishlist is Empty
            </h2>
            <p className="section-desc" style={{ marginBottom: "16px" }}>
              Browse the marketplace and click the heart icon on any property to save it here.
            </p>
            <Link to="/" className="btn btn-primary btn-sm">
              <span>Explore Marketplace</span>
              <ArrowRight size={14} />
            </Link>
          </div>
        ) : (
          <StaggerGrid className="listings-grid">
            {items.map((item) => (
              <StaggerItem key={item.id}>
                <SpotlightCard className="listing-card">
                  <div className="listing-img-wrap">
                    <Link
                      to={`/properties/${item.id}`}
                      style={{ display: "block", width: "100%", height: "100%" }}
                    >
                      <PropertyImage src={item.imageUrl ?? null} alt={item.title} />
                      {item.imageUrl && <div className="listing-img-gradient" />}
                    </Link>
                    <button
                      type="button"
                      className="wishlist-card-btn is-active"
                      aria-label={`Remove ${item.title} from wishlist`}
                      onClick={() => removeFromWishlist(item.id)}
                    >
                      <Heart size={15} fill="currentColor" />
                    </button>
                  </div>
                  <div className="listing-body">
                    <div className="listing-price tabular-nums">{formatUsd(item.priceCents)}</div>
                    <Link to={`/properties/${item.id}`}>
                      <h3 className="listing-title">{item.title}</h3>
                    </Link>
                    <div className="listing-meta">
                      {item.city}, {item.state}
                    </div>
                    <div style={{ marginTop: "auto", paddingTop: "12px" }}>
                      <Link
                        to={`/properties/${item.id}`}
                        className="btn btn-primary btn-sm"
                        style={{ width: "100%" }}
                      >
                        <span>View Listing</span>
                        <ArrowRight size={14} />
                      </Link>
                    </div>
                  </div>
                </SpotlightCard>
              </StaggerItem>
            ))}
          </StaggerGrid>
        )}
      </main>
    </PageTransition>
  );
}
