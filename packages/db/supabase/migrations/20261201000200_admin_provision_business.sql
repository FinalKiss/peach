-- Provision a new business in one transaction: business, first location,
-- booking settings, owner membership, trial subscription and audit entry.
-- Callable only with the service-role key, from the admin app's server after
-- it has verified the caller is a platform admin with MFA.

create or replace function public.admin_provision_business(
  p_actor_user_id uuid,
  p_name text,
  p_slug text,
  p_timezone text,
  p_owner_email text,
  p_plan_code text default 'starter'
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_business uuid;
  v_actor_role public.platform_role;
begin
  select role into v_actor_role from public.platform_admins where user_id = p_actor_user_id;
  if v_actor_role is null or v_actor_role not in ('owner', 'admin') then
    raise exception 'actor is not allowed to create businesses' using errcode = 'insufficient_privilege';
  end if;

  select id into v_owner from auth.users where lower(email) = lower(trim(p_owner_email));
  if v_owner is null then
    raise exception 'owner account not found; invite the owner first' using errcode = 'no_data_found';
  end if;

  insert into public.businesses (slug, name, status, contact_email)
  values (lower(trim(p_slug)), trim(p_name), 'onboarding', lower(trim(p_owner_email)))
  returning id into v_business;

  insert into public.locations (business_id, name, timezone)
  values (v_business, 'Main', p_timezone);

  insert into public.booking_settings (business_id) values (v_business);

  insert into public.business_users (business_id, user_id, role)
  values (v_business, v_owner, 'owner');

  if p_plan_code is not null then
    insert into public.subscriptions (business_id, plan_code, status)
    values (v_business, p_plan_code, 'trialing');
  end if;

  insert into public.audit_logs (actor_type, actor_id, business_id, action, target_type, target_id, metadata)
  values ('platform_admin', p_actor_user_id::text, v_business, 'business.created', 'business', v_business::text,
          jsonb_build_object('slug', lower(trim(p_slug)), 'owner_user_id', v_owner, 'plan', p_plan_code));

  return v_business;
end;
$$;

revoke execute on function public.admin_provision_business(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.admin_provision_business(uuid, text, text, text, text, text) to service_role;

-- Starter plans matching the pricing hypotheses in the spec (not validated prices).
insert into public.plans (code, name, price_cents) values
  ('starter', 'Starter', 1900),
  ('professional', 'Professional', 3900),
  ('premium', 'Premium', 6900)
on conflict (code) do nothing;
