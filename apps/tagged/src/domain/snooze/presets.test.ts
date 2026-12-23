import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { snoozePresets, validWakeAt } from './presets';

/** Local wall-clock helper: the tests run in several time zones, so they build dates locally. */
const local = (y: number, mo: number, d: number, h = 0, mi = 0) =>
  new Date(y, mo - 1, d, h, mi).getTime();
const pick = (now: number) =>
  Object.fromEntries(snoozePresets(now, 'en-US').map((p) => [p.id, p.at]));
const parts = (ms: number | undefined) => {
  const d = new Date(ms as number);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()];
};

describe('snoozePresets (table)', () => {
  // 2026-12-14 is a Monday.
  const cases: Array<{
    name: string;
    now: number;
    later: number[] | 'plus3h';
    evening: number[] | undefined;
    tomorrow: number[];
    weekend: number[];
    nextWeek: number[];
  }> = [
    {
      name: 'Monday morning',
      now: local(2026, 12, 14, 8, 30),
      later: 'plus3h',
      evening: [2026, 12, 14, 18, 0],
      tomorrow: [2026, 12, 15, 9, 0],
      weekend: [2026, 12, 19, 9, 0],
      nextWeek: [2026, 12, 21, 9, 0],
    },
    {
      name: 'Wednesday 16:59 (evening still offered)',
      now: local(2026, 12, 16, 16, 59),
      later: 'plus3h',
      evening: [2026, 12, 16, 18, 0],
      tomorrow: [2026, 12, 17, 9, 0],
      weekend: [2026, 12, 19, 9, 0],
      nextWeek: [2026, 12, 21, 9, 0],
    },
    {
      name: 'Wednesday 17:00 (evening hidden)',
      now: local(2026, 12, 16, 17, 0),
      later: 'plus3h',
      evening: undefined,
      tomorrow: [2026, 12, 17, 9, 0],
      weekend: [2026, 12, 19, 9, 0],
      nextWeek: [2026, 12, 21, 9, 0],
    },
    {
      name: 'Wednesday 20:59',
      now: local(2026, 12, 16, 20, 59),
      later: 'plus3h',
      evening: undefined,
      tomorrow: [2026, 12, 17, 9, 0],
      weekend: [2026, 12, 19, 9, 0],
      nextWeek: [2026, 12, 21, 9, 0],
    },
    {
      name: 'Wednesday 21:00 (later today becomes tomorrow 9)',
      now: local(2026, 12, 16, 21, 0),
      later: [2026, 12, 17, 9, 0],
      evening: undefined,
      tomorrow: [2026, 12, 17, 9, 0],
      weekend: [2026, 12, 19, 9, 0],
      nextWeek: [2026, 12, 21, 9, 0],
    },
    {
      name: 'Friday 23:30',
      now: local(2026, 12, 18, 23, 30),
      later: [2026, 12, 19, 9, 0],
      evening: undefined,
      tomorrow: [2026, 12, 19, 9, 0],
      weekend: [2026, 12, 19, 9, 0],
      nextWeek: [2026, 12, 21, 9, 0],
    },
    {
      name: 'Saturday morning (weekend means NEXT Saturday)',
      now: local(2026, 12, 19, 8, 0),
      later: 'plus3h',
      evening: [2026, 12, 19, 18, 0],
      tomorrow: [2026, 12, 20, 9, 0],
      weekend: [2026, 12, 26, 9, 0],
      nextWeek: [2026, 12, 21, 9, 0],
    },
    {
      name: 'Sunday afternoon (weekend means NEXT Saturday)',
      now: local(2026, 12, 20, 15, 0),
      later: 'plus3h',
      evening: [2026, 12, 20, 18, 0],
      tomorrow: [2026, 12, 21, 9, 0],
      weekend: [2026, 12, 26, 9, 0],
      nextWeek: [2026, 12, 21, 9, 0],
    },
    {
      name: 'Sunday 22:00',
      now: local(2026, 12, 20, 22, 0),
      later: [2026, 12, 21, 9, 0],
      evening: undefined,
      tomorrow: [2026, 12, 21, 9, 0],
      weekend: [2026, 12, 26, 9, 0],
      nextWeek: [2026, 12, 21, 9, 0],
    },
    {
      name: 'Monday 00:30 (next week is the following Monday)',
      now: local(2026, 12, 21, 0, 30),
      later: 'plus3h',
      evening: [2026, 12, 21, 18, 0],
      tomorrow: [2026, 12, 22, 9, 0],
      weekend: [2026, 12, 26, 9, 0],
      nextWeek: [2026, 12, 28, 9, 0],
    },
    {
      name: 'New Year: Thursday 31 Dec 21:30',
      now: local(2026, 12, 31, 21, 30),
      later: [2027, 1, 1, 9, 0],
      evening: undefined,
      tomorrow: [2027, 1, 1, 9, 0],
      weekend: [2027, 1, 2, 9, 0],
      nextWeek: [2027, 1, 4, 9, 0],
    },
  ];
  for (const c of cases) {
    it(c.name, () => {
      const p = pick(c.now);
      if (c.later === 'plus3h') expect(p['later-today']).toBe(c.now + 3 * 3_600_000);
      else expect(parts(p['later-today'])).toEqual(c.later);
      if (c.evening) expect(parts(p['this-evening'])).toEqual(c.evening);
      else expect('this-evening' in p).toBe(false);
      expect(parts(p.tomorrow)).toEqual(c.tomorrow);
      expect(parts(p['this-weekend'])).toEqual(c.weekend);
      expect(parts(p['next-week'])).toEqual(c.nextWeek);
    });
  }

  it('ends with Custom, which has no time, and every other preset is in the future', () => {
    const now = local(2026, 12, 16, 10, 0);
    const list = snoozePresets(now, 'en-US');
    expect(list.at(-1)).toEqual({ id: 'custom', label: 'Custom…' });
    for (const pr of list.slice(0, -1)) expect(pr.at).toBeGreaterThan(now);
    expect(list.map((p) => p.id)).toEqual([
      'later-today',
      'this-evening',
      'tomorrow',
      'this-weekend',
      'next-week',
      'custom',
    ]);
  });

  it('labels the detail in the given locale', () => {
    const now = local(2026, 12, 16, 10, 0);
    const en = snoozePresets(now, 'en-US').find((p) => p.id === 'tomorrow');
    const de = snoozePresets(now, 'de-DE').find((p) => p.id === 'tomorrow');
    expect(en?.detail).toMatch(/Thu/);
    expect(de?.detail).toMatch(/Do/);
  });
});

describe('snoozePresets across daylight-saving changes (wall-clock 9:00 stays 9:00)', () => {
  const prevTz = process.env.TZ;
  afterAll(() => {
    if (prevTz === undefined) delete process.env.TZ;
    else process.env.TZ = prevTz;
  });
  const zones: Array<[string, string, number[], number[]]> = [
    // zone, label, [y, m, d, h] now, expected tomorrow 9:00
    [
      'America/New_York',
      'US spring forward (Sat 13 Mar 2027 -> Sun 14 Mar)',
      [2027, 3, 13, 22],
      [2027, 3, 14, 9, 0],
    ],
    [
      'America/New_York',
      'US fall back (Sat 6 Nov 2027 -> Sun 7 Nov)',
      [2027, 11, 6, 22],
      [2027, 11, 7, 9, 0],
    ],
    [
      'Europe/London',
      'UK spring forward (Sat 27 Mar 2027 -> Sun 28)',
      [2027, 3, 27, 22],
      [2027, 3, 28, 9, 0],
    ],
    [
      'Australia/Sydney',
      'Sydney fall back (Sat 3 Apr 2027 -> Sun 4)',
      [2027, 4, 3, 22],
      [2027, 4, 4, 9, 0],
    ],
  ];
  for (const [zone, label, now, expected] of zones) {
    it(`${zone}: ${label}`, () => {
      process.env.TZ = zone;
      const n = new Date(now[0] as number, (now[1] as number) - 1, now[2], now[3]).getTime();
      const p = pick(n);
      expect(parts(p.tomorrow)).toEqual(expected);
      expect(parts(p['later-today'])).toEqual(expected); // 22:00 is after 21:00
      // The gap between "now" and 9:00 is NOT a fixed 11 hours across the change.
      expect(new Date(p.tomorrow as number).getHours()).toBe(9);
    });
  }

  it('Later today is a duration (+3h), not a wall-clock time, across the spring-forward gap', () => {
    process.env.TZ = 'America/New_York';
    const n = new Date(2027, 2, 14, 0, 30).getTime(); // 00:30 on the day clocks jump 02:00 -> 03:00
    expect(pick(n)['later-today']).toBe(n + 3 * 3_600_000);
  });

  it('next week from the Friday before a change lands on Monday 9:00 local', () => {
    process.env.TZ = 'America/New_York';
    const n = new Date(2027, 2, 12, 12, 0).getTime();
    expect(parts(pick(n)['next-week'])).toEqual([2027, 3, 15, 9, 0]);
  });
});

describe('validWakeAt', () => {
  const now = 1_000_000_000_000;
  it('accepts a finite time up to about a year ahead, including the past', () => {
    expect(validWakeAt(now + 1000, now)).toBe(true);
    expect(validWakeAt(now - 5000, now)).toBe(true);
    expect(validWakeAt(now + 365 * 86_400_000, now)).toBe(true);
  });
  it.each([
    Number.NaN,
    Number.POSITIVE_INFINITY,
    -1,
    '5',
    null,
    undefined,
    {},
    now + 400 * 86_400_000,
  ])('rejects %s', (v) => expect(validWakeAt(v, now)).toBe(false));
});
void beforeAll;
