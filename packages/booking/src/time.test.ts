import { describe, expect, it } from 'vitest';
import { addDays, localDate, weekday, zonedToInstant } from './time';

const NY = 'America/New_York';
const iso = (t: number) => new Date(t).toISOString();

describe('zonedToInstant', () => {
  it('converts winter and summer wall times', () => {
    expect(iso(zonedToInstant('2026-01-15', '09:00', NY))).toBe('2026-01-15T14:00:00.000Z');
    expect(iso(zonedToInstant('2026-07-15', '09:00', NY))).toBe('2026-07-15T13:00:00.000Z');
    expect(iso(zonedToInstant('2026-07-15', '09:00', 'Pacific/Honolulu'))).toBe('2026-07-15T19:00:00.000Z');
  });
  it('moves a skipped spring-forward time past the gap', () => {
    // 2026-03-08 02:30 does not exist in New York.
    expect(iso(zonedToInstant('2026-03-08', '02:30', NY))).toBe('2026-03-08T07:30:00.000Z'); // 03:30 EDT
    expect(iso(zonedToInstant('2026-03-08', '03:00', NY))).toBe('2026-03-08T07:00:00.000Z');
  });
  it('resolves a repeated fall-back time to its first occurrence', () => {
    // 2026-11-01 01:30 happens twice in New York.
    expect(iso(zonedToInstant('2026-11-01', '01:30', NY))).toBe('2026-11-01T05:30:00.000Z');
  });
  it('treats 24:00 as the end of the day', () => {
    expect(zonedToInstant('2026-01-15', '24:00', NY)).toBe(zonedToInstant('2026-01-16', '00:00', NY));
  });
  it('rejects malformed input', () => {
    expect(() => zonedToInstant('2026-1-5', '09:00', NY)).toThrow();
    expect(() => zonedToInstant('2026-01-05', '9am', NY)).toThrow();
  });
});

describe('calendar helpers', () => {
  it('handles weekdays, month ends and local dates', () => {
    expect(weekday('2026-12-06')).toBe(0);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(localDate(Date.parse('2026-12-07T03:00:00Z'), NY)).toBe('2026-12-06');
  });
});
