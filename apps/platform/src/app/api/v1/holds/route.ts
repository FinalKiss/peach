import { localDate } from '@peach/booking';
import { z } from 'zod';
import { availabilityFor } from '@/lib/availability';
import { ApiError, callApi, errorResponse, json, rateLimit, readBody, siteKeyHash } from '@/lib/booking-api';

export const dynamic = 'force-dynamic';

const body = z.object({
  serviceId: z.string().uuid(),
  staffId: z.string().uuid().optional(),
  start: z.string().datetime({ offset: true }),
  idempotencyKey: z.string().min(16).max(200),
});

/**
 * POST /api/v1/holds — reserve a slot for a few minutes.
 * The slot must be one PEACH itself offers (re-computed here, server-side);
 * the database then inserts the hold atomically and refuses overlaps.
 */
export async function POST(request: Request) {
  try {
    const keyHash = siteKeyHash(request);
    rateLimit(request, keyHash, 10);
    const b = await readBody(request, body);
    const start = Date.parse(b.start);

    const catalog = await callApi<{ location: { timezone: string } | null }>('api_catalog', { p_key_hash: keyHash });
    const timeZone = catalog.location?.timezone;
    if (!timeZone) throw new ApiError(409, 'business_not_configured');
    const day = localDate(start, timeZone);
    const { slots } = await availabilityFor(keyHash, b.serviceId, day, day, b.staffId);
    const slot = slots.find((s) => s.start === start);
    const staffId = slot && (b.staffId ? slot.staffIds.find((id) => id === b.staffId) : slot.staffIds[0]);
    if (!slot || !staffId) throw new ApiError(409, 'slot_unavailable');

    const hold = await callApi<Record<string, unknown>>('api_create_hold', {
      p_key_hash: keyHash,
      p_service_id: b.serviceId,
      p_staff_id: staffId,
      p_starts_at: new Date(start).toISOString(),
      p_idempotency_key: b.idempotencyKey,
    });
    return json(hold, 201);
  } catch (err) {
    return errorResponse(err);
  }
}
