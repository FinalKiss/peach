-- Explicit table privileges for the Supabase API roles.
--
-- The foundation migration relied on Supabase's older default of granting
-- every new table to anon/authenticated/service_role and then narrowing with
-- REVOKE. New Supabase projects no longer grant by default, so signed-in hub
-- users got "permission denied" before row-level security was even consulted.
-- Grants are now spelled out; RLS still decides which rows each user sees.

grant usage on schema public to authenticated, service_role;

-- Read access for signed-in users (rows filtered by RLS).
grant select on
  public.platform_admins, public.plans, public.businesses, public.business_users,
  public.locations, public.booking_settings, public.services, public.staff,
  public.staff_services, public.availability_rules, public.availability_exceptions,
  public.customers, public.customer_notes, public.appointments, public.appointment_events,
  public.payments, public.refunds, public.websites, public.domains, public.deployments,
  public.site_content, public.notification_outbox, public.subscriptions, public.audit_logs
to authenticated;
-- payment_integrations: column-level SELECT only (token columns excluded), granted in the foundation migration.
-- webhook_events, site_keys: no access for signed-in users.

-- Configuration that owners and managers edit (RLS checks the role).
grant insert, update, delete on
  public.business_users, public.locations, public.booking_settings, public.services,
  public.staff, public.staff_services, public.availability_rules,
  public.availability_exceptions, public.site_content
to authenticated;

grant insert, update, delete on public.customers to authenticated;
grant insert on public.customer_notes to authenticated;
-- appointments: column-level INSERT/UPDATE granted in the foundation migration.
-- businesses: column-level UPDATE granted in the foundation migration.

-- Service role bypasses RLS but still needs privileges. Server-only.
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
