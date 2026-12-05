-- Booking engine, increment 1: business operating hours and the read side of
-- the public booking API (catalogue and availability inputs).
--
-- Public website traffic never touches tables directly. The platform API
-- (server-side, service role) calls the api_* functions below. They run as
-- the restricted booking_api role, resolve the tenant from the hashed site
-- key, set app.business_id for this transaction only, and from then on
-- row-level security limits every read to that one business.

-- ---------------------------------------------------------------------------
-- Business operating hours (weekly, local wall-clock time per location).
-- When a location has hours, staff can only be booked inside them.
-- ---------------------------------------------------------------------------
create table public.location_hours (
  id uuid primary key default public.uuid_generate_v7(),
  business_id uuid not null,
  location_id uuid not null,
  weekday smallint not null check (weekday between 0 and 6), -- 0 = Sunday
  open_time time not null,
  close_time time not null,
  created_at timestamptz not null default now(),
  check (close_time > open_time),
  foreign key (business_id, location_id) references public.locations (business_id, id) on delete cascade
);
create index location_hours_location_idx on public.location_hours (location_id, weekday);

alter table public.location_hours enable row level security;
create policy location_hours_read on public.location_hours for select to authenticated
  using (business_id in (select private.user_business_ids()) or private.is_platform_admin());
create policy location_hours_write on public.location_hours for all to authenticated
  using (private.has_business_role(business_id, '{owner,manager}'))
  with check (private.has_business_role(business_id, '{owner,manager}'));
create policy location_hours_booking_api on public.location_hours for select to booking_api
  using (business_id = private.api_business_id());
grant select, insert, update, delete on public.location_hours to authenticated;
grant select on public.location_hours to booking_api;
grant all on public.location_hours to service_role;

-- ---------------------------------------------------------------------------
-- Site key resolution
-- ---------------------------------------------------------------------------
-- Returns the business for a live, unrevoked site key of an active business,
-- or null. Owned by the migration role so it can read site_keys before any
-- tenant is set; executable only by booking_api.
create or replace function private.resolve_site_key(p_key_hash bytea)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select k.business_id
    from public.site_keys k
    join public.websites w on w.id = k.website_id and w.business_id = k.business_id
    join public.businesses b on b.id = k.business_id
   where k.key_hash = p_key_hash
     and k.revoked_at is null
     and w.status <> 'disabled'
     and b.status = 'active';
$$;
revoke execute on function private.resolve_site_key(bytea) from public, authenticated, service_role;
grant execute on function private.resolve_site_key(bytea) to booking_api;

-- Scope the current transaction to the site key's business, or fail.
create or replace function private.api_enter_tenant(p_key_hash bytea)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_business uuid := private.resolve_site_key(p_key_hash);
begin
  if v_business is null then
    raise exception 'invalid site key' using errcode = 'insufficient_privilege';
  end if;
  perform set_config('app.business_id', v_business::text, true);
  return v_business;
end;
$$;
revoke execute on function private.api_enter_tenant(bytea) from public, authenticated, service_role;
grant execute on function private.api_enter_tenant(bytea) to booking_api;

-- ---------------------------------------------------------------------------
-- Catalogue: active services with the staff who perform them.
-- ---------------------------------------------------------------------------
create or replace function public.api_catalog(p_key_hash bytea)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  perform private.api_enter_tenant(p_key_hash);
  -- Every read below is filtered by row-level security to this tenant.
  select jsonb_build_object(
    'business', (select jsonb_build_object('name', b.name, 'slug', b.slug) from public.businesses b),
    'location', (select jsonb_build_object('timezone', l.timezone, 'currency', l.currency)
                   from public.locations l order by l.created_at limit 1),
    'policy', (select jsonb_build_object('text', s.policy_text, 'version', s.policy_version,
                                         'cancellation_window_hours', s.cancellation_window_hours)
                 from public.booking_settings s),
    'services', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id, 'name', s.name, 'description', s.description,
               'duration_minutes', s.duration_minutes, 'price_cents', s.price_cents, 'currency', s.currency,
               'deposit_type', s.deposit_type, 'deposit_value', s.deposit_value,
               'requires_approval', s.requires_approval,
               'staff', coalesce((
                 select jsonb_agg(jsonb_build_object('id', st.id, 'name', st.display_name) order by st.display_name)
                   from public.staff_services ss
                   join public.staff st on st.id = ss.staff_id
                  where ss.service_id = s.id and st.active and st.archived_at is null), '[]'::jsonb))
             order by s.sort_order, s.name)
        from public.services s
       where s.active), '[]'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- Availability inputs for one service over a window (at most 35 days).
-- The slot calculation itself is done by @peach/booking on the server.
-- ---------------------------------------------------------------------------
create or replace function public.api_availability_inputs(
  p_key_hash bytea,
  p_service_id uuid,
  p_from timestamptz,
  p_to timestamptz
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_location public.locations;
  v_result jsonb;
begin
  perform private.api_enter_tenant(p_key_hash);
  if p_to <= p_from or p_to - p_from > interval '35 days' then
    raise exception 'window must be positive and at most 35 days' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from public.services where id = p_service_id and active) then
    raise exception 'service not found' using errcode = 'no_data_found';
  end if;
  select * into v_location from public.locations order by created_at limit 1;

  select jsonb_build_object(
    'now', now(),
    'timezone', v_location.timezone,
    'settings', (select jsonb_build_object(
                   'slot_interval_minutes', s.slot_interval_minutes, 'lead_time_minutes', s.lead_time_minutes,
                   'max_advance_days', s.max_advance_days) from public.booking_settings s),
    'service', (select jsonb_build_object(
                  'id', s.id, 'duration_minutes', s.duration_minutes,
                  'buffer_before_minutes', s.buffer_before_minutes, 'buffer_after_minutes', s.buffer_after_minutes)
                from public.services s where s.id = p_service_id),
    'location_hours', coalesce((
      select jsonb_agg(jsonb_build_object('weekday', h.weekday, 'start', h.open_time, 'end', h.close_time))
        from public.location_hours h where h.location_id = v_location.id), '[]'::jsonb),
    'staff', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', st.id,
               'rules', coalesce((
                 select jsonb_agg(jsonb_build_object('weekday', r.weekday, 'start', r.start_time, 'end', r.end_time,
                                                     'valid_from', r.valid_from, 'valid_until', r.valid_until))
                   from public.availability_rules r where r.staff_id = st.id), '[]'::jsonb)))
        from public.staff st
        join public.staff_services ss on ss.staff_id = st.id and ss.service_id = p_service_id
       where st.active and st.archived_at is null), '[]'::jsonb),
    'exceptions', coalesce((
      select jsonb_agg(jsonb_build_object('staff_id', e.staff_id, 'kind', e.kind,
                                          'start', lower(e.period), 'end', upper(e.period)))
        from public.availability_exceptions e
       where e.location_id = v_location.id and e.period && tstzrange(p_from - interval '1 day', p_to + interval '1 day')), '[]'::jsonb),
    -- Busy time: active bookings, ignoring holds whose expiry has passed.
    -- Only staff and times are returned, never customer details.
    'busy', coalesce((
      select jsonb_agg(jsonb_build_object('staff_id', a.staff_id, 'start', lower(a.blocked_range), 'end', upper(a.blocked_range)))
        from public.appointments a
       where a.blocked_range && tstzrange(p_from - interval '1 day', p_to + interval '1 day')
         and (a.status in ('pending_approval', 'confirmed')
              or (a.status in ('held', 'pending_payment') and a.hold_expires_at > now()))), '[]'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;

-- These functions run as booking_api, so row-level security applies to them.
-- (Changing the owner needs membership in booking_api and, for that moment,
-- CREATE on the schema; the CREATE grant is withdrawn straight after.)
grant booking_api to current_user;
grant create on schema public to booking_api;
alter function public.api_catalog(bytea) owner to booking_api;
alter function public.api_availability_inputs(bytea, uuid, timestamptz, timestamptz) owner to booking_api;
revoke create on schema public from booking_api;
revoke execute on function public.api_catalog(bytea) from public, anon, authenticated;
revoke execute on function public.api_availability_inputs(bytea, uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.api_catalog(bytea) to service_role;
grant execute on function public.api_availability_inputs(bytea, uuid, timestamptz, timestamptz) to service_role;
