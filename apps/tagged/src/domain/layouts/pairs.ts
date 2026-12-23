/**
 * Splits survive Tagged's features (§7.15): closing a pane ends the split in Chrome, so the pair is
 * written down first and put back together when both pages are open again. Without split support the
 * pages simply come back as two ordinary tabs.
 */

import type { ChromeApi, Tab } from '../../platform/chrome-api';
import type { SplitPairRow, TaggedDb } from '../db';
import { privateGuardOf, privateMarkOf } from '../sites/registry';
import { cyrb53 } from '../snapshots/capture';
import { normalisedKey } from '../url-key';
import { canSplit, partnerOf, splitIdOf } from './panes';
import { placeBeside, splitRefusal } from './split';

/** Old pairs are dropped: their bookmarks are unlikely to come back together. */
export const PAIR_MAX_AGE_MS = 60 * 24 * 60 * 60 * 1000;

/**
 * Called just before Tagged closes `tab` for a stash, Shelf or snooze. Never throws.
 *
 * A pair is noted only while both tabs are in one split, read fresh. Only the page being closed is
 * written down; the other is kept as a fingerprint of its address, and the pair is completed when
 * that tab is closed later while still on that page. A private page leaves nothing behind.
 */
export async function recordSplitClose(
  api: ChromeApi,
  db: TaggedDb,
  tab: Pick<Tab, 'id'>,
  key: string,
  sessionId: string,
  now: number
): Promise<void> {
  try {
    const live = await api.tabs.get(tab.id);
    await db.splitPairs
      .where('at')
      .below(now - PAIR_MAX_AGE_MS)
      .delete();
    const half = await db.splitPairs
      .where('partnerTabId')
      .equals(live.id)
      .and((r) => r.sessionId === sessionId)
      .first();
    if (half) {
      if (await stillHolds(api, half, live)) {
        const first = half.keys[0] as string;
        const { partnerTabId, partnerFirst, partnerHash, privateMark, tabId, ...row } = half;
        await db.splitPairs.put({
          ...row,
          keys: partnerFirst ? [key, first] : [first, key],
          at: now,
        });
        return;
      }
      await db.splitPairs.delete(half.id);
    }
    if (splitIdOf(live) === undefined) return;
    const partner = partnerOf(await api.tabs.query({ windowId: live.windowId }), live);
    const other = partner && keyOf(partner);
    if (!partner || !other || (await privateGuardOf(db)(partner.url || partner.pendingUrl))) {
      return;
    }
    await db.splitPairs.put({
      id: `${sessionId}|${Math.min(live.id, partner.id)}|${Math.max(live.id, partner.id)}`,
      sessionId,
      keys: [key],
      tabId: live.id,
      partnerTabId: partner.id,
      partnerHash: cyrb53(other),
      privateMark: privateMarkOf(db),
      partnerFirst: partner.index < live.index,
      at: now,
    });
  } catch (e) {
    console.error('[tagged] split: could not note the pair', e instanceof Error ? e.name : e);
  }
}

/**
 * Whether a half pair is still true now that its other page is closing: that tab is on the same
 * page, and the first one (if Tagged did not close it after all) is still in the split with it.
 */
async function stillHolds(api: ChromeApi, half: SplitPairRow, partner: Tab): Promise<boolean> {
  const url = keyOf(partner);
  if (!url || half.partnerHash !== cyrb53(url)) return false;
  if (half.tabId === undefined) return false;
  const first = await api.tabs.get(half.tabId).catch(() => undefined);
  if (!first) return true;
  return splitIdOf(first) !== undefined && splitIdOf(first) === splitIdOf(partner);
}

/** The page a tab is on, or on its way to. */
const keyOf = (tab: Tab) => {
  const url = tab.pendingUrl || tab.url;
  return url ? normalisedKey(url) : undefined;
};

/** Whether two open tabs may be joined without changing anything about their pinning or groups. */
async function joinable(api: ChromeApi, a: Tab, b: Tab): Promise<boolean> {
  return (
    a.windowId === b.windowId &&
    a.groupId === b.groupId &&
    splitIdOf(a) === undefined &&
    splitIdOf(b) === undefined &&
    (await splitRefusal(api, a)) === undefined &&
    (await splitRefusal(api, b)) === undefined
  );
}

/**
 * Splits `restored` tabs again with their partners, where a pair is on record and both pages are
 * open in the same window. A used pair is forgotten. Returns how many splits were made; never throws.
 */
export async function resplit(
  api: ChromeApi,
  db: TaggedDb,
  restored: readonly number[]
): Promise<number> {
  if (!canSplit(api)) return 0;
  let made = 0;
  for (const id of restored) {
    try {
      const tab = await api.tabs.get(id);
      const key = keyOf(tab);
      if (!key) continue;
      const pairs = await db.splitPairs.where('keys').equals(key).toArray();
      for (const pair of pairs.filter((p) => p.keys.length === 2).sort((a, b) => b.at - a.at)) {
        const at = pair.keys.indexOf(key);
        const wanted = pair.keys[1 - at] as string;
        const others = (await api.tabs.query({ windowId: tab.windowId })).filter(
          (t) => t.id !== id && keyOf(t) === wanted
        );
        // One of the other restored tabs first.
        others.sort((a, b) => Number(restored.includes(b.id)) - Number(restored.includes(a.id)));
        const partner = others[0];
        if (!partner || !(await joinable(api, await api.tabs.get(id), partner))) continue;
        await placeBeside(api, id, partner.id, at === 0 ? 'right' : 'left');
        await api.tabs.createSplit?.(at === 0 ? [id, partner.id] : [partner.id, id]);
        await db.splitPairs.delete(pair.id);
        made += 1;
        break;
      }
    } catch (e) {
      // Two ordinary tabs: nothing lost.
      console.error('[tagged] split: could not split them again', e instanceof Error ? e.name : e);
    }
  }
  return made;
}

/** The open partners of `tabs`, so an explicit stash takes a split as one unit (§7.15). */
export async function withPartners(api: ChromeApi, tabs: readonly Tab[]): Promise<Tab[]> {
  const out = [...tabs];
  for (const tab of tabs) {
    if (splitIdOf(tab) === undefined) continue;
    const partner = partnerOf(await api.tabs.query({ windowId: tab.windowId }), tab);
    if (partner && !out.some((t) => t.id === partner.id)) out.push(partner);
  }
  return out;
}

/**
 * A page whose site became private takes its pair rows with it (§7.16 rule 5). A half pair only
 * fingerprints its other page, which cannot be checked, so every one taken under different private
 * rules goes.
 */
export async function purgePrivatePairs(
  db: TaggedDb,
  isPrivate: (url: string) => boolean
): Promise<void> {
  const mark = privateMarkOf(db);
  await db.splitPairs
    .filter((p) => p.keys.some(isPrivate) || (!!p.partnerHash && p.privateMark !== mark))
    .delete();
}
