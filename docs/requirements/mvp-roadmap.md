# MVP Development Roadmap (Aligned with Master Blueprint)

This document tracks the core product workflows defined in the **Master Development Blueprint** and their implementation status.

## 1. Identity, Profiles & Access Control (Phase 1 & 2 — Implemented Foundation)

- Supabase Auth JWT verification (`iss`, `aud`, `exp`, `sub`, `email_verified`) in FastAPI.
- Deny-by-default RBAC (`buyer`, `seller`, `support`, `property_manager`, `finance`, `compliance`, `admin`) + PostgreSQL RLS.
- Append-only `audit_events` for privileged actions and role changes.

## 2. Seller Registration & Posting Properties for Sale (Phase 3 — Next)

- **Seller Registration & Onboarding:** Seller creates an account, verifies email, completes `seller_profiles`, and accepts submission/privacy terms.
- **Post Properties for Sale:** Seller submits property details (`property_submissions`: normalized address, property facts, asking price in integer minor units, condition, occupancy) and uploads private supporting documents (`property_documents` in private buckets with short-lived signed URLs).
- **Review Queue:** Authorized staff (`property_manager` / `compliance`) review submissions, request clarification, approve, or reject with recorded reasons before promoting approved records into `properties` and `listings`.

## 3. Buyer Experience & Auction Engine (Phase 4 & 5 — Planned)

- **Buyer Registration & Discovery (Phase 4):** Buyer creates an account, verifies email, completes profile/verification, and browses approved, published `listings` (with private seller/document data strictly excluded).
- **Buyer Auction Participation (Phase 5):** When `FEATURE_AUCTIONS_ENABLED=true` (after auction rules are signed off):
  - Eligible buyers register for an `auction` (`auction_eligibility`).
  - Server-authoritative bid placement (`bids`) using database transactions, row-level locking, server UTC timestamps, minimum increments, and idempotency keys.
  - Deterministic server-side auction close and winner determination (`auction_events` + `transactions` handoff).

## 4. Gated Financial & Legal Features (Phase 7 — Blocked Pending Approval)

- Payments, buyer advances/deposits, escrow, monthly returns, profit sharing, and lending remain **disabled** (`FEATURE_PAYMENTS_ENABLED=false`, `FEATURE_ESCROW_ENABLED=false`, `FEATURE_PROFIT_SHARING_ENABLED=false`) until written U.S. legal, compliance, and funds-flow approvals are recorded.
