import type { ChromeApi, Tab } from '../../platform/chrome-api';
import { normalisedKey } from '../url-key';

export type CloseOutcome = 'closed' | 'gone' | 'changed' | { error: string };

/** Is `tab` still the page we bookmarked, and still fair game to close? */
export function isSamePage(
  tab: Tab,
  normalisedUrl: string,
  options: { allowPinned: boolean; requireInactive?: boolean }
): boolean {
  if (tab.url === undefined || tab.url === '' || normalisedKey(tab.url) !== normalisedUrl) {
    return false;
  }
  // A tab that is loading something else has already navigated away.
  if (tab.pendingUrl !== undefined && normalisedKey(tab.pendingUrl) !== normalisedUrl) return false;
  if (tab.pinned && !options.allowPinned) return false;
  // A tab the user is looking at must not vanish on a late retry.
  if (options.requireInactive && tab.active) return false;
  return true;
}

/**
 * The only way Tagged closes a tab: re-read it immediately before `tabs.remove` and close it only
 * if it is still on the bookmarked page. The user may have navigated or pinned it since the
 * bookmark was written; a closed tab can't be taken back.
 *  - 'gone': it closed on its own.
 *  - 'changed': it navigated (or was pinned); it is left open.
 */
export async function closeIfUnchanged(
  api: ChromeApi,
  tabId: number,
  normalisedUrl: string,
  options: { allowPinned: boolean; requireInactive?: boolean }
): Promise<CloseOutcome> {
  let tab: Tab;
  try {
    tab = await api.tabs.get(tabId);
  } catch {
    return 'gone';
  }
  if (!isSamePage(tab, normalisedUrl, options)) return 'changed';
  try {
    await api.tabs.remove(tabId);
    return 'closed';
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
