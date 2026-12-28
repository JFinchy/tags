import { type ChromeApi, TAB_GROUP_ID_NONE, type Tab } from '../../platform/chrome-api';
import { normalisedKey } from '../url-key';
import { removeTab } from './remove';

export type CloseOutcome = 'closed' | 'gone' | 'changed' | 'asking' | { error: string };

/** What must still hold at the moment of closing, beyond "same page". */
export interface CloseGuards {
  allowPinned: boolean;
  /** A tab an Undo just opened may not have reached its page yet: nothing in it can be lost. */
  allowLoading?: boolean;
  requireInactive?: boolean;
  /** The tab must not be playing sound (Shelf). */
  requireSilent?: boolean;
  /** The tab must not be in a tab group (Shelf shelves groups as a unit in M2b). */
  requireUngrouped?: boolean;
}

/** Is `tab` still the page we bookmarked, and still fair game to close? */
export function isSamePage(tab: Tab, normalisedUrl: string, options: CloseGuards): boolean {
  const url = tab.url || (options.allowLoading ? tab.pendingUrl : undefined);
  if (!url || normalisedKey(url) !== normalisedUrl) {
    return false;
  }
  // A tab that is loading something else has already navigated away.
  if (tab.pendingUrl !== undefined && normalisedKey(tab.pendingUrl) !== normalisedUrl) return false;
  if (tab.pinned && !options.allowPinned) return false;
  // A tab the user is looking at must not vanish on a late retry.
  if (options.requireInactive && tab.active) return false;
  if (options.requireSilent && tab.audible === true) return false;
  if (options.requireUngrouped && tab.groupId !== undefined && tab.groupId !== TAB_GROUP_ID_NONE) {
    return false;
  }
  return true;
}

/**
 * The only way Tagged closes a tab: re-read it immediately before `tabs.remove` and close it only
 * if it is still on the bookmarked page. The user may have navigated or pinned it since the
 * bookmark was written; a closed tab can't be taken back.
 *  - 'gone': it closed on its own.
 *  - 'changed': it navigated (or was pinned); it is left open.
 *  - 'asking': the page holds the close behind "Leave site?", now or from an earlier try; it is
 *    not removed again (see `removeTab`), and may still close.
 */
export async function closeIfUnchanged(
  api: ChromeApi,
  tabId: number,
  normalisedUrl: string,
  options: CloseGuards
): Promise<CloseOutcome> {
  let tab: Tab;
  try {
    tab = await api.tabs.get(tabId);
  } catch {
    return 'gone';
  }
  if (!isSamePage(tab, normalisedUrl, options)) return 'changed';
  try {
    return await removeTab(api, tabId);
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
