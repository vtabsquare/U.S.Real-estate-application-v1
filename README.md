# U.S. Real Estate Acquisition, Marketplace & Investment Platform

> **Stage:** Local development foundation (Phase 1 & Phase 2).
> **Boundary:** Local machine only. Synthetic data only. Financial, payment, escrow, deposit, profit-sharing, and lending features are **disabled** pending legal and commercial approval.

## Repository Structure

```text
├── apps/
│   ├── api/          # FastAPI backend (Python, Pydantic, RBAC policy layer, audit)
│   └── web/          # React + TypeScript (strict) + Vite + Tailwind CSS
├── supabase/         # Local Supabase config, SQL migrations, seed, and RLS tests
├── docs/             # ADRs, discovery logs, MVP roadmap, security baselines
├── .github/workflows/# CI checks (lint, typecheck, tests, migration & secret checks)
├── .env.example      # Safe placeholder environment variables
└── SECURITY.md       # Security baseline and reporting guidelines
```

## Prerequisites

- **Git**
- **Node.js** 22+ LTS and **npm**
- **Python** 3.12+ (tested on 3.14)
- **Docker Desktop** & **Supabase CLI** (required to run the local Supabase PostgreSQL + Auth stack)

## Quick Start (Local)

### 1. Environment Configuration

Copy `.env.example` to `.env` at the repo root (and/or `apps/api/.env`) and populate local Supabase values after running `supabase start`. Never prefix `SUPABASE_SERVICE_ROLE_KEY` with `VITE_`.

### 2. Supabase Local Stack (when Docker & Supabase CLI are installed)

```bash
supabase start
supabase db reset
```

### 3. Backend (FastAPI)

```powershell
cd apps/api
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Run backend tests:

```powershell
cd apps/api
pytest
```

### 4. Frontend (React + Vite)

```bash
cd apps/web
npm ci
npm run dev -- --host 127.0.0.1
```

Run frontend checks:

```bash
cd apps/web
npm run typecheck
npm run lint
npm run test
npm run build
```
