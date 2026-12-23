import { type ChromeApi, TAB_GROUP_ID_NONE, type Tab } from '../../platform/chrome-api';

/**
 * Shared tab groups (§7.11, §7.16): a group another person shares with this profile. Tagged never
 * moves, groups into, renames, stashes, shelves, sorts or bulk-closes its tabs: they belong to
 * more than one person, and a change here changes it for everyone.
 *
 * Every path that rearranges or closes tabs in bulk asks here, from the live browser state (a
 * group can become shared between a plan and its execution). A failed lookup counts as "shared":
 * a bulk path must fail toward leaving tabs alone.
 */

/** The ids of the shared groups, in one window or in all of them. Rejects only when the query does. */
export async function sharedGroupIds(api: ChromeApi, windowId?: number): Promise<Set<number>> {
  const groups = await api.tabGroups.query(windowId === undefined ? {} : { windowId });
  return new Set(groups.filter((g) => g.shared === true).map((g) => g.id));
}

/** Like `sharedGroupIds`, but when the browser cannot say it returns `undefined` (callers refuse to act). */
export async function sharedGroupIdsOrUnknown(
  api: ChromeApi,
  windowId?: number
): Promise<Set<number> | undefined> {
  try {
    return await sharedGroupIds(api, windowId);
  } catch {
    return undefined;
  }
}

export const isGrouped = (tab: Pick<Tab, 'groupId'>): boolean =>
  tab.groupId !== undefined && tab.groupId !== TAB_GROUP_ID_NONE;

/** Whether `tab` sits in one of `shared`. */
export const inSharedGroup = (tab: Pick<Tab, 'groupId'>, shared: ReadonlySet<number>): boolean =>
  isGrouped(tab) && shared.has(tab.groupId as number);
