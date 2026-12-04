-- Minimal stand-in for the objects Supabase provides, so migrations and RLS
-- can be tested against plain Postgres in CI. Mirrors Supabase behaviour:
-- roles, default grants, auth.users, auth.uid(), auth.jwt().
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin noinherit bypassrls; end if;
end $$;

create schema if not exists extensions;
create schema if not exists auth;
grant usage on schema public, extensions, auth to anon, authenticated, service_role;

create table if not exists auth.users (
  id uuid primary key,
  email text
);

create or replace function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
$$;
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(auth.jwt() ->> 'sub', '')::uuid;
$$;
grant execute on all functions in schema auth to anon, authenticated, service_role;

-- Newer Supabase projects no longer grant table access to API roles by
-- default, so migrations must grant explicitly. The shim mirrors that: no
-- default privileges, which makes the tests fail if a grant is missing.
