import type { ChromeApi, Tab } from '../../platform/chrome-api';

/**
 * The "dup" flag (action `flag`, the default): which open tabs have the same page open elsewhere.
 * `tagged.dup.of` in `storage.session` maps a tab id to the id of the tab it duplicates; session
 * storage because tab ids mean nothing after a browser restart. A pair counts only while BOTH tabs
 * still exist, so a closed twin un-flags the other without any bookkeeping.
 */

export const DUPLICATE_OF_KEY = 'tagged.dup.of';

type FlagMap = Record<string, number>;

async function read(api: ChromeApi): Promise<FlagMap> {
  try {
    const raw = (await api.storage.session.get(DUPLICATE_OF_KEY))[DUPLICATE_OF_KEY];
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
    return Object.fromEntries(
      Object.entries(raw).filter(([, v]) => typeof v === 'number' && Number.isSafeInteger(v))
    ) as FlagMap;
  } catch {
    return {};
  }
}

async function write(api: ChromeApi, map: FlagMap): Promise<void> {
  try {
    if (Object.keys(map).length === 0) await api.storage.session.remove(DUPLICATE_OF_KEY);
    else await api.storage.session.set({ [DUPLICATE_OF_KEY]: map });
  } catch {
    // Session storage unavailable: the flag is cosmetic, so it is simply not shown.
  }
}

/** Marks `tabId` as a duplicate of `otherId`. Both tabs read as duplicates. */
export async function flagDuplicate(api: ChromeApi, tabId: number, otherId: number): Promise<void> {
  const map = await read(api);
  map[String(tabId)] = otherId;
  await write(api, map);
}

/** Forgets every pair `tabId` is part of (it navigated, or it closed). */
export async function clearDuplicateFlags(api: ChromeApi, tabId: number): Promise<void> {
  const map = await read(api);
  let changed = false;
  for (const [k, v] of Object.entries(map)) {
    if (Number(k) === tabId || v === tabId) {
      delete map[k];
      changed = true;
    }
  }
  if (changed) await write(api, map);
}

/** The ids of open tabs that are flagged as duplicates right now. */
export async function flaggedDuplicateIds(
  api: ChromeApi,
  tabs: readonly Pick<Tab, 'id'>[]
): Promise<Set<number>> {
  const map = await read(api);
  const live = new Set(tabs.map((t) => t.id));
  const out = new Set<number>();
  for (const [k, v] of Object.entries(map)) {
    const id = Number(k);
    if (live.has(id) && live.has(v)) {
      out.add(id);
      out.add(v);
    }
  }
  return out;
}
