import type { TaggedDb } from '../domain/db';
import { resplit } from '../domain/layouts/pairs';
import { focusTab } from '../domain/mru';
import { bringBackOpened } from '../domain/old/old';
import { recordRetrieval } from '../domain/retrieval';
import { readSection, workCollapseOptions } from '../domain/settings';
import { pageIdentityKeys } from '../domain/url-key';
import type { ChromeApi, Tab } from '../platform/chrome-api';

/**
 * Reopening a saved page from search: the one place a retrieval is recorded (M2-2).
 *
 * A retrieval is reopening a page that is NOT currently open. If the page turns out to be open
 * (the result list was stale, or it was opened by hand a moment ago), this jumps to that tab and
 * records nothing: jumping to an open tab is not a retrieval, and never creates a duplicate tab.
 * The caller supplies the page KEY; the URL always comes from our own database, never from the
 * caller (a palette client or the omnibox), so no caller can make the worker open an arbitrary URL.
 */

export interface OpenDeps {
  api: ChromeApi;
  db: TaggedDb;
  now: () => number;
  /** A page on a private site is not searchable and is never opened from the archive (§7.16 rule 5). */
  isPrivate: (url: string) => boolean;
  /** Waits until `isPrivate` can answer (the site rules are read). */
  ready?: () => Promise<void>;
}

export interface OpenArchiveOptions {
  /** Open the tab in the foreground (default) or the background. */
  active?: boolean;
  /**
   * Reuse the active tab of the focused window when it is the new-tab page, instead of opening
   * another tab. It never navigates any other page away (omnibox `currentTab`).
   */
  reuseNewTabPage?: boolean;
  /** How to open the page when it is not open yet (split view's "open beside"). */
  create?: (url: string) => Promise<Tab>;
}

export type OpenArchiveResult =
  | { status: 'not-found' }
  /** The stored URL is not http(s): nothing is opened. */
  | { status: 'unsupported' }
  | { status: 'jumped'; tabId: number; url: string }
  | { status: 'opened'; tabId: number; url: string; counted: boolean };

const NEW_TAB_URLS = new Set([
  'chrome://newtab/',
  'chrome://new-tab-page/',
  'chrome-search://local-ntp/local-ntp.html',
  'about:newtab',
]);

/** Whether a tab shows the browser's own new-tab page (so a page can open in it without losing anything). */
export function isNewTabPage(tab: Pick<Tab, 'url' | 'pendingUrl'> | undefined): boolean {
  if (!tab) return false;
  const url = tab.pendingUrl || tab.url || '';
  return NEW_TAB_URLS.has(url);
}

const isHttp = (url: string): boolean => {
  try {
    return ['http:', 'https:'].includes(new URL(url).protocol);
  } catch {
    return false;
  }
};

export async function openArchivePage(
  deps: OpenDeps,
  key: string,
  options: OpenArchiveOptions = {}
): Promise<OpenArchiveResult> {
  const { api, db } = deps;
  await deps.ready?.();
  const page = await db.pages.get(key);
  if (!page || deps.isPrivate(page.url)) return { status: 'not-found' };
  if (!isHttp(page.url)) return { status: 'unsupported' };

  // "One PR = one page" (§7.17): jump when an open tab shares an identity key with the stored
  // page — its strict key, or (with the Developer collapse on) the work-object base's key —
  // so a stashed PR base finds an open `/files` tab instead of opening a second tab, and a
  // stashed sub-page finds the open base or a sibling sub-page (review #2). The stored key is
  // always in the set, so this is a strict superset of the old strict-key jump.
  const collapse = await workCollapseOptions(api);
  const pageKeys = new Set([page.key, ...pageIdentityKeys(page.url, collapse)]);
  const tabs = await api.tabs.query({});
  const open = tabs.find((t) => {
    const url = t.url || t.pendingUrl;
    if (!url) return false;
    return pageIdentityKeys(url, collapse).some((k) => pageKeys.has(k));
  });
  if (open) {
    if (options.active !== false) await focusTab(api, open.id);
    await bringBackOpened(deps, page.key);
    return { status: 'jumped', tabId: open.id, url: page.url };
  }

  const active = options.active ?? true;
  let tab: Tab | undefined;
  if (options.reuseNewTabPage && active) {
    const [current] = await api.tabs.query({
      active: true,
      lastFocusedWindow: true,
      includePrivate: true,
    });
    if (current && isNewTabPage(current)) {
      tab = await api.tabs.update(current.id, { url: page.url });
    }
  }
  tab ??= await (options.create?.(page.url) ?? api.tabs.create({ url: page.url, active }));
  // Its split partner may be open already: put the two back together (§7.15).
  await resplit(api, db, [tab.id]);

  await bringBackOpened(deps, page.key);
  const { retrievalCounter } = await readSection(api, 'search');
  const { counted } = await recordRetrieval(db, page.key, deps.now(), {
    enabled: retrievalCounter,
    private: deps.isPrivate(page.url) || tab.incognito === true,
  });
  return { status: 'opened', tabId: tab.id, url: page.url, counted };
}
