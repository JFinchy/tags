import type { ChromeApi } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import type { TaggedDb } from '../db';
import type { SiteLookup } from '../sites/registry';
import { notOpenCount, openKeys } from '../snapshots/restore';
import { getSnapshot, listSnapshots } from '../snapshots/store';

/**
 * The crash recovery banner. Chrome tells an extension nothing about how it last exited, so this
 * reads it from what comes back, and prefers silence to a false alarm:
 *  - only a browser start counts (`runtime.onStartup`): never an install, update or reload;
 *  - only when Chrome has been seen to bring the tabs back at an earlier start (so someone whose
 *    Chrome opens a new tab page is never asked after a normal quit);
 *  - and this time almost none of the tabs that were open at the end are there.
 * What is kept is a COUNT of open web tabs (no URLs), updated as tabs open and close.
 */
export const CRASH_KEY = 'tagged.crash';
/** `storage.session`: gone at a browser restart. Its own key, so it never races the journal's. */
export const CRASH_SESSION_KEY = 'tagged.crash.session';
export const CRASH_ALARM = 'tagged-crash-check';
/** One writer of `CRASH_KEY` at a time: every write follows a read of the previous value. */
export const CRASH_LOCK = 'tagged-crash';
export const CRASH_DELAY_MIN = 1;
export const MIN_LOST_TABS = 3;

interface Beat {
  count: number;
  at: number;
}

export interface CrashState extends Beat {
  session: string;
  /** When this browser session was first seen: only snapshots older than this are offered. */
  startedAt: number;
  previous?: Beat;
  /** Chrome brought the tabs back at the last start that could tell. */
  restores?: boolean;
  offer?: { snapshotId: string };
}

export interface CrashDeps {
  api: ChromeApi;
  db: TaggedDb;
  sites: Pick<SiteLookup, 'ready' | 'isPrivateUrl'>;
  locks: LockManager;
  now: () => number;
}

export async function readCrashState(api: ChromeApi): Promise<CrashState | undefined> {
  const raw = (await api.storage.local.get(CRASH_KEY))[CRASH_KEY] as CrashState | undefined;
  return raw && typeof raw.session === 'string' && typeof raw.count === 'number' ? raw : undefined;
}

const write = (api: ChromeApi, state: CrashState) => api.storage.local.set({ [CRASH_KEY]: state });

async function openWebTabs(deps: CrashDeps): Promise<number> {
  await deps.sites.ready();
  return (await deps.api.tabs.query({})).filter((t) => {
    const url = t.url || t.pendingUrl || '';
    return t.incognito !== true && /^https?:/i.test(url) && !deps.sites.isPrivateUrl(url);
  }).length;
}

async function sessionMark(api: ChromeApi): Promise<string> {
  const stored = (await api.storage.session.get(CRASH_SESSION_KEY))[CRASH_SESSION_KEY];
  if (typeof stored === 'string') return stored;
  const id = globalThis.crypto.randomUUID();
  await api.storage.session.set({ [CRASH_SESSION_KEY]: id });
  return id;
}

/** Records how many tabs are open. The first call of a browser session keeps the last one's. */
export function beat(deps: CrashDeps): Promise<CrashState> {
  return deps.locks.request(CRASH_LOCK, () => record(deps));
}

async function record(deps: CrashDeps): Promise<CrashState> {
  const session = await sessionMark(deps.api);
  const count = await openWebTabs(deps);
  const old = await readCrashState(deps.api);
  const previous =
    old && old.session !== session ? { count: old.count, at: old.at } : old?.previous;
  const next: CrashState = {
    session,
    startedAt: old?.session === session ? (old.startedAt ?? deps.now()) : deps.now(),
    count,
    at: deps.now(),
    ...(previous ? { previous } : {}),
    ...(old?.restores === undefined ? {} : { restores: old.restores }),
    ...(old?.offer ? { offer: old.offer } : {}),
  };
  await write(deps.api, next);
  return next;
}

/** Runs once, a little after a browser start, when session restore has had its turn. */
export function checkAfterStart(deps: CrashDeps): Promise<void> {
  return deps.locks.request(CRASH_LOCK, () => check(deps));
}

async function check(deps: CrashDeps): Promise<void> {
  const state = await record(deps);
  const previous = state.previous;
  const { offer: _old, previous: _done, ...rest } = state;
  if (!previous || previous.count < MIN_LOST_TABS) {
    await write(deps.api, rest);
    return;
  }
  const share = state.count / previous.count;
  if (share >= 0.8) {
    await write(deps.api, { ...rest, restores: true });
    return;
  }
  if (share >= 0.2 || state.restores !== true) {
    await write(deps.api, rest);
    return;
  }
  // The newest snapshot from before this session (not one taken of the empty browser since),
  // however long after the last tab change it was taken.
  const snap = (await listSnapshots(deps.db, 100)).find((s) => s.takenAt < state.startedAt);
  const lost = snap ? notOpenCount(snap, await openKeys(deps.api)) : 0;
  await write(
    deps.api,
    snap && lost >= MIN_LOST_TABS ? { ...rest, offer: { snapshotId: snap.id } } : rest
  );
}

/** What the banner shows, counted live: once the tabs are back (however) there is nothing to say. */
export async function crashOffer(
  deps: Pick<CrashDeps, 'api' | 'db'>
): Promise<{ snapshotId: string; takenAt: number; tabs: number; total: number } | null> {
  const id = (await readCrashState(deps.api))?.offer?.snapshotId;
  const snap = id ? await getSnapshot(deps.db, id) : undefined;
  if (!snap) return null;
  const tabs = notOpenCount(snap, await openKeys(deps.api));
  return tabs > 0
    ? { snapshotId: snap.id, takenAt: snap.takenAt, tabs, total: snap.restorable ?? snap.tabCount }
    : null;
}

/** `dismissed` also forgets that Chrome restores: a changed Chrome setting asks only once. */
export function clearCrashOffer(
  { api, locks }: Pick<CrashDeps, 'api' | 'locks'>,
  dismissed: boolean
): Promise<void> {
  return locks.request(CRASH_LOCK, async () => {
    const state = await readCrashState(api);
    if (!state) return;
    const { offer: _gone, ...rest } = state;
    await write(api, dismissed ? { ...rest, restores: false } : rest);
  });
}

export function registerCrashRecovery(
  deps: CrashDeps,
  onStartup: (listener: () => void) => void
): { idle(): Promise<void> } {
  let chain: Promise<unknown> = Promise.resolve();
  let queued = false;
  const enqueue = (work: () => Promise<unknown>) => {
    chain = chain.then(work).catch((e) => console.error('[tagged] crash check failed', e));
  };
  const heartbeat = () => {
    if (queued) return;
    queued = true;
    enqueue(() => {
      queued = false;
      return beat(deps);
    });
  };
  deps.api.tabs.onCreated(heartbeat);
  deps.api.tabs.onRemoved(heartbeat);
  deps.api.tabs.onUpdated((_id, change) => {
    if (change.status === 'complete') heartbeat();
  });
  deps.api.alarms.onAlarm((alarm) => {
    if (alarm.name === CRASH_ALARM) enqueue(() => checkAfterStart(deps));
  });
  onStartup(() => {
    heartbeat();
    enqueue(() => deps.api.alarms.create(CRASH_ALARM, { delayInMinutes: CRASH_DELAY_MIN }));
  });
  return {
    idle: async () => {
      await chain;
    },
  };
}
