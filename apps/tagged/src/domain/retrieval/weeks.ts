/**
 * ISO weeks in LOCAL time, as pure functions (reset proposal §3.6, M2 retrieval counter).
 *
 * A "week" is identified by its Monday as a local civil date, `YYYY-MM-DD`: unambiguous, sorts as
 * text, and never depends on how long a day was. All arithmetic is on civil dates (via UTC
 * midnights, which have no DST), so a 23- or 25-hour day cannot move a retrieval into the wrong
 * week. Only the step from an instant to its local civil date uses the time zone, through `Intl`
 * with an explicit zone (so tests pin zones without touching the host's, and production passes
 * none = the system zone).
 */

export type WeekStart = string;

export interface Ymd {
  y: number;
  m: number;
  d: number;
}

const DAY = 86_400_000;

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatterFor(timeZone: string | undefined): Intl.DateTimeFormat {
  const key = timeZone ?? '';
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      ...(timeZone ? { timeZone } : {}),
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    formatters.set(key, f);
  }
  return f;
}

/** The civil date on the wall clock of `timeZone` at the instant `ms`. */
export function localDate(ms: number, timeZone?: string): Ymd {
  const parts = formatterFor(timeZone).formatToParts(new Date(ms));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { y: get('year'), m: get('month'), d: get('day') };
}

const utcMidnight = ({ y, m, d }: Ymd) => Date.UTC(y, m - 1, d);

export function formatYmd({ y, m, d }: Ymd): string {
  const pad = (n: number, w: number) => String(n).padStart(w, '0');
  return `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}`;
}

export function parseYmd(text: string): Ymd | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return undefined;
  const ymd = { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
  const back = new Date(utcMidnight(ymd));
  const ok =
    back.getUTCFullYear() === ymd.y &&
    back.getUTCMonth() + 1 === ymd.m &&
    back.getUTCDate() === ymd.d;
  return ok ? ymd : undefined;
}

export function addDays(ymd: Ymd, days: number): Ymd {
  const t = new Date(utcMidnight(ymd) + days * DAY);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

/** 1 = Monday ... 7 = Sunday. */
const isoWeekday = (ymd: Ymd): number => ((new Date(utcMidnight(ymd)).getUTCDay() + 6) % 7) + 1;

/** The local Monday of the week containing the instant `ms`. */
export function weekStartOf(ms: number, timeZone?: string): WeekStart {
  const date = localDate(ms, timeZone);
  return formatYmd(addDays(date, -(isoWeekday(date) - 1)));
}

/** `weekStart` moved by whole weeks (negative = earlier). */
export function addWeeks(weekStart: WeekStart, weeks: number): WeekStart {
  const ymd = parseYmd(weekStart);
  if (!ymd) throw new Error(`not a week start: ${weekStart}`);
  return formatYmd(addDays(ymd, weeks * 7));
}

/** Whole weeks from `a` to `b` (positive when `b` is later). Both must be Mondays. */
export function weeksBetween(a: WeekStart, b: WeekStart): number {
  const ya = parseYmd(a);
  const yb = parseYmd(b);
  if (!ya || !yb) throw new Error(`not a week start: ${a} / ${b}`);
  return Math.round((utcMidnight(yb) - utcMidnight(ya)) / (7 * DAY));
}

/**
 * The ISO 8601 label `YYYY-Www` of the week starting `weekStart`: the year is the one that owns
 * the week's Thursday, so 29 Dec 2025 (a Monday) is `2026-W01` and 1 Jan 2021 (a Friday) belongs
 * to `2020-W53`.
 */
export function isoWeekLabel(weekStart: WeekStart): string {
  const monday = parseYmd(weekStart);
  if (!monday) throw new Error(`not a week start: ${weekStart}`);
  const thursday = addDays(monday, 3);
  const jan1 = { y: thursday.y, m: 1, d: 1 };
  const dayOfYear = Math.round((utcMidnight(thursday) - utcMidnight(jan1)) / DAY) + 1;
  const week = Math.floor((dayOfYear - 1) / 7) + 1;
  return `${thursday.y}-W${String(week).padStart(2, '0')}`;
}

/** The IANA zone the browser runs in (undefined if it cannot say: `Intl` then uses the system zone). */
export function systemTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}
