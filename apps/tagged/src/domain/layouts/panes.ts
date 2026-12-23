import { type ChromeApi, SPLIT_VIEW_ID_NONE, type Tab } from '../../platform/chrome-api';

/** Reading split views (§7.15). Reading needs Chrome 140+; creating and undoing needs 155+. */

export function splitIdOf(tab: Pick<Tab, 'splitViewId'>): number | undefined {
  const id = tab.splitViewId;
  return id === undefined || id === SPLIT_VIEW_ID_NONE ? undefined : id;
}

/** Whether this browser lets an extension create and undo splits. Feature detection only (§7.16). */
export const canSplit = (api: ChromeApi): boolean =>
  typeof api.tabs.createSplit === 'function' && typeof api.tabs.unsplit === 'function';

/** The other pane of `tab`'s split, from the tabs of its window. */
export function partnerOf(tabs: readonly Tab[], tab: Tab): Tab | undefined {
  const split = splitIdOf(tab);
  if (split === undefined) return undefined;
  return tabs.find((t) => t.id !== tab.id && t.windowId === tab.windowId && splitIdOf(t) === split);
}

/** Whether "swap sides" can do something for `tab`. */
export async function canSwap(api: ChromeApi, tab: Tab): Promise<boolean> {
  return canSplit(api) && splitIdOf(tab) !== undefined;
}

/** The tab ids of the split on screen in a window (both panes), or none. */
export async function activeSplitPanes(api: ChromeApi, windowId: number): Promise<number[]> {
  const tabs = await api.tabs.query({ windowId });
  const active = tabs.find((t) => t.active);
  const partner = active && partnerOf(tabs, active);
  return active && partner ? [active.id, partner.id] : [];
}
