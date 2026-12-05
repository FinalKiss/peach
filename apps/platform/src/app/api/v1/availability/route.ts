import { addDays, computeAvailability, MAX_RANGE_DAYS, type WeeklyRule } from '@peach/booking';
import { z } from 'zod';
import { ApiError, callApi, errorResponse, json, rateLimit, siteKeyHash } from '@/lib/booking-api';

export const dynamic = 'force-dynamic';

const query = z.object({
  service: z.string().uuid(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  staff: z.string().uuid().optional(),
});

interface Inputs {
  now: string;
  timezone: string;
  settings: { slot_interval_minutes: number; lead_time_minutes: number; max_advance_days: number };
  service: { duration_minutes: number; buffer_before_minutes: number; buffer_after_minutes: number };
  location_hours: Array<{ weekday: number; start: string; end: string }>;
  staff: Array<{ id: string; rules: Array<{ weekday: number; start: string; end: string; valid_from: string | null; valid_until: string | null }> }>;
  exceptions: Array<{ staff_id: string | null; kind: 'closed' | 'open'; start: string; end: string }>;
  busy: Array<{ staff_id: string; start: string; end: string }>;
}

const rule = (r: { weekday: number; start: string; end: string; valid_from?: string | null; valid_until?: string | null }): WeeklyRule => ({
  weekday: r.weekday,
  start: r.start,
  end: r.end,
  validFrom: r.valid_from ?? null,
  validUntil: r.valid_until ?? null,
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
    const params = Object.fromEntries(new URL(request.url).searchParams);
    const parsed = query.safeParse(params);
    if (!parsed.success) throw new ApiError(400, 'invalid_request');
    const { service, from, to, staff } = parsed.data;
    if (to < from || addDays(from, MAX_RANGE_DAYS - 1) < to) throw new ApiError(400, 'range_too_long');

    // Fetch a UTC window that safely covers the local dates in any time zone.
    const inputs = await callApi<Inputs>('api_availability_inputs', {
      p_key_hash: keyHash,
      p_service_id: service,
      p_from: `${addDays(from, -1)}T00:00:00Z`,
      p_to: `${addDays(to, 2)}T00:00:00Z`,
    });

    const staffList = staff ? inputs.staff.filter((s) => s.id === staff) : inputs.staff;
    const slots = computeAvailability({
      now: Date.parse(inputs.now),
      timeZone: inputs.timezone,
      fromDate: from,
      toDate: to,
      settings: {
        slotIntervalMinutes: inputs.settings.slot_interval_minutes,
        leadTimeMinutes: inputs.settings.lead_time_minutes,
        maxAdvanceDays: inputs.settings.max_advance_days,
      },
      service: {
        durationMinutes: inputs.service.duration_minutes,
        bufferBeforeMinutes: inputs.service.buffer_before_minutes,
        bufferAfterMinutes: inputs.service.buffer_after_minutes,
      },
      locationHours: inputs.location_hours.map(rule),
      staff: staffList.map((s) => ({ id: s.id, rules: s.rules.map(rule) })),
      exceptions: inputs.exceptions.map((e) => ({ staffId: e.staff_id, kind: e.kind, start: Date.parse(e.start), end: Date.parse(e.end) })),
      busy: inputs.busy.map((b) => ({ staffId: b.staff_id, start: Date.parse(b.start), end: Date.parse(b.end) })),
    });

    return json({
      timeZone: inputs.timezone,
      slots: slots.map((s) => ({ start: new Date(s.start).toISOString(), end: new Date(s.end).toISOString(), staffIds: s.staffIds })),
    });
  } catch (err) {
    return errorResponse(err);
  }
}
