import { localDate } from '@peach/booking';
import { z } from 'zod';
import { availabilityFor } from '@/lib/availability';
import { ApiError, callApi, errorResponse, json, rateLimit, readBody, siteKeyHash } from '@/lib/booking-api';
import { manageTokenHash } from '@/lib/manage-token';

export const dynamic = 'force-dynamic';

const body = z.object({
  token: z.string(),
  start: z.string().datetime({ offset: true }),
  staffId: z.string().uuid().optional(),
});

/** POST /api/v1/appointments/reschedule {token, start, staffId?} — move to another offered slot. */
export async function POST(request: Request) {
  try {
    const keyHash = siteKeyHash(request);
    rateLimit(request, keyHash, 10);
    const b = await readBody(request, body);
    const hash = manageTokenHash(b.token);
    const current = await callApi<{ service_id: string; starts_at: string }>('api_get_appointment', {
      p_key_hash: keyHash,
      p_manage_token_hash: hash,
    });
    const catalog = await callApi<{ location: { timezone: string } | null }>('api_catalog', { p_key_hash: keyHash });
    const timeZone = catalog.location?.timezone;
    if (!timeZone) throw new ApiError(409, 'business_not_configured');
    const start = Date.parse(b.start);
    const day = localDate(start, timeZone);
    const { slots } = await availabilityFor(keyHash, current.service_id, day, day, b.staffId);
    const slot = slots.find((s) => s.start === start);
    const staffId = slot && (b.staffId ? slot.staffIds.find((id) => id === b.staffId) : slot.staffIds[0]);
    if (!slot || !staffId) throw new ApiError(409, 'slot_unavailable');
    return json(
      await callApi('api_reschedule_appointment', {
        p_key_hash: keyHash,
        p_manage_token_hash: hash,
        p_staff_id: staffId,
        p_starts_at: new Date(start).toISOString(),
      }),
    );
  } catch (err) {
    return errorResponse(err);
  }
}
