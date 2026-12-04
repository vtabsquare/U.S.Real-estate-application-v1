import { useCallback, useEffect, useState } from "react";
import {
  BarChart3,
  Building2,
  CheckCircle2,
  FileCheck2,
  FolderKanban,
  Handshake,
  PlusCircle,
  RefreshCw,
  UploadCloud,
} from "lucide-react";
import { AppShell } from "../../components/AppShell";
import {
  AnimatedCounter,
  KpiSparkline,
  SpotlightCard,
  ConfirmModal,
  LoadingSpinner,
  PageTransition,
  StaggerGrid,
  StaggerItem,
  ToastBanner,
} from "../../components/MotionPrimitives";
import { PipelineChart } from "../../components/PipelineChart";
import { PropertyImage, resolvePrimaryMediaUrl } from "../../components/PropertyThumb";
import { StatusBadge } from "../../components/StatusBadge";
import {
  addPropertyDocument,
  addPropertyMedia,
  createPropertyDraft,
  deletePropertyMedia,
  fetchSellerProperties,
  formatUsd,
  respondToOffer,
  setPrimaryPropertyMedia,
  submitProperty,
  withdrawProperty,
  type SellerProperty,
} from "../../lib/api";
import { useAuth } from "../auth/AuthContext";

const WIZARD_STEPS = [
  "1. Basics & Address",
  "2. Specs & Valuation",
  "3. Photos & Primary",
  "4. Document Vault",
  "5. Review & Submit",
];

const PORTFOLIO_STAGES = [
  { key: "draft", label: "Draft" },
  { key: "submitted", label: "Submitted" },
  { key: "under_review", label: "Under Review" },
  { key: "offer_sent", label: "Offer Sent" },
  { key: "acquired", label: "Acquired" },
  { key: "auction_active", label: "Auction Active" },
  { key: "sold", label: "Sold" },
];

function getPortfolioStageIndex(status: string): number {
  const normalized = status.toLowerCase();
  if (normalized === "draft") return 0;
  if (normalized === "submitted") return 1;
  if (
    normalized === "under_review" ||
    normalized === "information_requested" ||
    normalized === "approved_for_negotiation"
  ) {
    return 2;
  }
  if (normalized === "offer_sent" || normalized === "offer_accepted") return 3;
  if (normalized === "acquired" || normalized === "approved_for_listing") return 4;
  if (normalized === "auction_active") return 5;
  if (normalized === "under_contract" || normalized === "sold") return 6;
  return -1;
}

export function SellerDashboard() {
  const { token, profile } = useAuth();
  const [properties, setProperties] = useState<SellerProperty[]>([]);
  const [infoResponseByProp, setInfoResponseByProp] = useState<Record<string, string>>({});
  const [infoDocCategoryByProp, setInfoDocCategoryByProp] = useState<Record<string, string>>({});
  const [infoFilesByProp, setInfoFilesByProp] = useState<
    Record<string, Array<{ fileName: string; contentType: string; fileDataUrl: string }>>
  >({});
  const [sellerView, setSellerView] = useState<"portfolio" | "wizard" | "insights">("portfolio");
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [step, setStep] = useState(0);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: string;
    confirmLabel?: string;
    danger?: boolean;
    onConfirm: () => void;
  } | null>(null);

  const [title, setTitle] = useState("");
  const [address, setAddress] = useState("");
  const [city, setCity] = useState("");
  const [stateCode, setStateCode] = useState("TX");
  const [zipCode, setZipCode] = useState("78701");
  const [propertyType, setPropertyType] = useState("Single Family");
  const [askingDollars, setAskingDollars] = useState("950000");
  const [sqft, setSqft] = useState("2600");
  const [bedrooms, setBedrooms] = useState("4");
  const [bathrooms, setBathrooms] = useState("3");
  const [condition, setCondition] = useState("Turnkey");
  const [occupancy, setOccupancy] = useState("Vacant");
  const [description, setDescription] = useState("");

  const [pendingImages, setPendingImages] = useState<string[]>([]);
  const [customImageUrl, setCustomImageUrl] = useState("");
  const [primaryIdx, setPrimaryIdx] = useState(0);
  const [docCategories, setDocCategories] = useState<string[]>(["deed", "disclosure"]);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const list = await fetchSellerProperties(token);
      setProperties(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load properties.");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!token || properties.length === 0) return;
    const hasLiveAuction = properties.some(
      (p) => p.status === "auction_active" || p.status === "approved_for_listing"
    );
    if (!hasLiveAuction) return;
    const timer = setInterval(() => {
      void load();
    }, 5000);
    return () => clearInterval(timer);
  }, [token, properties, load]);

  const handleLocalFilePick = (files: FileList | null) => {
    if (!files) return;
    Array.from(files).forEach((file) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result !== "string") return;
        const img = new Image();
        img.onload = () => {
          const maxDim = 1400;
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const canvas = document.createElement("canvas");
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            setPendingImages((prev) => [...prev, canvas.toDataURL("image/jpeg", 0.82)]);
          } else {
            setPendingImages((prev) => [...prev, reader.result as string]);
          }
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  };

  const stepValid = [
    Boolean(title.trim().length >= 3 && address.trim() && city.trim() && stateCode.trim().length === 2),
    Boolean(Number(askingDollars) >= 1000 && Number(sqft) > 0 && description.trim().length >= 10),
    pendingImages.length > 0,
    docCategories.length > 0,
    true,
  ];

  const handleWizardSubmit = async (submitImmediately: boolean) => {
    if (!token) return;
    setError(null);
    setFeedback(null);
    setBusyAction(true);
    try {
      const created = await createPropertyDraft(token, {
        title,
        address_line1: address,
        city,
        state: stateCode,
        zip_code: zipCode,
        property_type: propertyType,
        bedrooms: Number(bedrooms),
        bathrooms: Number(bathrooms),
        sqft: Number(sqft),
        asking_price_cents: Math.round(Number(askingDollars) * 100),
        description,
        condition,
        occupancy,
      });

      // Upload primary photo first so primaryIdx is respected, then remaining media & docs in parallel
      const orderedImages = [
        ...(pendingImages[primaryIdx] ? [pendingImages[primaryIdx]] : []),
        ...pendingImages.filter((_, idx) => idx !== primaryIdx),
      ];
      if (orderedImages.length > 0) {
        await addPropertyMedia(token, created.id, orderedImages[0]);
      }
      await Promise.all([
        ...orderedImages.slice(1).map((url) => addPropertyMedia(token, created.id, url)),
        ...docCategories.map((cat) => addPropertyDocument(token, created.id, cat)),
        ...(submitImmediately ? [submitProperty(token, created.id)] : []),
      ]);
      setTitle("");
      setAddress("");
      setCity("");
      setDescription("");
      setPendingImages([]);
      setCustomImageUrl("");
      setPrimaryIdx(0);
      setStep(0);
      setSellerView("portfolio");
      setFeedback(
        submitImmediately
          ? "Property submitted to the administrative review queue."
          : "Property saved as a private draft."
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save property.");
    } finally {
      setBusyAction(false);
    }
  };

  const runPropAction = async (fn: () => Promise<unknown>, msg: string) => {
    setError(null);
    setFeedback(null);
    setBusyAction(true);
    try {
      await fn();
      setFeedback(msg);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed.");
    } finally {
      setBusyAction(false);
    }
  };

  const inReviewCount = properties.filter((p) =>
    ["submitted", "under_review", "information_requested", "approved_for_negotiation"].includes(
      p.status
    )
  ).length;
  const offerCount = properties.filter((p) => p.status === "offer_sent").length;
  const activeContractCount = properties.filter((p) =>
    ["acquired", "approved_for_listing", "auction_active", "under_contract", "sold"].includes(
      p.status
    )
  ).length;

  const chartData = Object.entries(
    properties.reduce<Record<string, number>>((acc, p) => {
      acc[p.status] = (acc[p.status] ?? 0) + 1;
      return acc;
    }, {})
  ).map(([k, v]) => ({ label: k.replace(/_/g, " "), value: v }));

  return (
    <AppShell
      variant="seller"
      portalTag="Property Owner"
      portalTitle="Seller Studio"
      userName={profile?.display_name ?? "Seller"}
      userRoleLabel="Seller Account"
      activeId={sellerView}
      onSelect={(id) => setSellerView(id as "portfolio" | "wizard" | "insights")}
      items={[
        {
          id: "portfolio",
          label: "My Portfolio",
          icon: <Building2 size={16} />,
          badge: properties.length,
          group: "Portfolio",
        },
        {
          id: "wizard",
          label: "Submit Property",
          icon: <PlusCircle size={16} />,
          group: "Portfolio",
        },
        {
          id: "insights",
          label: "Pipeline Insights",
          icon: <BarChart3 size={16} />,
          group: "Analytics",
        },
      ]}
      quickSummary={
        <>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <span>Under Review</span>
            <strong className="tabular-nums">{inReviewCount}</strong>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <span>Pending Offers</span>
            <strong className="tabular-nums">{offerCount}</strong>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <span>Active / Contract</span>
            <strong className="tabular-nums">{activeContractCount}</strong>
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
            <h1 className="page-title">Seller Studio</h1>
            <p className="section-desc" style={{ marginTop: "4px" }}>
              Manage asset submissions and review acquisition offers.
            </p>
          </div>
          <div style={{ display: "flex", gap: "8px" }}>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => void load()}
            >
              <RefreshCw size={13} />
              <span>Refresh Status</span>
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setSellerView("wizard")}
            >
              <PlusCircle size={14} />
              <span>New Submission</span>
            </button>
          </div>
        </div>

        <StaggerGrid className="kpi-grid" style={{ marginBottom: "20px" }}>
          <StaggerItem>
            <SpotlightCard className="kpi-tile">
              <div className="kpi-top-row">
                <span className="kpi-label">Total Submissions</span>
                <span className="kpi-icon-box">
                  <FolderKanban size={14} />
                </span>
              </div>
              <div className="kpi-bottom-row"><div><div className="kpi-value">
                <AnimatedCounter value={properties.length} />
              </div>
              <span className="kpi-sub">Portfolio properties</span></div><KpiSparkline points={[18, 28, 24, 42, 38, 56, 62, 74]} color="#8b5cf6" /></div>
            </SpotlightCard>
          </StaggerItem>
          <StaggerItem>
            <SpotlightCard className="kpi-tile">
              <div className="kpi-top-row">
                <span className="kpi-label">Under Review</span>
                <span className="kpi-icon-box">
                  <FileCheck2 size={14} />
                </span>
              </div>
              <div className="kpi-bottom-row"><div><div className="kpi-value">
                <AnimatedCounter value={inReviewCount} />
              </div>
              <span className="kpi-sub">In underwriting queue</span></div><KpiSparkline points={[30, 26, 38, 44, 52, 48, 66, 70]} color="#0ea5e9" /></div>
            </SpotlightCard>
          </StaggerItem>
          <StaggerItem>
            <SpotlightCard className="kpi-tile">
              <div className="kpi-top-row">
                <span className="kpi-label">Pending Offers</span>
                <span className="kpi-icon-box">
                  <Handshake size={14} />
                </span>
              </div>
              <div className="kpi-bottom-row"><div><div className="kpi-value">
                <AnimatedCounter value={offerCount} />
              </div>
              <span className="kpi-sub">Awaiting your response</span></div><KpiSparkline points={[14, 22, 32, 28, 46, 54, 60, 78]} color="#f59e0b" /></div>
            </SpotlightCard>
          </StaggerItem>
          <StaggerItem>
            <SpotlightCard className="kpi-tile">
              <div className="kpi-top-row">
                <span className="kpi-label">Active / Sold</span>
                <span className="kpi-icon-box">
                  <CheckCircle2 size={14} />
                </span>
              </div>
              <div className="kpi-bottom-row"><div><div className="kpi-value">
                <AnimatedCounter value={activeContractCount} />
              </div>
              <span className="kpi-sub">Acquired, live, or closing</span></div><KpiSparkline points={[24, 32, 30, 40, 48, 58, 64, 72]} color="#6366f1" /></div>
            </SpotlightCard>
          </StaggerItem>
        </StaggerGrid>

        <ToastBanner type="success" message={feedback} onDismiss={() => setFeedback(null)} />
        <ToastBanner type="error" message={error} onDismiss={() => setError(null)} />

        {sellerView === "insights" && (
          <PipelineChart
            title="Portfolio Pipeline by Status"
            subtitle="Live breakdown across draft, underwriting, offers, auctions, and closing"
            data={chartData}
            accentColor="#5B21B6"
          />
        )}

        {sellerView === "wizard" && (
          <section className="card" style={{ marginBottom: "24px" }}>
            <div className="card-header">
              <div>
                <h2 className="section-heading">Guided Property Submission Wizard</h2>
                <p className="listing-meta" style={{ marginTop: "2px" }}>
                  Complete all five steps to submit your property for institutional underwriting.
                </p>
              </div>
              <span className="badge badge-neutral tabular-nums">
                Step {step + 1} of {WIZARD_STEPS.length}
              </span>
            </div>

            <div className="wizard-steps" role="tablist">
              {WIZARD_STEPS.map((label, idx) => {
                const isCompleted = idx < step && stepValid[idx];
                return (
                  <button
                    key={label}
                    type="button"
                    role="tab"
                    aria-selected={step === idx}
                    className={`wizard-step ${
                      step === idx ? "active" : isCompleted ? "completed" : ""
                    }`}
                    onClick={() => setStep(idx)}
                  >
                    {isCompleted && <CheckCircle2 size={13} style={{ flexShrink: 0 }} />}
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            {step === 0 && (
              <div className="form-grid">
                <div className="form-field">
                  <label htmlFor="w-title" className="form-label">
                    Property Title
                  </label>
                  <input
                    id="w-title"
                    className="input"
                    placeholder="e.g. Oakridge Modern Residence"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    required
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="w-addr" className="form-label">
                    Street Address
                  </label>
                  <input
                    id="w-addr"
                    className="input"
                    placeholder="1408 Barton Springs Blvd"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    required
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="w-city" className="form-label">
                    City
                  </label>
                  <input
                    id="w-city"
                    className="input"
                    placeholder="Austin"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    required
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="w-state" className="form-label">
                    State (2-Letter)
                  </label>
                  <input
                    id="w-state"
                    className="input"
                    maxLength={2}
                    value={stateCode}
                    onChange={(e) => setStateCode(e.target.value.toUpperCase())}
                    required
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="w-zip" className="form-label">
                    ZIP Code
                  </label>
                  <input
                    id="w-zip"
                    className="input tabular-nums"
                    value={zipCode}
                    onChange={(e) => setZipCode(e.target.value)}
                    required
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="w-type" className="form-label">
                    Property Type
                  </label>
                  <select
                    id="w-type"
                    className="input"
                    value={propertyType}
                    onChange={(e) => setPropertyType(e.target.value)}
                  >
                    <option value="Single Family">Single Family</option>
                    <option value="Luxury Villa">Luxury Villa</option>
                    <option value="Townhouse">Townhouse</option>
                    <option value="Condominium">Condominium</option>
                  </select>
                </div>
              </div>
            )}

            {step === 1 && (
              <div style={{ display: "grid", gap: "14px" }}>
                <div className="form-grid">
                  <div className="form-field">
                    <label htmlFor="w-price" className="form-label">
                      Asking Price (USD)
                    </label>
                    <input
                      id="w-price"
                      className="input tabular-nums"
                      type="number"
                      min={1000}
                      value={askingDollars}
                      onChange={(e) => setAskingDollars(e.target.value)}
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor="w-sqft" className="form-label">
                      Square Feet
                    </label>
                    <input
                      id="w-sqft"
                      className="input tabular-nums"
                      type="number"
                      value={sqft}
                      onChange={(e) => setSqft(e.target.value)}
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor="w-beds" className="form-label">
                      Bedrooms
                    </label>
                    <input
                      id="w-beds"
                      className="input tabular-nums"
                      type="number"
                      value={bedrooms}
                      onChange={(e) => setBedrooms(e.target.value)}
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor="w-baths" className="form-label">
                      Bathrooms
                    </label>
                    <input
                      id="w-baths"
                      className="input tabular-nums"
                      type="number"
                      step="0.5"
                      value={bathrooms}
                      onChange={(e) => setBathrooms(e.target.value)}
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor="w-cond" className="form-label">
                      Condition
                    </label>
                    <input
                      id="w-cond"
                      className="input"
                      value={condition}
                      onChange={(e) => setCondition(e.target.value)}
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor="w-occ" className="form-label">
                      Occupancy
                    </label>
                    <input
                      id="w-occ"
                      className="input"
                      value={occupancy}
                      onChange={(e) => setOccupancy(e.target.value)}
                    />
                  </div>
                </div>
                <div className="form-field">
                  <label htmlFor="w-desc" className="form-label">
                    Property Description (min 10 characters)
                  </label>
                  <textarea
                    id="w-desc"
                    className="input"
                    rows={3}
                    placeholder="Architectural highlights, recent renovations, lot features..."
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                  {description.length > 0 && description.trim().length < 10 && (
                    <span className="form-error">
                      Please enter at least 10 characters ({10 - description.trim().length} more).
                    </span>
                  )}
                </div>
              </div>
            )}

            {step === 2 && (
              <div style={{ display: "grid", gap: "16px" }}>
                <div
                  className={`dropzone ${draggingFiles ? "is-dragging" : ""}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDraggingFiles(true);
                  }}
                  onDragLeave={() => setDraggingFiles(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDraggingFiles(false);
                    handleLocalFilePick(e.dataTransfer.files);
                  }}
                >
                  <UploadCloud
                    size={22}
                    style={{ color: "var(--accent-emerald)", marginBottom: "6px" }}
                  />
                  <div style={{ fontWeight: 600, fontSize: "0.875rem" }}>
                    Drag &amp; drop property photos here, or select files
                  </div>
                  <div className="form-hint" style={{ marginBottom: "10px" }}>
                    Supports JPEG, PNG, and WEBP. Images are automatically optimized for gallery
                    display.
                  </div>
                  <label htmlFor="w-file" className="btn btn-outline btn-sm">
                    Choose Photos
                    <input
                      id="w-file"
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      multiple
                      style={{ display: "none" }}
                      onChange={(e) => handleLocalFilePick(e.target.files)}
                    />
                  </label>
                </div>

                <div className="form-field">
                  <label htmlFor="w-img-url" className="form-label">
                    Or Add Image URL
                  </label>
                  <div style={{ display: "flex", gap: "8px" }}>
                    <input
                      id="w-img-url"
                      className="input"
                      placeholder="https://example.com/property-photo.jpg"
                      value={customImageUrl}
                      onChange={(e) => setCustomImageUrl(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => {
                        if (customImageUrl.trim()) {
                          setPendingImages((prev) => [...prev, customImageUrl.trim()]);
                          setCustomImageUrl("");
                        }
                      }}
                    >
                      Add URL
                    </button>
                  </div>
                </div>

                {pendingImages.length === 0 ? (
                  <div className="empty-state-box" style={{ padding: "18px" }}>
                    <p className="section-desc" style={{ margin: 0 }}>
                      No photos uploaded yet. Use drag &amp; drop, Choose Photos, or Add Image URL
                      above.
                    </p>
                  </div>
                ) : (
                  <div className="gallery-thumbs">
                    {pendingImages.map((url, idx) => (
                      <div key={`${url}-${idx}`} style={{ display: "grid", gap: "6px" }}>
                        <button
                          type="button"
                          className={`gallery-thumb ${primaryIdx === idx ? "active" : ""}`}
                          onClick={() => setPrimaryIdx(idx)}
                        >
                          <img src={url} alt={`Upload preview ${idx + 1}`} />
                        </button>
                        <div style={{ display: "flex", gap: "4px" }}>
                          <button
                            type="button"
                            className={`btn btn-sm ${
                              primaryIdx === idx ? "btn-primary" : "btn-outline"
                            }`}
                            style={{ flex: 1 }}
                            onClick={() => setPrimaryIdx(idx)}
                          >
                            {primaryIdx === idx ? "★ Primary" : "Set Primary"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            aria-label={`Remove photo ${idx + 1}`}
                            onClick={() => {
                              setPendingImages((prev) => prev.filter((_, i) => i !== idx));
                              setPrimaryIdx((prevPrimary) => {
                                if (idx < prevPrimary) return prevPrimary - 1;
                                if (idx === prevPrimary) return 0;
                                return prevPrimary;
                              });
                            }}
                          >
                            ×
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {step === 3 && (
              <div style={{ display: "grid", gap: "12px" }}>
                <div className="governance-banner">
                  Restricted ownership documents are stored in a private vault and never exposed on
                  public marketplace listings.
                </div>
                <div className="form-label">Select Document Categories to Attach</div>
                <div className="filter-tabs">
                  {["deed", "title_report", "tax_record", "disclosure", "other"].map((cat) => {
                    const selected = docCategories.includes(cat);
                    return (
                      <button
                        key={cat}
                        type="button"
                        className={`filter-tab ${selected ? "active" : ""}`}
                        onClick={() =>
                          setDocCategories((prev) =>
                            selected ? prev.filter((c) => c !== cat) : [...prev, cat]
                          )
                        }
                      >
                        {cat.replace("_", " ")} {selected ? "✓" : "+"}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {step === 4 && (
              <div style={{ display: "grid", gap: "12px" }}>
                <div className="valuation-strip" style={{ marginTop: 0 }}>
                  <span>
                    <span style={{ color: "var(--ink-500)" }}>Property: </span>
                    <strong>{title || "Untitled"}</strong>
                  </span>
                  <span>
                    <span style={{ color: "var(--ink-500)" }}>Location: </span>
                    <strong>
                      {city || "—"}, {stateCode} {zipCode}
                    </strong>
                  </span>
                  <span className="tabular-nums">
                    <span style={{ color: "var(--ink-500)" }}>Asking Valuation: </span>
                    <strong>${Number(askingDollars || 0).toLocaleString()}</strong>
                  </span>
                  <span className="tabular-nums">
                    <span style={{ color: "var(--ink-500)" }}>Media / Docs: </span>
                    <strong>
                      {pendingImages.length} photos · {docCategories.length} docs
                    </strong>
                  </span>
                </div>
                <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", marginTop: "6px" }}>
                  <button
                    type="button"
                    className="btn btn-outline"
                    disabled={busyAction}
                    onClick={() => void handleWizardSubmit(false)}
                  >
                    {busyAction && <LoadingSpinner size={14} />}
                    <span>Save as Draft</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busyAction}
                    onClick={() => void handleWizardSubmit(true)}
                  >
                    {busyAction && <LoadingSpinner size={14} />}
                    <span>Submit for Admin Review</span>
                  </button>
                </div>
              </div>
            )}

            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                marginTop: "20px",
                paddingTop: "14px",
                borderTop: "1px solid var(--border-hairline)",
              }}
            >
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={step === 0}
                onClick={() => setStep((s) => Math.max(0, s - 1))}
              >
                ← Previous
              </button>
              <button
                type="button"
                className="btn btn-dark btn-sm"
                disabled={step === WIZARD_STEPS.length - 1}
                onClick={() => setStep((s) => Math.min(WIZARD_STEPS.length - 1, s + 1))}
              >
                Next Step →
              </button>
            </div>
          </section>
        )}

        {sellerView === "portfolio" && (
          <section className="card">
            <div className="card-header">
              <div>
                <h2 className="section-heading">My Portfolio ({properties.length})</h2>
                <p className="listing-meta" style={{ marginTop: "2px" }}>
                  Track underwriting milestones, compare acquisition offers, and approve winning bids.
                </p>
              </div>
            </div>

            {loading && <div className="skeleton" style={{ height: "160px" }} />}

            {!loading && properties.length === 0 && (
              <div className="empty-state-box">
                <p className="section-desc" style={{ marginBottom: "14px" }}>
                  No properties submitted yet. Launch the guided wizard to submit your first
                  property.
                </p>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => setSellerView("wizard")}
                >
                  Open Submission Wizard
                </button>
              </div>
            )}

            <div style={{ display: "grid", gap: "14px" }}>
              {[...properties]
                .sort(
                  (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
                )
                .map((p) => {
                const thumb = resolvePrimaryMediaUrl(p.media);
                const stageIdx = getPortfolioStageIndex(p.status);
                const offerDeltaPct =
                  p.offer_amount_cents && p.asking_price_cents > 0
                    ? (((p.offer_amount_cents - p.asking_price_cents) / p.asking_price_cents) *
                        100
                      ).toFixed(1)
                    : null;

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
                              {p.media.length} Photos · {p.documents.length} Private Docs
                            </div>
                          </div>
                          <StatusBadge
                            status={p.status === "under_contract" ? "sold" : p.status}
                          />
                        </div>

                        <div className="valuation-strip tabular-nums">
                          <span>
                            <span style={{ color: "var(--ink-500)" }}>Asking Valuation: </span>
                            <strong>{formatUsd(p.asking_price_cents)}</strong>
                          </span>
                          {p.offer_amount_cents && (
                            <span>
                              <span style={{ color: "var(--ink-500)" }}>Acquisition Offer: </span>
                              <strong style={{ color: "var(--emerald-text)" }}>
                                {formatUsd(p.offer_amount_cents)}
                              </strong>
                              {offerDeltaPct && (
                                <span
                                  style={{
                                    marginLeft: "6px",
                                    fontSize: "0.74rem",
                                    color: "var(--ink-500)",
                                  }}
                                >
                                  ({Number(offerDeltaPct) >= 0 ? "+" : ""}
                                  {offerDeltaPct}%)
                                </span>
                              )}
                            </span>
                          )}
                        </div>

                        {p.review_notes && (
                          <p
                            style={{
                              margin: "8px 0 0",
                              fontSize: "0.82rem",
                              color: "var(--ink-700)",
                            }}
                          >
                            <strong>Admin Note:</strong> {p.review_notes}
                          </p>
                        )}

                        {stageIdx >= 0 && (
                          <div className="workflow-stepper" aria-label="Property workflow stage">
                            {PORTFOLIO_STAGES.map((st, idx) => (
                              <div
                                key={st.key}
                                className={`workflow-step ${
                                  idx < stageIdx
                                    ? "is-done"
                                    : idx === stageIdx
                                      ? "is-current"
                                      : ""
                                }`}
                              >
                                {st.label}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {p.media.length > 0 && token && p.status === "draft" && (
                      <div className="gallery-thumbs" style={{ marginTop: "12px" }}>
                        {p.media.map((m) => (
                          <div
                            key={m.id}
                            style={{ display: "flex", gap: "4px", alignItems: "center" }}
                          >
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              disabled={busyAction}
                              onClick={() =>
                                void runPropAction(
                                  () => setPrimaryPropertyMedia(token, p.id, m.id),
                                  "Primary image updated."
                                )
                              }
                            >
                              {m.is_primary ? "★ Primary" : "Set Primary"}
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              disabled={busyAction}
                              onClick={() =>
                                void runPropAction(
                                  () => deletePropertyMedia(token, p.id, m.id),
                                  "Image removed."
                                )
                              }
                            >
                              ×
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    <div
                      style={{
                        display: "flex",
                        gap: "8px",
                        flexWrap: "wrap",
                        marginTop: "12px",
                      }}
                    >
                      {p.status === "draft" && token && (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={busyAction}
                          onClick={() =>
                            void runPropAction(
                              () => submitProperty(token, p.id),
                              "Submitted for review."
                            )
                          }
                        >
                          Submit for Review
                        </button>
                      )}
                      {p.status === "information_requested" && token && (
                        <div
                          style={{
                            flexBasis: "100%",
                            padding: "12px 14px",
                            borderRadius: "10px",
                            background: "var(--bg-subtle)",
                            border: "1px solid var(--border-hairline)",
                            display: "grid",
                            gap: "10px",
                          }}
                        >
                          <div className="form-field" style={{ margin: 0 }}>
                            <label htmlFor={`info-resp-${p.id}`} className="form-label">
                              Response to Admin Request
                            </label>
                            <textarea
                              id={`info-resp-${p.id}`}
                              className="input"
                              rows={2}
                              placeholder="Type your explanation or requested details..."
                              value={infoResponseByProp[p.id] ?? ""}
                              onChange={(e) =>
                                setInfoResponseByProp((prev) => ({
                                  ...prev,
                                  [p.id]: e.target.value,
                                }))
                              }
                            />
                          </div>
                          <div
                            style={{
                              display: "flex",
                              gap: "8px",
                              flexWrap: "wrap",
                              alignItems: "center",
                            }}
                          >
                            <select
                              aria-label="Attachment category"
                              className="input"
                              style={{ maxWidth: "160px" }}
                              value={infoDocCategoryByProp[p.id] ?? "other"}
                              onChange={(e) =>
                                setInfoDocCategoryByProp((prev) => ({
                                  ...prev,
                                  [p.id]: e.target.value,
                                }))
                              }
                            >
                              <option value="other">Other Document</option>
                              <option value="disclosure">Disclosure</option>
                              <option value="deed">Deed</option>
                              <option value="title_report">Title Report</option>
                              <option value="tax_record">Tax Record</option>
                            </select>
                            <label className="btn btn-outline btn-sm" style={{ cursor: "pointer" }}>
                              Attach Document(s)
                              <input
                                type="file"
                                multiple
                                accept=".pdf,.jpg,.jpeg,.png,.webp,.txt,.doc,.docx"
                                style={{ display: "none" }}
                                onChange={(e) => {
                                  const picked = e.target.files;
                                  if (!picked) return;
                                  Array.from(picked).forEach((file) => {
                                    const reader = new FileReader();
                                    reader.onload = () => {
                                      if (typeof reader.result !== "string") return;
                                      const dataUrl = reader.result;
                                      const contentType =
                                        file.type || "application/pdf";
                                      setInfoFilesByProp((prev) => ({
                                        ...prev,
                                        [p.id]: [
                                          ...(prev[p.id] ?? []),
                                          {
                                            fileName: file.name,
                                            contentType,
                                            fileDataUrl: dataUrl,
                                          },
                                        ],
                                      }));
                                    };
                                    reader.readAsDataURL(file);
                                  });
                                  e.target.value = "";
                                }}
                              />
                            </label>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={busyAction}
                              onClick={() =>
                                void runPropAction(async () => {
                                  const files = infoFilesByProp[p.id] ?? [];
                                  const cat = infoDocCategoryByProp[p.id] ?? "other";
                                  if (files.length > 0) {
                                    await Promise.all(
                                      files.map((f) => addPropertyDocument(token, p.id, cat, f))
                                    );
                                  }
                                  await submitProperty(
                                    token,
                                    p.id,
                                    infoResponseByProp[p.id] ?? ""
                                  );
                                  setInfoResponseByProp((prev) => ({ ...prev, [p.id]: "" }));
                                  setInfoFilesByProp((prev) => ({ ...prev, [p.id]: [] }));
                                }, "Response & documents submitted for review.")
                              }
                            >
                              Submit for Review
                            </button>
                          </div>
                          {(infoFilesByProp[p.id] ?? []).length > 0 && (
                            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                              {(infoFilesByProp[p.id] ?? []).map((f, idx) => (
                                <span key={`${f.fileName}-${idx}`} className="role-chip">
                                  {f.fileName}
                                  <button
                                    type="button"
                                    aria-label={`Remove ${f.fileName}`}
                                    style={{
                                      marginLeft: "6px",
                                      border: "none",
                                      background: "transparent",
                                      cursor: "pointer",
                                      fontWeight: 700,
                                    }}
                                    onClick={() =>
                                      setInfoFilesByProp((prev) => ({
                                        ...prev,
                                        [p.id]: (prev[p.id] ?? []).filter((_, i) => i !== idx),
                                      }))
                                    }
                                  >
                                    ×
                                  </button>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                      {p.status === "offer_sent" && token && (
                        <>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={busyAction}
                            onClick={() =>
                              setConfirmState({
                                title: `Accept Acquisition Offer for "${p.title}"?`,
                                description: `Accepting confirms the ${
                                  p.offer_amount_cents
                                    ? formatUsd(p.offer_amount_cents)
                                    : "acquisition"
                                } offer and advances the property toward acquisition.`,
                                confirmLabel: "Accept Offer",
                                onConfirm: () => {
                                  setConfirmState(null);
                                  void runPropAction(
                                    () => respondToOffer(token, p.id, true),
                                    "Offer accepted."
                                  );
                                },
                              })
                            }
                          >
                            Accept Offer
                          </button>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            disabled={busyAction}
                            onClick={() =>
                              setConfirmState({
                                title: `Reject Acquisition Offer for "${p.title}"?`,
                                description: "Declining rejects the current cash offer.",
                                confirmLabel: "Reject Offer",
                                danger: true,
                                onConfirm: () => {
                                  setConfirmState(null);
                                  void runPropAction(
                                    () => respondToOffer(token, p.id, false),
                                    "Offer rejected."
                                  );
                                },
                              })
                            }
                          >
                            Reject Offer
                          </button>
                        </>
                      )}
                      {![
                        "acquired",
                        "approved_for_listing",
                        "auction_active",
                        "sold",
                        "withdrawn",
                      ].includes(p.status) &&
                        token && (
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            disabled={busyAction}
                            onClick={() =>
                              setConfirmState({
                                title: `Withdraw "${p.title}"?`,
                                description:
                                  "Withdrawing removes this submission from the active review queue.",
                                confirmLabel: "Withdraw Property",
                                danger: true,
                                onConfirm: () => {
                                  setConfirmState(null);
                                  void runPropAction(
                                    () => withdrawProperty(token, p.id),
                                    "Submission withdrawn."
                                  );
                                },
                              })
                            }
                          >
                            Withdraw
                          </button>
                        )}
                    </div>

                    {(p.status === "auction_active" || p.status === "sold" || p.status === "under_contract") && (
                      <div
                        style={{
                          marginTop: "14px",
                          padding: "12px 14px",
                          borderRadius: "10px",
                          background: p.status === "sold" ? "var(--emerald-bg)" : "var(--bg-subtle)",
                          border:
                            p.status === "sold"
                              ? "1px solid var(--emerald-border)"
                              : "1px solid var(--border-hairline)",
                          fontSize: "0.84rem",
                          color: p.status === "sold" ? "var(--emerald-text)" : "var(--ink-700)",
                          fontWeight: 500,
                        }}
                      >
                        {p.status === "sold"
                          ? "Sold — The auction ended and the highest bidder was selected automatically. Live bidding details are restricted for seller accounts."
                          : "Auction In Progress — Buyer bidding is restricted for seller accounts. The winner is decided automatically by the highest bid when time ends."}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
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
