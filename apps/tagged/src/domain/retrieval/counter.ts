import type { TaggedDb } from '../db';
import {
  addWeeks,
  isoWeekLabel,
  parseYmd,
  systemTimeZone,
  type WeekStart,
  weekStartOf,
  weeksBetween,
} from './weeks';

/**
 * The local retrieval counter (reset proposal §3.6 metric, §7.9 Search row).
 *
 * **A retrieval is reopening a page that is NOT currently open, from search** (the palette, the
 * omnibox or the Find view): an archived page, and (from M2-2b) an adopted bookmark. Jumping to
 * an already-open tab is not one, and neither is Shelf's Undo (it puts back what the sweep took).
 * Every retrieval path calls `recordRetrieval`; there is no other writer.
 *
 * What is stored: ONE `meta` row, `retrievals.weekly`: counts per local ISO week (keyed by that
 * week's Monday, `YYYY-MM-DD`; see weeks.ts), up to 24 weeks (12 are reported), plus a short `recent` map of
 * page key to the time it was last counted (for de-duplication). Nothing leaves the device: the
 * extension holds no host permissions and this module never touches the network. The counter
 * never stores URLs or titles, only page keys, expired after ten minutes on every write and read.
 *
 * Decisions:
 *  - De-duplication: the same page counted within 10 minutes of its last counted retrieval is not
 *    counted again (fixed window from the counted one, not sliding, so clicking repeatedly does
 *    not suppress it forever). Different pages are always counted.
 *  - `PageMeta.retrievals` (the ranking bonus) moves with the counter: one counted retrieval, one
 *    increment. A de-duplicated one changes neither.
 *  - Off (`search.retrievalCounter` false) records NOTHING, in both places. Existing counts stay;
 *    `clearRetrievals` is the separate way to remove them.
 *  - A clock that moved: the retrieval counts in the week of the clock's "now" and the 10-minute
 *    window uses the absolute distance. Reads show only the last 12 weeks up to one week ahead of
 *    NOW, so a retrieval stored under a wrong forward clock (say 2030) hides nothing once the
 *    clock is right. Storage is bounded by evicting the weeks farthest from now (24 at most), never
 *    by age alone, so neither direction of jump deletes the real history.
 *  - The current streak counts consecutive weeks with at least 3 retrievals (§3.6 gate). The
 *    running week extends it once it has 3, but never breaks it while it has fewer.
 */

export const RETRIEVAL_META_KEY = 'retrievals.weekly';
export const DEDUPE_WINDOW_MS = 10 * 60_000;
export const KEEP_WEEKS = 12;
export const STREAK_MIN_PER_WEEK = 3;
const MAX_RECENT = 200;
/** Storage bound; reads only ever use the `KEEP_WEEKS` window, the rest is slack for clock jumps. */
export const MAX_STORED_WEEKS = 2 * KEEP_WEEKS;

interface StoredCounter {
  v: 1;
  weeks: Record<WeekStart, number>;
  recent: Record<string, number>;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Reads whatever is stored into a valid counter; a malformed field is dropped, not fatal. */
export function sanitiseCounter(raw: unknown): StoredCounter {
  const out: StoredCounter = { v: 1, weeks: {}, recent: {} };
  if (!isRecord(raw)) return out;
  if (isRecord(raw.weeks)) {
    for (const [week, n] of Object.entries(raw.weeks)) {
      if (parseYmd(week) && typeof n === 'number' && Number.isSafeInteger(n) && n > 0) {
        out.weeks[week] = n;
      }
    }
  }
  if (isRecord(raw.recent)) {
    for (const [key, at] of Object.entries(raw.recent)) {
      if (typeof at === 'number' && Number.isFinite(at)) out.recent[key] = at;
    }
  }
  return out;
}

/** True for a week the counter reports: the last `KEEP_WEEKS` up to one week ahead of `now`. */
export function inWindow(week: WeekStart, nowWeek: WeekStart): boolean {
  return week >= addWeeks(nowWeek, -(KEEP_WEEKS - 1)) && week <= addWeeks(nowWeek, 1);
}

/** The window's weeks only: stored weeks far in the future (a clock glitch) or the past are hidden. */
export function windowWeeks(
  weeks: Record<WeekStart, number>,
  nowWeek: WeekStart
): Record<WeekStart, number> {
  return Object.fromEntries(Object.entries(weeks).filter(([week]) => inWindow(week, nowWeek)));
}

/**
 * Bounds storage to `MAX_STORED_WEEKS`, evicting the weeks FARTHEST from `nowWeek` first (a future
 * week loses a tie). Distance, not age, so one retrieval written under a wrong forward clock
 * cannot push the real history out: it is the farthest once the clock is right again.
 */
export function pruneWeeks(
  weeks: Record<WeekStart, number>,
  nowWeek: WeekStart
): Record<WeekStart, number> {
  const entries = Object.entries(weeks);
  if (entries.length <= MAX_STORED_WEEKS) return weeks;
  const dist = (w: WeekStart) => Math.abs(weeksBetween(nowWeek, w));
  entries.sort(([a], [b]) => dist(a) - dist(b) || (a < b ? -1 : 1));
  return Object.fromEntries(entries.slice(0, MAX_STORED_WEEKS));
}

export interface RecordOptions {
  /** `search.retrievalCounter`. Off records nothing. Default true. */
  enabled?: boolean;
  /** The page is on a private site (§7.16 rule 5): never counted. */
  private?: boolean;
  /** IANA zone for the week boundary; default the system zone. Tests pass one. */
  timeZone?: string;
}

export interface RecordResult {
  /** True when this retrieval was counted (not off, not a duplicate within 10 minutes). */
  counted: boolean;
}

/**
 * Records one retrieval of the page `key` (its normalised URL key) at `now`. The single entry point
 * for every retrieval path. Never throws for a missing page: the counter is independent of
 * whether a `PageMeta` row exists (a bookmark-only page has none yet).
 */
export async function recordRetrieval(
  db: TaggedDb,
  key: string,
  now: number,
  options: RecordOptions = {}
): Promise<RecordResult> {
  if (options.enabled === false || options.private === true) return { counted: false };
  const timeZone = options.timeZone ?? systemTimeZone();
  return db.transaction('rw', db.meta, db.pages, async () => {
    const stored = sanitiseCounter((await db.meta.get(RETRIEVAL_META_KEY))?.value);
    const last = stored.recent[key];
    if (last !== undefined && Math.abs(now - last) < DEDUPE_WINDOW_MS) return { counted: false };

    const week = weekStartOf(now, timeZone);
    const weeks = pruneWeeks({ ...stored.weeks, [week]: (stored.weeks[week] ?? 0) + 1 }, week);
    // Entries outside the window (in either direction, for a clock that moved) are expired.
    const live = Object.entries({ ...stored.recent, [key]: now })
      .filter(([, at]) => Math.abs(now - at) < DEDUPE_WINDOW_MS)
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_RECENT);
    await db.meta.put({
      key: RETRIEVAL_META_KEY,
      value: { v: 1, weeks, recent: Object.fromEntries(live) } satisfies StoredCounter,
    });
    const page = await db.pages.get(key);
    if (page) await db.pages.update(key, { retrievals: page.retrievals + 1 });
    return { counted: true };
  });
}

/**
 * Drops de-duplication keys older than the window (the stored page keys are URLs, so they should
 * not linger), rewriting the row only when something expired. Returns the counter as stored.
 */
async function expireRecent(db: TaggedDb, now: number): Promise<StoredCounter> {
  return db.transaction('rw', db.meta, async () => {
    const row = await db.meta.get(RETRIEVAL_META_KEY);
    const stored = sanitiseCounter(row?.value);
    const live = Object.entries(stored.recent).filter(
      ([, at]) => Math.abs(now - at) < DEDUPE_WINDOW_MS
    );
    if (row && live.length !== Object.keys(stored.recent).length) {
      stored.recent = Object.fromEntries(live);
      await db.meta.put({ key: RETRIEVAL_META_KEY, value: stored });
    }
    return stored;
  });
}

export interface WeekCount {
  weekStart: WeekStart;
  /** ISO label, e.g. `2026-W51`. */
  label: string;
  count: number;
}

export interface RetrievalStats {
  /** The running week. */
  thisWeek: number;
  /** The last four weeks including the running one, oldest first (zero weeks included). */
  recent: WeekCount[];
  /** Consecutive weeks with at least 3 retrievals (see the module notes). */
  streak: number;
}

/** The streak over `weeks`, as of the running week. Pure. */
export function streakOf(weeks: Record<WeekStart, number>, currentWeek: WeekStart): number {
  let streak = 0;
  let week = currentWeek;
  // The running week extends the streak once it has enough, but does not break it before that.
  if ((weeks[week] ?? 0) >= STREAK_MIN_PER_WEEK) streak += 1;
  for (week = addWeeks(currentWeek, -1); (weeks[week] ?? 0) >= STREAK_MIN_PER_WEEK; ) {
    streak += 1;
    week = addWeeks(week, -1);
  }
  return streak;
}

export async function readRetrievalStats(
  db: TaggedDb,
  now: number,
  timeZone: string | undefined = systemTimeZone()
): Promise<RetrievalStats> {
  const current = weekStartOf(now, timeZone);
  const stored = await expireRecent(db, now);
  const weeks = windowWeeks(stored.weeks, current);
  const recent = [-3, -2, -1, 0].map((offset): WeekCount => {
    const weekStart = addWeeks(current, offset);
    return { weekStart, label: isoWeekLabel(weekStart), count: weeks[weekStart] ?? 0 };
  });
  return { thisWeek: weeks[current] ?? 0, recent, streak: streakOf(weeks, current) };
}

/** Removes every weekly count and the de-duplication memory. Leaves `PageMeta.retrievals` alone. */
export async function clearRetrievals(db: TaggedDb): Promise<void> {
  await db.meta.delete(RETRIEVAL_META_KEY);
}

/** The de-duplication keys are page URLs: private ones go. The weekly counts have none. */
export function purgePrivateRecent(db: TaggedDb, isPrivate: (url: string) => boolean) {
  return db.transaction('rw', db.meta, async () => {
    const row = await db.meta.get(RETRIEVAL_META_KEY);
    if (!row) return;
    const stored = sanitiseCounter(row.value);
    const kept = Object.entries(stored.recent).filter(([key]) => !isPrivate(key));
    if (kept.length === Object.keys(stored.recent).length) return;
    stored.recent = Object.fromEntries(kept);
    await db.meta.put({ key: RETRIEVAL_META_KEY, value: stored });
  });
}
