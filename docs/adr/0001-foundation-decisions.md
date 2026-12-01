# ADR 0001: Foundation decisions

Status: accepted (30 Nov 2026). Full reasoning: PEACH Technical Blueprint v1.

| # | Decision |
| --- | --- |
| D1 | One monorepo. Each business website is its own Next.js app in `sites/` and its own Vercel project. Sites pin published versions of the booking SDK. |
| D2 | Sites call PEACH only from their own server, with a secret per-site key (stored hashed in `site_keys`). The API also checks the forwarded host against the site's verified domains. |
| D3 | Stripe Connect direct charges on business-owned accounts (Stripe-owned losses and fees). Square OAuth on the business's own account. PEACH never holds funds. |
| D4 | Card entry only on an isolated `/book/checkout` route with a strict CSP and no third-party scripts. |
| D5 | Bespoke sites carry a build fee, or cheaper tiers use premium themes. |
| Payments | Square first (the lash studio uses it), Stripe second; both live before the lash studio launches. |
| Defaults | US and USD at launch; no PEACH transaction fee; email reminders at launch, SMS later; no multi-capacity bookings in v1. |
