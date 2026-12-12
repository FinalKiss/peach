-- Two tenants (A, B) with identical shapes, plus one suspended tenant (C).
-- ID scheme: aa.. = tenant A, bb.. = tenant B, cc.. = tenant C, ee.. = users.
insert into auth.users (id, email) values
  ('ee000000-0000-4000-8000-0000000000a1', 'owner-a@example.test'),
  ('ee000000-0000-4000-8000-0000000000a2', 'staff-a@example.test'),
  ('ee000000-0000-4000-8000-0000000000a3', 'desk-a@example.test'),
  ('ee000000-0000-4000-8000-0000000000b1', 'owner-b@example.test'),
  ('ee000000-0000-4000-8000-0000000000f1', 'platform-admin@example.test'),
  ('ee000000-0000-4000-8000-0000000000f9', 'stranger@example.test');

insert into public.platform_admins (user_id, role) values ('ee000000-0000-4000-8000-0000000000f1', 'owner');


insert into public.businesses (id, slug, name, status) values
  ('aa000000-0000-4000-8000-000000000001', 'lash-a', 'Lash A', 'active'),
  ('bb000000-0000-4000-8000-000000000001', 'nails-b', 'Nails B', 'active'),
  ('cc000000-0000-4000-8000-000000000001', 'closed-c', 'Suspended C', 'suspended');

insert into public.business_users (business_id, user_id, role) values
  ('aa000000-0000-4000-8000-000000000001', 'ee000000-0000-4000-8000-0000000000a1', 'owner'),
  ('aa000000-0000-4000-8000-000000000001', 'ee000000-0000-4000-8000-0000000000a2', 'staff'),
  ('aa000000-0000-4000-8000-000000000001', 'ee000000-0000-4000-8000-0000000000a3', 'front_desk'),
  ('bb000000-0000-4000-8000-000000000001', 'ee000000-0000-4000-8000-0000000000b1', 'owner');

insert into public.locations (id, business_id, name, timezone) values
  ('aa000000-0000-4000-8000-000000000010', 'aa000000-0000-4000-8000-000000000001', 'Main', 'America/New_York'),
  ('bb000000-0000-4000-8000-000000000010', 'bb000000-0000-4000-8000-000000000001', 'Main', 'America/Chicago'),
  ('cc000000-0000-4000-8000-000000000010', 'cc000000-0000-4000-8000-000000000001', 'Main', 'America/Denver');

insert into public.booking_settings (business_id, primary_provider) values
  ('aa000000-0000-4000-8000-000000000001', 'square'),
  ('bb000000-0000-4000-8000-000000000001', 'stripe'),
  ('cc000000-0000-4000-8000-000000000001', null);

insert into public.services (id, business_id, name, duration_minutes, price_cents, deposit_type, deposit_value, buffer_after_minutes) values
  ('aa000000-0000-4000-8000-000000000020', 'aa000000-0000-4000-8000-000000000001', 'Classic lashes', 120, 15000, 'fixed', 5000, 15),
  ('bb000000-0000-4000-8000-000000000020', 'bb000000-0000-4000-8000-000000000001', 'Gel manicure', 60, 6000, 'none', 0, 0),
  ('cc000000-0000-4000-8000-000000000020', 'cc000000-0000-4000-8000-000000000001', 'Anything', 60, 6000, 'none', 0, 0);

insert into public.staff (id, business_id, location_id, user_id, display_name) values
  ('aa000000-0000-4000-8000-000000000030', 'aa000000-0000-4000-8000-000000000001', 'aa000000-0000-4000-8000-000000000010', 'ee000000-0000-4000-8000-0000000000a2', 'Staff A1'),
  ('aa000000-0000-4000-8000-000000000031', 'aa000000-0000-4000-8000-000000000001', 'aa000000-0000-4000-8000-000000000010', null, 'Staff A2'),
  ('bb000000-0000-4000-8000-000000000030', 'bb000000-0000-4000-8000-000000000001', 'bb000000-0000-4000-8000-000000000010', null, 'Staff B1'),
  ('cc000000-0000-4000-8000-000000000030', 'cc000000-0000-4000-8000-000000000001', 'cc000000-0000-4000-8000-000000000010', null, 'Staff C1');

insert into public.staff_services (business_id, staff_id, service_id) values
  ('aa000000-0000-4000-8000-000000000001', 'aa000000-0000-4000-8000-000000000030', 'aa000000-0000-4000-8000-000000000020'),
  ('aa000000-0000-4000-8000-000000000001', 'aa000000-0000-4000-8000-000000000031', 'aa000000-0000-4000-8000-000000000020'),
  ('bb000000-0000-4000-8000-000000000001', 'bb000000-0000-4000-8000-000000000030', 'bb000000-0000-4000-8000-000000000020');

insert into public.availability_rules (business_id, staff_id, weekday, start_time, end_time) values
  ('aa000000-0000-4000-8000-000000000001', 'aa000000-0000-4000-8000-000000000030', 1, '09:00', '17:00'),
  ('bb000000-0000-4000-8000-000000000001', 'bb000000-0000-4000-8000-000000000030', 1, '10:00', '18:00');

insert into public.availability_exceptions (business_id, location_id, period, reason) values
  ('aa000000-0000-4000-8000-000000000001', 'aa000000-0000-4000-8000-000000000010', '[2026-12-25 00:00-05,2026-12-26 00:00-05)', 'Christmas'),
  ('bb000000-0000-4000-8000-000000000001', 'bb000000-0000-4000-8000-000000000010', '[2026-12-25 00:00-06,2026-12-26 00:00-06)', 'Christmas');

insert into public.customers (id, business_id, full_name, email) values
  ('aa000000-0000-4000-8000-000000000040', 'aa000000-0000-4000-8000-000000000001', 'Customer of A', 'shared@example.test'),
  ('aa000000-0000-4000-8000-000000000041', 'aa000000-0000-4000-8000-000000000001', 'Other customer of A', 'other@example.test'),
  ('bb000000-0000-4000-8000-000000000040', 'bb000000-0000-4000-8000-000000000001', 'Customer of B', 'shared@example.test');

insert into public.customer_notes (business_id, customer_id, body) values
  ('aa000000-0000-4000-8000-000000000001', 'aa000000-0000-4000-8000-000000000040', 'Prefers mornings'),
  ('bb000000-0000-4000-8000-000000000001', 'bb000000-0000-4000-8000-000000000040', 'Allergic to latex');

-- Appointment for linked staff A1 (customer 40), unlinked staff A2 (customer 41), and B.
insert into public.appointments (id, business_id, location_id, service_id, staff_id, customer_id, status, source,
                                 starts_at, ends_at, buffer_after_minutes, price_cents, currency, amount_due_now_cents) values
  ('aa000000-0000-4000-8000-000000000050', 'aa000000-0000-4000-8000-000000000001', 'aa000000-0000-4000-8000-000000000010',
   'aa000000-0000-4000-8000-000000000020', 'aa000000-0000-4000-8000-000000000030', 'aa000000-0000-4000-8000-000000000040',
   'confirmed', 'online', '2026-12-07 14:00Z', '2026-12-07 16:00Z', 15, 15000, 'USD', 5000),
  ('aa000000-0000-4000-8000-000000000051', 'aa000000-0000-4000-8000-000000000001', 'aa000000-0000-4000-8000-000000000010',
   'aa000000-0000-4000-8000-000000000020', 'aa000000-0000-4000-8000-000000000031', 'aa000000-0000-4000-8000-000000000041',
   'confirmed', 'manual', '2026-12-07 14:00Z', '2026-12-07 16:00Z', 15, 15000, 'USD', 0),
  ('bb000000-0000-4000-8000-000000000050', 'bb000000-0000-4000-8000-000000000001', 'bb000000-0000-4000-8000-000000000010',
   'bb000000-0000-4000-8000-000000000020', 'bb000000-0000-4000-8000-000000000030', 'bb000000-0000-4000-8000-000000000040',
   'confirmed', 'online', '2026-12-07 16:00Z', '2026-12-07 17:00Z', 0, 6000, 'USD', 0);

insert into public.payment_integrations (id, business_id, provider, status, external_account_id,
                                         access_token_ciphertext, encryption_key_version, charges_enabled) values
  ('aa000000-0000-4000-8000-000000000060', 'aa000000-0000-4000-8000-000000000001', 'square', 'connected', 'MLSQUAREA', '\xdeadbeef', 1, true),
  ('bb000000-0000-4000-8000-000000000060', 'bb000000-0000-4000-8000-000000000001', 'stripe', 'connected', 'acct_B', '\xcafebabe', 1, true);

insert into public.payments (id, business_id, appointment_id, integration_id, provider, provider_payment_id, kind, status,
                             amount_cents, currency, idempotency_key) values
  ('aa000000-0000-4000-8000-000000000070', 'aa000000-0000-4000-8000-000000000001', 'aa000000-0000-4000-8000-000000000050',
   'aa000000-0000-4000-8000-000000000060', 'square', 'sq_pay_A', 'deposit', 'succeeded', 5000, 'USD', 'appt_A50:deposit:1'),
  ('bb000000-0000-4000-8000-000000000070', 'bb000000-0000-4000-8000-000000000001', 'bb000000-0000-4000-8000-000000000050',
   'bb000000-0000-4000-8000-000000000060', 'stripe', 'pi_B', 'full', 'succeeded', 6000, 'USD', 'appt_B50:full:1');

insert into public.refunds (business_id, payment_id, amount_cents, status, idempotency_key) values
  ('aa000000-0000-4000-8000-000000000001', 'aa000000-0000-4000-8000-000000000070', 1000, 'succeeded', 'refund_A:1'),
  ('bb000000-0000-4000-8000-000000000001', 'bb000000-0000-4000-8000-000000000070', 1000, 'succeeded', 'refund_B:1');

insert into public.websites (id, business_id, slug, status) values
  ('aa000000-0000-4000-8000-000000000080', 'aa000000-0000-4000-8000-000000000001', 'lash-a', 'live'),
  ('bb000000-0000-4000-8000-000000000080', 'bb000000-0000-4000-8000-000000000001', 'nails-b', 'live');

insert into public.site_keys (business_id, website_id, key_prefix, key_hash) values
  ('aa000000-0000-4000-8000-000000000001', 'aa000000-0000-4000-8000-000000000080', 'sk_site_aaaa', '\x01'),
  ('bb000000-0000-4000-8000-000000000001', 'bb000000-0000-4000-8000-000000000080', 'sk_site_bbbb', '\x02');

insert into public.domains (business_id, website_id, hostname, is_primary, status) values
  ('aa000000-0000-4000-8000-000000000001', 'aa000000-0000-4000-8000-000000000080', 'lash-a.example', true, 'active'),
  ('bb000000-0000-4000-8000-000000000001', 'bb000000-0000-4000-8000-000000000080', 'nails-b.example', true, 'active');

insert into public.deployments (business_id, website_id, vercel_deployment_id, status) values
  ('aa000000-0000-4000-8000-000000000001', 'aa000000-0000-4000-8000-000000000080', 'dpl_A', 'ready'),
  ('bb000000-0000-4000-8000-000000000001', 'bb000000-0000-4000-8000-000000000080', 'dpl_B', 'ready');

insert into public.site_content (business_id, key, value) values
  ('aa000000-0000-4000-8000-000000000001', 'gallery', '[]'),
  ('bb000000-0000-4000-8000-000000000001', 'gallery', '[]');

insert into public.notification_outbox (business_id, appointment_id, channel, template, recipient) values
  ('aa000000-0000-4000-8000-000000000001', 'aa000000-0000-4000-8000-000000000050', 'email', 'confirmation', 'shared@example.test'),
  ('bb000000-0000-4000-8000-000000000001', 'bb000000-0000-4000-8000-000000000050', 'email', 'confirmation', 'shared@example.test');

insert into public.subscriptions (business_id, plan_code, status) values
  ('aa000000-0000-4000-8000-000000000001', 'starter', 'active'),
  ('bb000000-0000-4000-8000-000000000001', 'starter', 'active');

insert into public.audit_logs (actor_type, actor_id, business_id, action) values
  ('system', 'seed', 'aa000000-0000-4000-8000-000000000001', 'seed'),
  ('system', 'seed', 'bb000000-0000-4000-8000-000000000001', 'seed');

insert into public.webhook_events (provider, event_id, event_type, payload) values
  ('square', 'evt_1', 'payment.updated', '{}');

-- Invitations: one accepted (A), one still open (B). Hashes are sha256 of
-- the literal strings 'token-a' / 'token-b'.
insert into public.business_invitations (business_id, email, role, token_hash, expires_at, accepted_at, accepted_by) values
  ('aa000000-0000-4000-8000-000000000001', 'owner-a@example.test', 'owner', sha256('token-a'), now() + interval '7 days', now(), 'ee000000-0000-4000-8000-0000000000a1'),
  ('bb000000-0000-4000-8000-000000000001', 'new-b@example.test', 'manager', sha256('token-b'), now() + interval '7 days', null, null);

insert into public.location_hours (business_id, location_id, weekday, open_time, close_time) values
  ('aa000000-0000-4000-8000-000000000001', 'aa000000-0000-4000-8000-000000000010', 1, '08:00', '18:00'),
  ('bb000000-0000-4000-8000-000000000001', 'bb000000-0000-4000-8000-000000000010', 1, '09:00', '19:00');
