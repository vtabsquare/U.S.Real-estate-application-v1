-- Deterministic local seed data (roles & permissions).
-- Synthetic test users should be created only in local dev via Supabase Auth API.

insert into public.roles (code, description) values
  ('buyer', 'Verified property buyer / prospective bidder'),
  ('seller', 'Property seller submitting properties for review'),
  ('support', 'Customer support staff'),
  ('property_manager', 'Staff reviewing submissions and managing listings'),
  ('finance', 'Finance staff (read-only audit until payment phase approved)'),
  ('compliance', 'Compliance & risk staff'),
  ('admin', 'Platform administrator')
on conflict (code) do nothing;

insert into public.permissions (code, description) values
  ('profile:read_own', 'Read own profile'),
  ('profile:update_own', 'Update own display name'),
  ('submission:create', 'Create property submission'),
  ('submission:read_own', 'Read own property submissions'),
  ('submission:review', 'Review property submissions'),
  ('listing:read_published', 'Read published property listings'),
  ('listing:manage', 'Manage property listings'),
  ('auction:bid', 'Place bids on active auctions'),
  ('auction:manage', 'Create, pause, cancel, and finalize auctions'),
  ('transaction:read_own', 'Read own post-auction transactions'),
  ('user:read_all', 'Read user profiles'),
  ('role:assign', 'Assign or revoke user roles'),
  ('audit:read', 'Read audit event log')
on conflict (code) do nothing;

-- Map roles to permissions
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
from public.roles r
join public.permissions p on (
  (r.code = 'buyer' and p.code in ('profile:read_own', 'profile:update_own', 'listing:read_published', 'auction:bid', 'transaction:read_own'))
  or (r.code = 'seller' and p.code in ('profile:read_own', 'profile:update_own', 'submission:create', 'submission:read_own'))
  or (r.code = 'support' and p.code in ('profile:read_own', 'profile:update_own', 'user:read_all'))
  or (r.code = 'property_manager' and p.code in ('profile:read_own', 'profile:update_own', 'submission:review', 'listing:read_published', 'listing:manage', 'auction:manage'))
  or (r.code = 'finance' and p.code in ('profile:read_own', 'profile:update_own', 'audit:read'))
  or (r.code = 'compliance' and p.code in ('profile:read_own', 'profile:update_own', 'user:read_all', 'submission:review', 'audit:read'))
  or (r.code = 'admin')
)
on conflict do nothing;
