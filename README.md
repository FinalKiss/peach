# Peach Bellini

Private platform for building and operating independently branded business websites on one shared booking, payment and business-management backend.

Architecture and decisions: see the PEACH Technical Blueprint and `docs/adr/`.

## Layout

```text
apps/platform     Business Hub, public booking API, payment webhooks (Next.js)
apps/admin        Master Business Hub: MFA + IP allowlist (Next.js)
packages/core     Domain modules: tenancy and permissions, security helpers
packages/db       Supabase migrations and database tests (RLS, isolation, double booking)
sites/            One Next.js app per business website (from Phase 2)
tooling/          Repository checks and scripts
```

## Getting started

Requirements: Node 22, pnpm 10, Postgres 16 (for database tests) or Docker.

```bash
pnpm install
cp .env.example apps/platform/.env.local   # fill in Supabase values
cp .env.example apps/admin/.env.local
pnpm typecheck
pnpm --filter @peach/db test     # needs Postgres; set PEACH_TEST_DATABASE_URL if not postgres:postgres@localhost
pnpm --filter @peach/core test
pnpm dev
```

Database tests create a throwaway `peach_test` database, load a small Supabase stand-in (`packages/db/test/supabase-shim.sql`), apply every migration in order, and seed two tenants.

## Applying migrations to Supabase

Migrations live in `packages/db/supabase/migrations` and are applied with the Supabase CLI from CI, never by hand in production:

```bash
cd packages/db
supabase link --project-ref <staging-ref>
supabase db push
```

After the first push, create a login user for the public API and grant it the restricted role (password kept in the platform app's server environment only):

```sql
create role peach_booking_api login password '<generated>' in role booking_api;
```

## Security rules

The 14 payment-security rules in the blueprint are binding. In short: no card data on PEACH, a locked-down checkout page, server-computed amounts, provider-verified confirmation, idempotent charges, verified webhooks, minimum OAuth scopes, encrypted tokens, MFA for refunds, and daily reconciliation.
