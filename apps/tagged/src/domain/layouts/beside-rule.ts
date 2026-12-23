/**
 * The site rule "open beside" (§7.15): a page that opens in a new tab from the tab on screen is put
 * in a split next to it. Only new tabs, only once each, and only where the browser can split.
 * Every refusal and the undo are `openBeside`'s.
 */

import type { ChromeApi, Tab } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import { matchingRules } from '../sites/resolve';
import type { SiteRule } from '../sites/types';
import { isHttpUrl } from '../url-key';
import { canSplit, splitIdOf } from './panes';
import { openBeside } from './split';

export interface BesideRuleDeps {
  api: ChromeApi;
  locks: LockManager;
  sites: { ready(): Promise<unknown>; rules(): readonly SiteRule[] };
}

const wants = (url: string, rules: readonly SiteRule[]) =>
  matchingRules(url, rules).find((r) => r.openBeside !== undefined)?.openBeside === true;

/** Whether the tab was put beside its opener. */
async function place(deps: BesideRuleDeps, tab: Tab, url: string): Promise<boolean> {
  await deps.sites.ready();
  const rules = deps.sites.rules();
  if (!wants(url, rules) || tab.openerTabId === undefined) return false;
  const opener = await deps.api.tabs.get(tab.openerTabId);
  const from = opener.url ?? '';
  // Links within a site that opens beside are not split off from each other.
  if (!isHttpUrl(from) || wants(from, rules)) return false;
  const now = await deps.api.tabs.get(tab.id);
  if (now.windowId !== opener.windowId || splitIdOf(opener) !== undefined) return false;
  // Neither on screen: there is nothing to put it beside.
  if (!opener.active && !now.active) return false;
  // A link opened in the background stays there: splitting must not bring it forward.
  return (await openBeside(deps, opener.id, { tabId: tab.id }, { quiet: true })).status === 'done';
}

/**
 * Subscribes synchronously (§7.16 rule 4); returns the unsubscribe. `took(tabId)` says whether this
 * rule placed the tab: "Open in" routing asks it first, so a tab gets one or the other, never both
 * and never neither (beside first).
 */
export function registerBesideRule(deps: BesideRuleDeps) {
  // A tab is looked at once, when it first has a web address. A worker that dies in between does
  // nothing for that tab.
  const fresh = new Set<number>();
  const placed = new Map<number, Promise<boolean>>();
  const look = (tab: Tab) => {
    const url = tab.url || tab.pendingUrl;
    if (!url || !fresh.has(tab.id)) return;
    // The blank page a new tab starts on is not yet where it is going.
    if (url === 'about:blank') return;
    fresh.delete(tab.id);
    if (!isHttpUrl(url) || !canSplit(deps.api)) return;
    placed.set(
      tab.id,
      place(deps, tab, url).catch((e) => {
        console.error('[tagged] open beside failed', e instanceof Error ? e.name : e);
        return false;
      })
    );
  };
  const created = deps.api.tabs.onCreated((tab) => {
    if (tab.openerTabId === undefined || tab.pinned || tab.incognito === true) return;
    fresh.add(tab.id);
    look(tab);
  });
  const updated = deps.api.tabs.onUpdated((_id, _info, tab) => look(tab));
  const removed = deps.api.tabs.onRemoved((id) => {
    fresh.delete(id);
    placed.delete(id);
  });
  const stop = () => {
    created();
    updated();
    removed();
  };
  return Object.assign(stop, { took: (tabId: number) => placed.get(tabId) });
}
