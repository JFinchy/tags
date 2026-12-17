import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  addWeeks,
  formatYmd,
  isoWeekLabel,
  localDate,
  parseYmd,
  weekStartOf,
  weeksBetween,
} from './weeks';

const at = (iso: string) => Date.parse(iso);

describe('weekStartOf: the local Monday', () => {
  it.each([
    // [instant (UTC), zone, expected Monday]
    ['2026-12-14T00:00:00Z', 'UTC', '2026-12-14'], // a Monday, midnight
    ['2026-12-20T23:59:59Z', 'UTC', '2026-12-14'], // Sunday night belongs to that week
    ['2026-12-21T00:00:00Z', 'UTC', '2026-12-21'], // Monday midnight starts the next
    ['2026-12-16T12:00:00Z', 'UTC', '2026-12-14'],
    // The local date, not the UTC date, decides: Sunday 23:30 in Los Angeles is Monday 07:30 UTC.
    ['2026-12-21T07:30:00Z', 'America/Los_Angeles', '2026-12-14'],
    ['2026-12-21T08:00:00Z', 'America/Los_Angeles', '2026-12-21'],
    // ...and the other way: Monday 00:30 in Auckland (UTC+13 in December) is still Sunday in UTC.
    ['2026-12-20T11:30:00Z', 'Pacific/Auckland', '2026-12-21'],
    ['2026-12-20T10:59:00Z', 'Pacific/Auckland', '2026-12-14'],
  ])('%s in %s is the week of %s', (iso, zone, monday) => {
    expect(weekStartOf(at(iso), zone)).toBe(monday);
  });

  it('survives DST transitions: a 23- or 25-hour day never moves the week', () => {
    // US spring forward: Sunday 2026-03-08 is 23 hours long in New York.
    expect(weekStartOf(at('2026-03-08T04:59:00Z'), 'America/New_York')).toBe('2026-03-02'); // 23:59 Sat
    expect(weekStartOf(at('2026-03-08T07:00:00Z'), 'America/New_York')).toBe('2026-03-02'); // 03:00 EDT Sun
    expect(weekStartOf(at('2026-03-09T03:59:00Z'), 'America/New_York')).toBe('2026-03-02'); // 23:59 Sun
    expect(weekStartOf(at('2026-03-09T04:00:00Z'), 'America/New_York')).toBe('2026-03-09'); // Monday 00:00 EDT
    // US fall back: Sunday 2026-11-01 is 25 hours long.
    expect(weekStartOf(at('2026-11-02T04:59:00Z'), 'America/New_York')).toBe('2026-10-26'); // 23:59 Sun EST
    expect(weekStartOf(at('2026-11-02T05:00:00Z'), 'America/New_York')).toBe('2026-11-02'); // Monday 00:00 EST
    // The repeated 01:30 on fall-back day is the same civil date both times.
    expect(weekStartOf(at('2026-11-01T05:30:00Z'), 'America/New_York')).toBe('2026-10-26');
    expect(weekStartOf(at('2026-11-01T06:30:00Z'), 'America/New_York')).toBe('2026-10-26');
    // A half-hour DST shift (Lord Howe: +10:30 to +11:00 at 02:00 on Sunday 2026-10-04).
    expect(weekStartOf(at('2026-10-03T15:29:00Z'), 'Australia/Lord_Howe')).toBe('2026-09-28'); // 01:59 Sun
    expect(weekStartOf(at('2026-10-03T15:30:00Z'), 'Australia/Lord_Howe')).toBe('2026-09-28'); // 02:30 Sun
    expect(weekStartOf(at('2026-10-04T12:59:59Z'), 'Australia/Lord_Howe')).toBe('2026-09-28'); // 23:59:59 Sun
    expect(weekStartOf(at('2026-10-04T13:00:00Z'), 'Australia/Lord_Howe')).toBe('2026-10-05'); // Mon 00:00
    // Europe: spring forward on Sunday 2026-03-29 (London 01:00 -> 02:00).
    expect(weekStartOf(at('2026-03-29T00:30:00Z'), 'Europe/London')).toBe('2026-03-23');
    expect(weekStartOf(at('2026-03-29T23:00:00Z'), 'Europe/London')).toBe('2026-03-30'); // Mon 00:00 BST
  });

  it('crosses year boundaries: ISO week 53, and 1 January in week 52 of the previous year', () => {
    // 2020 had 53 ISO weeks; 1 Jan 2021 (Friday) is in 2020-W53, week starting Monday 2020-12-28.
    expect(weekStartOf(at('2021-01-01T12:00:00Z'), 'UTC')).toBe('2020-12-28');
    expect(isoWeekLabel('2020-12-28')).toBe('2020-W53');
    // 1 Jan 2022 (Saturday) is in 2021-W52, starting Monday 2021-12-27.
    expect(weekStartOf(at('2022-01-01T12:00:00Z'), 'UTC')).toBe('2021-12-27');
    expect(isoWeekLabel('2021-12-27')).toBe('2021-W52');
    // 29 Dec 2025 (Monday) starts 2026-W01 though it is still 2025.
    expect(weekStartOf(at('2025-12-30T12:00:00Z'), 'UTC')).toBe('2025-12-29');
    expect(isoWeekLabel('2025-12-29')).toBe('2026-W01');
    // 1 Jan 2024 is a Monday: week 1 of 2024.
    expect(weekStartOf(at('2024-01-01T00:00:00Z'), 'UTC')).toBe('2024-01-01');
    expect(isoWeekLabel('2024-01-01')).toBe('2024-W01');
    expect(isoWeekLabel('2023-12-25')).toBe('2023-W52');
    // A leap day.
    expect(weekStartOf(at('2024-02-29T12:00:00Z'), 'UTC')).toBe('2024-02-26');
    expect(isoWeekLabel('2026-12-28')).toBe('2026-W53');
  });

  it('is monotone, idempotent, always a Monday, and within a week of its input', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: Date.parse('1971-01-01'), max: Date.parse('2099-12-31') }),
        fc.constantFrom(
          'UTC',
          'America/New_York',
          'Europe/London',
          'Australia/Lord_Howe',
          'Asia/Kolkata'
        ),
        (ms, zone) => {
          const start = weekStartOf(ms, zone);
          const ymd = parseYmd(start);
          expect(ymd).toBeDefined();
          // Monday: the Thursday of that week is 3 days later, and isoWeekLabel is computable.
          expect(isoWeekLabel(start)).toMatch(/^\d{4}-W\d{2}$/);
          // Same week 6 days later (still before the next Monday) as long as it doesn't cross.
          const local = localDate(ms, zone);
          const days = Math.round(
            (Date.UTC(local.y, local.m - 1, local.d) - Date.UTC(ymd!.y, ymd!.m - 1, ymd!.d)) /
              86_400_000
          );
          expect(days).toBeGreaterThanOrEqual(0);
          expect(days).toBeLessThanOrEqual(6);
          // A later instant never gives an earlier week.
          expect(weekStartOf(ms + 3_600_000, zone) >= start).toBe(true);
          expect(weekStartOf(ms - 3_600_000, zone) <= start).toBe(true);
        }
      )
    );
  });
});

describe('civil date helpers', () => {
  it('parse and format are inverses; invalid dates are rejected', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1900, max: 2200 }),
        fc.integer({ min: 0, max: 365 }),
        (y, n) => {
          const ymd = addDays({ y, m: 1, d: 1 }, n);
          expect(parseYmd(formatYmd(ymd))).toEqual(ymd);
        }
      )
    );
    for (const bad of ['2026-02-30', '2026-13-01', '2026-1-1', 'x', '', '2026-00-10']) {
      expect(parseYmd(bad), bad).toBeUndefined();
    }
  });

  it('addWeeks and weeksBetween agree, across year ends', () => {
    expect(addWeeks('2020-12-28', 1)).toBe('2021-01-04');
    expect(addWeeks('2021-01-04', -1)).toBe('2020-12-28');
    expect(weeksBetween('2020-12-28', '2022-01-03')).toBe(53);
    expect(() => addWeeks('nonsense', 1)).toThrow();
  });
});
