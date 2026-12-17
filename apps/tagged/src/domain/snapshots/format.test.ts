import { describe, expect, it } from 'vitest';
import { formatBytes, formatSnapshotTime } from './format';

const at = (y: number, m: number, d: number, hh = 12, mm = 0) =>
  new Date(y, m - 1, d, hh, mm).getTime();

describe('formatSnapshotTime', () => {
  const now = at(2026, 12, 17, 16, 0);
  it.each([
    [at(2026, 12, 17, 14, 30), 'Today 14:30'],
    [at(2026, 12, 17, 0, 5), 'Today 00:05'],
    [at(2026, 12, 16, 23, 59), 'Yesterday 23:59'],
    [at(2026, 12, 16, 9, 5), 'Yesterday 09:05'],
    [at(2026, 12, 15, 18, 20), '15 Dec 18:20'],
    [at(2026, 1, 3, 8, 0), '3 Jan 08:00'],
    [at(2025, 12, 31, 8, 0), '31 Dec 2025 08:00'],
  ])('%#', (ts, text) => {
    expect(formatSnapshotTime(ts, now)).toBe(text);
  });

  it('"yesterday" across the month and year boundary', () => {
    expect(formatSnapshotTime(at(2026, 12, 31, 10), at(2027, 1, 1, 9))).toBe('Yesterday 10:00');
    expect(formatSnapshotTime(at(2026, 2, 28, 10), at(2026, 3, 1, 9))).toBe('Yesterday 10:00');
  });

  it('a snapshot dated after "now" (the clock moved back) still reads as a date', () => {
    expect(formatSnapshotTime(at(2026, 12, 19, 10), now)).toBe('19 Dec 10:00');
  });
});

describe('formatBytes', () => {
  it.each([
    [0, '0 B'],
    [1023, '1023 B'],
    [1024, '1 KB'],
    [350_000, '342 KB'],
    [5 * 1024 * 1024, '5.0 MB'],
  ])('%i', (n, text) => {
    expect(formatBytes(n)).toBe(text);
  });
});
