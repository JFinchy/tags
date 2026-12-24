import type { ChromeApi, Tab, TabChangeInfo } from '../../platform/chrome-api';

/**
 * What each tab did lately, so automatic suspending can tell a tab that is doing something from
 * one that is merely open: when it last made sound, and when its title or icon last changed while
 * it was not the tab in front; and when it was last left, so a tab you have just switched away from
 * after an hour of typing does not look an hour idle.
 *
 * Kept in `storage.session`: it survives a worker restart and goes with the browser session, as
 * long as tab ids mean anything. Only ids and times are stored (no address, no title), and nothing
 * about private-window tabs. Tabs on sites marked private are included on purpose: collapsed
 * groups and "suspend other tabs" do unload them, and without these times a muted or paused call
 * there would look idle.
 */

export const ACTIVITY_KEY = 'tagged.tabs.activity';

/**
 * A newer time is written only once the stored one is this old, so a title that changes every
 * second costs one write a minute. The stored time is therefore up to a minute behind, which is
 * small beside the windows in `protect.ts`.
 */
export const ACTIVITY_WRITE_STEP_MS = 60_000;

/**
 * A page's icon, and its first real title, often arrive just after "complete". Changes this soon
 * after a load are part of the load. Only remembered in this worker's life: after a restart such a
 * change counts, which errs on the side of leaving the tab loaded.
 */
export const LOAD_SETTLE_MS = 5_000;

export interface TabActivity {
  /** When the tab last started or stopped playing sound. */
  sound?: number;
  /** When its title or icon last changed in the background. */
  changed?: number;
  /** When it stopped being the tab in front. `lastAccessed` only says when it became that. */
  left?: number;
  /** The window it is in front of now. */
  front?: number;
  /** Set on tabs already open when the record began: nothing is known about them before this. */
  watched?: number;
}

export type ActivityRecord = Record<string, TabActivity>;

const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export async function readActivity(api: ChromeApi): Promise<ActivityRecord> {
  try {
    const raw = (await api.storage.session.get(ACTIVITY_KEY))[ACTIVITY_KEY];
    const out: ActivityRecord = {};
    if (typeof raw !== 'object' || raw === null) return out;
    for (const [id, v] of Object.entries(raw as Record<string, Partial<TabActivity> | null>)) {
      if (!v) continue;
      out[id] = {
        ...(isTime(v.sound) ? { sound: v.sound } : {}),
        ...(isTime(v.changed) ? { changed: v.changed } : {}),
        ...(isTime(v.left) ? { left: v.left } : {}),
        ...(isTime(v.front) ? { front: v.front } : {}),
        ...(isTime(v.watched) ? { watched: v.watched } : {}),
      };
    }
    return out;
  } catch {
    return {};
  }
}

export interface ActivityLog {
  /** Resolves once every event seen so far has been applied. */
  settled(): Promise<void>;
  stop(): void;
}

/** Subscribes the recorder. Call it synchronously at the top level of the worker (§7.16 rule 4). */
export function registerActivity(deps: { api: ChromeApi; now: () => number }): ActivityLog {
  const { api, now } = deps;
  // This worker is the only writer, so one read at the start and then the copy in memory is enough.
  let cache: Promise<ActivityRecord> | undefined;
  let chain: Promise<unknown> = Promise.resolve();
  const loadedAt = new Map<number, number>();
  // Loaded without an icon yet: the first one to arrive belongs to the load, however late.
  const iconDue = new Set<number>();

  /** `change` edits the record and says whether it needs writing. One at a time, in event order. */
  const edit = (change: (record: ActivityRecord) => boolean | Promise<boolean>) => {
    chain = chain
      .then(async () => {
        cache ??= readActivity(api);
        const record = await cache;
        if (await change(record)) await api.storage.session.set({ [ACTIVITY_KEY]: record });
      })
      .catch((e) => console.error('[tagged] tab activity failed', e));
  };

  const note = (id: number, kind: 'sound' | 'changed', at: number) =>
    edit((record) => {
      const last = record[String(id)]?.[kind];
      if (last !== undefined && at - last < ACTIVITY_WRITE_STEP_MS) return false;
      record[String(id)] = { ...record[String(id)], [kind]: at };
      return true;
    });

  function onUpdated(id: number, change: TabChangeInfo, tab: Tab) {
    if (tab.incognito === true) return;
    const at = now();
    if (change.status === 'complete') {
      loadedAt.set(id, at);
      if (tab.favIconUrl) iconDue.delete(id);
      else iconDue.add(id);
    }
    if (change.audible !== undefined) note(id, 'sound', at);
    const firstIcon = change.favIconUrl !== undefined && iconDue.delete(id);
    if (change.title === undefined && (change.favIconUrl === undefined || firstIcon)) return;
    // A navigation, a load still in flight and an unloaded tab are not the page doing something.
    if (change.url !== undefined || change.status !== undefined) return;
    if (tab.active || tab.discarded === true || (tab.status ?? 'complete') !== 'complete') return;
    if (at - (loadedAt.get(id) ?? Number.NEGATIVE_INFINITY) < LOAD_SETTLE_MS) return;
    note(id, 'changed', at);
  }

  /** `id` is now in front of `windowId`: whatever was there has just been left. */
  const show = (record: ActivityRecord, id: number, windowId: number, at: number) => {
    let wrote = false;
    for (const [key, was] of Object.entries(record)) {
      if (was.front !== windowId || key === String(id)) continue;
      const { front: _, ...rest } = was;
      record[key] = { ...rest, left: at };
      wrote = true;
    }
    if (record[String(id)]?.front !== windowId) {
      record[String(id)] = { ...record[String(id)], front: windowId };
      wrote = true;
    }
    return wrote;
  };

  // What is in front already, so the first switch away from it is seen.
  edit(async (record) => {
    let wrote = false;
    // No record yet (a browser start, or Tagged was just installed or updated).
    if ((await api.storage.session.get(ACTIVITY_KEY))[ACTIVITY_KEY] === undefined) {
      const watched = now();
      for (const t of await api.tabs.query({})) {
        if (t.incognito === true) continue;
        record[String(t.id)] = { watched };
        wrote = true;
      }
    }
    for (const t of await api.tabs.query({ active: true })) {
      if (t.incognito === true || Object.values(record).some((r) => r.front === t.windowId)) {
        continue;
      }
      wrote = show(record, t.id, t.windowId, now()) || wrote;
    }
    return wrote;
  });

  const offs = [
    api.tabs.onActivated(({ tabId, windowId }) => {
      const at = now();
      edit(async (record) => {
        // Private-window ids are not stored either, so the tab is asked what it is.
        const tab = await api.tabs.get(tabId).catch(() => undefined);
        if (!tab || tab.incognito === true) return false;
        return show(record, tabId, windowId, at);
      });
    }),
    api.tabs.onUpdated(onUpdated),
    api.tabs.onRemoved((id) => {
      loadedAt.delete(id);
      iconDue.delete(id);
      edit((record) => {
        if (!record[String(id)]) return false;
        delete record[String(id)];
        return true;
      });
    }),
    api.tabs.onReplaced((added, removed) =>
      edit((record) => {
        const moved = record[String(removed)];
        if (!moved) return false;
        delete record[String(removed)];
        record[String(added)] = { ...moved, ...record[String(added)] };
        return true;
      })
    ),
  ];

  return {
    settled: () => chain.then(() => undefined),
    stop() {
      for (const off of offs) off();
    },
  };
}
