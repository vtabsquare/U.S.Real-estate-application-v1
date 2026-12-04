-- Migration 0002: Properties, Media, Documents, Auctions, Bids, Transactions, Notifications & Feedback
-- All timestamps in UTC (timestamptz). Monetary amounts in integer minor units (bigint cents).
-- RLS is enabled on every table.

-- 1. Properties (submissions + lifecycle)
create table if not exists public.properties (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.profiles(id) on delete restrict,
  title text not null check (char_length(title) between 3 and 160),
  address_line1 text not null,
  city text not null,
  state char(2) not null,
  zip_code text not null,
  property_type text not null,
  bedrooms integer not null check (bedrooms >= 0),
  bathrooms numeric(4,1) not null check (bathrooms >= 0),
  sqft integer not null check (sqft > 0),
  asking_price_cents bigint not null check (asking_price_cents > 0),
  currency char(3) not null default 'USD',
  description text not null,
  condition text not null,
  occupancy text not null,
  status text not null default 'draft' check (status in (
    'draft', 'submitted', 'under_review', 'information_requested',
    'approved_for_negotiation', 'offer_sent', 'offer_accepted', 'offer_rejected',
    'acquisition_in_progress', 'acquired', 'approved_for_listing',
    'auction_scheduled', 'auction_active', 'under_contract', 'sold',
    'rejected', 'withdrawn', 'cancelled'
  )),
  review_notes text,
  offer_amount_cents bigint check (offer_amount_cents is null or offer_amount_cents > 0),
  acquisition_evidence_ref text,
  is_demo_sample boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_properties_seller on public.properties (seller_id);
create index if not exists idx_properties_status on public.properties (status);

-- 2. Property Media (public-safe listing images)
create table if not exists public.property_media (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  object_key text not null unique,
  url text not null,
  content_type text not null,
  is_primary boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

-- 3. Property Documents (restricted private metadata)
create table if not exists public.property_documents (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  object_key text not null unique,
  category text not null check (category in ('deed', 'title_report', 'tax_record', 'disclosure', 'other')),
  content_type text not null,
  uploaded_at timestamptz not null default now()
);

-- 4. Auctions
create table if not exists public.auctions (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete restrict,
  starting_price_cents bigint not null check (starting_price_cents > 0),
  min_increment_cents bigint not null check (min_increment_cents > 0),
  current_highest_bid_cents bigint,
  highest_bidder_id uuid references public.profiles(id),
  currency char(3) not null default 'USD',
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'active' check (status in (
    'draft', 'scheduled', 'active', 'closing', 'completed', 'no_sale', 'paused', 'cancelled'
  )),
  winner_bid_id uuid,
  winner_user_id uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);

create index if not exists idx_auctions_property on public.auctions (property_id);
create index if not exists idx_auctions_status_ends on public.auctions (status, ends_at);

-- 5. Immutable Bids
create table if not exists public.bids (
  id uuid primary key default gen_random_uuid(),
  auction_id uuid not null references public.auctions(id) on delete restrict,
  bidder_id uuid not null references public.profiles(id) on delete restrict,
  amount_cents bigint not null check (amount_cents > 0),
  currency char(3) not null default 'USD',
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  unique (auction_id, bidder_id, idempotency_key)
);

create index if not exists idx_bids_auction_amount on public.bids (auction_id, amount_cents desc);

-- 6. Post-Auction Transactions (one per completed auction)
create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  auction_id uuid not null unique references public.auctions(id) on delete restrict,
  property_id uuid not null references public.properties(id) on delete restrict,
  buyer_id uuid not null references public.profiles(id) on delete restrict,
  agreed_amount_cents bigint not null check (agreed_amount_cents > 0),
  currency char(3) not null default 'USD',
  status text not null default 'provisional_win' check (status in (
    'provisional_win', 'contract_sent', 'closing_in_progress', 'completed', 'cancelled'
  )),
  milestone_note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 7. Notifications
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  category text not null,
  title text not null,
  message text not null,
  resource_type text,
  resource_id text,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_notifications_user on public.notifications (user_id, created_at desc);

-- 8. Buyer Feedback
create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  author_name text not null,
  rating smallint not null check (rating between 1 and 5),
  comment text not null check (char_length(comment) between 5 and 1000),
  is_visible boolean not null default true,
  created_at timestamptz not null default now()
);

-- Enable Row-Level Security on ALL new tables
alter table public.properties enable row level security;
alter table public.property_media enable row level security;
alter table public.property_documents enable row level security;
alter table public.auctions enable row level security;
alter table public.bids enable row level security;
alter table public.transactions enable row level security;
alter table public.notifications enable row level security;
alter table public.feedback enable row level security;

-- Properties RLS
create policy "properties_select_public_approved"
  on public.properties for select
  using (status in ('approved_for_listing', 'auction_scheduled', 'auction_active', 'under_contract', 'sold'));

create policy "properties_select_own_seller"
  on public.properties for select
  using (auth.uid() = seller_id);

create policy "properties_select_staff"
  on public.properties for select
  using (public.has_permission('submission:review'));

-- Property Media RLS (visible if property is public or owned by seller or staff)
create policy "property_media_select_visible"
  on public.property_media for select
  using (
    exists (
      select 1 from public.properties p
      where p.id = property_id
        and (
          p.status in ('approved_for_listing', 'auction_scheduled', 'auction_active', 'under_contract', 'sold')
          or p.seller_id = auth.uid()
          or public.has_permission('submission:review')
        )
    )
  );

-- Property Documents RLS (STRICTLY private: only owning seller or authorized staff)
create policy "property_documents_select_private"
  on public.property_documents for select
  using (
    exists (
      select 1 from public.properties p
      where p.id = property_id
        and (p.seller_id = auth.uid() or public.has_permission('submission:review'))
    )
  );

-- Auctions RLS (visible for published properties or staff)
create policy "auctions_select_public"
  on public.auctions for select
  using (status in ('scheduled', 'active', 'closing', 'completed', 'no_sale') or public.has_permission('auction:manage'));

-- Bids RLS (buyers can see their own bids; staff can see all)
create policy "bids_select_own_or_staff"
  on public.bids for select
  using (auth.uid() = bidder_id or public.has_permission('auction:manage'));

-- Transactions RLS (only winning buyer or authorized staff)
create policy "transactions_select_own_or_staff"
  on public.transactions for select
  using (auth.uid() = buyer_id or public.has_permission('auction:manage'));

-- Notifications RLS (only recipient)
create policy "notifications_select_own"
  on public.notifications for select
  using (auth.uid() = user_id);

create policy "notifications_update_own"
  on public.notifications for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Feedback RLS (visible feedback is readable; author can insert own)
create policy "feedback_select_visible"
  on public.feedback for select
  using (is_visible = true or auth.uid() = author_id or public.has_permission('submission:review'));

create policy "feedback_insert_own"
  on public.feedback for insert
  with check (auth.uid() = author_id);
