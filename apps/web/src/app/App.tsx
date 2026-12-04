import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, MotionConfig, motion, useScroll, useSpring } from "framer-motion";
import {
  ArrowDown,
  ArrowRight,
  Bell,
  Building2,
  Check,
  CheckCheck,
  Gavel,
  Heart,
  Layers,
  LogIn,
  LogOut,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  User,
  X,
} from "lucide-react";
import {
  BrowserRouter,
  Link,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  KpiSparkline,
  LoadingSpinner,
  PageTransition,
  ScrollReveal,
  SpotlightCard,
  StaggerGrid,
  StaggerItem,
  ToastBanner,
} from "../components/MotionPrimitives";
import { BuyerPreferencesForm } from "../components/BuyerPreferencesForm";
import { ESignaturePad } from "../components/ESignaturePad";
import { AdminDashboard } from "../features/admin/AdminDashboard";
import { AuthProvider, useAuth } from "../features/auth/AuthContext";
import { ProtectedRoute } from "../features/auth/ProtectedRoute";
import { BuyerDashboard } from "../features/buyer/BuyerDashboard";
import { MarketplacePage, MarketplaceSection } from "../features/properties/MarketplacePage";
import { PropertyDetailPage } from "../features/properties/PropertyDetailPage";
import { WishlistPage } from "../features/properties/WishlistPage";
import {
  BUYER_TERMS_AND_CONDITIONS,
  generateAndDownloadBuyerAgreementPdf,
} from "../lib/buyerAgreementPdf";
import { SellerDashboard } from "../features/seller/SellerDashboard";
import {
  fetchAuctions,
  fetchMarketplaceProperties,
  fetchNotifications,
  fetchReadiness,
  findLatestAuctionForProperty,
  formatUsd,
  getNotificationsWebSocketUrl,
  markNotificationRead,
  type BuyerPreferences,
  type NotificationItem,
  type PublicAuction,
  type PublicListing,
  type ReadinessStatus,
} from "../lib/api";
import { useWishlist } from "../lib/wishlist";

const HERO_REEL = [
  { src: "/images/hero-residence.jpg", alt: "Modern architectural residence at twilight" },
  { src: "/images/villa-sunset.jpg", alt: "Luxury coastal estate at sunset" },
  { src: "/images/interior-values.jpg", alt: "Contemporary architectural interior" },
];

const WORKFLOW_STAGES = [
  {
    title: "Seller Onboarding & Intake",
    text: "Guided 5-step submission wizard with drag-and-drop media previews and a private ownership document vault.",
  },
  {
    title: "Admin Review & Acquisition",
    text: "Structured verification queue, information requests, cash acquisition offers, and evidence-backed approvals.",
  },
  {
    title: "Marketplace & Live Auctions",
    text: "Real-time WebSocket bidding, concurrency-safe validation, and deterministic highest-bid ranking.",
  },
  {
    title: "Closing & Audit Governance",
    text: "Milestone-tracked purchase workflows, strict role-based access control, and immutable audit logs.",
  },
];

function ArchitecturalBlueprintOverlay() {
  return (
    <svg
      className="hero-svg-overlay"
      viewBox="0 0 1200 700"
      fill="none"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      {/* Subtle architectural elevation wireframe on right */}
      <g opacity="0.28" stroke="url(#archGrad)" strokeWidth="1">
        <path d="M720 620 V260 L840 210 V620" />
        <path d="M840 620 V150 L980 110 V620" />
        <path d="M980 620 V230 L1110 270 V620" />
        <line x1="680" y1="620" x2="1160" y2="620" />
        <line x1="720" y1="340" x2="840" y2="310" strokeDasharray="4 4" />
        <line x1="840" y1="240" x2="980" y2="210" strokeDasharray="4 4" />
        <line x1="840" y1="360" x2="980" y2="335" strokeDasharray="4 4" />
        <line x1="980" y1="340" x2="1110" y2="365" strokeDasharray="4 4" />
      </g>
      {/* Pulsing structural telemetry nodes */}
      {[
        { cx: 840, cy: 210, delay: "0s" },
        { cx: 980, cy: 110, delay: "0.7s" },
        { cx: 840, cy: 150, delay: "1.4s" },
        { cx: 1110, cy: 270, delay: "2.1s" },
      ].map((node, i) => (
        <g key={i}>
          <circle cx={node.cx} cy={node.cy} r="3.5" fill="#c4b5fd" opacity="0.9" />
          <circle
            cx={node.cx}
            cy={node.cy}
            r="12"
            stroke="#c4b5fd"
            strokeWidth="1"
            opacity="0.35"
            className="hero-node-pulse"
            style={{ animationDelay: node.delay }}
          />
        </g>
      ))}
      <defs>
        <linearGradient id="archGrad" x1="720" y1="110" x2="1110" y2="620" gradientUnits="userSpaceOnUse">
          <stop stopColor="#c4b5fd" stopOpacity="0.85" />
          <stop offset="0.55" stopColor="#a855f7" stopOpacity="0.55" />
          <stop offset="1" stopColor="#c4b5fd" stopOpacity="0.05" />
        </linearGradient>
      </defs>
    </svg>
  );
}

function LandingPage() {
  const { token, profile, effectiveRole, savePreferences } = useAuth();
  const [readiness, setReadiness] = useState<ReadinessStatus | null>(null);
  const [listings, setListings] = useState<PublicListing[]>([]);
  const [auctions, setAuctions] = useState<PublicAuction[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [appliedSearch, setAppliedSearch] = useState<string | undefined>(undefined);
  const [reelIdx, setReelIdx] = useState(0);
  const [pointerOffset, setPointerOffset] = useState({ x: 0, y: 0 });
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [prefsNotice, setPrefsNotice] = useState<string | null>(null);

  const isBuyerUser = Boolean(profile && effectiveRole === "buyer");

  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, { stiffness: 160, damping: 28, restDelta: 0.001 });

  useEffect(() => {
    const timer = setInterval(() => {
      setReelIdx((prev) => (prev + 1) % HERO_REEL.length);
    }, 6500);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    fetchReadiness()
      .then((data) => {
        if (active) setReadiness(data);
      })
      .catch(() => {
        // Readiness ticker stays in CHECKING state if backend is offline
      });

    Promise.all([fetchMarketplaceProperties({}, token), fetchAuctions(token)])
      .then(([propsData, aucData]) => {
        if (active) {
          setListings(propsData);
          setAuctions(aucData);
        }
      })
      .catch(() => {
        // Marketplace data stays empty if backend is offline
      });

    return () => {
      active = false;
    };
  }, [token]);

  const scrollToMarketplace = () => {
    const el = document.getElementById("marketplace-section");
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const featured = listings[0];
  const featuredAuction = featured
    ? findLatestAuctionForProperty(auctions, featured.id)
    : undefined;
  const activeAuctionsCount = auctions.filter((a) => a.status === "active").length;

  const tickerItems = [
    { label: "PLATFORM STATUS", value: readiness ? readiness.status.toUpperCase() : "CHECKING" },
    { label: "PUBLISHED ASSETS", value: `${listings.length} VERIFIED` },
    { label: "LIVE AUCTIONS", value: `${activeAuctionsCount} ACTIVE` },
    { label: "REAL-TIME ENGINE", value: "WEBSOCKET BIDDING" },
    { label: "SECURITY POSTURE", value: "SERVER-AUTHORITATIVE RBAC" },
    { label: "COMPLIANCE", value: "IMMUTABLE AUDIT LOGS" },
  ];

  return (
    <PageTransition>
      <motion.div className="scroll-progress-bar" style={{ scaleX }} aria-hidden="true" />
      <main>
        <section
          className="hero-doppel"
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 18;
            const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 12;
            setPointerOffset({ x: -nx, y: -ny });
          }}
        >
          {/* Full-bleed Architectural Background Cinema */}
          <div
            className="hero-bg-cinema"
            aria-hidden="true"
            style={{
              transform: `translate3d(${pointerOffset.x}px, ${pointerOffset.y}px, 0) scale(1.04)`,
              transition: "transform 0.35s cubic-bezier(0.22, 1, 0.36, 1)",
            }}
          >
            <AnimatePresence mode="sync">
              <motion.img
                key={HERO_REEL[reelIdx].src}
                src={HERO_REEL[reelIdx].src}
                alt=""
                className="hero-doppel-bg-img"
                initial={{ opacity: 0, scale: 1.06 }}
                animate={{ opacity: 0.62, scale: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 1.35 }}
              />
            </AnimatePresence>
          </div>
          <div className="hero-doppel-scrim" aria-hidden="true" />
          <div className="hero-blueprint-grid" aria-hidden="true" />
          <div className="hero-scanline" aria-hidden="true" />
          <ArchitecturalBlueprintOverlay />
          <div className="hero-aurora-orb hero-aurora-1" aria-hidden="true" />
          <div className="hero-aurora-orb hero-aurora-2" aria-hidden="true" />

          <div className="hero-doppel-inner">
            {/* Top-Left Eyebrow & Commanding Display Headline */}
            <div className="hero-doppel-top">
              <motion.div
                className="hero-eyebrow"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.45 }}
              >
                <Sparkles size={13} />
                <span>VeritasEstate Institutional Portal</span>
                <span>·</span>
                <span>Prime U.S. Architectural Acquisitions</span>
              </motion.div>

              <motion.h1
                className="hero-doppel-title"
                initial={{ opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.58, delay: 0.06, ease: [0.22, 1, 0.36, 1] }}
              >
                Prime Real Estate,{" "}
                <span className="hero-title-accent-animated">Acquired &amp; Auctioned</span> with
                Institutional Precision.
              </motion.h1>

              <div className="hero-doppel-reel-controls">
                {HERO_REEL.map((slide, i) => (
                  <button
                    key={slide.src}
                    type="button"
                    aria-label={`Show architectural scene ${i + 1}`}
                    className={`hero-reel-dot ${i === reelIdx ? "active" : ""}`}
                    onClick={() => setReelIdx(i)}
                  />
                ))}
              </div>
            </div>

            {/* Bottom Split: Left 3-Stat Telemetry Strip + Right Value Prop & Pill CTA */}
            <div className="hero-doppel-bottom">
              <motion.div
                className="hero-doppel-stats"
                initial={{ opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.55, delay: 0.14 }}
              >
                <div className="hero-doppel-stat">
                  <div className="hero-doppel-stat-val tabular-nums">{listings.length}</div>
                  <div className="hero-doppel-stat-label">Verified Assets</div>
                  <div className="hero-doppel-stat-sub">Acquisition-approved</div>
                </div>
                <div className="hero-doppel-stat">
                  <div className="hero-doppel-stat-val tabular-nums">{activeAuctionsCount}</div>
                  <div className="hero-doppel-stat-label">Live Auctions</div>
                  <div className="hero-doppel-stat-sub">Real-time WebSocket rooms</div>
                </div>
                <div className="hero-doppel-stat">
                  <div className="hero-doppel-stat-val tabular-nums">100%</div>
                  <div className="hero-doppel-stat-label">Audit Governed</div>
                  <div className="hero-doppel-stat-sub">Milestone-tracked closings</div>
                </div>
                <div className="hero-doppel-spark-wrap" aria-hidden="true">
                  <KpiSparkline points={[18, 28, 24, 42, 38, 60, 56, 82]} color="#c4b5fd" />
                  <span className="hero-doppel-spark-tag font-mono">LIVE EXCHANGE</span>
                </div>
              </motion.div>

              <motion.div
                className="hero-doppel-cta-col"
                initial={{ opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.55, delay: 0.18 }}
              >
                <p className="hero-subtitle">
                  From verified seller intake and administrative underwriting to real-time WebSocket
                  bidding and milestone-tracked closings — unified in one architectural SaaS
                  platform.
                </p>

                <form
                  className="hero-search-bar"
                  onSubmit={(e) => {
                    e.preventDefault();
                    setAppliedSearch(searchQuery);
                    scrollToMarketplace();
                  }}
                >
                  <Search size={16} style={{ marginLeft: "8px", opacity: 0.85, flexShrink: 0 }} />
                  <input
                    className="hero-search-input"
                    aria-label="Search marketplace by city, state, or title"
                    placeholder="Search Austin, Naples, Villa..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                  <button type="submit" className="btn btn-light btn-sm">
                    Search
                  </button>
                </form>

                <div className="hero-doppel-actions">
                  <button
                    type="button"
                    className="hero-pill-cta"
                    onClick={scrollToMarketplace}
                  >
                    <span>Explore Marketplace</span>
                    <span className="hero-pill-cta-icon" aria-hidden="true">
                      <ArrowDown size={15} />
                    </span>
                  </button>

                  <Link to="/seller" className="btn btn-ghost-light">
                    <span>Submit a Property</span>
                    <ArrowRight size={14} />
                  </Link>

                  {isBuyerUser && (
                    <button
                      type="button"
                      className="btn btn-ghost-light"
                      onClick={() => {
                        setPrefsNotice(null);
                        setPrefsOpen((prev) => !prev);
                      }}
                    >
                      <SlidersHorizontal size={14} />
                      <span>My Preferences</span>
                    </button>
                  )}

                  {featured && (
                    <Link to={`/properties/${featured.id}`} className="hero-featured-chip">
                      <span className="live-dot" style={{ width: "6px", height: "6px" }} />
                      <span className="tabular-nums">
                        {featured.title} ·{" "}
                        {featured.hide_price
                          ? "Price Pending Acquisition"
                          : formatUsd(
                              featuredAuction?.current_highest_bid_cents ??
                                featured.asking_price_cents
                            )}
                      </span>
                      <ArrowRight size={12} />
                    </Link>
                  )}
                </div>
              </motion.div>
            </div>
          </div>
        </section>

        {/* Live Market Telemetry Ticker */}
        <div className="market-ticker" aria-label="Live platform telemetry">
          <div className="market-ticker-track">
            {[...tickerItems, ...tickerItems].map((item, idx) => (
              <span key={`${item.label}-${idx}`} className="ticker-item font-mono">
                <span className="live-dot" style={{ width: "6px", height: "6px" }} />
                <span style={{ opacity: 0.7 }}>{item.label}:</span>
                <span className="ticker-accent">{item.value}</span>
              </span>
            ))}
          </div>
        </div>

        <section className="section section-white">
          <div className="container">
            <ScrollReveal>
              <div className="section-header-split">
                <div>
                  <div className="section-kicker" style={{ marginBottom: "8px" }}>
                    <Layers size={12} />
                    <span>INSTITUTIONAL ARCHITECTURE</span>
                  </div>
                  <h2 className="section-title">Controlled Lifecycle from Intake to Closing</h2>
                </div>
                <p className="section-desc">
                  Engineered for institutional acquisitions teams, property owners, and compliance
                  administrators with server-authoritative bidding and complete audit trails.
                </p>
              </div>
            </ScrollReveal>
            <div className="lifecycle-visual-wrap">
              <div className="lifecycle-connector-line" aria-hidden="true" />
              <StaggerGrid className="capabilities-grid">
                {WORKFLOW_STAGES.map((stage, idx) => (
                  <StaggerItem key={stage.title}>
                    <SpotlightCard className="capability-card capability-card-glow">
                      <div className="capability-card-top">
                        <div className="capability-num">{String(idx + 1).padStart(2, "0")}</div>
                        <span className="capability-icon-chip" aria-hidden="true">
                          {idx === 0 && <Building2 size={15} />}
                          {idx === 1 && <ShieldCheck size={15} />}
                          {idx === 2 && <Gavel size={15} />}
                          {idx === 3 && <CheckCheck size={15} />}
                        </span>
                      </div>
                      <h3 className="section-heading" style={{ fontSize: "0.96rem" }}>
                        {stage.title}
                      </h3>
                      <p className="section-desc" style={{ fontSize: "0.83rem" }}>
                        {stage.text}
                      </p>
                    </SpotlightCard>
                  </StaggerItem>
                ))}
              </StaggerGrid>
            </div>
          </div>
        </section>

        {/* Merged Marketplace & Listed Properties Section (visible on scroll) */}
        <section className="section marketplace-band">
          <div className="container">
            {isBuyerUser && prefsOpen && (
              <div className="card" style={{ marginBottom: "24px" }}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: "14px",
                  }}
                >
                  <div>
                    <h3 className="section-heading">My Property Preferences</h3>
                    <p className="section-desc">
                      Receive automatic notifications when properties matching your preferred area or
                      property type are listed.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setPrefsOpen(false)}
                  >
                    Close
                  </button>
                </div>
                <BuyerPreferencesForm
                  initial={profile?.preferences ?? null}
                  submitting={savingPrefs}
                  submitLabel="Update Preferences"
                  onSubmit={async (prefs) => {
                    setSavingPrefs(true);
                    try {
                      await savePreferences(prefs);
                      setPrefsNotice("Property preferences updated.");
                      setPrefsOpen(false);
                    } finally {
                      setSavingPrefs(false);
                    }
                  }}
                />
              </div>
            )}
            {prefsNotice && (
              <div style={{ marginBottom: "16px" }}>
                <ToastBanner type="success" message={prefsNotice} />
              </div>
            )}
            <MarketplaceSection embedded externalQuery={appliedSearch} />
          </div>
        </section>

        <footer className="site-footer">
          <div className="footer-inner">
            <span>VeritasEstate · Institutional U.S. Real Estate Platform</span>
            <span>Security-First Architecture · Financial Products Gated Pending Legal Review</span>
          </div>
        </footer>
      </main>
    </PageTransition>
  );
}

function LoginPage() {
  const { signIn, register, loading, error, profile } = useAuth();
  const navigate = useNavigate();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState<"buyer" | "seller">("buyer");
  const [address, setAddress] = useState("");
  const [occupation, setOccupation] = useState("");
  const [annualSalary, setAnnualSalary] = useState("");
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [eSignature, setESignature] = useState<string | null>(null);
  const [regStep, setRegStep] = useState<1 | 2 | 3 | 4>(1);
  const [formError, setFormError] = useState<string | null>(null);

  const validateStep1 = (): boolean => {
    if (displayName.trim().length < 2) {
      setFormError("Please enter your full name (at least 2 characters).");
      return false;
    }
    if (!email.trim()) {
      setFormError("Please enter your email address.");
      return false;
    }
    if (password.length < 8) {
      setFormError("Password must be at least 8 characters.");
      return false;
    }
    return true;
  };

  const validateStep2 = (): number | null => {
    const parsedSalary = Number(annualSalary);
    if (!address.trim()) {
      setFormError("Please enter your residential address.");
      return null;
    }
    if (!occupation.trim()) {
      setFormError("Please enter your occupation.");
      return null;
    }
    if (!annualSalary.trim() || !Number.isFinite(parsedSalary) || parsedSalary < 0) {
      setFormError("Please enter a valid annual salary.");
      return null;
    }
    return parsedSalary;
  };

  const validateStep3 = (): boolean => {
    if (!termsAccepted) {
      setFormError("Please accept the Buyer Terms & Conditions.");
      return false;
    }
    if (!eSignature) {
      setFormError("Please provide your e-signature to accept the Terms & Conditions.");
      return false;
    }
    return true;
  };

  const handleCompleteBuyerRegistration = async (prefs: BuyerPreferences) => {
    setFormError(null);
    if (!validateStep1()) return;
    const parsedSalary = validateStep2();
    if (parsedSalary === null || !validateStep3() || !eSignature) return;

    const signedInProfile = await register({
      email,
      password,
      display_name: displayName,
      role: "buyer",
      address: address.trim(),
      occupation: occupation.trim(),
      annual_salary_usd: Math.round(parsedSalary),
      terms_accepted: true,
      e_signature: eSignature,
      preferences: prefs,
    });
    if (signedInProfile) {
      generateAndDownloadBuyerAgreementPdf({
        displayName: displayName.trim(),
        email: email.trim(),
        address: address.trim(),
        occupation: occupation.trim(),
        annualSalaryUsd: Math.round(parsedSalary),
        signatureDataUrl: eSignature,
      });
      navigate("/");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (mode === "register" && role === "buyer") {
      if (regStep === 1 && validateStep1()) {
        setRegStep(2);
      } else if (regStep === 2 && validateStep2() !== null) {
        setRegStep(3);
      } else if (regStep === 3 && validateStep3()) {
        setRegStep(4);
      }
      return;
    }

    const signedInProfile =
      mode === "login"
        ? await signIn(email, password)
        : await register({ email, password, display_name: displayName, role });
    if (signedInProfile) {
      navigate("/");
    }
  };

  return (
    <PageTransition>
      <main className="auth-split">
        <div className="auth-showcase">
          <img src="/images/interior-values.jpg" alt="Modern architectural interior" />
          <div className="auth-showcase-content">
            <span
              className="badge badge-emerald"
              style={{ alignSelf: "flex-start", marginBottom: "12px" }}
            >
              <ShieldCheck size={13} />
              Server-Authoritative RBAC
            </span>
            <h2
              style={{
                margin: "0 0 8px",
                fontSize: "1.65rem",
                fontWeight: 700,
                letterSpacing: "-0.025em",
                lineHeight: 1.2,
              }}
            >
              Institutional Discipline for Every Real Estate Transaction
            </h2>
            <p style={{ margin: 0, color: "rgba(241, 245, 249, 0.85)", fontSize: "0.875rem" }}>
              Access property submission workflows, live auction bidding rooms, and compliance-grade
              administrative oversight.
            </p>
          </div>
        </div>

        <SpotlightCard className="card">
          <div className="filter-tabs" style={{ marginBottom: "20px" }}>
            <button
              type="button"
              className={`filter-tab ${mode === "login" ? "active" : ""}`}
              onClick={() => setMode("login")}
            >
              Sign In
            </button>
            <button
              type="button"
              className={`filter-tab ${mode === "register" ? "active" : ""}`}
              onClick={() => setMode("register")}
            >
              Create Account
            </button>
          </div>

          <h1 className="page-title" style={{ marginBottom: "6px" }}>
            {mode === "login" ? "Sign In" : "Register Account"}
          </h1>
          <p className="section-desc" style={{ marginBottom: "20px" }}>
            Sessions are verified by the backend API and re-checked on reload.
          </p>

          <form onSubmit={(e) => void handleSubmit(e)} style={{ display: "grid", gap: "14px" }}>
            {mode === "register" && role === "buyer" && (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
                  gap: "6px",
                  marginBottom: "4px",
                }}
              >
                {[
                  { step: 1 as const, label: "1. Account" },
                  { step: 2 as const, label: "2. Profile" },
                  { step: 3 as const, label: "3. Terms & Sign" },
                  { step: 4 as const, label: "4. Preferences" },
                ].map((item) => {
                  const isActive = regStep === item.step;
                  const isDone = regStep > item.step;
                  return (
                    <div
                      key={item.step}
                      style={{
                        textAlign: "center",
                        padding: "6px 4px",
                        borderRadius: "6px",
                        fontSize: "0.74rem",
                        fontWeight: isActive || isDone ? 700 : 500,
                        background: isActive
                          ? "#6d28d9"
                          : isDone
                            ? "#ede9fe"
                            : "var(--surface-muted, #faf8ff)",
                        color: isActive ? "#ffffff" : isDone ? "#5b21b6" : "var(--text-muted)",
                        border: "1px solid var(--border)",
                      }}
                    >
                      {item.label}
                    </div>
                  );
                })}
              </div>
            )}

            {(mode === "login" || role === "seller" || regStep === 1) && (
              <>
                {mode === "register" && (
                  <>
                    <div className="form-field">
                      <label htmlFor="name-input" className="form-label">
                        Full Name
                      </label>
                      <input
                        id="name-input"
                        className="input"
                        placeholder="Jordan Vance"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        minLength={2}
                        required
                      />
                    </div>
                    <div className="form-field">
                      <label htmlFor="role-select" className="form-label">
                        Account Role
                      </label>
                      <select
                        id="role-select"
                        className="input"
                        value={role}
                        onChange={(e) => {
                          setRole(e.target.value as "buyer" | "seller");
                          setRegStep(1);
                          setFormError(null);
                        }}
                      >
                        <option value="buyer">Buyer / Investor</option>
                        <option value="seller">Property Seller</option>
                      </select>
                    </div>
                  </>
                )}

                <div className="form-field">
                  <label htmlFor="email-input" className="form-label">
                    Email Address
                  </label>
                  <input
                    id="email-input"
                    className="input"
                    type="email"
                    autoComplete="email"
                    placeholder="name@firm.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                </div>

                <div className="form-field">
                  <label htmlFor="password-input" className="form-label">
                    Password
                  </label>
                  <input
                    id="password-input"
                    className="input"
                    type="password"
                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                    minLength={8}
                    placeholder="Minimum 8 characters"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                </div>

                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={loading}
                  style={{ marginTop: "4px" }}
                >
                  {loading && <LoadingSpinner size={14} />}
                  <span>
                    {loading
                      ? "Authenticating..."
                      : mode === "login"
                        ? "Sign In"
                        : role === "buyer"
                          ? "Next →"
                          : "Create Account"}
                  </span>
                </button>
              </>
            )}

            {mode === "register" && role === "buyer" && regStep === 2 && (
              <>
                <div className="form-field">
                  <label htmlFor="address-input" className="form-label">
                    Address
                  </label>
                  <input
                    id="address-input"
                    className="input"
                    placeholder="123 Congress Ave, Austin, TX 78701"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    required
                  />
                </div>

                <div className="form-field">
                  <label htmlFor="occupation-input" className="form-label">
                    Occupation
                  </label>
                  <input
                    id="occupation-input"
                    className="input"
                    placeholder="e.g. Software Engineer, Real Estate Investor"
                    value={occupation}
                    onChange={(e) => setOccupation(e.target.value)}
                    required
                  />
                </div>

                <div className="form-field">
                  <label htmlFor="salary-input" className="form-label">
                    Annual Salary (USD)
                  </label>
                  <input
                    id="salary-input"
                    className="input"
                    type="number"
                    min={0}
                    step={1000}
                    placeholder="150000"
                    value={annualSalary}
                    onChange={(e) => setAnnualSalary(e.target.value)}
                    required
                  />
                </div>

                <div style={{ display: "flex", gap: "10px", justifyContent: "space-between", marginTop: "4px" }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      setFormError(null);
                      setRegStep(1);
                    }}
                  >
                    ← Back
                  </button>
                  <button type="submit" className="btn btn-primary">
                    Next →
                  </button>
                </div>
              </>
            )}

            {mode === "register" && role === "buyer" && regStep === 3 && (
              <>
                <div className="form-field">
                  <span className="form-label">Buyer Terms & Conditions</span>
                  <div
                    style={{
                      maxHeight: "130px",
                      overflowY: "auto",
                      padding: "10px 12px",
                      borderRadius: "8px",
                      border: "1px solid var(--border)",
                      background: "var(--surface-muted, #faf8ff)",
                      fontSize: "0.78rem",
                      lineHeight: 1.45,
                      color: "var(--text-secondary)",
                      display: "grid",
                      gap: "6px",
                    }}
                  >
                    {BUYER_TERMS_AND_CONDITIONS.map((clause) => (
                      <p key={clause} style={{ margin: 0 }}>
                        {clause}
                      </p>
                    ))}
                  </div>
                  <label
                    htmlFor="buyer-terms-checkbox"
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "8px",
                      fontSize: "0.84rem",
                      marginTop: "6px",
                      cursor: "pointer",
                    }}
                  >
                    <input
                      id="buyer-terms-checkbox"
                      type="checkbox"
                      checked={termsAccepted}
                      onChange={(e) => setTermsAccepted(e.target.checked)}
                    />
                    <span>I have read and accept the Buyer Terms &amp; Conditions</span>
                  </label>
                </div>

                <div className="form-field">
                  <span className="form-label">
                    E-Signature (Required to Accept &amp; Download PDF)
                  </span>
                  <ESignaturePad
                    value={eSignature}
                    onChange={setESignature}
                    signerName={displayName}
                  />
                </div>

                <div style={{ display: "flex", gap: "10px", justifyContent: "space-between", marginTop: "4px" }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      setFormError(null);
                      setRegStep(2);
                    }}
                  >
                    ← Back
                  </button>
                  <button type="submit" className="btn btn-primary">
                    Next →
                  </button>
                </div>
              </>
            )}

            {mode === "register" && role === "buyer" && regStep === 4 && (
              <div style={{ display: "grid", gap: "12px" }}>
                <div
                  style={{
                    padding: "10px 12px",
                    borderRadius: "8px",
                    background: "var(--surface-muted, #faf8ff)",
                    border: "1px solid var(--border)",
                    fontSize: "0.82rem",
                  }}
                >
                  <strong>Step 4 of 4: Property Preferences</strong> — Tell us your preferred areas
                  and property types so we can notify you as matching listings open.
                </div>
                <BuyerPreferencesForm
                  submitLabel="Create Account & Download Signed PDF"
                  secondaryLabel="← Back"
                  onSecondary={() => {
                    setFormError(null);
                    setRegStep(3);
                  }}
                  onSubmit={handleCompleteBuyerRegistration}
                  submitting={loading}
                />
              </div>
            )}

            <ToastBanner type="error" message={formError ?? error} />
            {profile && (
              <ToastBanner type="success" message={`Signed in as ${profile.display_name}`} />
            )}
          </form>
        </SpotlightCard>
      </main>
    </PageTransition>
  );
}

function Navigation() {
  const { token, profile, isRealAdmin, adminViewMode, effectiveRole, setAdminViewMode, signOut } =
    useAuth();
  const navigate = useNavigate();
  const { items: wishlistItems } = useWishlist(profile?.id, token);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [openNotif, setOpenNotif] = useState(false);
  const [openAccount, setOpenAccount] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [liveToastNotif, setLiveToastNotif] = useState<NotificationItem | null>(null);
  const seenNotifIdsRef = useRef<Set<string> | null>(null);

  const loadNotifications = useCallback(async () => {
    if (!token) {
      setNotifications([]);
      seenNotifIdsRef.current = null;
      setLiveToastNotif(null);
      return;
    }
    try {
      const items = await fetchNotifications(token);
      setNotifications(items);
      if (seenNotifIdsRef.current === null) {
        seenNotifIdsRef.current = new Set(items.map((n) => n.id));
      } else {
        const newlyArrived = items.find(
          (n) => !n.is_read && !seenNotifIdsRef.current?.has(n.id)
        );
        items.forEach((n) => seenNotifIdsRef.current?.add(n.id));
        if (newlyArrived) {
          setLiveToastNotif(newlyArrived);
        }
      }
    } catch {
      // ignore transient errors
    }
  }, [token]);

  useEffect(() => {
    void loadNotifications();
    if (!token) return;
    let ws: WebSocket | null = null;
    try {
      ws = new WebSocket(getNotificationsWebSocketUrl(token));
      ws.onmessage = (event) => {
        try {
          const parsed = JSON.parse(String(event.data)) as {
            event?: string;
            data?: NotificationItem;
          };
          if (parsed.event === "notification.created" && parsed.data) {
            const incoming = parsed.data;
            seenNotifIdsRef.current?.add(incoming.id);
            setNotifications((prev) =>
              prev.some((n) => n.id === incoming.id) ? prev : [incoming, ...prev]
            );
            setLiveToastNotif(incoming);
            window.dispatchEvent(new CustomEvent("veritas:live-update", { detail: incoming }));
          }
        } catch {
          void loadNotifications();
        }
      };
    } catch {
      // ignore ws init failure; fallback polling handles sync
    }
    const interval = setInterval(() => {
      void loadNotifications();
    }, 15000);
    return () => {
      clearInterval(interval);
      ws?.close();
    };
  }, [loadNotifications, token]);

  useEffect(() => {
    if (!liveToastNotif) return;
    const timer = setTimeout(() => {
      setLiveToastNotif(null);
    }, 5000);
    return () => clearTimeout(timer);
  }, [liveToastNotif]);

  useEffect(() => {
    if (!openNotif && !openAccount) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenNotif(false);
        setOpenAccount(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openNotif, openAccount]);

  const unreadItems = notifications.filter((n) => !n.is_read);
  const unreadCount = unreadItems.length;

  const handleMarkAllRead = async () => {
    if (!token || unreadCount === 0) return;
    setMarkingAll(true);
    try {
      await Promise.all(unreadItems.map((n) => markNotificationRead(token, n.id)));
      await loadNotifications();
    } finally {
      setMarkingAll(false);
    }
  };

  const handleNotificationClick = (n: NotificationItem) => {
    if (!n.is_read && token) {
      void markNotificationRead(token, n.id).then(() => loadNotifications());
    }
    if (n.resource_type === "property" && n.resource_id) {
      setOpenNotif(false);
      setLiveToastNotif(null);
      navigate(`/properties/${n.resource_id}`);
    }
  };

  const isAdmin = Boolean(profile && isRealAdmin && effectiveRole === "admin");
  const isSeller = Boolean(profile && effectiveRole === "seller");
  const isBuyer = Boolean(profile && effectiveRole === "buyer");

  const primaryRole = isRealAdmin
    ? adminViewMode === "buyer"
      ? "Admin · User"
      : adminViewMode === "seller"
        ? "Admin · Seller"
        : "Admin"
    : isSeller
      ? "Seller"
      : isBuyer
        ? "Buyer"
        : "Member";
  const userInitial = (profile?.display_name?.trim()[0] ?? "U").toUpperCase();

  return (
    <header className="site-header">
      <div className="nav-inner">
        <div className="nav-left">
          <Link to="/" className="brand">
            <span className="brand-mark" aria-hidden="true">
              <Building2 size={16} />
            </span>
            <span>VeritasEstate</span>
          </Link>
          <span className="env-pill">
            <span className="live-dot" style={{ width: "6px", height: "6px" }} />
            Institutional Portal
          </span>
        </div>

        <div className="nav-actions">
          {profile && isRealAdmin && (
            <div
              role="group"
              aria-label="Admin role mode switcher"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "3px",
                padding: "3px",
                borderRadius: "999px",
                background: "var(--bg-subtle)",
                border: "1px solid var(--border-hairline)",
              }}
            >
              {(
                [
                  { mode: "buyer", label: "User", target: "/marketplace" },
                  { mode: "seller", label: "Seller", target: "/seller" },
                  { mode: "admin", label: "Admin", target: "/admin" },
                ] as const
              ).map(({ mode, label, target }) => {
                const active = adminViewMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    className={`btn btn-sm ${active ? "btn-primary" : "btn-outline"}`}
                    style={{
                      padding: "3px 10px",
                      fontSize: "0.74rem",
                      borderRadius: "999px",
                      border: active ? undefined : "none",
                      minHeight: "26px",
                    }}
                    aria-pressed={active}
                    onClick={() => {
                      setAdminViewMode(mode);
                      setOpenNotif(false);
                      setOpenAccount(false);
                      navigate(target);
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}

          {/* Wishlist Page Button */}
          <button
            type="button"
            className="notif-btn"
            aria-label={`Wishlist (${wishlistItems.length} saved)`}
            title="Wishlist"
            onClick={() => {
              setOpenNotif(false);
              setOpenAccount(false);
              navigate("/wishlist");
            }}
          >
            <Heart
              size={16}
              fill={wishlistItems.length > 0 ? "#ef4444" : "none"}
              color={wishlistItems.length > 0 ? "#ef4444" : "currentColor"}
            />
            {wishlistItems.length > 0 && (
              <span className="notif-count tabular-nums">{wishlistItems.length}</span>
            )}
          </button>

          {profile && (
            <>
              <button
                type="button"
                className="notif-btn"
                aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ""}`}
                aria-expanded={openNotif}
                onClick={() => {
                  setOpenNotif((o) => !o);
                  setOpenAccount(false);
                  void loadNotifications();
                }}
              >
                <Bell size={16} />
                {unreadCount > 0 && (
                  <span className="notif-count tabular-nums">{unreadCount}</span>
                )}
              </button>

              <AnimatePresence>
                {openNotif && (
                  <motion.div
                    className="notif-popover"
                    role="dialog"
                    aria-label="Notifications"
                    initial={{ opacity: 0, y: -8, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.96 }}
                    transition={{ duration: 0.18 }}
                  >
                    <div className="notif-popover-header">
                      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                        <strong style={{ fontSize: "0.84rem" }}>Notifications</strong>
                        {unreadCount > 0 && (
                          <span className="badge badge-emerald tabular-nums">
                            {unreadCount} unread
                          </span>
                        )}
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                        {unreadCount > 0 && (
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            disabled={markingAll}
                            onClick={() => void handleMarkAllRead()}
                          >
                            {markingAll ? <LoadingSpinner size={12} /> : <CheckCheck size={13} />}
                            <span>Mark all read</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => setOpenNotif(false)}
                        >
                          Close
                        </button>
                      </div>
                    </div>

                    <div className="notif-popover-body">
                      {notifications.length === 0 ? (
                        <p className="section-desc" style={{ padding: "12px 6px" }}>
                          No notifications yet.
                        </p>
                      ) : (
                        notifications.map((n) => {
                          const isNavigable = n.resource_type === "property" && Boolean(n.resource_id);
                          return (
                          <div
                            key={n.id}
                            className={`notif-item ${!n.is_read ? "is-unread" : ""}`}
                            style={isNavigable ? { cursor: "pointer" } : undefined}
                            onClick={isNavigable ? () => handleNotificationClick(n) : undefined}
                          >
                            <div
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "flex-start",
                                gap: "8px",
                              }}
                            >
                              <strong style={{ color: "var(--ink-950)" }}>{n.title}</strong>
                              {!n.is_read && token && (
                                <button
                                  type="button"
                                  className="icon-btn-ghost"
                                  style={{
                                    color: "var(--emerald-text)",
                                    fontSize: "0.74rem",
                                    fontWeight: 600,
                                    display: "inline-flex",
                                    gap: "3px",
                                    padding: "2px 6px",
                                  }}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void markNotificationRead(token, n.id).then(() =>
                                      loadNotifications()
                                    );
                                  }}
                                >
                                  <Check size={12} />
                                  <span>Read</span>
                                </button>
                              )}
                            </div>
                            <p style={{ margin: "4px 0 0", color: "var(--ink-700)" }}>
                              {n.message}
                            </p>
                          </div>
                          );
                        })
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </>
          )}

          {profile && (
            <span className="account-role-capsule" title={`${profile.display_name} (${primaryRole})`}>
              <span className="live-dot" style={{ width: "6px", height: "6px" }} />
              <span>{primaryRole}</span>
            </span>
          )}

          {/* People / Account Icon Button + Dropdown */}
          <button
            type="button"
            className={`notif-btn ${profile ? "account-btn-signed-in" : ""}`}
            aria-label="Account menu"
            aria-expanded={openAccount}
            title={profile ? `${profile.display_name} (${primaryRole})` : "Account"}
            onClick={() => {
              setOpenAccount((o) => !o);
              setOpenNotif(false);
            }}
          >
            <User size={16} />
            {profile && <span className="account-online-dot" aria-hidden="true" />}
          </button>

          <AnimatePresence>
            {openAccount && (
              <motion.div
                className="notif-popover account-popover"
                role="dialog"
                aria-label="Account menu"
                initial={{ opacity: 0, y: -8, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.96 }}
                transition={{ duration: 0.18 }}
              >
                {profile ? (
                  <div className="account-popover-body">
                    <div className="account-popover-profile">
                      <span className="user-chip-avatar" aria-hidden="true">
                        {userInitial}
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 650, fontSize: "0.88rem", color: "var(--ink-950)" }}>
                          {profile.display_name}
                        </div>
                        <div style={{ fontSize: "0.72rem", color: "var(--emerald-text)", fontWeight: 600 }}>
                          {primaryRole} Account
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      style={{ width: "100%" }}
                      onClick={() => {
                        setOpenAccount(false);
                        navigate(
                          isAdmin ? "/admin" : isSeller ? "/seller" : "/buyer"
                        );
                      }}
                    >
                      <span>
                        {isAdmin
                          ? "Go to Command Center"
                          : isSeller
                            ? "Go to Seller Studio"
                            : "Go to Buyer Hub"}
                      </span>
                      <ArrowRight size={14} />
                    </button>

                    {isRealAdmin && (
                      <div style={{ display: "grid", gap: "6px" }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          style={{ width: "100%" }}
                          onClick={() => {
                            setAdminViewMode("buyer");
                            setOpenAccount(false);
                            navigate("/buyer");
                          }}
                        >
                          Switch to User (Buyer Hub)
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          style={{ width: "100%" }}
                          onClick={() => {
                            setAdminViewMode("seller");
                            setOpenAccount(false);
                            navigate("/seller");
                          }}
                        >
                          Switch to Seller Studio
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          style={{ width: "100%" }}
                          onClick={() => {
                            setAdminViewMode("admin");
                            setOpenAccount(false);
                            navigate("/admin");
                          }}
                        >
                          Switch to Admin Console
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      style={{ width: "100%" }}
                      onClick={() => {
                        setOpenAccount(false);
                        navigate("/");
                      }}
                    >
                      <span>Marketplace &amp; Overview</span>
                    </button>

                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      style={{ width: "100%" }}
                      onClick={() => {
                        setOpenAccount(false);
                        signOut();
                      }}
                    >
                      <LogOut size={14} />
                      <span>Sign Out</span>
                    </button>
                  </div>
                ) : (
                  <div className="account-popover-body">
                    <div style={{ fontWeight: 650, fontSize: "0.88rem", color: "var(--ink-950)" }}>
                      Sign in required
                    </div>
                    <p className="section-desc" style={{ fontSize: "0.8rem" }}>
                      Please sign in to access your Buyer Hub, live bidding, or Seller Studio.
                    </p>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      style={{ width: "100%" }}
                      onClick={() => {
                        setOpenAccount(false);
                        navigate("/login");
                      }}
                    >
                      <LogIn size={14} />
                      <span>Sign In</span>
                    </button>
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Auto-hiding Live Notification Pop-up Toast */}
      <AnimatePresence>
        {liveToastNotif && (
          <motion.div
            key={liveToastNotif.id}
            className="live-notif-toast"
            role="status"
            aria-live="polite"
            style={
              liveToastNotif.resource_type === "property" && liveToastNotif.resource_id
                ? { cursor: "pointer" }
                : undefined
            }
            onClick={
              liveToastNotif.resource_type === "property" && liveToastNotif.resource_id
                ? () => handleNotificationClick(liveToastNotif)
                : undefined
            }
            initial={{ opacity: 0, y: 18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={{ duration: 0.22 }}
          >
            <div className="live-notif-toast-icon" aria-hidden="true">
              <Bell size={16} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <span className="live-dot" style={{ width: "6px", height: "6px" }} />
                <strong style={{ fontSize: "0.84rem", color: "var(--ink-950)" }}>
                  {liveToastNotif.title}
                </strong>
              </div>
              <p style={{ margin: "3px 0 0", fontSize: "0.78rem", color: "var(--ink-600)", lineHeight: 1.4 }}>
                {liveToastNotif.message}
              </p>
            </div>
            <button
              type="button"
              className="icon-btn-ghost"
              aria-label="Dismiss notification"
              onClick={(e) => {
                e.stopPropagation();
                setLiveToastNotif(null);
              }}
            >
              <X size={14} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
}

function AnimatedRoutes() {
  const location = useLocation();
  return (
    <Routes location={location} key={location.pathname}>
      <Route path="/" element={<LandingPage />} />
      <Route path="/marketplace" element={<MarketplacePage />} />
      <Route path="/wishlist" element={<WishlistPage />} />
      <Route path="/properties/:id" element={<PropertyDetailPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route
        path="/buyer"
        element={
          <ProtectedRoute requiredRole="buyer">
            <BuyerDashboard />
          </ProtectedRoute>
        }
      />
      <Route
        path="/seller"
        element={
          <ProtectedRoute requiredRole="seller">
            <SellerDashboard />
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin"
        element={
          <ProtectedRoute requiredRole="admin">
            <AdminDashboard />
          </ProtectedRoute>
        }
      />
    </Routes>
  );
}

export function App() {
  return (
    <MotionConfig reducedMotion="user">
      <AuthProvider>
        <BrowserRouter>
          <Navigation />
          <AnimatedRoutes />
        </BrowserRouter>
      </AuthProvider>
    </MotionConfig>
  );
}

export default App;
