-- PEACH foundation schema (Phase 1)
--
-- Tenancy model: one shared schema, `business_id` is the tenant key on every
-- tenant-owned row. Isolation is enforced by:
--   1. Row-level security on every table, default deny.
--   2. Composite foreign keys (business_id, id) so rows can never reference
--      another tenant's rows, even from privileged server code.
--   3. A restricted `booking_api` role for public website traffic, scoped to
--      one tenant per transaction via `app.business_id`.
--
-- Supabase objects this migration relies on: the `auth` schema (auth.users,
-- auth.uid(), auth.jwt()) and the roles anon, authenticated, service_role.

create extension if not exists btree_gist with schema extensions;
create extension if not exists citext with schema extensions;
create extension if not exists pgcrypto with schema extensions;

set search_path = public, extensions;

-- Private schema: helper functions that must never be exposed through the
-- Supabase Data API.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Restricted role for the public booking API (no RLS bypass).
-- In production a separate LOGIN user is granted this role; the password is
-- never stored in the repository.
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'booking_api') then
    create role booking_api nologin noinherit;
  end if;
end $$;
grant usage on schema public, extensions to booking_api;
grant usage on schema private to booking_api;

-- No direct table access for anonymous clients. Public website traffic goes
-- through the platform API, which connects as booking_api.
revoke all on all tables in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on functions from anon;
alter default privileges in schema public revoke all on sequences from anon;

-- ---------------------------------------------------------------------------
-- Utility functions
-- ---------------------------------------------------------------------------

-- Time-ordered UUID v7 (index friendly). Postgres 16 has no built-in.
create or replace function public.uuid_generate_v7()
returns uuid
language plpgsql
volatile
set search_path = ''
as $$
declare
  ts_ms bigint := floor(extract(epoch from clock_timestamp()) * 1000);
  bytes bytea := extensions.gen_random_bytes(16);
begin
  bytes := set_byte(bytes, 0, ((ts_ms >> 40) & 255)::int);
  bytes := set_byte(bytes, 1, ((ts_ms >> 32) & 255)::int);
  bytes := set_byte(bytes, 2, ((ts_ms >> 24) & 255)::int);
  bytes := set_byte(bytes, 3, ((ts_ms >> 16) & 255)::int);
  bytes := set_byte(bytes, 4, ((ts_ms >> 8) & 255)::int);
  bytes := set_byte(bytes, 5, (ts_ms & 255)::int);
  bytes := set_byte(bytes, 6, ((get_byte(bytes, 6) & 15) | 112));   -- version 7
  bytes := set_byte(bytes, 8, ((get_byte(bytes, 8) & 63) | 128));   -- RFC 4122 variant
  return encode(bytes, 'hex')::uuid;
end;
$$;

create or replace function private.is_valid_timezone(tz text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  perform now() at time zone tz;
  return true;
exception when others then
  return false;
end;
$$;

create or replace function private.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.business_status as enum ('onboarding', 'active', 'suspended', 'closed');
create type public.business_role as enum ('owner', 'manager', 'staff', 'front_desk');
create type public.platform_role as enum ('owner', 'admin', 'support', 'read_only');
create type public.deposit_type as enum ('none', 'fixed', 'percent', 'full');
create type public.appointment_status as enum (
  'held', 'pending_payment', 'pending_approval', 'confirmed',
  'completed', 'no_show', 'cancelled', 'expired', 'payment_conflict'
);
create type public.appointment_source as enum ('online', 'manual');
create type public.payment_provider as enum ('square', 'stripe');
create type public.integration_status as enum ('pending', 'connected', 'disconnected', 'error');
create type public.payment_kind as enum ('deposit', 'full', 'balance');
create type public.payment_status as enum (
  'pending', 'requires_action', 'authorised', 'succeeded', 'failed',
  'cancelled', 'partially_refunded', 'refunded', 'disputed'
);
create type public.refund_status as enum ('pending', 'succeeded', 'failed', 'cancelled');
create type public.website_status as enum ('draft', 'live', 'disabled');
create type public.domain_status as enum ('pending', 'verifying', 'active', 'misconfigured', 'removed');
create type public.deployment_status as enum ('queued', 'building', 'ready', 'error', 'cancelled');
create type public.subscription_status as enum ('trialing', 'active', 'past_due', 'grace', 'suspended', 'cancelled');
create type public.notification_status as enum ('pending', 'sending', 'sent', 'failed', 'cancelled');
create type public.exception_kind as enum ('closed', 'open');

-- ---------------------------------------------------------------------------
-- Platform
-- ---------------------------------------------------------------------------
create table public.platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role public.platform_role not null,
  created_at timestamptz not null default now()
);

create table public.plans (
  code text primary key check (code ~ '^[a-z0-9_]+$'),
  name text not null,
  price_cents integer not null check (price_cents >= 0),
  currency char(3) not null default 'USD',
  features jsonb not null default '{}'::jsonb,
  active boolean not null default true
);

-- ---------------------------------------------------------------------------
-- Tenancy
-- ---------------------------------------------------------------------------
create table public.businesses (
  id uuid primary key default public.uuid_generate_v7(),
  slug citext not null unique check (slug ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'),
  name text not null check (length(name) between 1 and 200),
  status public.business_status not null default 'onboarding',
  contact_email citext,
  contact_phone text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.business_users (
  business_id uuid not null references public.businesses (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.business_role not null,
  created_at timestamptz not null default now(),
  primary key (business_id, user_id)
);
create index business_users_user_idx on public.business_users (user_id);

create table public.locations (
  id uuid primary key default public.uuid_generate_v7(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  name text not null,
  timezone text not null check (private.is_valid_timezone(timezone)),
  currency char(3) not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  address_line1 text,
  address_line2 text,
  city text,
  region text,
  postal_code text,
  country char(2) not null default 'US',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, id)
);

create table public.booking_settings (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  hold_minutes integer not null default 10 check (hold_minutes between 5 and 30),
  lead_time_minutes integer not null default 120 check (lead_time_minutes >= 0),
  max_advance_days integer not null default 90 check (max_advance_days between 1 and 730),
  slot_interval_minutes integer not null default 15 check (slot_interval_minutes in (5, 10, 15, 20, 30, 60)),
  cancellation_window_hours integer not null default 24 check (cancellation_window_hours >= 0),
  primary_provider public.payment_provider,
  policy_text text,
  policy_version integer not null default 1,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Catalogue
-- ---------------------------------------------------------------------------
create table public.services (
  id uuid primary key default public.uuid_generate_v7(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  name text not null check (length(name) between 1 and 200),
  description text,
  duration_minutes integer not null check (duration_minutes between 5 and 1440),
  price_cents integer not null check (price_cents >= 0),
  currency char(3) not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  deposit_type public.deposit_type not null default 'none',
  deposit_value integer not null default 0 check (deposit_value >= 0),
  buffer_before_minutes integer not null default 0 check (buffer_before_minutes between 0 and 240),
  buffer_after_minutes integer not null default 0 check (buffer_after_minutes between 0 and 240),
  requires_approval boolean not null default false,
  active boolean not null default true,
  sort_order integer not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, id),
  constraint deposit_rule_valid check (
    (deposit_type in ('none', 'full') and deposit_value = 0)
    or (deposit_type = 'percent' and deposit_value between 1 and 100)
    or (deposit_type = 'fixed' and deposit_value between 1 and price_cents)
  )
);

create table public.staff (
  id uuid primary key default public.uuid_generate_v7(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  location_id uuid not null,
  user_id uuid references auth.users (id) on delete set null,
  display_name text not null,
  active boolean not null default true,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, id),
  foreign key (business_id, location_id) references public.locations (business_id, id)
);
create index staff_user_idx on public.staff (user_id) where user_id is not null;

create table public.staff_services (
  business_id uuid not null,
  staff_id uuid not null,
  service_id uuid not null,
  primary key (staff_id, service_id),
  foreign key (business_id, staff_id) references public.staff (business_id, id) on delete cascade,
  foreign key (business_id, service_id) references public.services (business_id, id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Availability (weekly rules in local wall-clock time + dated exceptions)
-- ---------------------------------------------------------------------------
create table public.availability_rules (
  id uuid primary key default public.uuid_generate_v7(),
  business_id uuid not null,
  staff_id uuid not null,
  weekday smallint not null check (weekday between 0 and 6), -- 0 = Sunday
  start_time time not null,
  end_time time not null,
  valid_from date,
  valid_until date,
  created_at timestamptz not null default now(),
  check (end_time > start_time),
  check (valid_until is null or valid_from is null or valid_until >= valid_from),
  foreign key (business_id, staff_id) references public.staff (business_id, id) on delete cascade
);
create index availability_rules_staff_idx on public.availability_rules (staff_id, weekday);

create table public.availability_exceptions (
  id uuid primary key default public.uuid_generate_v7(),
  business_id uuid not null,
  location_id uuid not null,
  staff_id uuid, -- null = applies to the whole location (holiday, closure)
  kind public.exception_kind not null default 'closed',
  period tstzrange not null check (not isempty(period) and lower_inf(period) = false and upper_inf(period) = false),
  reason text,
  created_at timestamptz not null default now(),
  foreign key (business_id, location_id) references public.locations (business_id, id) on delete cascade,
  foreign key (business_id, staff_id) references public.staff (business_id, id) on delete cascade
);
create index availability_exceptions_period_idx on public.availability_exceptions using gist (location_id, period);

-- ---------------------------------------------------------------------------
-- Customers
-- ---------------------------------------------------------------------------
create table public.customers (
  id uuid primary key default public.uuid_generate_v7(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  full_name text not null check (length(full_name) between 1 and 200),
  email citext not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone text,
  email_opt_in boolean not null default true,
  sms_opt_in boolean not null default false,
  marketing_opt_in boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, id),
  unique (business_id, email)
);

create table public.customer_notes (
  id uuid primary key default public.uuid_generate_v7(),
  business_id uuid not null,
  customer_id uuid not null,
  author_user_id uuid references auth.users (id) on delete set null,
  body text not null check (length(body) between 1 and 5000),
  created_at timestamptz not null default now(),
  foreign key (business_id, customer_id) references public.customers (business_id, id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Appointments
-- ---------------------------------------------------------------------------
create table public.appointments (
  id uuid primary key default public.uuid_generate_v7(),
  business_id uuid not null,
  location_id uuid not null,
  service_id uuid not null,
  staff_id uuid not null,
  customer_id uuid,
  status public.appointment_status not null,
  source public.appointment_source not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  -- Snapshot of buffers at booking time; blocked_range is maintained by trigger.
  buffer_before_minutes integer not null default 0 check (buffer_before_minutes >= 0),
  buffer_after_minutes integer not null default 0 check (buffer_after_minutes >= 0),
  blocked_range tstzrange not null,
  -- Price and policy snapshot (integer minor units).
  price_cents integer not null check (price_cents >= 0),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  amount_due_now_cents integer not null default 0 check (amount_due_now_cents >= 0 and amount_due_now_cents <= price_cents),
  amount_paid_cents integer not null default 0 check (amount_paid_cents >= 0),
  policy_version integer,
  hold_expires_at timestamptz,
  manage_token_hash bytea,
  idempotency_key text,
  customer_note text check (customer_note is null or length(customer_note) <= 2000),
  cancelled_reason text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, id),
  unique (business_id, idempotency_key),
  check (ends_at > starts_at),
  constraint hold_has_expiry check (status not in ('held', 'pending_payment') or hold_expires_at is not null),
  constraint customer_required_after_hold check (status in ('held', 'expired') or customer_id is not null),
  foreign key (business_id, location_id) references public.locations (business_id, id),
  foreign key (business_id, service_id) references public.services (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id),
  foreign key (business_id, customer_id) references public.customers (business_id, id),
  -- The database itself refuses overlapping active bookings for one staff member.
  constraint no_overlapping_staff_bookings exclude using gist (
    staff_id with =,
    blocked_range with &&
  ) where (status in ('held', 'pending_payment', 'pending_approval', 'confirmed'))
);
create index appointments_business_start_idx on public.appointments (business_id, starts_at);
create index appointments_customer_idx on public.appointments (business_id, customer_id);
create index appointments_hold_expiry_idx on public.appointments (hold_expires_at)
  where status in ('held', 'pending_payment');

create or replace function private.appointments_set_blocked_range()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.blocked_range := tstzrange(
    new.starts_at - make_interval(mins => new.buffer_before_minutes),
    new.ends_at + make_interval(mins => new.buffer_after_minutes),
    '[)'
  );
  return new;
end;
$$;

create trigger appointments_blocked_range
  before insert or update of starts_at, ends_at, buffer_before_minutes, buffer_after_minutes
  on public.appointments
  for each row execute function private.appointments_set_blocked_range();

create table public.appointment_events (
  id bigint generated always as identity primary key,
  business_id uuid not null,
  appointment_id uuid not null,
  from_status public.appointment_status,
  to_status public.appointment_status not null,
  actor_user_id uuid,
  actor_role text not null default current_user,
  note text,
  created_at timestamptz not null default now(),
  foreign key (business_id, appointment_id) references public.appointments (business_id, id) on delete cascade
);
create index appointment_events_appt_idx on public.appointment_events (appointment_id, created_at);

-- Allowed state transitions. Anything else is rejected by the database.
create or replace function private.appointment_transition_allowed(
  from_s public.appointment_status,
  to_s public.appointment_status
) returns boolean
language sql
immutable
set search_path = ''
as $$
  select case from_s
    when 'held' then to_s in ('pending_payment', 'pending_approval', 'confirmed', 'expired', 'cancelled')
    when 'pending_payment' then to_s in ('confirmed', 'pending_approval', 'expired', 'cancelled')
    when 'pending_approval' then to_s in ('confirmed', 'cancelled')
    when 'confirmed' then to_s in ('completed', 'no_show', 'cancelled')
    when 'expired' then to_s in ('confirmed', 'payment_conflict')  -- late payment re-claims or conflicts
    when 'no_show' then to_s in ('completed')                       -- correction by staff
    else false
  end;
$$;

create or replace function private.appointments_status_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status not in ('held', 'confirmed', 'pending_approval') then
      raise exception 'appointments must be created as held, confirmed or pending_approval (got %)', new.status
        using errcode = 'check_violation';
    end if;
    insert into public.appointment_events (business_id, appointment_id, from_status, to_status, actor_user_id)
    values (new.business_id, new.id, null, new.status, auth.uid());
  elsif new.status is distinct from old.status then
    if not private.appointment_transition_allowed(old.status, new.status) then
      raise exception 'invalid appointment transition % -> %', old.status, new.status
        using errcode = 'check_violation';
    end if;
    insert into public.appointment_events (business_id, appointment_id, from_status, to_status, actor_user_id)
    values (new.business_id, new.id, old.status, new.status, auth.uid());
  end if;
  if tg_op = 'UPDATE' and new.business_id <> old.business_id then
    raise exception 'business_id is immutable' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger appointments_status_guard
  after insert or update on public.appointments
  for each row execute function private.appointments_status_guard();

-- ---------------------------------------------------------------------------
-- Payments
-- ---------------------------------------------------------------------------
create table public.payment_integrations (
  id uuid primary key default public.uuid_generate_v7(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  provider public.payment_provider not null,
  status public.integration_status not null default 'pending',
  external_account_id text,       -- Stripe account ID or Square merchant ID
  external_location_id text,      -- Square location used for online payments
  -- Encrypted in the application (AES-256-GCM) before storage. Never readable
  -- by hub users: column privileges below exclude these columns.
  access_token_ciphertext bytea,
  refresh_token_ciphertext bytea,
  encryption_key_version integer,
  token_expires_at timestamptz,
  token_refreshed_at timestamptz,
  scopes text[] not null default '{}',
  charges_enabled boolean not null default false,
  connected_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (business_id, id),
  unique (business_id, provider),
  check (access_token_ciphertext is null or encryption_key_version is not null)
);

create table public.payments (
  id uuid primary key default public.uuid_generate_v7(),
  business_id uuid not null,
  appointment_id uuid not null,
  integration_id uuid not null,
  provider public.payment_provider not null,
  provider_payment_id text,
  kind public.payment_kind not null,
  status public.payment_status not null default 'pending',
  amount_cents integer not null check (amount_cents > 0),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  refunded_cents integer not null default 0,
  idempotency_key text not null unique,
  failure_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, id),
  unique (provider, provider_payment_id),
  check (refunded_cents >= 0 and refunded_cents <= amount_cents),
  foreign key (business_id, appointment_id) references public.appointments (business_id, id),
  foreign key (business_id, integration_id) references public.payment_integrations (business_id, id)
);
create index payments_appointment_idx on public.payments (appointment_id);

create table public.refunds (
  id uuid primary key default public.uuid_generate_v7(),
  business_id uuid not null,
  payment_id uuid not null,
  provider_refund_id text,
  amount_cents integer not null check (amount_cents > 0),
  status public.refund_status not null default 'pending',
  reason text,
  policy_override boolean not null default false,
  override_reason text,
  initiated_by uuid references auth.users (id) on delete set null,
  idempotency_key text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (not policy_override or override_reason is not null),
  foreign key (business_id, payment_id) references public.payments (business_id, id)
);

-- A refund can never exceed what was captured: sum of non-failed refunds
-- must stay within the payment amount. Row lock on the payment serialises
-- concurrent refunds.
create or replace function private.refunds_within_payment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  paid integer;
  refunded integer;
begin
  select amount_cents into paid from public.payments where id = new.payment_id for update;
  select coalesce(sum(amount_cents), 0) into refunded
    from public.refunds
   where payment_id = new.payment_id
     and status in ('pending', 'succeeded')
     and id <> new.id;
  if new.status in ('pending', 'succeeded') and refunded + new.amount_cents > paid then
    raise exception 'refund total % exceeds payment amount %', refunded + new.amount_cents, paid
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger refunds_within_payment
  before insert or update of amount_cents, status on public.refunds
  for each row execute function private.refunds_within_payment();

-- Webhook inbox: one row per provider event, duplicates rejected.
create table public.webhook_events (
  id uuid primary key default public.uuid_generate_v7(),
  provider public.payment_provider not null,
  event_id text not null,
  event_type text not null,
  account_ref text,
  payload jsonb not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  attempts integer not null default 0,
  last_error text,
  unique (provider, event_id)
);
create index webhook_events_unprocessed_idx on public.webhook_events (received_at) where processed_at is null;

-- ---------------------------------------------------------------------------
-- Websites, domains, deployments
-- ---------------------------------------------------------------------------
create table public.websites (
  id uuid primary key default public.uuid_generate_v7(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  slug citext not null unique check (slug ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'),
  status public.website_status not null default 'draft',
  vercel_project_id text unique,
  sdk_version text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, id)
);

create table public.site_keys (
  id uuid primary key default public.uuid_generate_v7(),
  business_id uuid not null,
  website_id uuid not null,
  key_prefix text not null,                -- first characters, for identification in the UI
  key_hash bytea not null unique,          -- SHA-256 of the full key; the key itself is never stored
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  foreign key (business_id, website_id) references public.websites (business_id, id) on delete cascade
);

create table public.domains (
  id uuid primary key default public.uuid_generate_v7(),
  business_id uuid not null,
  website_id uuid not null,
  hostname citext not null unique
    check (hostname = lower(hostname)
       and hostname ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'),
  is_primary boolean not null default false,
  status public.domain_status not null default 'pending',
  dns_records jsonb not null default '[]'::jsonb,
  verified_at timestamptz,
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (business_id, website_id) references public.websites (business_id, id) on delete cascade
);
create unique index domains_one_primary_per_site on public.domains (website_id) where is_primary;

create table public.deployments (
  id uuid primary key default public.uuid_generate_v7(),
  business_id uuid not null,
  website_id uuid not null,
  vercel_deployment_id text not null unique,
  git_sha text,
  git_ref text,
  status public.deployment_status not null,
  is_production boolean not null default false,
  created_by text,
  created_at timestamptz not null default now(),
  promoted_at timestamptz,
  foreign key (business_id, website_id) references public.websites (business_id, id) on delete cascade
);

-- Owner-editable website content (gallery, announcements). Keys are defined by
-- each site's designer.
create table public.site_content (
  business_id uuid not null references public.businesses (id) on delete cascade,
  key text not null check (key ~ '^[a-z0-9_.-]{1,100}$'),
  value jsonb not null,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (business_id, key)
);

-- ---------------------------------------------------------------------------
-- Notifications (transactional outbox)
-- ---------------------------------------------------------------------------
create table public.notification_outbox (
  id uuid primary key default public.uuid_generate_v7(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  appointment_id uuid,
  channel text not null check (channel in ('email', 'sms')),
  template text not null,
  recipient text not null,
  payload jsonb not null default '{}'::jsonb,
  scheduled_for timestamptz not null default now(),
  status public.notification_status not null default 'pending',
  attempts integer not null default 0,
  sent_at timestamptz,
  provider_message_id text,
  last_error text,
  created_at timestamptz not null default now(),
  foreign key (business_id, appointment_id) references public.appointments (business_id, id) on delete cascade
);
create index notification_outbox_due_idx on public.notification_outbox (scheduled_for) where status = 'pending';

-- ---------------------------------------------------------------------------
-- PEACH subscription billing (separate from customer payments)
-- ---------------------------------------------------------------------------
create table public.subscriptions (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  plan_code text not null references public.plans (code),
  status public.subscription_status not null default 'trialing',
  stripe_customer_id text unique,
  stripe_subscription_id text unique,
  current_period_end timestamptz,
  grace_until timestamptz,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Audit log (append-only)
-- ---------------------------------------------------------------------------
create table public.audit_logs (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  actor_type text not null check (actor_type in ('platform_admin', 'business_user', 'customer', 'system')),
  actor_id text,
  business_id uuid references public.businesses (id) on delete set null,
  action text not null,
  target_type text,
  target_id text,
  metadata jsonb not null default '{}'::jsonb,
  ip inet
);
create index audit_logs_business_idx on public.audit_logs (business_id, occurred_at desc);

create or replace function private.audit_logs_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'audit_logs is append-only' using errcode = 'insufficient_privilege';
end;
$$;

create trigger audit_logs_no_update before update or delete on public.audit_logs
  for each row execute function private.audit_logs_immutable();
create trigger audit_logs_no_truncate before truncate on public.audit_logs
  for each statement execute function private.audit_logs_immutable();

-- updated_at triggers
do $$
declare t text;
begin
  foreach t in array array[
    'businesses', 'locations', 'booking_settings', 'services', 'staff', 'customers',
    'appointments', 'payment_integrations', 'payments', 'refunds', 'websites', 'subscriptions'
  ] loop
    execute format(
      'create trigger %I_updated_at before update on public.%I for each row execute function private.touch_updated_at()',
      t, t
    );
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Authorization helpers
-- ---------------------------------------------------------------------------

-- Platform admins must have completed MFA (Supabase sets aal2 in the JWT).
create or replace function private.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.platform_admins where user_id = auth.uid())
     and coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2';
$$;

create or replace function private.user_business_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select business_id from public.business_users where user_id = auth.uid();
$$;

create or replace function private.has_business_role(bid uuid, roles public.business_role[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.business_users
     where business_id = bid and user_id = auth.uid() and role = any (roles)
  );
$$;

-- Staff members linked to the current user (for "own calendar" access).
create or replace function private.user_staff_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.id from public.staff s
    join public.business_users bu on bu.business_id = s.business_id and bu.user_id = s.user_id
   where s.user_id = auth.uid();
$$;

-- Tenant resolved by the platform API for the current transaction.
create or replace function private.api_business_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select nullif(current_setting('app.business_id', true), '')::uuid;
$$;

grant execute on all functions in schema private to authenticated, booking_api, service_role;
revoke execute on function private.appointments_status_guard() from authenticated, booking_api;
revoke execute on function private.refunds_within_payment() from authenticated, booking_api;

-- ---------------------------------------------------------------------------
-- Row-level security: enable on every table (default deny)
-- ---------------------------------------------------------------------------
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
  end loop;
end $$;

-- Shorthands used below (written out for clarity in each policy):
--   member        : business_id in (select private.user_business_ids())
--   managers      : private.has_business_role(business_id, '{owner,manager}')
--   desk          : private.has_business_role(business_id, '{owner,manager,front_desk}')
--   platform      : private.is_platform_admin()  (read-only through RLS; writes go through audited server code)

-- platform_admins / plans
create policy platform_admins_self on public.platform_admins for select to authenticated
  using (user_id = auth.uid() or private.is_platform_admin());
create policy plans_read on public.plans for select to authenticated using (true);

-- businesses
create policy businesses_read on public.businesses for select to authenticated
  using (id in (select private.user_business_ids()) or private.is_platform_admin());
create policy businesses_update on public.businesses for update to authenticated
  using (private.has_business_role(id, '{owner,manager}'))
  with check (private.has_business_role(id, '{owner,manager}'));
revoke update on public.businesses from authenticated;
grant update (name, contact_email, contact_phone) on public.businesses to authenticated;

-- business_users: members see their team; owners manage it.
create policy business_users_read on public.business_users for select to authenticated
  using (business_id in (select private.user_business_ids()) or private.is_platform_admin());
create policy business_users_owner_write on public.business_users for all to authenticated
  using (private.has_business_role(business_id, '{owner}'))
  with check (private.has_business_role(business_id, '{owner}'));

-- Catalogue and configuration: members read, owners/managers write.
do $$
declare t text;
begin
  foreach t in array array[
    'locations', 'booking_settings', 'services', 'staff', 'staff_services',
    'availability_rules', 'availability_exceptions', 'site_content'
  ] loop
    execute format($f$
      create policy %1$s_read on public.%1$I for select to authenticated
        using (business_id in (select private.user_business_ids()) or private.is_platform_admin());
      create policy %1$s_write on public.%1$I for all to authenticated
        using (private.has_business_role(business_id, '{owner,manager}'))
        with check (private.has_business_role(business_id, '{owner,manager}'));
    $f$, t);
  end loop;
end $$;

-- Customers: desk roles see all; staff see customers of their own appointments.
create policy customers_read on public.customers for select to authenticated
  using (
    private.has_business_role(business_id, '{owner,manager,front_desk}')
    or private.is_platform_admin()
    or exists (
      select 1 from public.appointments a
       where a.business_id = customers.business_id
         and a.customer_id = customers.id
         and a.staff_id in (select private.user_staff_ids())
    )
  );
create policy customers_write on public.customers for insert to authenticated
  with check (private.has_business_role(business_id, '{owner,manager,front_desk}'));
create policy customers_update on public.customers for update to authenticated
  using (private.has_business_role(business_id, '{owner,manager,front_desk}'))
  with check (private.has_business_role(business_id, '{owner,manager,front_desk}'));
create policy customers_delete on public.customers for delete to authenticated
  using (private.has_business_role(business_id, '{owner,manager}'));

create policy customer_notes_read on public.customer_notes for select to authenticated
  using (private.has_business_role(business_id, '{owner,manager,front_desk,staff}'));
create policy customer_notes_insert on public.customer_notes for insert to authenticated
  with check (
    private.has_business_role(business_id, '{owner,manager,front_desk,staff}')
    and author_user_id = auth.uid()
  );

-- Appointments: desk roles see and manage all; staff see their own calendar.
create policy appointments_read on public.appointments for select to authenticated
  using (
    private.has_business_role(business_id, '{owner,manager,front_desk}')
    or staff_id in (select private.user_staff_ids())
    or private.is_platform_admin()
  );
create policy appointments_insert on public.appointments for insert to authenticated
  with check (
    private.has_business_role(business_id, '{owner,manager,front_desk}')
    and source = 'manual'
  );
create policy appointments_update on public.appointments for update to authenticated
  using (
    private.has_business_role(business_id, '{owner,manager,front_desk}')
    or staff_id in (select private.user_staff_ids())
  )
  with check (
    private.has_business_role(business_id, '{owner,manager,front_desk}')
    or staff_id in (select private.user_staff_ids())
  );
-- Hub users may change scheduling and status, never money columns.
revoke insert, update on public.appointments from authenticated;
grant insert (business_id, location_id, service_id, staff_id, customer_id, status, source, starts_at,
              ends_at, buffer_before_minutes, buffer_after_minutes, price_cents, currency,
              amount_due_now_cents, customer_note, created_by)
  on public.appointments to authenticated;
grant update (status, starts_at, ends_at, staff_id, customer_id, customer_note, cancelled_reason)
  on public.appointments to authenticated;

create policy appointment_events_read on public.appointment_events for select to authenticated
  using (
    private.has_business_role(business_id, '{owner,manager,front_desk}')
    or private.is_platform_admin()
  );

-- Payments: owners and managers read; all writes happen server-side.
create policy payment_integrations_read on public.payment_integrations for select to authenticated
  using (private.has_business_role(business_id, '{owner,manager}') or private.is_platform_admin());
revoke all on public.payment_integrations from authenticated;
grant select (id, business_id, provider, status, external_account_id, external_location_id,
              token_expires_at, token_refreshed_at, scopes, charges_enabled, connected_at, updated_at)
  on public.payment_integrations to authenticated;

create policy payments_read on public.payments for select to authenticated
  using (private.has_business_role(business_id, '{owner,manager}') or private.is_platform_admin());
revoke insert, update, delete on public.payments from authenticated;

create policy refunds_read on public.refunds for select to authenticated
  using (private.has_business_role(business_id, '{owner,manager}') or private.is_platform_admin());
revoke insert, update, delete on public.refunds from authenticated;

-- Webhook inbox and site keys: server only (no policies for authenticated).
revoke all on public.webhook_events from authenticated;
revoke all on public.site_keys from authenticated;

-- Websites, domains, deployments: members read; changes go through the admin app.
create policy websites_read on public.websites for select to authenticated
  using (business_id in (select private.user_business_ids()) or private.is_platform_admin());
create policy domains_read on public.domains for select to authenticated
  using (business_id in (select private.user_business_ids()) or private.is_platform_admin());
create policy deployments_read on public.deployments for select to authenticated
  using (private.has_business_role(business_id, '{owner,manager}') or private.is_platform_admin());
revoke insert, update, delete on public.websites, public.domains, public.deployments from authenticated;

create policy notification_outbox_read on public.notification_outbox for select to authenticated
  using (private.has_business_role(business_id, '{owner,manager}') or private.is_platform_admin());
revoke insert, update, delete on public.notification_outbox from authenticated;

create policy subscriptions_read on public.subscriptions for select to authenticated
  using (private.has_business_role(business_id, '{owner}') or private.is_platform_admin());
revoke insert, update, delete on public.subscriptions from authenticated;

create policy audit_logs_read on public.audit_logs for select to authenticated
  using (private.has_business_role(business_id, '{owner}') or private.is_platform_admin());
revoke insert, update, delete, truncate on public.audit_logs from authenticated;

-- ---------------------------------------------------------------------------
-- booking_api role: public website traffic, one tenant per transaction
-- ---------------------------------------------------------------------------
grant select on public.businesses, public.locations, public.booking_settings, public.services,
  public.staff, public.staff_services, public.availability_rules, public.availability_exceptions,
  public.site_content to booking_api;
grant select, insert on public.customers to booking_api;
grant update (full_name, phone, email_opt_in, sms_opt_in, marketing_opt_in) on public.customers to booking_api;
grant select, insert on public.appointments to booking_api;
grant update (status, customer_id, policy_version, hold_expires_at, customer_note, manage_token_hash,
              cancelled_reason, amount_paid_cents)
  on public.appointments to booking_api;
grant select on public.appointment_events to booking_api;
grant insert on public.notification_outbox to booking_api;

do $$
declare t text;
begin
  foreach t in array array[
    'locations', 'booking_settings', 'services', 'staff', 'staff_services',
    'availability_rules', 'availability_exceptions', 'site_content',
    'customers', 'appointments', 'appointment_events', 'notification_outbox'
  ] loop
    execute format($f$
      create policy %1$s_booking_api on public.%1$I for all to booking_api
        using (business_id = private.api_business_id())
        with check (business_id = private.api_business_id());
    $f$, t);
  end loop;
end $$;

-- Only active businesses are visible to public traffic.
create policy businesses_booking_api on public.businesses for select to booking_api
  using (id = private.api_business_id() and status = 'active');

-- Customers may only create online bookings through the API.
create policy appointments_booking_api_online on public.appointments as restrictive for insert to booking_api
  with check (source = 'online');
