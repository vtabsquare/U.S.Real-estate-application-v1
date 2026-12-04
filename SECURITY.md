# Security Policy & Engineering Baseline

## Operating Boundary

This repository is currently in **local-only development**.

- Do **not** connect production databases, real payment providers, or real customer PII/identity documents.
- Do **not** commit `.env`, private keys, JWT secrets, or `SUPABASE_SERVICE_ROLE_KEY`.
- Financial features (deposits, advances, escrow, monthly returns, profit-sharing, lending) are **explicitly disabled** via feature flags (`FEATURE_*_ENABLED=false`) until written legal, compliance, and risk approvals are recorded.

## Core Security Controls

1. **Authentication:** Backend verifies Supabase-issued JWTs (signature via JWKS, `iss`, `aud`, `exp`, `sub`) rather than trusting decoded claims or frontend headers.
2. **Authorization:** Deny-by-default centralized policy layer (`apps/api/app/core/policy.py`) plus PostgreSQL Row-Level Security (RLS) on all exposed tables.
3. **Auditability:** Privileged actions, role assignments, and sensitive state changes write append-only records to `audit_events`.
4. **Input/Output Hygiene:** Strict Pydantic v2 validation (`extra="forbid"` on sensitive commands), parameterized queries, explicit response schemas, and structured JSON logging with secret redaction.
