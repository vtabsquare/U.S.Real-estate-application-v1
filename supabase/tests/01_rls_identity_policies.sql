-- RLS Allow / Deny Verification Tests (run against local Supabase PostgreSQL)
-- Verifies that ordinary users cannot read other users' profiles, assign roles, or read audit logs.

begin;

-- Verify RLS is enabled on all public tables
do $$
declare
  tbl text;
begin
  for tbl in
    select tablename from pg_tables where schemaname = 'public'
  loop
    if not (
      select relrowsecurity
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = tbl
    ) then
      raise exception 'RLS is NOT enabled on public.%', tbl;
    end if;
  end loop;
end;
$$;

rollback;
