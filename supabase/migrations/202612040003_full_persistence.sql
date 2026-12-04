-- Migration 0003: Full PostgreSQL Persistence for Profiles, Property Flags, Visits, Wishlists, Invites & Reviews
-- Safe & idempotent: can be executed repeatedly in Supabase SQL Editor or via CLI.

-- 1. Extend public.profiles with buyer onboarding, e-signature, and preference fields
alter table public.profiles
  add column if not exists email text,
  add column if not exists address text,
  add column if not exists occupation text,
  add column if not exists annual_salary_usd integer,
  add column if not exists terms_accepted boolean not null default false,
  add column if not exists terms_accepted_at timestamptz,
  add column if not exists e_signature text,
  add column if not exists preferences jsonb;

-- 2. Extend public.properties with verification checklist, showcase, and AI price suggestion fields
alter table public.properties
  add column if not exists is_showcase_listing boolean not null default false,
  add column if not exists hide_price boolean not null default false,
  add column if not exists docs_verified boolean not null default false,
  add column if not exists docs_verified_at timestamptz,
  add column if not exists site_visit_verified boolean not null default false,
  add column if not exists site_visit_verified_at timestamptz,
  add column if not exists ai_suggested_price_cents bigint,
  add column if not exists ai_suggested_price_note text;

-- 3. Extend public.auctions with private auction participant invites
alter table public.auctions
  add column if not exists invited_buyer_ids jsonb not null default '[]'::jsonb;

-- 4. Wishlists table
create table if not exists public.wishlists (
  user_id uuid not null references public.profiles(id) on delete cascade,
  property_id uuid not null references public.properties(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, property_id)
);

alter table public.wishlists enable row level security;
drop policy if exists "Users read own wishlists" on public.wishlists;
create policy "Users read own wishlists"
  on public.wishlists for select
  using (auth.uid() = user_id);

-- 5. Buyer property interests
create table if not exists public.property_interests (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  buyer_id uuid not null references public.profiles(id) on delete cascade,
  buyer_name text not null,
  buyer_email text,
  note text,
  created_at timestamptz not null default now(),
  unique (property_id, buyer_id)
);

alter table public.property_interests enable row level security;
drop policy if exists "Buyers read own interests" on public.property_interests;
create policy "Buyers read own interests"
  on public.property_interests for select
  using (auth.uid() = buyer_id);

-- 6. Scheduled property visits
create table if not exists public.property_visits (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  property_title text,
  buyer_id uuid not null references public.profiles(id) on delete cascade,
  buyer_name text not null,
  buyer_email text,
  scheduled_at timestamptz not null,
  status text not null default 'scheduled',
  admin_notes text,
  buyer_note text,
  requested_reschedule_at timestamptz,
  has_visited boolean,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.property_visits enable row level security;
drop policy if exists "Buyers read own visits" on public.property_visits;
create policy "Buyers read own visits"
  on public.property_visits for select
  using (auth.uid() = buyer_id);

-- 7. Buyer visit feedback & price quotations
create table if not exists public.visit_feedbacks (
  id uuid primary key default gen_random_uuid(),
  visit_id uuid not null unique references public.property_visits(id) on delete cascade,
  property_id uuid not null references public.properties(id) on delete cascade,
  buyer_id uuid not null references public.profiles(id) on delete cascade,
  buyer_name text not null,
  buyer_email text,
  has_visited boolean not null default true,
  condition_rating integer not null check (condition_rating between 1 and 5),
  location_rating integer not null check (location_rating between 1 and 5),
  interest_stance text not null,
  quotation_usd integer not null check (quotation_usd > 0),
  financing_ready boolean not null default true,
  comments text not null default '',
  created_at timestamptz not null default now()
);

alter table public.visit_feedbacks enable row level security;
drop policy if exists "Buyers read own visit feedbacks" on public.visit_feedbacks;
create policy "Buyers read own visit feedbacks"
  on public.visit_feedbacks for select
  using (auth.uid() = buyer_id);

-- 8. Persisted AI Analysis cache per property
create table if not exists public.visit_analytics_cache (
  property_id uuid primary key references public.properties(id) on delete cascade,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.visit_analytics_cache enable row level security;

-- 9. Public property reviews / feedback moderation
create table if not exists public.property_reviews (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  author_name text not null,
  rating integer not null check (rating between 1 and 5),
  comment text not null,
  is_visible boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.property_reviews enable row level security;
drop policy if exists "Public read visible reviews" on public.property_reviews;
create policy "Public read visible reviews"
  on public.property_reviews for select
  using (is_visible = true);
