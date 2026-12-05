import 'server-only';
import { addDays, computeAvailability, type Slot, type WeeklyRule } from '@peach/booking';
import { callApi } from '@/lib/booking-api';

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

/** Server-side availability for local dates [from, to], from tenant-scoped database inputs. */
export async function availabilityFor(
  keyHash: string,
  serviceId: string,
  from: string,
  to: string,
  staffId?: string,
): Promise<{ timeZone: string; slots: Slot[] }> {
  // A UTC window that safely covers the local dates in any time zone.
  const inputs = await callApi<Inputs>('api_availability_inputs', {
    p_key_hash: keyHash,
    p_service_id: serviceId,
    p_from: `${addDays(from, -1)}T00:00:00Z`,
    p_to: `${addDays(to, 2)}T00:00:00Z`,
  });
  const staff = staffId ? inputs.staff.filter((s) => s.id === staffId) : inputs.staff;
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
    staff: staff.map((s) => ({ id: s.id, rules: s.rules.map(rule) })),
    exceptions: inputs.exceptions.map((e) => ({ staffId: e.staff_id, kind: e.kind, start: Date.parse(e.start), end: Date.parse(e.end) })),
    busy: inputs.busy.map((b) => ({ staffId: b.staff_id, start: Date.parse(b.start), end: Date.parse(b.end) })),
  });
  return { timeZone: inputs.timezone, slots };
}
