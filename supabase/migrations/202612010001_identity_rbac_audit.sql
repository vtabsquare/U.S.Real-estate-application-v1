-- Migration 0001: Identity, RBAC, and Append-Only Audit Trail
-- All timestamps are UTC (timestamptz). RLS is enabled on every exposed table.

create extension if not exists "pgcrypto";

-- 1. Profiles (1:1 with auth.users)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 120),
  account_status text not null default 'pending'
    check (account_status in ('pending', 'active', 'suspended', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Roles & Permissions
create table if not exists public.roles (
  id smallint generated always as identity primary key,
  code text not null unique check (code in (
    'buyer', 'seller', 'support', 'property_manager', 'finance', 'compliance', 'admin'
  )),
  description text not null
);

create table if not exists public.permissions (
  id smallint generated always as identity primary key,
  code text not null unique,
  description text not null
);

create table if not exists public.role_permissions (
  role_id smallint not null references public.roles(id) on delete cascade,
  permission_id smallint not null references public.permissions(id) on delete cascade,
  primary key (role_id, permission_id)
);

create table if not exists public.user_roles (
  user_id uuid not null references public.profiles(id) on delete cascade,
  role_id smallint not null references public.roles(id) on delete restrict,
  assigned_by uuid references public.profiles(id),
  assigned_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (user_id, role_id, assigned_at)
);

create index if not exists idx_user_roles_active
  on public.user_roles (user_id, role_id)
  where revoked_at is null;

-- 3. Append-only Audit Events
create table if not exists public.audit_events (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid references public.profiles(id),
  action text not null,
  resource_type text not null,
  resource_id text not null,
  outcome text not null check (outcome in ('success', 'denied', 'error')),
  reason_code text,
  correlation_id text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- 4. Helper function for RLS permission checks (security definer, search_path locked)
create or replace function public.has_permission(p_permission text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles pr
    join public.user_roles ur on ur.user_id = pr.id and ur.revoked_at is null
    join public.role_permissions rp on rp.role_id = ur.role_id
    join public.permissions perm on perm.id = rp.permission_id
    where pr.id = auth.uid()
      and pr.account_status = 'active'
      and perm.code = p_permission
  );
$$;

-- 5. Enable Row-Level Security on ALL tables
alter table public.profiles enable row level security;
alter table public.roles enable row level security;
alter table public.permissions enable row level security;
alter table public.role_permissions enable row level security;
alter table public.user_roles enable row level security;
alter table public.audit_events enable row level security;

-- Profiles: users can read their own profile; authorized staff can read all.
create policy "profiles_select_own"
  on public.profiles for select
  using (auth.uid() = id);

create policy "profiles_select_staff"
  on public.profiles for select
  using (public.has_permission('user:read_all'));

-- Users can update ONLY their own display_name (account_status changes are blocked via trigger/API).
create policy "profiles_update_own"
  on public.profiles for update
  using (auth.uid() = id and account_status = 'active')
  with check (auth.uid() = id and account_status = 'active');

-- Prevent non-service-role users from changing account_status directly
create or replace function public.prevent_profile_status_self_change()
returns trigger
language plpgsql
as $$
begin
  if current_user not in ('postgres', 'service_role')
     and new.account_status is distinct from old.account_status then
    raise exception 'account_status cannot be modified by the user';
  end if;
  new.updated_at = now();
  return new;
end;
$$;

create trigger trg_profiles_guard
  before update on public.profiles
  for each row execute function public.prevent_profile_status_self_change();

-- Roles & permissions catalog: authenticated users can read role metadata; only service_role mutates.
create policy "roles_select_authenticated"
  on public.roles for select
  to authenticated
  using (true);

create policy "permissions_select_authenticated"
  on public.permissions for select
  to authenticated
  using (true);

create policy "role_permissions_select_authenticated"
  on public.role_permissions for select
  to authenticated
  using (true);

-- User roles: user can read own active roles; only staff with role:assign can manage via backend.
create policy "user_roles_select_own"
  on public.user_roles for select
  using (auth.uid() = user_id);

create policy "user_roles_select_staff"
  on public.user_roles for select
  using (public.has_permission('user:read_all'));

-- Audit events: read-only for authorized compliance/finance/admin; NO update or delete policies.
create policy "audit_events_select_authorized"
  on public.audit_events for select
  using (public.has_permission('audit:read'));
