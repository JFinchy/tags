import type { ChromeApi, Tab } from '../../platform/chrome-api';
import { type LockManager, STASH_LOCK } from '../../platform/locks';
import { inSharedGroup, sharedGroupIdsOrUnknown } from '../groups/shared';
import { groupOf, siteKey, tabUrl } from './plan';

/**
 * "Move tabs from {site} to a new window": the unpinned tabs of the host's site in the host's
 * window go to one new window, in their order. A group whose every tab is moving moves whole (the
 * browser drops a tab from its group when it changes window, so a lone tab of a mixed group
 * arrives ungrouped). If every unpinned tab of the window is of that site there is nothing to
 * separate, so nothing moves. Nothing closes, so no snapshot is needed.
 */

export type MoveSiteResult =
  | { status: 'moved'; moved: number; windowId: number }
  | { status: 'nothing'; reason: 'no-tabs' | 'whole-window' }
  | { status: 'failed'; error: string };

/** The tabs of `site` in this window that a move takes. */
export const movableTabs = (
  inWindow: readonly Tab[],
  shared: ReadonlySet<number>,
  site: string
): Tab[] =>
  inWindow.filter(
    (t) =>
      !t.pinned && t.incognito !== true && !inSharedGroup(t, shared) && siteKey(tabUrl(t)) === site
  );

export function moveSiteToNewWindow(
  api: ChromeApi,
  locks: LockManager,
  host: Tab
): Promise<MoveSiteResult> {
  return locks.request(STASH_LOCK, async (): Promise<MoveSiteResult> => {
    try {
      const site = siteKey(tabUrl(host));
      const inWindow = await api.tabs.query({ windowId: host.windowId });
      // Tabs of a shared group are never moved (and an unreadable group list means none move).
      const shared = await sharedGroupIdsOrUnknown(api, host.windowId);
      if (shared === undefined) return { status: 'failed', error: 'Could not read the tab groups' };
      const movable = movableTabs(inWindow, shared, site);
      if (movable.length === 0) return { status: 'nothing', reason: 'no-tabs' };
      const staying = inWindow.filter((t) => !movable.includes(t));
      if (staying.length === 0) return { status: 'nothing', reason: 'whole-window' };

      const win = await api.windows.create({ focused: true });
      const [placeholder] = await api.tabs.query({ windowId: win.id });
      const movingIds = new Set(movable.map((t) => t.id));
      const doneGroups = new Set<number>();
      for (const tab of [...movable].sort((a, b) => a.index - b.index)) {
        const gid = groupOf(tab);
        const wholeGroup =
          gid !== undefined &&
          inWindow.filter((t) => groupOf(t) === gid).every((t) => movingIds.has(t.id));
        if (gid !== undefined && wholeGroup) {
          if (doneGroups.has(gid)) continue;
          doneGroups.add(gid);
          await api.tabGroups.move(gid, { windowId: win.id, index: -1 });
        } else {
          await api.tabs.move(tab.id, { windowId: win.id, index: -1 });
        }
      }
      // The new window's own blank tab is not one of the user's: drop it once real tabs are in.
      const blank = placeholder ? tabUrl(placeholder) : undefined;
      if (
        placeholder &&
        blank !== undefined &&
        (blank === '' || blank.startsWith('chrome://newtab'))
      ) {
        await api.tabs.remove(placeholder.id).catch(() => undefined);
      }
      return { status: 'moved', moved: movable.length, windowId: win.id };
    } catch (e) {
      return { status: 'failed', error: e instanceof Error ? e.message : String(e) };
    }
  });
}
