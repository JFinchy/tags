import { type ChromeApi, TAB_GROUP_ID_NONE, type Tab } from '../../platform/chrome-api';
import { isGrouped } from './shared';

/**
 * Reopens a page at (about) its old position without ever joining a tab group.
 *
 * Real Chrome puts a tab created at an `index` strictly between two members of a group INTO that
 * group (pinned in the contract suite, same rule as `tabs.move`). A reopened tab (snooze wake,
 * Undo, Shelf Undo) must never do that: the group may have been created, or shared by another
 * person, since the tab closed, and a change there is a change for everyone (§7.11, §7.16). So:
 *
 *  1. create the tab with no `index` (it lands at the end of the window, where no group can be);
 *  2. move it to the wanted index, nudged to the nearer edge of any group that index falls inside;
 *  3. if it still ended up in a group, ungroup it.
 *
 * A failure after step 1 leaves the tab open at the end of its window: never lost, never grouped.
 * Pinned tabs have no groups among them, so they keep the plain `index`.
 */
export interface ReopenOptions {
  windowId?: number;
  /** The old index. Without a window it is ignored (the browser picks the window). */
  index?: number;
  url: string;
  active?: boolean;
  pinned?: boolean;
}

/** `wanted`, moved to the nearer edge when it falls strictly inside a group of `others`. */
export function outsideGroups(others: ReadonlyArray<Pick<Tab, 'groupId'>>, wanted: number): number {
  const at = Math.max(0, Math.min(wanted, others.length));
  const before = others[at - 1];
  const after = others[at];
  if (!before || !after || !isGrouped(before) || before.groupId !== after.groupId) return at;
  let start = at;
  while (start > 0 && others[start - 1]?.groupId === before.groupId) start -= 1;
  let end = at;
  while (end < others.length && others[end]?.groupId === before.groupId) end += 1;
  return at - start <= end - at ? start : end;
}

export async function reopenAt(api: ChromeApi, options: ReopenOptions): Promise<Tab> {
  const { windowId, index, url } = options;
  const base = {
    url,
    active: options.active ?? false,
    ...(options.pinned === undefined ? {} : { pinned: options.pinned }),
  };
  if (windowId === undefined || index === undefined) {
    return api.tabs.create({ ...base, ...(windowId === undefined ? {} : { windowId }) });
  }
  if (options.pinned === true) return api.tabs.create({ ...base, windowId, index });

  const tab = await api.tabs.create({ ...base, windowId });
  try {
    const others = (await api.tabs.query({ windowId }))
      .filter((t) => t.id !== tab.id)
      .sort((a, b) => a.index - b.index);
    await api.tabs.move(tab.id, { index: outsideGroups(others, index) });
    const now = await api.tabs.get(tab.id);
    if (isGrouped(now)) await api.tabs.ungroup(tab.id);
    return await api.tabs.get(tab.id);
  } catch (e) {
    console.error('[tagged] reopen: could not place the tab', e instanceof Error ? e.message : e);
    // Best effort: whatever the state, the page is open. Never leave it in a group.
    const now = await api.tabs.get(tab.id).catch(() => tab);
    if (isGrouped(now)) await api.tabs.ungroup(tab.id).catch(() => undefined);
    return api.tabs.get(tab.id).catch(() => ({ ...now, groupId: TAB_GROUP_ID_NONE }));
  }
}
