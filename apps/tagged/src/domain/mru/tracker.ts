import { type ChromeApi, type Tab, WINDOW_ID_NONE } from '../../platform/chrome-api';
import type { SiteLookup } from '../sites/registry';
import { normalisedKey } from '../url-key';

/**
 * Most-recently-activated tab order (reset proposal §7.6 "previous tab", §7.16 rule 3).
 *
 * Fed by `tabs.onActivated` and `windows.onFocusChanged`. Kept in `storage.session` on every
 * change (so a service worker restart in the same browser session loses nothing) and copied to
 * `storage.local`, throttled, so a browser restart can rebuild it. After a restart tab ids are
 * new, so the rebuild matches each saved entry to a live tab by normalised URL, preferring the
 * same window position (window ordinal, then tab index), then falls back to `Tab.lastAccessed`
 * for tabs it could not match.
 *
 * Decisions:
 *  - Only activated tabs are tracked; a background tab enters the order when first activated.
 *    `previousTab` falls back to `lastAccessed` when the order has nothing else.
 *  - A closed tab is dropped on `tabs.onRemoved`, and `previousTab` re-checks the whole order
 *    against one `tabs.query`, so a removal the worker slept through never produces a dead answer.
 *  - Focus changes to `WINDOW_ID_NONE` (devtools, another app, a popup closing) are ignored.
 *    Focusing a real window counts as activating that window's active tab.
 *  - `tabs.onReplaced` (prerender and discard swaps) re-points the entry at the new id.
 *  - Ids stay valid when a tab moves between windows, so a move needs no handling here; the
 *    tab's window is always read live.
 *  - At most `cap` (500) entries are kept, oldest dropped first.
 */

export const MRU_CAP = 500;
export const MRU_SESSION_KEY = 'tagged.mru.session';
export const MRU_LOCAL_KEY = 'tagged.mru.local';

interface SessionEntry {
  tabId: number;
  windowId: number;
  /** When it was last activated (ms). Only used to order a rebuild; live order is the array order. */
  at: number;
  /** "Keep open": the Shelf leaves this tab alone for as long as it is open. */
  keep?: true;
}

/** What survives a browser restart: enough to re-find the tab without its id. */
interface SavedEntry {
  key: string;
  at: number;
  windowOrdinal: number;
  index: number;
  keep?: true;
}

interface SavedState {
  v: 1;
  entries: SavedEntry[];
}

export interface MruOptions {
  now: () => number;
  /**
   * The site rules. A private tab's URL is never written to `storage.local` (§7.16 rule 5): its
   * place in the order lives in `storage.session` by tab id only. Required, so forgetting to wire
   * it is a type error.
   */
  sites: Pick<SiteLookup, 'ready' | 'isPrivateUrl'>;
  /** Minimum gap between `storage.local` writes (a trailing write is always made). Default 2000. */
  persistThrottleMs?: number;
  cap?: number;
}

export interface MruTracker {
  /** Resolves when the initial load or rebuild is done and queued events have been applied. */
  ready: Promise<void>;
  /** Tab ids, most recently activated first. */
  order(): Promise<number[]>;
  /** When each tracked tab was last activated (ms, by tab id). Tabs never activated are absent. */
  activations(): Promise<ReadonlyMap<number, number>>;
  /** Tabs the person said to keep open. Remembered over a restart, forgotten when the tab closes. */
  kept(): Promise<ReadonlySet<number>>;
  keep(tab: Pick<Tab, 'id' | 'windowId'>, on: boolean): Promise<void>;
  /** The most recent live tab other than `currentTabId`, across windows. */
  previousTab(currentTabId: number): Promise<Tab | undefined>;
  /** Writes `storage.local` now (use before the worker is suspended, and in tests). */
  flush(): Promise<void>;
  /** Unsubscribes and cancels a pending write. */
  stop(): void;
}

function keyOf(url: string | undefined): string {
  if (!url) return '';
  try {
    return normalisedKey(url);
  } catch {
    return url;
  }
}

const isSessionEntry = (e: unknown): e is SessionEntry =>
  typeof e === 'object' &&
  e !== null &&
  typeof (e as SessionEntry).tabId === 'number' &&
  typeof (e as SessionEntry).windowId === 'number' &&
  typeof (e as SessionEntry).at === 'number';

const isSavedEntry = (e: unknown): e is SavedEntry =>
  typeof e === 'object' &&
  e !== null &&
  typeof (e as SavedEntry).key === 'string' &&
  typeof (e as SavedEntry).at === 'number' &&
  typeof (e as SavedEntry).windowOrdinal === 'number' &&
  typeof (e as SavedEntry).index === 'number';

/**
 * Rebuilds the order after a browser restart (exported for tests). Saved entries claim at most
 * one live tab each, best match first; every tab left over is ordered by `lastAccessed`.
 */
export function rebuildOrder(saved: SavedEntry[], tabs: Tab[], cap = MRU_CAP): SessionEntry[] {
  const windowIds = [...new Set(tabs.map((t) => t.windowId))].sort((a, b) => a - b);
  const ordinal = new Map(windowIds.map((id, i) => [id, i]));
  const unclaimed = new Map<string, Tab[]>();
  for (const tab of tabs) {
    const key = keyOf(tab.url);
    if (!key) continue;
    unclaimed.set(key, [...(unclaimed.get(key) ?? []), tab]);
  }
  const claimed = new Set<number>();
  const out: SessionEntry[] = [];
  for (const entry of [...saved].sort((a, b) => b.at - a.at)) {
    const candidates = unclaimed.get(entry.key) ?? [];
    let best: Tab | undefined;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const tab of candidates) {
      if (claimed.has(tab.id)) continue;
      const sameWindow = ordinal.get(tab.windowId) === entry.windowOrdinal;
      const score = (sameWindow ? 0 : 1_000_000) + Math.abs(tab.index - entry.index);
      if (score < bestScore) {
        best = tab;
        bestScore = score;
      }
    }
    if (best) {
      claimed.add(best.id);
      out.push({
        tabId: best.id,
        windowId: best.windowId,
        at: entry.at,
        ...(entry.keep === true ? { keep: true } : {}),
      });
    }
  }
  for (const tab of tabs) {
    if (claimed.has(tab.id) || tab.lastAccessed === undefined) continue;
    out.push({ tabId: tab.id, windowId: tab.windowId, at: tab.lastAccessed });
  }
  // Stable sort: equal times keep matched-before-unmatched order.
  return out.sort((a, b) => b.at - a.at).filter((e, i) => i < cap || e.keep);
}

export function createMruTracker(api: ChromeApi, options: MruOptions): MruTracker {
  const cap = options.cap ?? MRU_CAP;
  const throttleMs = options.persistThrottleMs ?? 2000;
  let entries: SessionEntry[] = [];

  // Every state change runs on one queue, so events arriving while the initial load is in flight
  // (or while an earlier event awaits a tab lookup) are applied in order.
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(fn: () => Promise<T> | T): Promise<T> => {
    const run = queue.then(fn);
    queue = run.catch(() => undefined);
    return run;
  };

  /** Waits for the queue to go idle (work queued by queued work included). */
  const settle = async () => {
    let seen: Promise<unknown>;
    do {
      seen = queue;
      await seen;
    } while (seen !== queue);
  };

  let lastLocalWrite = Number.NEGATIVE_INFINITY;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const writeSession = () => api.storage.session.set({ [MRU_SESSION_KEY]: entries });

  async function writeLocal() {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    await options.sites.ready();
    const tabs = await api.tabs.query({});
    const byId = new Map(tabs.map((t) => [t.id, t]));
    const windowIds = [...new Set(tabs.map((t) => t.windowId))].sort((a, b) => a - b);
    const saved: SavedEntry[] = [];
    for (const e of entries) {
      const tab = byId.get(e.tabId);
      const key = keyOf(tab?.url);
      if (!tab || !key || options.sites.isPrivateUrl(tab.url)) continue;
      saved.push({
        key,
        at: e.at,
        windowOrdinal: windowIds.indexOf(tab.windowId),
        index: tab.index,
        ...(e.keep ? { keep: true } : {}),
      });
    }
    await api.storage.local.set({ [MRU_LOCAL_KEY]: { v: 1, entries: saved } satisfies SavedState });
  }

  function schedulePersist() {
    const wait = lastLocalWrite + throttleMs - options.now();
    if (wait <= 0) {
      // Claim the slot now: later events queue behind this write and must see it as taken.
      lastLocalWrite = options.now();
      enqueue(writeLocal).catch(() => undefined);
    } else if (timer === undefined) {
      timer = setTimeout(() => {
        timer = undefined;
        lastLocalWrite = options.now();
        enqueue(writeLocal).catch(() => undefined);
      }, wait);
    }
  }

  async function commit() {
    await writeSession();
    schedulePersist();
  }

  async function touch(tabId: number, windowId: number) {
    // A private tab is not remembered, not even in session storage.
    // Found by id: the active tab may already be another one by the time this runs.
    const open = await api.tabs.query({ windowId, includePrivate: true });
    if (open.find((t) => t.id === tabId)?.incognito) return;
    const keep = entries.find((e) => e.tabId === tabId)?.keep;
    entries = [
      { tabId, windowId, at: options.now(), ...(keep ? { keep } : {}) },
      ...entries.filter((e) => e.tabId !== tabId),
    ];
    // A tab to keep open stays on the list however long ago it was used.
    if (entries.length > cap) entries = entries.filter((e, i) => i < cap || e.keep);
    await commit();
  }

  async function load() {
    const session = (await api.storage.session.get(MRU_SESSION_KEY))[MRU_SESSION_KEY];
    if (Array.isArray(session)) {
      entries = session.filter(isSessionEntry).filter((e, i) => i < cap || e.keep);
      return;
    }
    // No session state: a fresh browser session (restart), or a first run. Tab ids are new.
    const local = (await api.storage.local.get(MRU_LOCAL_KEY))[MRU_LOCAL_KEY] as
      | Partial<SavedState>
      | undefined;
    const saved = Array.isArray(local?.entries) ? local.entries.filter(isSavedEntry) : [];
    entries = rebuildOrder(saved, await api.tabs.query({}), cap);
    await writeSession();
  }

  // Listeners are registered synchronously (§7.16 rule 4); `load` is the first queued item.
  const ready = enqueue(load);
  const offs = [
    api.tabs.onActivated(({ tabId, windowId }) => {
      enqueue(() => touch(tabId, windowId)).catch(() => undefined);
    }),
    api.windows.onFocusChanged((windowId) => {
      if (windowId === WINDOW_ID_NONE) return;
      enqueue(async () => {
        const [active] = await api.tabs.query({ windowId, active: true });
        if (active) await touch(active.id, active.windowId);
      }).catch(() => undefined);
    }),
    api.tabs.onReplaced((addedTabId, removedTabId) => {
      enqueue(async () => {
        if (!entries.some((e) => e.tabId === removedTabId)) return;
        // The new tab takes the old one's place in the order (its id is all that changed).
        entries = entries
          .map((e) => (e.tabId === removedTabId ? { ...e, tabId: addedTabId } : e))
          .filter((e, i, all) => all.findIndex((x) => x.tabId === e.tabId) === i);
        await commit();
      }).catch(() => undefined);
    }),
    api.tabs.onRemoved((tabId) => {
      enqueue(async () => {
        if (!entries.some((e) => e.tabId === tabId)) return;
        entries = entries.filter((e) => e.tabId !== tabId);
        await commit();
      }).catch(() => undefined);
    }),
  ];

  return {
    ready,
    order: async () => {
      await settle();
      return entries.map((e) => e.tabId);
    },
    activations: async () => {
      await settle();
      return new Map(entries.map((e) => [e.tabId, e.at]));
    },
    kept: async () => {
      await settle();
      return new Set(entries.filter((e) => e.keep).map((e) => e.tabId));
    },
    keep: (tab, on) =>
      enqueue(async () => {
        if (!entries.some((e) => e.tabId === tab.id)) {
          if (!on) return;
          // Never activated: last in the order, as before, now with something to remember.
          entries = [...entries, { tabId: tab.id, windowId: tab.windowId, at: 0 }];
        }
        entries = entries.map((e) => {
          if (e.tabId !== tab.id) return e;
          const { keep: _was, ...rest } = e;
          return on ? { ...rest, keep: true } : rest;
        });
        await commit();
      }),
    previousTab: (currentTabId) =>
      enqueue(async () => {
        // One query, not a `tabs.get` per candidate: closed tabs are dropped (and the trimmed
        // order saved) in a single pass, even if their removal events were missed.
        const tabs = await api.tabs.query({});
        const live = new Map(tabs.map((t) => [t.id, t]));
        const trimmed = entries.filter((e) => live.has(e.tabId));
        if (trimmed.length !== entries.length) {
          entries = trimmed;
          await commit();
        }
        for (const e of entries) {
          if (e.tabId !== currentTabId) return live.get(e.tabId);
        }
        return tabs
          .filter((t) => t.id !== currentTabId && t.lastAccessed !== undefined)
          .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
      }),
    flush: () => {
      lastLocalWrite = options.now();
      return enqueue(writeLocal);
    },
    stop() {
      for (const off of offs) off();
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
  };
}

/** Brings a tab to the front: activates it and focuses its window. */
export async function focusTab(api: ChromeApi, tabId: number): Promise<Tab> {
  const tab = await api.tabs.update(tabId, { active: true });
  await api.windows.update(tab.windowId, { focused: true });
  return tab;
}
