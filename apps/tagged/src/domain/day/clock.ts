/**
 * What "today" is, by the clock on the wall where the person is now. The day turns at four in the
 * morning, not at midnight: work that goes on past midnight still belongs to the evening before.
 * Computed from local dates, never by adding 24 hours, so it holds on the days the clock changes.
 */
export const DAY_TURNS_AT = 4;

export function startOfDay(now: number): number {
  const d = new Date(now);
  if (d.getHours() < DAY_TURNS_AT) d.setDate(d.getDate() - 1);
  d.setHours(DAY_TURNS_AT, 0, 0, 0);
  return d.getTime();
}

const two = (n: number) => String(n).padStart(2, '0');

/** The date of the day `now` belongs to, as `2026-12-24`. */
export function dayName(now: number): string {
  const d = new Date(startOfDay(now));
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** How many days ago the day of `at` was: 1 is yesterday. */
export function daysSince(at: number, now: number): number {
  const noon = (t: number) => new Date(startOfDay(t)).setHours(12, 0, 0, 0);
  return Math.round((noon(now) - noon(at)) / 86_400_000);
}
