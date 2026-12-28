import { afterEach, describe, expect, it } from 'vitest';
import { dayName, daysSince, startOfDay } from './clock';

const zone = process.env.TZ;
afterEach(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});
const inZone = (tz: string) => {
  process.env.TZ = tz;
};

describe('when a day begins', () => {
  it('at four: after midnight it is still the evening before', () => {
    inZone('Europe/Amsterdam');
    const late = new Date(2026, 11, 25, 1, 30).getTime();
    expect(startOfDay(late)).toBe(new Date(2026, 11, 24, 4).getTime());
    expect(dayName(late)).toBe('2026-12-24');
    expect(dayName(new Date(2026, 11, 25, 4).getTime())).toBe('2026-12-25');
    // Over the end of a month and a year.
    expect(dayName(new Date(2027, 0, 1, 3, 59).getTime())).toBe('2026-12-31');
  });

  it('holds on the days the clock changes, which are 23 and 25 hours long', () => {
    inZone('America/New_York');
    for (const [month, day] of [
      [2, 8],
      [10, 1],
    ] as const) {
      const before = new Date(2026, month, day - 1, 18).getTime();
      const after = new Date(2026, month, day, 9).getTime();
      expect(startOfDay(after)).toBe(new Date(2026, month, day, 4).getTime());
      expect(daysSince(before, after)).toBe(1);
      expect(daysSince(after, after + 3_600_000)).toBe(0);
    }
  });

  it('follows the person into another time zone', () => {
    inZone('America/New_York');
    const six = new Date(2026, 11, 24, 18).getTime();
    // Landed in Los Angeles three hours later: still the same day there.
    inZone('America/Los_Angeles');
    expect(daysSince(six, six + 3 * 3_600_000)).toBe(0);
    // Woke up in Tokyo.
    inZone('Asia/Tokyo');
    expect(daysSince(six, six + 24 * 3_600_000)).toBe(1);
  });
});
