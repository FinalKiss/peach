# ADR 0002: Tenant isolation in the database

Status: accepted.

1. Shared schema, `business_id` on every tenant row.
2. Row-level security enabled on every table (CI fails otherwise). Hub users query with their own Supabase session.
3. Public website traffic uses the `booking_api` database role, which has no RLS bypass and is scoped to one tenant per transaction with `set_config('app.business_id', …, true)`.
4. Composite foreign keys `(business_id, id)` make cross-tenant references impossible even for privileged code.
5. Money columns, payment tables, provider tokens, site keys and the webhook inbox are not writable (and tokens not readable) by hub users; only server code changes them.
6. Platform admins can read across tenants only with MFA (`aal2` in the JWT). Their writes go through audited server code, not RLS.
7. Double booking is prevented by an exclusion constraint over `(staff_id, blocked_range)` for active statuses; status changes follow a state machine enforced by trigger and logged to `appointment_events`.
