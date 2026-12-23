import type { ChromeApi, Tab } from '../../platform/chrome-api';
import { isHttpUrl } from '../url-key';
import { matchingRules } from './resolve';
import type { SiteRule } from './types';

/**
 * "Home URL" (§7.10, Arc's pinned-tab reset). Where "Back to home" would take this tab: a path on
 * the tab's OWN origin, from the most specific rule that has one. `undefined` when the tab is not
 * pinned, has no home, or is already there.
 */
export function homeTarget(tab: Tab, rules: readonly SiteRule[]): string | undefined {
  if (!tab.pinned || tab.incognito === true) return undefined;
  const url = tab.pendingUrl || tab.url;
  if (!isHttpUrl(url)) return undefined;
  const path = matchingRules(url, rules).find((r) => r.homeUrl !== undefined)?.homeUrl;
  if (path === undefined) return undefined;
  const from = new URL(url);
  const home = new URL(path, from.origin);
  if (home.origin !== from.origin || home.href === from.href) return undefined;
  return home.href;
}

/** Only ever called from a click. Reads the tab again: it may have moved on. */
export async function goHome(
  api: ChromeApi,
  tabId: number,
  rules: readonly SiteRule[]
): Promise<boolean> {
  const tab = await api.tabs.get(tabId);
  const url = homeTarget(tab, rules);
  if (url === undefined) return false;
  await api.tabs.update(tabId, { url });
  return true;
}
