import { amountDueNowCents, type DepositType } from '@peach/booking';
import { callApi, errorResponse, json, rateLimit, siteKeyHash } from '@/lib/booking-api';

export const dynamic = 'force-dynamic';

interface CatalogRow {
  business: { name: string; slug: string };
  location: { timezone: string; currency: string } | null;
  policy: { text: string | null; version: number; cancellation_window_hours: number } | null;
  services: Array<{
    id: string;
    name: string;
    description: string | null;
    duration_minutes: number;
    price_cents: number;
    currency: string;
    deposit_type: DepositType;
    deposit_value: number;
    requires_approval: boolean;
    staff: Array<{ id: string; name: string }>;
  }>;
}

/** GET /api/v1/catalog: the business's bookable services, with deposits computed by PEACH. */
export async function GET(request: Request) {
  try {
    const keyHash = siteKeyHash(request);
    rateLimit(request, keyHash, 120);
    const c = await callApi<CatalogRow>('api_catalog', { p_key_hash: keyHash });
    return json({
      business: c.business,
      timeZone: c.location?.timezone ?? null,
      policy: c.policy,
      services: c.services.map((s) => ({
        id: s.id,
        name: s.name,
        description: s.description,
        durationMinutes: s.duration_minutes,
        priceCents: s.price_cents,
        currency: s.currency,
        depositCents: amountDueNowCents({ priceCents: s.price_cents, depositType: s.deposit_type, depositValue: s.deposit_value }),
        requiresApproval: s.requires_approval,
        staff: s.staff,
      })),
    });
  } catch (err) {
    return errorResponse(err);
  }
}
