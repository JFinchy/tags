import type { ChromeApi, Tab } from '../../platform/chrome-api';
import { createLockManager } from '../../platform/locks';
import { normalisedKey } from '../url-key';

/**
 * "First seen" times for open tabs (§7.16 rule 3). Chrome's `lastAccessed` is unreliable for
 * discarded or restored tabs, and a tab Tagged has never observed must not be shelved on first
 * sight, so every tab gets a `firstSeen` the first time a sweep notices it. The idle baseline is
 * the latest of that, `lastAccessed` and the MRU tracker's activation time.
 *
 *  - Kept in `storage.session` by tab id (survives worker restarts, dies with the browser session).
 *  - Copied to `storage.local` BY URL on every sweep, with the session id it belongs to.
 *  - The local copy does two jobs: it tells the next sweep whether a browser start happened
 *    (its session id differs from the current one), and it lets a restarted browser rebuild
 *    first-seen times best-effort by matching restored tabs on their URL.
 */

export const FIRST_SEEN_SESSION_KEY = 'tagged.shelf.firstSeen';
export const SEEN_LOCAL_KEY = 'tagged.shelf.seen';
const MAX_SAVED = 3000;

interface SavedSeen {
  v: 1;
  /** The browser session the sweep that wrote this ran in. */
  sessionId: string;
  /** Normalised URL to first-seen ms. */
  entries: Record<string, number>;
}

/**
 * The save and the private purge rewrite the same stored map, so they take turns: a save that
 * judged a page before its site turned private finishes first, and the purge then removes it.
 */
const ledger = createLockManager();
const LEDGER_LOCK = 'tagged-shelf-seen';

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

function keyOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return normalisedKey(url);
  } catch {
    return undefined;
  }
}

export interface ActivitySnapshot {
  /** True when this is the first sweep of a browser session (a browser start, or the first ever). */
  browserStart: boolean;
  /** First-seen time for every tab passed in. */
  firstSeen: Map<number, number>;
  /** Which tabs this snapshot saw for the first time (their first-seen is `now`). */
  newTabIds: Set<number>;
}

/** Reads the stored state and assigns a first-seen time to each tab. Rejects if storage fails. */
export async function loadActivity(
  api: ChromeApi,
  sessionId: string,
  tabs: readonly Tab[],
  now: number
): Promise<ActivitySnapshot> {
  const [sessionStore, localStore] = await Promise.all([
    api.storage.session.get(FIRST_SEEN_SESSION_KEY),
    api.storage.local.get(SEEN_LOCAL_KEY),
  ]);
  const saved = localStore[SEEN_LOCAL_KEY];
  const browserStart = !(isRecord(saved) && saved.sessionId === sessionId);
  const savedEntries =
    browserStart && isRecord(saved) && isRecord(saved.entries) ? saved.entries : {};
  const live = sessionStore[FIRST_SEEN_SESSION_KEY];
  const liveEntries = !browserStart && isRecord(live) ? live : {};

  const firstSeen = new Map<number, number>();
  const newTabIds = new Set<number>();
  for (const tab of tabs) {
    const known = liveEntries[String(tab.id)];
    if (isTime(known)) {
      firstSeen.set(tab.id, known);
      continue;
    }
    const key = keyOf(tab.url);
    const restored = key === undefined ? undefined : savedEntries[key];
    // A time in the future is nonsense (a clock that moved): the tab counts as first seen now.
    if (isTime(restored) && restored <= now) firstSeen.set(tab.id, restored);
    else firstSeen.set(tab.id, now);
    newTabIds.add(tab.id);
  }
  return { browserStart, firstSeen, newTabIds };
}

/** Writes the session map (by tab id) and the local copy (by URL). Callers treat failure as non-fatal. */
export function saveActivity(
  api: ChromeApi,
  sessionId: string,
  tabs: readonly Tab[],
  firstSeen: ReadonlyMap<number, number>,
  /** Private pages are never written to storage.local (§7.16 rule 5). Required on purpose. */
  isPrivate: (url: string) => boolean
): Promise<void> {
  return ledger.request(LEDGER_LOCK, () =>
    writeActivity(api, sessionId, tabs, firstSeen, isPrivate)
  );
}

async function writeActivity(
  api: ChromeApi,
  sessionId: string,
  tabs: readonly Tab[],
  firstSeen: ReadonlyMap<number, number>,
  isPrivate: (url: string) => boolean
): Promise<void> {
  const byId: Record<string, number> = {};
  const byUrl: Record<string, number> = {};
  for (const tab of tabs) {
    const t = firstSeen.get(tab.id);
    if (t === undefined || tab.incognito === true) continue;
    byId[String(tab.id)] = t;
    const key = tab.url !== undefined && isPrivate(tab.url) ? undefined : keyOf(tab.url);
    // Two tabs on one URL: keep the later time, so a restored duplicate is never shelved early.
    if (key !== undefined && (byUrl[key] === undefined || t > byUrl[key])) byUrl[key] = t;
  }
  const entries = Object.fromEntries(
    Object.entries(byUrl)
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_SAVED)
  );
  await api.storage.session.set({ [FIRST_SEEN_SESSION_KEY]: byId });
  await api.storage.local.set({
    [SEEN_LOCAL_KEY]: { v: 1, sessionId, entries } satisfies SavedSeen,
  });
}

/**
 * Removes the saved URLs of pages that are private now (a site just became private). Their
 * in-session first-seen times are by tab id and stay. Never throws.
 */
export function purgePrivateActivity(
  api: ChromeApi,
  isPrivate: (url: string) => boolean
): Promise<void> {
  return ledger.request(LEDGER_LOCK, () => dropPrivate(api, isPrivate));
}

async function dropPrivate(api: ChromeApi, isPrivate: (url: string) => boolean): Promise<void> {
  try {
    const saved = (await api.storage.local.get(SEEN_LOCAL_KEY))[SEEN_LOCAL_KEY];
    if (!isRecord(saved) || !isRecord(saved.entries)) return;
    const kept = Object.entries(saved.entries).filter(([key]) => !isPrivate(key));
    if (kept.length === Object.keys(saved.entries).length) return;
    await api.storage.local.set({
      [SEEN_LOCAL_KEY]: { ...saved, entries: Object.fromEntries(kept) },
    });
  } catch {
    // Best effort; the next sweep rewrites the map without private URLs anyway.
  }
}

/**
 * Chrome gives a discarded tab a NEW id (`tabs.onReplaced`). Moves the first-seen time recorded
 * for `oldId` to `newId`, so discarding a tab does not make Shelf think it was first seen just
 * now (which would reset its idle clock). Idempotent: nothing recorded for `oldId` is a no-op, and
 * the OLD time wins over one a sweep may already have assigned the new id. Never throws for
 * storage trouble: a missed move errs on the safe side (the tab looks newly seen, never idle).
 */
export async function moveFirstSeen(api: ChromeApi, oldId: number, newId: number): Promise<void> {
  try {
    const live = (await api.storage.session.get(FIRST_SEEN_SESSION_KEY))[FIRST_SEEN_SESSION_KEY];
    if (!isRecord(live)) return;
    const moved = live[String(oldId)];
    if (!isTime(moved) || oldId === newId) return;
    const { [String(oldId)]: _old, ...rest } = live;
    await api.storage.session.set({
      [FIRST_SEEN_SESSION_KEY]: { ...rest, [String(newId)]: moved },
    });
  } catch {
    // Safe direction: see above.
  }
}

/** When the last sweep ran (storage.local), and whether it was a grace sweep and why. */
export const LAST_SWEEP_KEY = 'tagged.shelf.lastSweep';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export type GraceReason = 'startup' | 'sleep' | 'clock';

export interface LastSweep {
  at: number;
  /** Set when that sweep closed nothing on purpose. Cleared by the next ordinary sweep. */
  grace?: GraceReason;
}

export async function readLastSweep(api: ChromeApi): Promise<LastSweep | undefined> {
  try {
    const raw = (await api.storage.local.get(LAST_SWEEP_KEY))[LAST_SWEEP_KEY];
    if (!isRecord(raw) || !isTime(raw.at)) return undefined;
    const grace = raw.grace === 'startup' || raw.grace === 'sleep' || raw.grace === 'clock';
    return { at: raw.at, ...(grace ? { grace: raw.grace as GraceReason } : {}) };
  } catch {
    return undefined;
  }
}

export async function writeLastSweep(api: ChromeApi, last: LastSweep): Promise<void> {
  await api.storage.local.set({ [LAST_SWEEP_KEY]: { v: 1, ...last } });
}

/**
 * A sweep right after the machine slept, or after the clock jumped, must not close tabs: every
 * tab looks idle for the whole sleep, and the user has not seen a warning. "Long" is more than
 * 2 hours or 3 sweep intervals since the last sweep; a clock that went backwards is its own case.
 */
export function wakeGraceReason(
  last: LastSweep | undefined,
  now: number,
  sweepIntervalMin: number
): 'sleep' | 'clock' | undefined {
  if (last === undefined) return undefined; // first ever: the startup grace covers it
  if (now < last.at) return 'clock';
  return now - last.at > Math.max(2 * HOUR, 3 * sweepIntervalMin * MINUTE) ? 'sleep' : undefined;
}
