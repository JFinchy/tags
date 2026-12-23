/**
 * Which tabs were looked at lately. Chrome's `lastAccessed` is when a tab was last switched TO, so
 * a tab left a moment ago can look old: the time each one was switched away from is noted here, in
 * `storage.session` (tab ids and times only).
 */

import type { ChromeApi, Tab } from '../../platform/chrome-api';

export const ACTIVE_KEY = 'tagged.calm.active';
export const RECENT_MS = 5 * 60_000;

interface Seen {
  /** Window id to its active tab. */
  current: Record<string, number>;
  /** Tab id to when it stopped being the active one. */
  left: Record<string, number>;
}

async function read(api: ChromeApi): Promise<Seen> {
  const raw = (await api.storage.session.get(ACTIVE_KEY))[ACTIVE_KEY] as Partial<Seen> | undefined;
  return { current: { ...raw?.current }, left: { ...raw?.left } };
}

/** `windowId`'s active tab is now `tabId`. Call one at a time. */
export async function noteActive(
  api: ChromeApi,
  now: number,
  { tabId, windowId }: { tabId: number; windowId: number }
): Promise<void> {
  const seen = await read(api);
  const previous = seen.current[windowId];
  if (previous !== undefined && previous !== tabId) seen.left[previous] = now;
  seen.current[windowId] = tabId;
  await api.storage.session.set({ [ACTIVE_KEY]: seen });
}

/**
 * Notes the active tab of each window not yet known (a new browser session), so the first switch
 * away from it is timed. Windows already known are left to their events. Call one at a time.
 */
export async function seedActive(api: ChromeApi): Promise<void> {
  const seen = await read(api);
  for (const t of await api.tabs.query({ active: true })) seen.current[t.windowId] ??= t.id;
  await api.storage.session.set({ [ACTIVE_KEY]: seen });
}

/** The tabs looked at within `RECENT_MS`, besides the active ones. Call one at a time. */
export async function recentlyActive(
  api: ChromeApi,
  now: number,
  tabs: readonly Tab[]
): Promise<Set<number>> {
  for (const t of tabs)
    if (t.active) await noteActive(api, now, { tabId: t.id, windowId: t.windowId });
  const { left } = await read(api);
  const within = (at: number | undefined) => at !== undefined && at <= now && now - at < RECENT_MS;
  return new Set(tabs.filter((t) => within(left[t.id]) || within(t.lastAccessed)).map((t) => t.id));
}
