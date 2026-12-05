import { contains, intersect, normalize, overlapsAny, subtract, type Interval } from './intervals';
import { addDays, localDate, weekday, zonedToInstant } from './time';

export interface WeeklyRule {
  weekday: number; // 0 = Sunday
  start: string; // local 'HH:MM[:SS]'
  end: string;
  validFrom?: string | null; // local date, inclusive
  validUntil?: string | null; // local date, inclusive
}

export interface AvailabilityInput {
  /** Current time (from the database, not the browser). */
  now: number;
  timeZone: string;
  /** Local dates, inclusive. */
  fromDate: string;
  toDate: string;
  settings: { slotIntervalMinutes: number; leadTimeMinutes: number; maxAdvanceDays: number };
  service: { durationMinutes: number; bufferBeforeMinutes: number; bufferAfterMinutes: number };
  /** Business operating hours. Empty = no business-level restriction. */
  locationHours: WeeklyRule[];
  staff: Array<{ id: string; rules: WeeklyRule[] }>;
  /** staffId null = whole location (holiday, closure). kind 'open' adds time (staff) or opens the location. */
  exceptions: Array<{ staffId: string | null; kind: 'closed' | 'open'; start: number; end: number }>;
  /** Blocked ranges of active bookings, buffers included. */
  busy: Array<{ staffId: string; start: number; end: number }>;
}

export interface Slot {
  /** Appointment start, epoch ms. */
  start: number;
  end: number;
  /** Staff who can take this slot, in input order. */
  staffIds: string[];
}

export const MAX_RANGE_DAYS = 31;
const MINUTE = 60_000;

function ruleIntervals(rules: WeeklyRule[], date: string, timeZone: string): Interval[] {
  const dow = weekday(date);
  const out: Interval[] = [];
  for (const r of rules) {
    if (r.weekday !== dow) continue;
    if (r.validFrom && date < r.validFrom) continue;
    if (r.validUntil && date > r.validUntil) continue;
    out.push({ start: zonedToInstant(date, r.start, timeZone), end: zonedToInstant(date, r.end, timeZone) });
  }
  return out;
}

/**
 * Open appointment start times for one service. Pure and deterministic:
 * the server gathers the inputs (scoped to one tenant) and calls this.
 * The result is advisory; the database re-checks every hold atomically.
 *
 * A start s is offered for a staff member when:
 *   - [s, s + duration) lies inside their working time for that day,
 *     intersected with business hours (if any) and minus closures;
 *   - [s - buffer before, s + duration + buffer after) overlaps none of
 *     their active bookings and no closure;
 *   - s is on the slot grid (minutes since local midnight), at least
 *     lead-time after now, and no later than max-advance days from now.
 */
export function computeAvailability(input: AvailabilityInput): Slot[] {
  const { timeZone, service, settings } = input;
  if (input.toDate < input.fromDate) return [];
  const span = (Date.parse(input.toDate) - Date.parse(input.fromDate)) / 86_400_000 + 1;
  if (span > MAX_RANGE_DAYS) throw new Error(`Range is limited to ${MAX_RANGE_DAYS} days`);
  if (service.durationMinutes <= 0 || settings.slotIntervalMinutes <= 0) return [];

  const duration = service.durationMinutes * MINUTE;
  const before = service.bufferBeforeMinutes * MINUTE;
  const after = service.bufferAfterMinutes * MINUTE;
  const step = settings.slotIntervalMinutes * MINUTE;
  const earliest = input.now + settings.leadTimeMinutes * MINUTE;
  const latest = input.now + settings.maxAdvanceDays * 1440 * MINUTE;

  const locationClosed = input.exceptions.filter((e) => e.staffId === null && e.kind === 'closed');
  const locationOpen = input.exceptions.filter((e) => e.staffId === null && e.kind === 'open');

  const byStart = new Map<number, string[]>();

  for (const member of input.staff) {
    const staffClosed = input.exceptions.filter((e) => e.staffId === member.id && e.kind === 'closed');
    const staffOpen = input.exceptions.filter((e) => e.staffId === member.id && e.kind === 'open');
    const closed = normalize([...locationClosed, ...staffClosed]);
    const busy = normalize(input.busy.filter((b) => b.staffId === member.id));

    for (let date = input.fromDate; date <= input.toDate; date = addDays(date, 1)) {
      const dayStart = zonedToInstant(date, '00:00', timeZone);
      const dayEnd = zonedToInstant(addDays(date, 1), '00:00', timeZone);
      const day: Interval[] = [{ start: dayStart, end: dayEnd }];

      let working = normalize([...ruleIntervals(member.rules, date, timeZone), ...intersect(staffOpen, day)]);
      if (input.locationHours.length > 0) {
        const hours = normalize([...ruleIntervals(input.locationHours, date, timeZone), ...intersect(locationOpen, day)]);
        working = intersect(working, hours);
      }
      const usable = subtract(working, closed);
      if (usable.length === 0) continue;

      for (const block of usable) {
        // Align to the grid counted from local midnight.
        const offset = (((block.start - dayStart) % step) + step) % step;
        let s = offset === 0 ? block.start : block.start + (step - offset);
        for (; s + duration <= block.end; s += step) {
          if (s < earliest || s > latest) continue;
          if (!contains(usable, s, s + duration)) continue;
          if (overlapsAny(busy, s - before, s + duration + after)) continue;
          if (overlapsAny(closed, s - before, s + duration + after)) continue;
          const list = byStart.get(s);
          if (list) list.push(member.id);
          else byStart.set(s, [member.id]);
        }
      }
    }
  }

  return [...byStart.entries()]
    .sort(([a], [b]) => a - b)
    .map(([start, staffIds]) => ({ start, end: start + duration, staffIds }));
}

/** Group slots by local date for display. */
export function slotsByLocalDate(slots: Slot[], timeZone: string): Record<string, Slot[]> {
  const out: Record<string, Slot[]> = {};
  for (const s of slots) (out[localDate(s.start, timeZone)] ??= []).push(s);
  return out;
}
