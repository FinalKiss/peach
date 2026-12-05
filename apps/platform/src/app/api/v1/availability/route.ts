import { addDays, MAX_RANGE_DAYS } from '@peach/booking';
import { z } from 'zod';
import { availabilityFor } from '@/lib/availability';
import { ApiError, errorResponse, json, rateLimit, siteKeyHash } from '@/lib/booking-api';

export const dynamic = 'force-dynamic';

const query = z.object({
  service: z.string().uuid(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  staff: z.string().uuid().optional(),
});

/**
 * GET /api/v1/availability?service=&from=YYYY-MM-DD&to=YYYY-MM-DD[&staff=]
 * Dates are local to the business. Computed on the server from database
 * inputs; a hold re-checks atomically, so this is a guide, not a promise.
 */
export async function GET(request: Request) {
  try {
    const keyHash = siteKeyHash(request);
    rateLimit(request, keyHash, 60);
    const parsed = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!parsed.success) throw new ApiError(400, 'invalid_request');
    const { service, from, to, staff } = parsed.data;
    if (to < from || addDays(from, MAX_RANGE_DAYS - 1) < to) throw new ApiError(400, 'range_too_long');
    const { timeZone, slots } = await availabilityFor(keyHash, service, from, to, staff);
    return json({
      timeZone,
      slots: slots.map((s) => ({ start: new Date(s.start).toISOString(), end: new Date(s.end).toISOString(), staffIds: s.staffIds })),
    });
  } catch (err) {
    return errorResponse(err);
  }
}
