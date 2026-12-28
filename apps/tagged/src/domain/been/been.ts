import type { ChromeApi, Tab } from '../../platform/chrome-api';
import { looseKey } from '../context/duplicates';
import type { PageMeta, TaggedDb } from '../db';
import { holdsNothing } from '../quotes/quotes';
import { workCollapseOptions } from '../settings';
import { isHttpUrl, matchKeyOf, normalisedKey } from '../url-key';
import { setDot } from './dot';

/** A page saved a while ago that was opened again (`tags-cxzb`). */
export const LONG_AGO_MS = 24 * 3_600_000;
/** Tabs Chrome brought back at its start: ids only. They were never gone, for the person. */
export const RESTORED_KEY = 'tagged.been.restored';

export interface BeenDeps {
  api: ChromeApi;
  db: TaggedDb;
  now: () => number;
  sites: { ready(): Promise<void>; isPrivateUrl(url: string): boolean };
}

const urlOf = (t: Tab) => t.url || t.pendingUrl || '';

/** The saved page for an address: that one, the same with other tracking codes, or the same work. */
export async function savedPage(deps: BeenDeps, url: string): Promise<PageMeta | undefined> {
  const ok = (p: PageMeta | undefined): p is PageMeta =>
    p !== undefined && !holdsNothing(p) && !deps.sites.isPrivateUrl(p.url);
  const own = await deps.db.pages.get(normalisedKey(url));
  if (ok(own)) return own;
  const u = new URL(url);
  const host = u.host.replace(/^www\./, '');
  const path = u.pathname.replace(/\/$/, '');
  const same = await deps.db.pages
    .where('key')
    .startsWithAnyOf(
      ['http://', 'https://'].flatMap((s) => [`${s}${host}${path}`, `${s}www.${host}${path}`])
    )
    .filter((p) => looseKey(p.url) === looseKey(url))
    .toArray();
  const collapse = await workCollapseOptions(deps.api);
  const work = collapse && matchKeyOf(url, collapse);
  if (work) same.push(...(await deps.db.pages.where('matchKey').equals(work).toArray()));
  return same.filter(ok).sort((a, b) => a.createdAt - b.createdAt)[0];
}

/** What to say about a tab's page, when it was saved long enough ago. */
export async function beenHere(deps: BeenDeps, tab: Tab): Promise<PageMeta | undefined> {
  await deps.sites.ready();
  const url = urlOf(tab);
  if (tab.incognito || !isHttpUrl(url) || deps.sites.isPrivateUrl(url)) return undefined;
  const page = await savedPage(deps, url);
  return page && deps.now() - page.createdAt > LONG_AGO_MS ? page : undefined;
}

async function wasRestored(api: ChromeApi, tabId: number): Promise<boolean> {
  const ids = (await api.storage.session.get(RESTORED_KEY))[RESTORED_KEY];
  if (!Array.isArray(ids) || !ids.includes(tabId)) return false;
  await api.storage.session.set({ [RESTORED_KEY]: ids.filter((id) => id !== tabId) });
  return true;
}

/** Puts the dot on a tab that came to a page saved before, and takes it off one that left it. */
export async function lookAtTab(deps: BeenDeps, tab: Tab): Promise<void> {
  const page = (await wasRestored(deps.api, tab.id)) ? undefined : await beenHere(deps, tab);
  // Open in another tab as well: it was never away.
  const elsewhere =
    page &&
    (await deps.api.tabs.query({})).some(
      (t) => t.id !== tab.id && !t.incognito && looseKey(urlOf(t)) === looseKey(urlOf(tab))
    );
  await setDot(deps.api, tab.id, page !== undefined && !elsewhere);
}

/** Registered at worker start. Only a change of address counts: a reload is not a visit. */
export function registerBeen(deps: BeenDeps, onStartup: (listener: () => void) => void) {
  let chain: Promise<unknown> = Promise.resolve();
  const enqueue = (work: () => Promise<unknown>) => {
    // A tab that closed meanwhile has no button to mark.
    chain = chain.then(work).catch(() => undefined);
  };
  deps.api.tabs.onUpdated((_id, change, tab) => {
    if (change.url !== undefined) enqueue(() => lookAtTab(deps, { ...tab, url: change.url }));
  });
  onStartup(() =>
    enqueue(async () => {
      const ids = (await deps.api.tabs.query({})).map((t) => t.id);
      await deps.api.storage.session.set({ [RESTORED_KEY]: ids });
    })
  );
  return { idle: () => chain };
}
