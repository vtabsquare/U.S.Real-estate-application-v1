# ADR-0001: Architecture and Security Baseline

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

We are building a U.S. real estate acquisition and marketplace platform. Several commercial and legal questions (custody of deposits, escrow, profit-sharing, monthly returns, auction rules) remain unresolved.

## Decision

1. **Monorepo layout:** `apps/api` (FastAPI), `apps/web` (React + strict TypeScript + Vite), `supabase/` (SQL migrations + RLS).
2. **Server-authoritative business logic:** All sensitive mutations, role checks, and state transitions execute in FastAPI and are backed by PostgreSQL RLS.
3. **Feature-flagged financial modules:** Payments, escrow, and profit-sharing are disabled by configuration (`FEATURE_PAYMENTS_ENABLED=false`, etc.) and no financial tables or entitlement calculations are active in Phase 1/2.
4. **JWT verification:** FastAPI validates Supabase Auth JWTs using JWKS (`PyJWT` + `cryptography`), checking signature, issuer, audience, and expiration.
5. **Money representation:** Integer minor units (`bigint` cents) paired with ISO 4217 currency code (`USD`), never floating-point.
