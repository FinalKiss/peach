import { describe, expect, it } from 'vitest';
import { computeAvailability, type AvailabilityInput } from './availability';
import { amountDueNowCents } from './pricing';

const NY = 'America/New_York';
const T = (s: string) => Date.parse(s);
const times = (input: AvailabilityInput) => computeAvailability(input).map((s) => new Date(s.start).toISOString().slice(11, 16));

function base(overrides: Partial<AvailabilityInput> = {}): AvailabilityInput {
  return {
    now: T('2026-01-01T00:00:00Z'),
    timeZone: NY,
    fromDate: '2026-01-12', // Monday
    toDate: '2026-01-12',
    settings: { slotIntervalMinutes: 30, leadTimeMinutes: 0, maxAdvanceDays: 90 },
    service: { durationMinutes: 60, bufferBeforeMinutes: 0, bufferAfterMinutes: 0 },
    locationHours: [],
    staff: [{ id: 'amy', rules: [{ weekday: 1, start: '09:00', end: '12:00' }] }],
    exceptions: [],
    busy: [],
    ...overrides,
  };
}

describe('computeAvailability', () => {
  it('offers grid-aligned starts that fit the working hours', () => {
    // 09:00-12:00 EST = 14:00-17:00Z; 60-minute service every 30 minutes.
    expect(times(base())).toEqual(['14:00', '14:30', '15:00', '15:30', '16:00']);
  });

  it('respects existing bookings with buffers on both sides', () => {
    const input = base({
      service: { durationMinutes: 60, bufferBeforeMinutes: 0, bufferAfterMinutes: 15 },
      busy: [{ staffId: 'amy', start: T('2026-01-12T15:30:00Z'), end: T('2026-01-12T16:00:00Z') }],
    });
    // 14:00 needs 14:00-15:15 (free), 14:30 needs 14:30-15:45 (hits 15:30), ...
    expect(times(input)).toEqual(['14:00', '16:00']);
  });

  it('applies lead time and the maximum advance window', () => {
    const now = T('2026-01-12T14:10:00Z');
    expect(times(base({ now, settings: { slotIntervalMinutes: 30, leadTimeMinutes: 60, maxAdvanceDays: 90 } }))).toEqual(['15:30', '16:00']);
    expect(times(base({ now: T('2025-10-01T00:00:00Z'), settings: { slotIntervalMinutes: 30, leadTimeMinutes: 0, maxAdvanceDays: 30 } }))).toEqual([]);
  });

  it('blocks holidays for everyone and vacations for one person', () => {
    const staff = [
      { id: 'amy', rules: [{ weekday: 1, start: '09:00', end: '11:00' }] },
      { id: 'bea', rules: [{ weekday: 1, start: '09:00', end: '11:00' }] },
    ];
    const vacation = base({ staff, exceptions: [{ staffId: 'amy', kind: 'closed', start: T('2026-01-12T00:00:00-05:00'), end: T('2026-01-13T00:00:00-05:00') }] });
    expect(computeAvailability(vacation).every((s) => s.staffIds.join() === 'bea')).toBe(true);
    const holiday = base({ staff, exceptions: [{ staffId: null, kind: 'closed', start: T('2026-01-12T00:00:00-05:00'), end: T('2026-01-13T00:00:00-05:00') }] });
    expect(times(holiday)).toEqual([]);
  });

  it('lists every staff member who can take a slot', () => {
    const input = base({
      staff: [
        { id: 'amy', rules: [{ weekday: 1, start: '09:00', end: '10:00' }] },
        { id: 'bea', rules: [{ weekday: 1, start: '09:00', end: '11:00' }] },
      ],
    });
    expect(computeAvailability(input).map((s) => s.staffIds)).toEqual([['amy', 'bea'], ['bea'], ['bea']]);
  });

  it('limits staff to business operating hours, unless the business opens extra time', () => {
    const hours = [{ weekday: 1, start: '10:00', end: '11:30' }];
    expect(times(base({ locationHours: hours }))).toEqual(['15:00', '15:30']);
    const extra = base({
      locationHours: hours,
      exceptions: [{ staffId: null, kind: 'open', start: T('2026-01-12T09:00:00-05:00'), end: T('2026-01-12T10:00:00-05:00') }],
    });
    expect(times(extra)).toEqual(['14:00', '14:30', '15:00', '15:30']);
  });

  it('honours rule validity dates', () => {
    const rules = [{ weekday: 1, start: '09:00', end: '10:00', validFrom: '2026-01-13' }];
    expect(times(base({ staff: [{ id: 'amy', rules }] }))).toEqual([]);
  });

  it('keeps local opening times across daylight-saving changes', () => {
    // Mondays either side of the 2026-03-08 change: 09:00 local is 14:00Z then 13:00Z.
    const input = base({ fromDate: '2026-03-02', toDate: '2026-03-09', settings: { slotIntervalMinutes: 60, leadTimeMinutes: 0, maxAdvanceDays: 365 } });
    const iso = computeAvailability(input).map((s) => new Date(s.start).toISOString());
    expect(iso[0]).toBe('2026-03-02T14:00:00.000Z');
    expect(iso).toContain('2026-03-09T13:00:00.000Z');
  });

  it('handles the short and long days themselves', () => {
    const allDay = (wd: number) => [{ id: 'amy', rules: [{ weekday: wd, start: '00:00', end: '24:00' }] }];
    const hourly = { slotIntervalMinutes: 60, leadTimeMinutes: 0, maxAdvanceDays: 365 };
    const spring = computeAvailability(base({ fromDate: '2026-03-08', toDate: '2026-03-08', staff: allDay(0), settings: hourly }));
    expect(spring).toHaveLength(23);
    const fall = computeAvailability(base({ fromDate: '2026-11-01', toDate: '2026-11-01', staff: allDay(0), settings: hourly }));
    expect(fall).toHaveLength(25);
    expect(new Set(fall.map((s) => s.start)).size).toBe(25);
  });

  it('caps the range and returns nothing for inverted ranges', () => {
    expect(() => computeAvailability(base({ fromDate: '2026-01-01', toDate: '2026-02-15' }))).toThrow(/31 days/);
    expect(computeAvailability(base({ fromDate: '2026-01-13', toDate: '2026-01-12' }))).toEqual([]);
  });
});

describe('amountDueNowCents', () => {
  it('computes deposits in integer cents', () => {
    expect(amountDueNowCents({ priceCents: 15000, depositType: 'none', depositValue: 0 })).toBe(0);
    expect(amountDueNowCents({ priceCents: 15000, depositType: 'full', depositValue: 0 })).toBe(15000);
    expect(amountDueNowCents({ priceCents: 15000, depositType: 'fixed', depositValue: 5000 })).toBe(5000);
    expect(amountDueNowCents({ priceCents: 9999, depositType: 'percent', depositValue: 25 })).toBe(2500);
    expect(amountDueNowCents({ priceCents: 333, depositType: 'percent', depositValue: 50 })).toBe(167);
  });
  it('rejects invalid rules', () => {
    expect(() => amountDueNowCents({ priceCents: 100, depositType: 'fixed', depositValue: 101 })).toThrow();
    expect(() => amountDueNowCents({ priceCents: 100, depositType: 'percent', depositValue: 0 })).toThrow();
    expect(() => amountDueNowCents({ priceCents: -1, depositType: 'none', depositValue: 0 })).toThrow();
  });
});
