import { keepTogether, tagForName } from '../domain/about/keep';
import { plainTitle, type Related, relatedTo } from '../domain/about/related';
import { syncTitlesForPages } from '../domain/bookmarks';
import type { TaggedDb } from '../domain/db';
import { readGithubView } from '../domain/github/view';
import type { ProjectPart } from '../domain/history/adapters/project-adapters';
import { beginHistoryStep, finishHistoryStep } from '../domain/history/store';
import { workCollapseOptions } from '../domain/settings';
import type { SiteLookup } from '../domain/sites/registry';
import { hostOf } from '../domain/tags/site';
import { isHttpUrl, pageIdentityKeys } from '../domain/url-key';
import { workOptions } from '../domain/work/options';
import { collectPages, matchWorkspace, syncLinks, type WorkspacePage } from '../domain/workspaces';
import { MAX_WORKSPACE_NAME } from '../domain/workspaces/types';
import type { ChromeApi, Tab } from '../platform/chrome-api';
import type { LockManager } from '../platform/locks';
import { getOrCreateSessionId } from '../platform/session';
import type { Place } from './access';

/** The `about.*` messages (`tags-7e00`): what goes with a page. Only the two buttons do anything. */
export interface AboutItem {
  url: string;
  title: string;
  site: string;
  why: string;
  sure: boolean;
  open: boolean;
}

export type AboutAnswer =
  | {
      status: 'ok';
      page: { url: string; title: string; site: string };
      /** Connected: what a pull request links to is in the list as well. */
      github: boolean;
      /** For the workspace, if they are kept together. */
      name: string;
      items: AboutItem[];
    }
  | { status: 'none'; why: string };

export interface AboutMessages {
  /** Without an address: the page Tagged was opened over. */
  'about.get': { args: { url?: string }; result: AboutAnswer };
  'about.open': {
    args: { url: string; pages: string[] };
    result: { summary: string; step?: string };
  };
  'about.keep': {
    args: { url: string; name: string; pages: string[] };
    /** Without an id nothing was made, and the summary says why. */
    result: { summary: string; id?: string; step?: string };
  };
}

export interface AboutDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  sites: SiteLookup;
  isPrivate: (url: string) => boolean;
}

const MAX_PAGES = 50;
const NO_PAGE = 'Open a website first: there is no page to look at here.';
const PRIVATE = 'Tagged keeps nothing about private sites and windows, so it cannot look here.';
const count = (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`;
const isPage = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= 8192 && isHttpUrl(v);
const siteName = (url: string) => (hostOf(url) ?? '').replace(/^www\./, '');

export function createAboutHandlers<C extends { place?: Place }, D extends AboutDeps>(wire: {
  bad: () => Error;
  /** The page Tagged was opened over, or the last one before Tagged's own. */
  current: (deps: D, ctx: C | undefined) => Promise<Tab | undefined>;
  fromPrivate: (deps: D, ctx: C | undefined, url: string) => Promise<boolean>;
}) {
  const only = (raw: unknown, keys: string): Record<string, unknown> => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw wire.bad();
    if (Object.keys(raw).sort().join() !== keys) throw wire.bad();
    return raw as Record<string, unknown>;
  };

  const look = async (deps: D, url: string, title: string | undefined) => {
    await deps.sites.ready();
    const [pages, view, work, collapse] = await Promise.all([
      collectPages(deps.api, deps.db, deps.sites),
      readGithubView(deps),
      workOptions(deps.api),
      workCollapseOptions(deps.api),
    ]);
    const keys = pageIdentityKeys(url, collapse);
    const known: WorkspacePage | undefined = pages.find((p) =>
      pageIdentityKeys(p.url, collapse).some((k) => keys.includes(k))
    );
    const page = {
      url,
      title: known?.title || title || url,
      tagNames: known?.tagNames ?? [],
    };
    const github = work?.providers?.github === false ? undefined : view?.items;
    const found = relatedTo({ page, pages, github, work, isPrivate: deps.isPrivate });
    return { page, found, github: view !== undefined, work };
  };

  /** The ticked pages, of those Tagged itself listed: nothing else can be opened or kept. */
  const chosen = async (deps: D, ctx: C | undefined, url: unknown, pages: unknown) => {
    if (!isPage(url) || !Array.isArray(pages) || pages.length > MAX_PAGES) throw wire.bad();
    await deps.sites.ready();
    if (deps.isPrivate(url) || (await wire.fromPrivate(deps, ctx, url))) throw wire.bad();
    const seen = await look(deps, url, undefined);
    const picked: Related[] = seen.found.filter((f) => pages.includes(f.url));
    if (picked.length === 0) throw wire.bad();
    return { ...seen, picked };
  };

  return {
    async 'about.get'(raw: unknown, deps: D, ctx?: C): Promise<AboutAnswer> {
      const args = only(raw, raw && typeof raw === 'object' && 'url' in raw ? 'url' : '');
      let url = args.url;
      let title: string | undefined;
      if (url === undefined) {
        const tab = await wire.current(deps, ctx);
        if (tab?.incognito) return { status: 'none', why: PRIVATE };
        url = tab?.url || tab?.pendingUrl;
        title = tab?.title;
        if (!isPage(url)) return { status: 'none', why: NO_PAGE };
      }
      // A row of the list can be a page of Chrome or of Tagged.
      if (typeof url === 'string' && !isPage(url)) return { status: 'none', why: NO_PAGE };
      if (!isPage(url)) throw wire.bad();
      await deps.sites.ready();
      if (deps.isPrivate(url) || (await wire.fromPrivate(deps, ctx, url))) {
        return { status: 'none', why: PRIVATE };
      }
      const { page, found, github, work } = await look(deps, url, title);
      const name = plainTitle(page.url, page.title, work)
        .replace(/,? (pull request|issue) \d+$/, '')
        .split(/[:,]/)[0]
        ?.trim()
        .slice(0, MAX_WORKSPACE_NAME);
      return {
        status: 'ok',
        page: { url: page.url, title: page.title, site: siteName(page.url) },
        github,
        name: name ?? '',
        items: found.map(({ tabId, ...f }) => ({
          ...f,
          site: siteName(f.url),
          open: tabId !== undefined,
        })),
      };
    },

    async 'about.open'(raw: unknown, deps: D, ctx?: C) {
      const args = only(raw, 'pages,url');
      const { picked } = await chosen(deps, ctx, args.url, args.pages);
      const shut = picked.filter((p) => p.tabId === undefined);
      const already = picked.length - shut.length;
      const also = already ? ` ${already === 1 ? 'One was' : `${already} were`} open already.` : '';
      if (shut.length === 0) return { summary: 'They are open already.' };
      const windowId = (await wire.current(deps, ctx))?.windowId;
      const sessionId = await getOrCreateSessionId(deps.api);
      const parts = shut.map((p, i) => ({
        id: `op-${i}`,
        payload: {
          do: 'tab',
          action: 'open',
          url: p.url,
          title: p.title,
          sessionId,
          ...(windowId === undefined ? {} : { windowId }),
        } satisfies ProjectPart,
      }));
      const row = await beginHistoryStep(deps.db, {
        kind: 'workspaces.change',
        label: `Opened ${count(shut.length)}`,
        place: ctx?.place ?? 'dialog',
        at: deps.now(),
        urls: shut.map((p) => p.url),
        isPrivate: deps.isPrivate,
        parts,
      });
      const tabs: Record<string, { tabId: number }> = {};
      for (const [i, p] of shut.entries()) {
        const made = await deps.api.tabs
          .create({ url: p.url, active: false, ...(windowId === undefined ? {} : { windowId }) })
          .catch(() => undefined);
        if (made) tabs[`op-${i}`] = { tabId: made.id };
      }
      const n = Object.keys(tabs).length;
      const step =
        row &&
        (await finishHistoryStep(
          deps.db,
          row.id,
          Object.keys(tabs),
          `Opened ${count(n)}`,
          deps.locks,
          tabs
        ));
      return {
        summary: n ? `Opened ${count(n)}.${also}`.replace(/\.$/, '') : 'Could not open them.',
        ...(step ? { step: step.id } : {}),
      };
    },

    async 'about.keep'(raw: unknown, deps: D, ctx?: C) {
      const args = only(raw, 'name,pages,url');
      if (typeof args.name !== 'string' || args.name.length > 1000) throw wire.bad();
      if (!tagForName(args.name)) return { summary: 'Give it a name first.' };
      const { page, picked } = await chosen(deps, ctx, args.url, args.pages);
      const work = await workCollapseOptions(deps.api);
      const place = ctx?.place ?? 'dialog';
      const { db, locks, now, isPrivate } = deps;
      const kept = await keepTogether({ db, locks, now, isPrivate, work, place }, args.name, [
        page,
        ...picked,
      ]);
      if ('why' in kept) return { summary: kept.why };
      const { workspace, keys, step } = kept;
      await syncTitlesForPages(deps, keys).catch(() => undefined);
      await syncLinks(deps).catch(() => undefined);
      // The tag may be on other pages already: they are in it too.
      const pages = await collectPages(deps.api, db, deps.sites);
      const all = matchWorkspace(workspace, pages).matched.length;
      return {
        summary: `Made “${workspace.name}” with ${count(all)}. Anything you tag #${workspace.include[0]} joins it.`,
        id: workspace.id,
        ...(step ? { step } : {}),
      };
    },
  };
}
