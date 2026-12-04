/**
 * Centralized API client & typed domain models.
 * Never store or reference secrets in VITE_* variables or UI components.
 */

export type Role =
  | "buyer"
  | "seller"
  | "support"
  | "property_manager"
  | "finance"
  | "compliance"
  | "admin";

export type AccountStatus = "pending" | "active" | "suspended" | "closed";

export interface BuyerPreferences {
  preferred_areas: string[];
  preferred_types: string[];
  min_budget_usd?: number | null;
  max_budget_usd?: number | null;
  min_bedrooms?: number | null;
  notes?: string | null;
}

export interface UserProfile {
  id: string;
  display_name: string;
  email?: string | null;
  account_status: AccountStatus;
  roles: Role[];
  address?: string | null;
  occupation?: string | null;
  annual_salary_usd?: number | null;
  terms_accepted?: boolean;
  terms_accepted_at?: string | null;
  has_e_signature?: boolean;
  preferences?: BuyerPreferences | null;
  created_at: string;
  updated_at: string;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  profile: UserProfile;
}

export interface ReadinessStatus {
  status: string;
  environment: string;
  features: {
    payments: boolean;
    escrow: boolean;
    profit_sharing: boolean;
    auctions: boolean;
  };
}

export interface PropertyMediaItem {
  id: string;
  object_key: string;
  url: string;
  content_type: string;
  is_primary: boolean;
  sort_order: number;
}

export interface PropertyDocumentItem {
  id: string;
  object_key: string;
  category: string;
  content_type: string;
  file_name?: string | null;
  has_attachment?: boolean;
  uploaded_at: string;
}

export interface SellerProperty {
  id: string;
  seller_id: string;
  title: string;
  address_line1: string;
  city: string;
  state: string;
  zip_code: string;
  property_type: string;
  bedrooms: number;
  bathrooms: number;
  sqft: number;
  asking_price_cents: number;
  currency: string;
  description: string;
  condition: string;
  occupancy: string;
  status: string;
  review_notes: string | null;
  offer_amount_cents: number | null;
  acquisition_evidence_ref: string | null;
  media: PropertyMediaItem[];
  documents: PropertyDocumentItem[];
  is_showcase_listing?: boolean;
  hide_price?: boolean;
  docs_verified?: boolean;
  docs_verified_at?: string | null;
  site_visit_verified?: boolean;
  site_visit_verified_at?: string | null;
  ai_suggested_price_cents?: number | null;
  ai_suggested_price_note?: string | null;
  created_at: string;
  updated_at: string;
}

export interface PublicListing {
  id: string;
  title: string;
  city: string;
  state: string;
  property_type: string;
  bedrooms: number;
  bathrooms: number;
  sqft: number;
  asking_price_cents: number;
  currency: string;
  description: string;
  status: string;
  media: PropertyMediaItem[];
  is_demo_sample?: boolean;
  is_showcase_listing?: boolean;
  hide_price?: boolean;
  created_at: string;
}

export interface NotificationItem {
  id: string;
  user_id: string;
  category: string;
  title: string;
  message: string;
  resource_type: string | null;
  resource_id: string | null;
  is_read: boolean;
  created_at: string;
}

export interface FeedbackItem {
  id: string;
  property_id: string;
  author_id: string;
  author_name: string;
  rating: number;
  comment: string;
  is_visible: boolean;
  created_at: string;
}

export interface AdminAnalytics {
  total_users: number;
  total_properties: number;
  properties_by_status: Record<string, number>;
  total_auctions: number;
  active_auctions: number;
  total_bids: number;
  total_transactions: number;
}

export interface PublicAuction {
  id: string;
  property_id: string;
  starting_price_cents: number;
  min_increment_cents: number;
  current_highest_bid_cents: number | null;
  minimum_next_bid_cents: number;
  currency: string;
  starts_at: string;
  ends_at: string;
  status: string;
  winner_user_id: string | null;
  winner_alias?: string | null;
  highest_bidder_id?: string | null;
  is_private?: boolean;
  invited_buyer_ids?: string[];
  property_title?: string | null;
  property_city?: string | null;
  property_state?: string | null;
  property_type?: string | null;
  property_media?: PropertyMediaItem[];
}

export interface PublicBid {
  id: string;
  auction_id: string;
  bidder_alias: string;
  amount_cents: number;
  currency: string;
  created_at: string;
}

export interface RankedBidder {
  rank: number;
  bidder_alias: string;
  amount_cents: number;
  currency: string;
  created_at: string;
}

export interface BidRecord {
  id: string;
  auction_id: string;
  bidder_id: string;
  amount_cents: number;
  currency: string;
  created_at: string;
}

export interface TransactionRecord {
  id: string;
  auction_id: string;
  property_id: string;
  buyer_id: string;
  agreed_amount_cents: number;
  currency: string;
  status: string;
  milestone_note: string;
  created_at: string;
  updated_at: string;
}

export interface AuditEvent {
  id: string;
  actor_user_id: string | null;
  action: string;
  resource_type: string;
  resource_id: string;
  outcome: string;
  reason_code: string | null;
  created_at: string;
}

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

let unauthorizedHandler: ((failedToken?: string) => void) | null = null;

export function setUnauthorizedHandler(
  handler: ((failedToken?: string) => void) | null
): void {
  unauthorizedHandler = handler;
}

const API_BASE_URL =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, "") ??
  "http://127.0.0.1:8000";

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { token?: string | null } = {}
): Promise<T> {
  const { token, headers, ...rest } = options;
  const requestHeaders = new Headers(headers);
  requestHeaders.set("Content-Type", "application/json");
  if (token) {
    requestHeaders.set("Authorization", `Bearer ${token}`);
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...rest,
    headers: requestHeaders,
  });

  if (!response.ok) {
    if (response.status === 401 && token && unauthorizedHandler) {
      unauthorizedHandler(token);
    }
    let code = "HTTP_ERROR";
    let message = "Request failed.";
    try {
      const body = (await response.json()) as {
        error?: { code?: string; message?: string };
        detail?: Array<{ loc?: unknown[]; msg?: string }> | string;
      };
      if (body.error?.code) code = body.error.code;
      if (body.error?.message) {
        message = body.error.message;
      } else if (Array.isArray(body.detail) && body.detail.length > 0) {
        message = body.detail
          .map((d) => `${Array.isArray(d.loc) ? d.loc.slice(-1)[0] : "field"}: ${d.msg ?? "invalid"}`)
          .join("; ");
      } else if (typeof body.detail === "string") {
        message = body.detail;
      }
    } catch {
      // keep generic error message
    }
    throw new ApiError(code, message, response.status);
  }

  return (await response.json()) as T;
}

export function formatUsd(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(cents / 100);
}

export function fetchReadiness(): Promise<ReadinessStatus> {
  return apiRequest<ReadinessStatus>("/ready");
}

export function fetchMe(token: string): Promise<UserProfile> {
  return apiRequest<UserProfile>("/api/v1/me", { token });
}

export function loginWithCredentials(email: string, password: string): Promise<AuthResponse> {
  return apiRequest<AuthResponse>("/api/v1/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

export function registerAccount(payload: {
  email: string;
  password: string;
  display_name: string;
  role: "buyer" | "seller";
  address?: string;
  occupation?: string;
  annual_salary_usd?: number;
  terms_accepted?: boolean;
  e_signature?: string;
  preferences?: BuyerPreferences;
}): Promise<AuthResponse> {
  return apiRequest<AuthResponse>("/api/v1/auth/register", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

// Seller APIs
export function fetchSellerProperties(token: string): Promise<SellerProperty[]> {
  return apiRequest<SellerProperty[]>("/api/v1/seller/properties", { token });
}

export function createPropertyDraft(
  token: string,
  payload: Record<string, unknown>
): Promise<SellerProperty> {
  return apiRequest<SellerProperty>("/api/v1/seller/properties", {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}

export function addPropertyMedia(
  token: string,
  propertyId: string,
  previewUrl: string
): Promise<PropertyMediaItem> {
  return apiRequest<PropertyMediaItem>(`/api/v1/seller/properties/${propertyId}/media/upload-url`, {
    method: "POST",
    token,
    body: JSON.stringify({
      content_type: "image/jpeg",
      preview_url: previewUrl,
      is_primary: true,
    }),
  });
}

export function addPropertyDocument(
  token: string,
  propertyId: string,
  category: string,
  attachment?: { fileName: string; contentType: string; fileDataUrl: string }
): Promise<PropertyDocumentItem> {
  return apiRequest<PropertyDocumentItem>(
    `/api/v1/seller/properties/${propertyId}/documents/upload-url`,
    {
      method: "POST",
      token,
      body: JSON.stringify({
        category,
        content_type: attachment?.contentType ?? "application/pdf",
        ...(attachment
          ? { file_name: attachment.fileName, file_data_url: attachment.fileDataUrl }
          : {}),
      }),
    }
  );
}

export function submitProperty(
  token: string,
  propertyId: string,
  responseNote?: string
): Promise<SellerProperty> {
  const trimmed = responseNote?.trim();
  return apiRequest<SellerProperty>(`/api/v1/seller/properties/${propertyId}/submit`, {
    method: "POST",
    token,
    ...(trimmed ? { body: JSON.stringify({ response_note: trimmed }) } : {}),
  });
}

export async function downloadAdminPropertyDocument(
  token: string,
  propertyId: string,
  documentId: string,
  fallbackName: string
): Promise<void> {
  const res = await fetch(
    `${API_BASE_URL}/api/v1/admin/properties/${propertyId}/documents/${documentId}/download`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!res.ok) {
    throw new ApiError("DOWNLOAD_FAILED", "Could not download document attachment.", res.status);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function respondToOffer(
  token: string,
  propertyId: string,
  accept: boolean
): Promise<SellerProperty> {
  return apiRequest<SellerProperty>(`/api/v1/seller/properties/${propertyId}/offer-response`, {
    method: "POST",
    token,
    body: JSON.stringify({ accept }),
  });
}

export function setPrimaryPropertyMedia(
  token: string,
  propertyId: string,
  mediaId: string
): Promise<SellerProperty> {
  return apiRequest<SellerProperty>(
    `/api/v1/seller/properties/${propertyId}/media/${mediaId}/primary`,
    { method: "POST", token }
  );
}

export function deletePropertyMedia(
  token: string,
  propertyId: string,
  mediaId: string
): Promise<SellerProperty> {
  return apiRequest<SellerProperty>(
    `/api/v1/seller/properties/${propertyId}/media/${mediaId}`,
    { method: "DELETE", token }
  );
}

export function withdrawProperty(token: string, propertyId: string): Promise<SellerProperty> {
  return apiRequest<SellerProperty>(`/api/v1/seller/properties/${propertyId}/withdraw`, {
    method: "POST",
    token,
  });
}

export function fetchSellerPropertyAuction(
  token: string,
  propertyId: string
): Promise<{ auction: PublicAuction | null; bids: PublicBid[]; top_bidders: RankedBidder[] }> {
  return apiRequest<{
    auction: PublicAuction | null;
    bids: PublicBid[];
    top_bidders: RankedBidder[];
  }>(`/api/v1/seller/properties/${propertyId}/auction`, { token });
}

export function sellerLaunchAuction(
  token: string,
  propertyId: string,
  startingPriceCents: number,
  minIncrementCents: number,
  durationMinutes: number
): Promise<PublicAuction> {
  return apiRequest<PublicAuction>(`/api/v1/seller/properties/${propertyId}/auction/launch`, {
    method: "POST",
    token,
    body: JSON.stringify({
      starting_price_cents: startingPriceCents,
      min_increment_cents: minIncrementCents,
      duration_minutes: durationMinutes,
    }),
  });
}

export function sellerDecideAuction(
  token: string,
  propertyId: string,
  accept: boolean,
  note = ""
): Promise<PublicAuction> {
  return apiRequest<PublicAuction>(`/api/v1/seller/properties/${propertyId}/auction/decision`, {
    method: "POST",
    token,
    body: JSON.stringify({ accept, note }),
  });
}

// Marketplace & Buyer APIs
export function fetchMarketplaceProperties(
  params?: {
    q?: string;
    state?: string;
    property_type?: string;
    sort?: "newest" | "price_asc" | "price_desc";
  },
  token?: string | null
): Promise<PublicListing[]> {
  const query = new URLSearchParams();
  if (params?.q) query.set("q", params.q);
  if (params?.state) query.set("state", params.state);
  if (params?.property_type) query.set("property_type", params.property_type);
  if (params?.sort) query.set("sort", params.sort);
  const qs = query.toString();
  return apiRequest<PublicListing[]>(`/api/v1/properties${qs ? `?${qs}` : ""}`, {
    token: token ?? undefined,
  });
}

export function fetchPublicProperty(
  propertyId: string,
  token?: string | null
): Promise<PublicListing> {
  return apiRequest<PublicListing>(`/api/v1/properties/${propertyId}`, {
    token: token ?? undefined,
  });
}

export function fetchPropertyAuction(
  propertyId: string,
  token?: string | null
): Promise<PublicAuction | null> {
  return apiRequest<PublicAuction | null>(`/api/v1/properties/${propertyId}/auction`, {
    token: token ?? undefined,
  });
}

export function getAuctionWebSocketUrl(auctionId: string): string {
  const wsBase = API_BASE_URL.replace(/^http/i, "ws");
  return `${wsBase}/api/v1/ws/auctions/${auctionId}`;
}

export function getNotificationsWebSocketUrl(token: string): string {
  const wsBase = API_BASE_URL.replace(/^http/i, "ws");
  return `${wsBase}/api/v1/ws/notifications?token=${encodeURIComponent(token)}`;
}

export function fetchNotifications(token: string): Promise<NotificationItem[]> {
  return apiRequest<NotificationItem[]>("/api/v1/notifications", { token });
}

export function markNotificationRead(
  token: string,
  notificationId: string
): Promise<NotificationItem | null> {
  return apiRequest<NotificationItem | null>(`/api/v1/notifications/${notificationId}/read`, {
    method: "POST",
    token,
  });
}

export function fetchPropertyFeedback(propertyId: string): Promise<FeedbackItem[]> {
  return apiRequest<FeedbackItem[]>(`/api/v1/properties/${propertyId}/feedback`);
}

export function submitPropertyFeedback(
  token: string,
  propertyId: string,
  rating: number,
  comment: string
): Promise<FeedbackItem> {
  return apiRequest<FeedbackItem>("/api/v1/feedback", {
    method: "POST",
    token,
    body: JSON.stringify({ property_id: propertyId, rating, comment }),
  });
}

export function fetchAuctions(token?: string | null): Promise<PublicAuction[]> {
  return apiRequest<PublicAuction[]>("/api/v1/auctions", {
    token: token ?? undefined,
  });
}

export function fetchAuctionBids(
  auctionId: string,
  token?: string | null
): Promise<PublicBid[]> {
  return apiRequest<PublicBid[]>(`/api/v1/auctions/${auctionId}/bids`, { token });
}

export function fetchAuctionTopBidders(
  auctionId: string,
  token?: string | null
): Promise<RankedBidder[]> {
  return apiRequest<RankedBidder[]>(`/api/v1/auctions/${auctionId}/top-bidders`, { token });
}

export function placeBid(
  token: string,
  auctionId: string,
  amountCents: number
): Promise<BidRecord> {
  return apiRequest<BidRecord>(`/api/v1/auctions/${auctionId}/bids`, {
    method: "POST",
    token,
    body: JSON.stringify({
      amount_cents: amountCents,
      idempotency_key: crypto.randomUUID(),
    }),
  });
}

export function fetchMyBids(token: string): Promise<BidRecord[]> {
  return apiRequest<BidRecord[]>("/api/v1/buyers/me/bids", { token });
}

export function fetchMyTransactions(token: string): Promise<TransactionRecord[]> {
  return apiRequest<TransactionRecord[]>("/api/v1/buyers/me/transactions", { token });
}

// Admin APIs
export function fetchAdminProperties(token: string): Promise<SellerProperty[]> {
  return apiRequest<SellerProperty[]>("/api/v1/admin/properties", { token });
}

export function reviewPropertyDecision(
  token: string,
  propertyId: string,
  decision: "request_information" | "approve_for_negotiation" | "reject",
  reason: string
): Promise<SellerProperty> {
  return apiRequest<SellerProperty>(`/api/v1/admin/properties/${propertyId}/decision`, {
    method: "POST",
    token,
    body: JSON.stringify({ decision, reason }),
  });
}

export function sendAdminOffer(
  token: string,
  propertyId: string,
  offerAmountCents: number,
  note: string
): Promise<SellerProperty> {
  return apiRequest<SellerProperty>(`/api/v1/admin/properties/${propertyId}/offers`, {
    method: "POST",
    token,
    body: JSON.stringify({ offer_amount_cents: offerAmountCents, note }),
  });
}

export function recordAdminAcquisition(
  token: string,
  propertyId: string,
  evidenceRef: string,
  askingPriceCents?: number
): Promise<SellerProperty> {
  return apiRequest<SellerProperty>(`/api/v1/admin/properties/${propertyId}/acquisition`, {
    method: "POST",
    token,
    body: JSON.stringify({
      evidence_ref: evidenceRef,
      approve_for_listing: true,
      ...(askingPriceCents !== undefined ? { asking_price_cents: askingPriceCents } : {}),
    }),
  });
}

export function verifyAdminPropertyDocuments(
  token: string,
  propertyId: string
): Promise<SellerProperty> {
  return apiRequest<SellerProperty>(`/api/v1/admin/properties/${propertyId}/verify-documents`, {
    method: "POST",
    token,
  });
}

export function verifyAdminPropertySiteVisit(
  token: string,
  propertyId: string
): Promise<SellerProperty> {
  return apiRequest<SellerProperty>(`/api/v1/admin/properties/${propertyId}/verify-site-visit`, {
    method: "POST",
    token,
  });
}

export function publishAdminShowcase(
  token: string,
  propertyId: string,
  hidePrice = true,
  note?: string
): Promise<SellerProperty> {
  return apiRequest<SellerProperty>(`/api/v1/admin/properties/${propertyId}/showcase`, {
    method: "POST",
    token,
    body: JSON.stringify({
      hide_price: hidePrice,
      ...(note ? { note } : {}),
    }),
  });
}

export function setAdminPropertyPrice(
  token: string,
  propertyId: string,
  askingPriceCents: number,
  approveForListing = true
): Promise<SellerProperty> {
  return apiRequest<SellerProperty>(`/api/v1/admin/properties/${propertyId}/price`, {
    method: "POST",
    token,
    body: JSON.stringify({
      asking_price_cents: askingPriceCents,
      approve_for_listing: approveForListing,
    }),
  });
}

export function createAdminAuction(
  token: string,
  propertyId: string,
  startingPriceCents: number,
  minIncrementCents: number,
  durationMinutes: number,
  startsAtIso?: string,
  invitedBuyerIds?: string[]
): Promise<PublicAuction> {
  return apiRequest<PublicAuction>("/api/v1/admin/auctions", {
    method: "POST",
    token,
    body: JSON.stringify({
      property_id: propertyId,
      starting_price_cents: startingPriceCents,
      min_increment_cents: minIncrementCents,
      duration_minutes: durationMinutes,
      ...(startsAtIso ? { starts_at: startsAtIso } : {}),
      ...(invitedBuyerIds && invitedBuyerIds.length > 0
        ? { invited_buyer_ids: invitedBuyerIds }
        : {}),
    }),
  });
}

export function updateAdminAuctionSchedule(
  token: string,
  auctionId: string,
  startsAtIso: string,
  durationMinutes?: number
): Promise<PublicAuction> {
  return apiRequest<PublicAuction>(`/api/v1/admin/auctions/${auctionId}/schedule`, {
    method: "PATCH",
    token,
    body: JSON.stringify({
      starts_at: startsAtIso,
      ...(durationMinutes !== undefined ? { duration_minutes: durationMinutes } : {}),
    }),
  });
}

export function deleteAdminAuctionSchedule(
  token: string,
  auctionId: string
): Promise<{ deleted: boolean; auction_id: string }> {
  return apiRequest<{ deleted: boolean; auction_id: string }>(
    `/api/v1/admin/auctions/${auctionId}/schedule`,
    { method: "DELETE", token }
  );
}

export function fetchWishlistApi(token: string): Promise<string[]> {
  return apiRequest<string[]>("/api/v1/wishlist", {
    method: "GET",
    token,
  });
}

export function syncWishlistApi(token: string, propertyIds: string[]): Promise<string[]> {
  return apiRequest<string[]>("/api/v1/wishlist/sync", {
    method: "POST",
    token,
    body: JSON.stringify({ property_ids: propertyIds }),
  });
}

export function addWishlistApi(token: string, propertyId: string): Promise<string[]> {
  return apiRequest<string[]>(`/api/v1/wishlist/${propertyId}`, {
    method: "POST",
    token,
  });
}

export function removeWishlistApi(token: string, propertyId: string): Promise<string[]> {
  return apiRequest<string[]>(`/api/v1/wishlist/${propertyId}`, {
    method: "DELETE",
    token,
  });
}

export function finalizeAdminAuction(token: string, auctionId: string): Promise<PublicAuction> {
  return apiRequest<PublicAuction>(`/api/v1/admin/auctions/${auctionId}/finalize`, {
    method: "POST",
    token,
  });
}

export function pauseAdminAuction(
  token: string,
  auctionId: string,
  reason: string
): Promise<PublicAuction> {
  return apiRequest<PublicAuction>(`/api/v1/admin/auctions/${auctionId}/pause`, {
    method: "POST",
    token,
    body: JSON.stringify({ reason }),
  });
}

export function resumeAdminAuction(
  token: string,
  auctionId: string,
  reason: string
): Promise<PublicAuction> {
  return apiRequest<PublicAuction>(`/api/v1/admin/auctions/${auctionId}/resume`, {
    method: "POST",
    token,
    body: JSON.stringify({ reason }),
  });
}

export function cancelAdminAuction(
  token: string,
  auctionId: string,
  reason: string
): Promise<PublicAuction> {
  return apiRequest<PublicAuction>(`/api/v1/admin/auctions/${auctionId}/cancel`, {
    method: "POST",
    token,
    body: JSON.stringify({ reason }),
  });
}

export function updateTransactionMilestone(
  token: string,
  transactionId: string,
  status: string,
  milestoneNote: string
): Promise<TransactionRecord> {
  return apiRequest<TransactionRecord>(`/api/v1/admin/transactions/${transactionId}/milestone`, {
    method: "PATCH",
    token,
    body: JSON.stringify({ status, milestone_note: milestoneNote }),
  });
}

export function fetchAdminAnalytics(token: string): Promise<AdminAnalytics> {
  return apiRequest<AdminAnalytics>("/api/v1/admin/analytics", { token });
}

export function fetchAdminUsers(token: string): Promise<UserProfile[]> {
  return apiRequest<UserProfile[]>("/api/v1/admin/users", { token });
}

export function changeUserStatus(
  token: string,
  userId: string,
  status: AccountStatus,
  reason: string
): Promise<UserProfile> {
  return apiRequest<UserProfile>(`/api/v1/admin/users/${userId}/status`, {
    method: "POST",
    token,
    body: JSON.stringify({ status, reason }),
  });
}

export function fetchAdminTransactions(token: string): Promise<TransactionRecord[]> {
  return apiRequest<TransactionRecord[]>("/api/v1/admin/transactions", { token });
}

export function fetchAuditEvents(token: string): Promise<AuditEvent[]> {
  return apiRequest<AuditEvent[]>("/api/v1/admin/audit-events", { token });
}

// Preferences, Interest, Visit Scheduling, Feedback & Gemini Analytics
export interface PropertyInterestItem {
  id: string;
  property_id: string;
  buyer_id: string;
  buyer_name: string;
  buyer_email?: string | null;
  note?: string | null;
  created_at: string;
  property_title?: string;
  property_location?: string;
  property_status?: string;
}

export interface PropertyVisitItem {
  id: string;
  property_id: string;
  property_title?: string | null;
  buyer_id: string;
  buyer_name: string;
  buyer_email?: string | null;
  scheduled_at: string;
  status: "scheduled" | "confirmed" | "reschedule_requested" | "completed" | "cancelled";
  admin_notes?: string | null;
  buyer_note?: string | null;
  requested_reschedule_at?: string | null;
  has_visited?: boolean | null;
  created_at: string;
  updated_at: string;
}

export type BuyerInterestStance = "interested" | "oscillating" | "not_interested";

export interface VisitFeedbackItem {
  id: string;
  visit_id: string;
  property_id: string;
  buyer_id: string;
  buyer_name: string;
  buyer_email?: string | null;
  has_visited: boolean;
  condition_rating: number;
  location_rating: number;
  interest_stance: BuyerInterestStance;
  quotation_usd: number;
  financing_ready: boolean;
  comments: string;
  created_at: string;
}

export interface AdminWishlistEntry {
  property_id: string;
  property_title: string;
  property_location: string;
  property_status: string;
  buyer_id: string;
  buyer_name: string;
  buyer_email?: string | null;
  buyer_occupation?: string | null;
}

export interface AdminBuyerEngagement {
  interests: PropertyInterestItem[];
  wishlists: AdminWishlistEntry[];
}

export interface AnalyticsBuyerEntry {
  buyer_id: string;
  buyer_name: string;
  buyer_email?: string | null;
  quotation_usd: number;
  condition_rating: number;
  location_rating: number;
  financing_ready: boolean;
  comments: string;
  interest_stance: BuyerInterestStance;
}

export interface PropertyVisitAnalytics {
  property_id: string;
  property_title: string;
  seller_asking_price_usd: number;
  total_interested: number;
  total_visits: number;
  total_feedbacks: number;
  average_quotation_usd: number | null;
  min_quotation_usd: number | null;
  max_quotation_usd: number | null;
  interested_buyers: AnalyticsBuyerEntry[];
  oscillating_buyers: AnalyticsBuyerEntry[];
  not_interested_buyers: AnalyticsBuyerEntry[];
  recommended_invite_buyer_ids: string[];
  ai_summary: string;
  negotiation_recommendation: string;
  ai_grouping_insight: string;
  ai_suggested_price_usd?: number | null;
  ai_suggested_price_cents?: number | null;
  analysis_source: "gemini" | "local_heuristic";
}

export function updateMyPreferences(
  token: string,
  preferences: BuyerPreferences
): Promise<UserProfile> {
  return apiRequest<UserProfile>("/api/v1/me/preferences", {
    method: "PATCH",
    token,
    body: JSON.stringify(preferences),
  });
}

export function markPropertyInterested(
  token: string,
  propertyId: string,
  note?: string
): Promise<PropertyInterestItem> {
  return apiRequest<PropertyInterestItem>(`/api/v1/properties/${propertyId}/interested`, {
    method: "POST",
    token,
    body: JSON.stringify(note ? { note } : {}),
  });
}

export function fetchMyInterests(token: string): Promise<PropertyInterestItem[]> {
  return apiRequest<PropertyInterestItem[]>("/api/v1/me/interests", { token });
}

export function fetchMyVisits(token: string): Promise<PropertyVisitItem[]> {
  return apiRequest<PropertyVisitItem[]>("/api/v1/me/visits", { token });
}

export function fetchMyVisitFeedbacks(token: string): Promise<VisitFeedbackItem[]> {
  return apiRequest<VisitFeedbackItem[]>("/api/v1/me/visit-feedbacks", { token });
}

export function respondToVisit(
  token: string,
  visitId: string,
  payload: {
    action: "confirm" | "reschedule";
    requested_reschedule_at?: string;
    buyer_note?: string;
  }
): Promise<PropertyVisitItem> {
  return apiRequest<PropertyVisitItem>(`/api/v1/visits/${visitId}/respond`, {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}

export function submitVisitFeedback(
  token: string,
  visitId: string,
  payload: {
    has_visited: boolean;
    condition_rating: number;
    location_rating: number;
    interest_stance: BuyerInterestStance;
    quotation_usd: number;
    financing_ready: boolean;
    comments: string;
  }
): Promise<VisitFeedbackItem> {
  return apiRequest<VisitFeedbackItem>(`/api/v1/visits/${visitId}/feedback`, {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}

export function fetchAdminBuyerEngagement(token: string): Promise<AdminBuyerEngagement> {
  return apiRequest<AdminBuyerEngagement>("/api/v1/admin/buyer-engagement", { token });
}

export function fetchAdminVisits(
  token: string,
  propertyId?: string
): Promise<PropertyVisitItem[]> {
  const qs = propertyId ? `?property_id=${encodeURIComponent(propertyId)}` : "";
  return apiRequest<PropertyVisitItem[]>(`/api/v1/admin/visits${qs}`, { token });
}

export function scheduleAdminVisit(
  token: string,
  payload: {
    property_id: string;
    buyer_id: string;
    scheduled_at: string;
    admin_notes?: string;
  }
): Promise<PropertyVisitItem> {
  return apiRequest<PropertyVisitItem>("/api/v1/admin/visits", {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}

export function fetchAdminVisitFeedbacks(
  token: string,
  propertyId?: string
): Promise<VisitFeedbackItem[]> {
  const qs = propertyId ? `?property_id=${encodeURIComponent(propertyId)}` : "";
  return apiRequest<VisitFeedbackItem[]>(`/api/v1/admin/visits/feedbacks${qs}`, { token });
}

export function fetchAdminPropertyVisitAnalytics(
  token: string,
  propertyId: string,
  options?: { useCache?: boolean }
): Promise<PropertyVisitAnalytics | null> {
  const qs = options?.useCache ? "?use_cache=true" : "";
  return apiRequest<PropertyVisitAnalytics | null>(
    `/api/v1/admin/properties/${propertyId}/visit-analytics${qs}`,
    { token }
  );
}

/**
 * Return the most relevant auction for a property (preferring active/pending-decision
 * auctions, otherwise the newest auction by starts_at).
 */
export function findLatestAuctionForProperty(
  auctions: PublicAuction[],
  propertyId: string
): PublicAuction | undefined {
  const matches = auctions.filter((a) => a.property_id === propertyId);
  if (matches.length === 0) return undefined;
  const priority = (status: string) =>
    status === "active"
      ? 0
      : status === "paused" || status === "scheduled"
        ? 1
        : 2;
  return [...matches].sort((a, b) => {
    const pDiff = priority(a.status) - priority(b.status);
    if (pDiff !== 0) return pDiff;
    return new Date(b.starts_at).getTime() - new Date(a.starts_at).getTime();
  })[0];
}

/** Derive client-safe auction status, handling scheduled start and expired end windows. */
export function getEffectiveAuctionStatus(auction: PublicAuction): string {
  const nowMs = Date.now();
  const startsMs = new Date(auction.starts_at).getTime();
  const endsMs = new Date(auction.ends_at).getTime();

  if (auction.status === "scheduled") {
    if (startsMs <= nowMs) {
      if (endsMs <= nowMs) {
        return auction.current_highest_bid_cents !== null ? "completed" : "no_sale";
      }
      return "active";
    }
    return "scheduled";
  }

  if (auction.status === "active" && endsMs <= nowMs) {
    return auction.current_highest_bid_cents !== null ? "completed" : "no_sale";
  }
  return auction.status;
}
