-- Booking engine, increment 2: holds, checkout, confirmation, customer
-- self-service (view, cancel, reschedule) and hold expiry.
--
-- Same pattern as increment 1: api_* functions run as booking_api, resolve
-- the tenant from the hashed site key, and are callable only by the platform
-- server. Double booking is refused by the exclusion constraint on
-- appointments; these functions turn that refusal into a clean error.

-- Server-side amount due at booking (mirrors @peach/booking amountDueNowCents).
create or replace function private.amount_due_now_cents(p_price integer, p_type public.deposit_type, p_value integer)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case p_type
    when 'none' then 0
    when 'full' then p_price
    when 'fixed' then p_value
    when 'percent' then least(p_price, (p_price * p_value + 50) / 100)
  end;
$$;
grant execute on function private.amount_due_now_cents(integer, public.deposit_type, integer) to booking_api, service_role;

-- Rescheduling moves an appointment; the exclusion constraint re-checks it.
grant update (starts_at, ends_at, staff_id, updated_at) on public.appointments to booking_api;

-- ---------------------------------------------------------------------------
-- Hold a slot
-- ---------------------------------------------------------------------------
create or replace function public.api_create_hold(
  p_key_hash bytea,
  p_service_id uuid,
  p_staff_id uuid,
  p_starts_at timestamptz,
  p_idempotency_key text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.api_enter_tenant(p_key_hash);
  v_service public.services;
  v_settings public.booking_settings;
  v_location uuid;
  v_appt public.appointments;
  v_ends timestamptz;
begin
  if p_idempotency_key is null or length(p_idempotency_key) not between 16 and 200 then
    raise exception 'idempotency key required' using errcode = 'check_violation';
  end if;

  -- A retried request returns the hold it already made.
  select * into v_appt from public.appointments where idempotency_key = p_idempotency_key;
  if v_appt.id is not null then
    if v_appt.service_id <> p_service_id or v_appt.starts_at <> p_starts_at then
      raise exception 'idempotency key reused for a different request' using errcode = 'check_violation';
    end if;
    return private.hold_json(v_appt);
  end if;

  select * into v_service from public.services where id = p_service_id and active;
  if v_service.id is null then
    raise exception 'service not found' using errcode = 'no_data_found';
  end if;
  if not exists (select 1 from public.staff_services ss join public.staff st on st.id = ss.staff_id
                  where ss.service_id = p_service_id and ss.staff_id = p_staff_id and st.active and st.archived_at is null) then
    raise exception 'staff does not perform this service' using errcode = 'check_violation';
  end if;
  select * into v_settings from public.booking_settings;
  if p_starts_at < now() + make_interval(mins => v_settings.lead_time_minutes)
     or p_starts_at > now() + make_interval(days => v_settings.max_advance_days) then
    raise exception 'slot unavailable: outside the booking window' using errcode = 'check_violation';
  end if;
  select id into v_location from public.locations order by created_at limit 1;
  v_ends := p_starts_at + make_interval(mins => v_service.duration_minutes);

  -- Release this staff member's lapsed holds that would otherwise block the slot.
  update public.appointments
     set status = 'expired'
   where staff_id = p_staff_id
     and status in ('held', 'pending_payment')
     and hold_expires_at <= now()
     and blocked_range && tstzrange(p_starts_at - make_interval(mins => v_service.buffer_before_minutes),
                                    v_ends + make_interval(mins => v_service.buffer_after_minutes), '[)');

  begin
    insert into public.appointments (
      business_id, location_id, service_id, staff_id, status, source, starts_at, ends_at,
      buffer_before_minutes, buffer_after_minutes, price_cents, currency, amount_due_now_cents,
      hold_expires_at, idempotency_key)
    values (
      v_business, v_location, v_service.id, p_staff_id, 'held', 'online', p_starts_at, v_ends,
      v_service.buffer_before_minutes, v_service.buffer_after_minutes, v_service.price_cents, v_service.currency,
      private.amount_due_now_cents(v_service.price_cents, v_service.deposit_type, v_service.deposit_value),
      now() + make_interval(mins => v_settings.hold_minutes), p_idempotency_key)
    returning * into v_appt;
  exception when exclusion_violation then
    raise exception 'slot unavailable: just taken' using errcode = 'P0409';
  end;
  return private.hold_json(v_appt);
end;
$$;

create or replace function private.hold_json(a public.appointments)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'appointment_id', a.id, 'status', a.status, 'service_id', a.service_id, 'staff_id', a.staff_id,
    'starts_at', a.starts_at, 'ends_at', a.ends_at, 'hold_expires_at', a.hold_expires_at,
    'price_cents', a.price_cents, 'currency', a.currency, 'amount_due_now_cents', a.amount_due_now_cents,
    'amount_paid_cents', a.amount_paid_cents);
$$;
grant execute on function private.hold_json(public.appointments) to booking_api;

-- ---------------------------------------------------------------------------
-- Checkout: attach the customer and the accepted policy to a live hold.
-- No payment due -> confirmed (or pending_approval); otherwise
-- pending_payment until a verified payment confirms it (payments milestone).
-- ---------------------------------------------------------------------------
create or replace function public.api_checkout(
  p_key_hash bytea,
  p_appointment_id uuid,
  p_full_name text,
  p_email text,
  p_phone text,
  p_policy_version integer,
  p_note text,
  p_manage_token_hash bytea
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.api_enter_tenant(p_key_hash);
  v_appt public.appointments;
  v_customer uuid;
  v_settings public.booking_settings;
  v_requires_approval boolean;
  v_next public.appointment_status;
begin
  select * into v_appt from public.appointments where id = p_appointment_id for update;
  if v_appt.id is null then
    raise exception 'appointment not found' using errcode = 'no_data_found';
  end if;
  if v_appt.status <> 'held' then
    raise exception 'hold is no longer active' using errcode = 'check_violation';
  end if;
  if v_appt.hold_expires_at <= now() then
    update public.appointments set status = 'expired' where id = v_appt.id;
    return jsonb_build_object('status', 'expired');
  end if;
  select * into v_settings from public.booking_settings;
  if p_policy_version is distinct from v_settings.policy_version then
    raise exception 'policy changed; review it again' using errcode = 'check_violation';
  end if;
  if p_manage_token_hash is null or octet_length(p_manage_token_hash) <> 32 then
    raise exception 'manage token required' using errcode = 'check_violation';
  end if;

  -- Existing customers are matched by email and never overwritten by a
  -- public form; the business edits customer records in the hub.
  insert into public.customers (business_id, full_name, email, phone)
  values (v_business, trim(p_full_name), lower(trim(p_email)), nullif(trim(coalesce(p_phone, '')), ''))
  on conflict (business_id, email) do nothing
  returning id into v_customer;
  if v_customer is null then
    select id into v_customer from public.customers where email = lower(trim(p_email));
  end if;

  select requires_approval into v_requires_approval from public.services where id = v_appt.service_id;
  v_next := case
    when v_appt.amount_due_now_cents > 0 then 'pending_payment'
    when v_requires_approval then 'pending_approval'
    else 'confirmed'
  end;

  update public.appointments
     set customer_id = v_customer,
         policy_version = p_policy_version,
         customer_note = nullif(trim(coalesce(p_note, '')), ''),
         manage_token_hash = p_manage_token_hash,
         status = v_next,
         hold_expires_at = case when v_next = 'pending_payment' then now() + interval '15 minutes' else null end
   where id = v_appt.id
  returning * into v_appt;

  if v_next in ('confirmed', 'pending_approval') then
    insert into public.notification_outbox (business_id, appointment_id, channel, template, recipient)
    values (v_business, v_appt.id, 'email',
            case when v_next = 'confirmed' then 'booking_confirmed' else 'booking_requested' end,
            lower(trim(p_email)));
  end if;
  return private.hold_json(v_appt);
end;
$$;

-- ---------------------------------------------------------------------------
-- Customer self-service by manage token (hash of a secret in their email)
-- ---------------------------------------------------------------------------
create or replace function public.api_get_appointment(p_key_hash bytea, p_manage_token_hash bytea)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  perform private.api_enter_tenant(p_key_hash);
  select private.hold_json(a) || jsonb_build_object(
           'service_name', s.name, 'staff_name', st.display_name,
           'cancellation_window_hours', bs.cancellation_window_hours,
           'can_change', a.status in ('confirmed', 'pending_approval')
                         and a.starts_at - make_interval(hours => bs.cancellation_window_hours) > now())
    into v_result
    from public.appointments a
    join public.services s on s.id = a.service_id
    join public.staff st on st.id = a.staff_id
    cross join public.booking_settings bs
   where a.manage_token_hash = p_manage_token_hash;
  if v_result is null then
    raise exception 'appointment not found' using errcode = 'no_data_found';
  end if;
  return v_result;
end;
$$;

create or replace function private.lock_manageable(p_manage_token_hash bytea)
returns public.appointments
language plpgsql
set search_path = ''
as $$
declare
  v_appt public.appointments;
  v_window integer;
begin
  select * into v_appt from public.appointments where manage_token_hash = p_manage_token_hash for update;
  if v_appt.id is null then
    raise exception 'appointment not found' using errcode = 'no_data_found';
  end if;
  select cancellation_window_hours into v_window from public.booking_settings;
  if v_appt.status not in ('confirmed', 'pending_approval') then
    raise exception 'appointment can no longer be changed' using errcode = 'check_violation';
  end if;
  if v_appt.starts_at - make_interval(hours => v_window) <= now() then
    raise exception 'inside the cancellation window; contact the business' using errcode = 'check_violation';
  end if;
  return v_appt;
end;
$$;
revoke execute on function private.lock_manageable(bytea) from public, authenticated;
grant execute on function private.lock_manageable(bytea) to booking_api;

create or replace function public.api_cancel_appointment(p_key_hash bytea, p_manage_token_hash bytea)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.api_enter_tenant(p_key_hash);
  v_appt public.appointments := private.lock_manageable(p_manage_token_hash);
  v_email text;
begin
  -- Money already taken is handled by the business (refunds land with payments).
  if v_appt.amount_paid_cents > 0 then
    raise exception 'paid appointment; contact the business to cancel' using errcode = 'check_violation';
  end if;
  update public.appointments set status = 'cancelled', cancelled_reason = 'cancelled by customer'
   where id = v_appt.id returning * into v_appt;
  select email into v_email from public.customers where id = v_appt.customer_id;
  insert into public.notification_outbox (business_id, appointment_id, channel, template, recipient)
  values (v_business, v_appt.id, 'email', 'booking_cancelled', v_email);
  return private.hold_json(v_appt);
end;
$$;

-- Move to a new time (and optionally staff). The exclusion constraint
-- refuses the move if the new time is taken; nothing changes in that case.
create or replace function public.api_reschedule_appointment(
  p_key_hash bytea,
  p_manage_token_hash bytea,
  p_staff_id uuid,
  p_starts_at timestamptz
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.api_enter_tenant(p_key_hash);
  v_appt public.appointments := private.lock_manageable(p_manage_token_hash);
  v_settings public.booking_settings;
  v_duration integer;
  v_email text;
begin
  select * into v_settings from public.booking_settings;
  if p_starts_at < now() + make_interval(mins => v_settings.lead_time_minutes)
     or p_starts_at > now() + make_interval(days => v_settings.max_advance_days) then
    raise exception 'slot unavailable: outside the booking window' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from public.staff_services ss join public.staff st on st.id = ss.staff_id
                  where ss.service_id = v_appt.service_id and ss.staff_id = p_staff_id and st.active and st.archived_at is null) then
    raise exception 'staff does not perform this service' using errcode = 'check_violation';
  end if;
  v_duration := extract(epoch from (v_appt.ends_at - v_appt.starts_at))::integer / 60;
  begin
    update public.appointments
       set starts_at = p_starts_at, ends_at = p_starts_at + make_interval(mins => v_duration), staff_id = p_staff_id,
           updated_at = now()
     where id = v_appt.id returning * into v_appt;
  exception when exclusion_violation then
    raise exception 'slot unavailable: just taken' using errcode = 'P0409';
  end;
  insert into public.appointment_events (business_id, appointment_id, from_status, to_status, note)
  values (v_business, v_appt.id, v_appt.status, v_appt.status, 'rescheduled by customer');
  select email into v_email from public.customers where id = v_appt.customer_id;
  insert into public.notification_outbox (business_id, appointment_id, channel, template, recipient)
  values (v_business, v_appt.id, 'email', 'booking_rescheduled', v_email);
  return private.hold_json(v_appt);
end;
$$;
grant insert on public.appointment_events to booking_api;

-- ---------------------------------------------------------------------------
-- Background job: expire lapsed holds across all tenants (service role).
-- ---------------------------------------------------------------------------
create or replace function public.job_expire_holds()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  with expired as (
    update public.appointments set status = 'expired'
     where status in ('held', 'pending_payment') and hold_expires_at <= now()
    returning 1
  )
  select count(*) into v_count from expired;
  return v_count;
end;
$$;
revoke execute on function public.job_expire_holds() from public, anon, authenticated;
grant execute on function public.job_expire_holds() to service_role;

-- ---------------------------------------------------------------------------
-- Ownership and privileges for the api_* functions
-- ---------------------------------------------------------------------------
grant create on schema public to booking_api;
alter function public.api_create_hold(bytea, uuid, uuid, timestamptz, text) owner to booking_api;
alter function public.api_checkout(bytea, uuid, text, text, text, integer, text, bytea) owner to booking_api;
alter function public.api_get_appointment(bytea, bytea) owner to booking_api;
alter function public.api_cancel_appointment(bytea, bytea) owner to booking_api;
alter function public.api_reschedule_appointment(bytea, bytea, uuid, timestamptz) owner to booking_api;
revoke create on schema public from booking_api;

revoke execute on function
  public.api_create_hold(bytea, uuid, uuid, timestamptz, text),
  public.api_checkout(bytea, uuid, text, text, text, integer, text, bytea),
  public.api_get_appointment(bytea, bytea),
  public.api_cancel_appointment(bytea, bytea),
  public.api_reschedule_appointment(bytea, bytea, uuid, timestamptz)
from public, anon, authenticated;
grant execute on function
  public.api_create_hold(bytea, uuid, uuid, timestamptz, text),
  public.api_checkout(bytea, uuid, text, text, text, integer, text, bytea),
  public.api_get_appointment(bytea, bytea),
  public.api_cancel_appointment(bytea, bytea),
  public.api_reschedule_appointment(bytea, bytea, uuid, timestamptz)
to service_role;
