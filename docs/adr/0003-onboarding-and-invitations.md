# ADR 0003: Business onboarding, invitations and account security

Status: accepted (Milestone 1)

## Context

A platform admin creates a business in the Master Hub and invites its owner.
The owner must end up with a secure account, two-step verification and access
to exactly one business, and the Master Hub must show where every business is
in that process. No partially created businesses, no reusable links, and no
reliance on the browser for authorization.

## Decisions

**Lifecycle is computed, not stored.** `public.business_onboarding`
(security-invoker view, so RLS still filters rows) derives the stage from the
data itself: `created → invitation_pending / invitation_expired →
invitation_accepted → account_activated → configuration_completed → ready`,
plus `suspended` / `closed`. Nothing can drift out of sync with a stored
status column. "Configured" means at least one active service performed by an
active staff member who has weekly hours, and a written booking policy. The
payment-provider connection joins this check in the payments milestone.

**Atomic creation.** `admin_create_business` inserts the business, its first
location, booking settings, trial subscription, owner invitation and audit
entries in one transaction. Any failure (taken slug, bad time zone, unknown
plan, malformed hash) leaves nothing behind. The owner's membership is not
created until they accept. The earlier `admin_provision_business` (which made
an owner membership directly) is superseded and will be dropped once the new
Master Hub is live in production.

**Invitation tokens.** 256 random bits from the server's CSPRNG, base64url.
The database stores only SHA-256(token); the plaintext exists once, in the
email (or, until email is configured, shown once to the admin). Links carry
the token in the URL fragment (`/invite#t=…`), which browsers never send to
servers, so it stays out of request logs and Referer headers; the page moves
it to session storage and clears the address bar. Invitations expire (7 days;
the database refuses anything outside 1 hour to 14 days), are single-use
(row lock plus the membership primary key; a concurrent-acceptance test
proves only one succeeds), can be revoked, and resending revokes every open
link for the business before issuing a new one. Closed invitations are
immutable (trigger). Only the service role can read token hashes.

**Account creation.** Public sign-up stays disabled. When a new owner accepts,
the hub server creates the account through the Auth admin API with
`email_confirm: true`: possession of a link that was delivered to that inbox
is the email verification. If accepting fails after the account was created,
the account is deleted again. An existing account can accept only while
signed in with the invited email (checked again in the database).

**Two-step verification.** Every Business Hub user must use TOTP: the proxy
sends any session that is not aal2 to `/mfa` (enrol on first sign-in, verify
on each new session). Verifying for the first time marks the membership
activated (`mark_membership_activated`, which itself refuses non-aal2
sessions).

**Step-up for sensitive actions.** "Recent MFA" means an MFA entry in the
JWT `amr` claim within the last 15 minutes. Enforced in the database for team
changes (`business_users` writes, via `private.mfa_verified_within(900)`) and
in server code for password changes. Payment connections, payment settings
and refunds will use the same rule when they land (the core permission
matrix already marks them MFA-required).

**Master Hub is stricter.** IP allowlist (fails closed in production), aal2
for every page and every RLS read, platform role re-checked in the database
for every change, and *every* change needs a two-step check from the last 15
minutes.

**Recovery.** Self-service password reset by email; the reset page also
requires two-step verification, so a compromised inbox alone cannot take
over an account, and a successful reset signs out every session. "Sign out
everywhere" revokes all refresh tokens. A lost authenticator is recovered by
a platform admin after out-of-band identity verification ("Reset two-step
verification" removes the owner's factors), and an admin can suspend an
owner's sign-in (Auth ban, which also stops session refresh). All of these
are written to the audit log (`admin_record_action`).

**Email.** Resend over HTTPS, plain-text only (no markup injection), key held
server-side. Optional until configured; Supabase Auth's own emails (password
reset) need custom SMTP configured in Supabase for delivery to non-team
addresses.

## Consequences

- Hub servers need `SUPABASE_SECRET_KEY` (server-only) to look up and accept
  invitations and to create owner accounts.
- Supabase Auth URL configuration must allow the hub's `/auth/confirm` URL.
- Staff invitations from the Business Hub reuse the same table and functions
  in a later milestone; only owner invitations are issued now.
