import type { ChromeApi, Tab } from '../../platform/chrome-api';
import type { PageMeta, TaggedDb } from '../db';
import type { OpeningRow } from '../openings/store';
import { workCollapseOptions } from '../settings';
import { siteOf } from '../tags/site';
import { isHttpUrl, matchKeyOf, normalisedKey, stripCredentials } from '../url-key';

/**
 * Why a page is open (`tags-te99`): the pages that led to it and what it led to, from the opening
 * times Tagged wrote down (`openings/store.ts`) and, for a tab from before that, from what Chrome
 * still knows. Chrome forgets who opened a tab when it restarts; what was written down stays.
 *
 * A page that may not be shown (a private site, a private window) is never named, and the trail
 * does not pass through it: `hidden` says only that there was one.
 */
export type From = { title: string } | 'hidden' | 'unknown';

export interface TrailRow {
  key: string;
  url: string;
  title: string;
  site: string;
  /** Steps from the first page of the trail. */
  depth: number;
  /** The page that was asked about. */
  me?: true;
  state: 'open' | 'saved' | 'closed';
  tabId?: number;
  pinned?: boolean;
  tags: string[];
}

export interface Trail {
  /** The pages that led here, this page, and what it led to. */
  rows: TrailRow[];
  /** What opened this page. */
  from: From;
  /** What opened the first page of the trail. */
  start: From;
  /** When this page was opened, newest first. */
  times: number[];
  now: number;
}

export interface TrailDeps {
  api: ChromeApi;
  db: TaggedDb;
  now: () => number;
  isPrivate: (url: string) => boolean;
}

/** A page that opened hundreds of others is cut off here. */
export const MAX_TRAIL = 100;

interface Node {
  key: string;
  url: string;
}
type Opener = Node | 'hidden' | undefined;

const urlOf = (t: Tab) => t.url || t.pendingUrl || '';

export async function buildTrail(
  deps: TrailDeps,
  asked: { url: string; tabId?: number }
): Promise<Trail | null> {
  const { api, db, isPrivate } = deps;
  if (!isHttpUrl(asked.url) || isPrivate(asked.url)) return null;
  const [tabs, openings, pages, tags, collapse] = await Promise.all([
    api.tabs.query({ includePrivate: true }),
    db.openings.toArray(),
    db.pages.toArray(),
    db.tags.toArray(),
    workCollapseOptions(api),
  ]);
  const shown = (t: Tab) => !t.incognito && isHttpUrl(urlOf(t)) && !isPrivate(urlOf(t));
  const askedTab = tabs.find((t) => t.id === asked.tabId);
  if (askedTab?.incognito) return null;

  const me: Node = { key: normalisedKey(asked.url), url: stripCredentials(asked.url) };
  const tabById = new Map(tabs.map((t) => [t.id, t]));
  const tabByKey = new Map<string, Tab>();
  for (const t of askedTab ? [askedTab, ...tabs] : tabs) {
    if (!shown(t)) continue;
    const key = normalisedKey(urlOf(t));
    if (!tabByKey.has(key)) tabByKey.set(key, t);
  }
  const opened = new Map<string, OpeningRow>(openings.map((o) => [o.key, o]));
  const pageByKey = new Map<string, PageMeta>(pages.map((p) => [p.key, p]));
  const pageByWork = new Map<string, PageMeta>();
  for (const p of pages) {
    if (collapse && p.matchKey && !pageByWork.has(p.matchKey)) pageByWork.set(p.matchKey, p);
  }
  const pageOf = (n: Node) => {
    const work = collapse ? matchKeyOf(n.url, collapse) : undefined;
    return pageByKey.get(n.key) ?? (work ? pageByWork.get(work) : undefined);
  };
  const tagName = new Map(tags.map((t) => [t.id, t.name]));

  const openerOf = (key: string): Opener => {
    // The last time it had one: a restart opens every tab again, from nowhere.
    const last = [...(opened.get(key)?.entries ?? [])]
      .reverse()
      .find((e) => e.openerUrl && e.openerKey !== key);
    if (last?.openerUrl && last.openerKey) {
      return isPrivate(last.openerUrl) ? 'hidden' : { key: last.openerKey, url: last.openerUrl };
    }
    const id = tabByKey.get(key)?.openerTabId;
    const by = id === undefined ? undefined : tabById.get(id);
    if (!by || !isHttpUrl(urlOf(by))) return undefined;
    if (!shown(by)) return 'hidden';
    const from = { key: normalisedKey(urlOf(by)), url: stripCredentials(urlOf(by)) };
    return from.key === key ? undefined : from;
  };
  const titleOf = (n: Node) => {
    const page = pageOf(n);
    const plain = n.url.replace(/^https?:\/\//, '').replace(/\/$/, '');
    return page?.name?.trim() || tabByKey.get(n.key)?.title || page?.title.trim() || plain;
  };
  const from = (key: string): From => {
    const by = openerOf(key);
    if (by === undefined) return 'unknown';
    return by === 'hidden' ? by : { title: titleOf(by) };
  };
  const rowOf = (n: Node, depth: number): TrailRow => {
    const page = pageOf(n);
    const tab = tabByKey.get(n.key);
    return {
      key: n.key,
      url: n.url,
      title: titleOf(n),
      site: siteOf(n.url) ?? '',
      depth,
      state: tab ? 'open' : page ? 'saved' : 'closed',
      ...(tab ? { tabId: tab.id, pinned: tab.pinned } : {}),
      tags: (page?.tagIds ?? []).flatMap((id) => tagName.get(id) ?? []),
    };
  };

  // Two pages can have opened each other: every page is on the trail once.
  const seen = new Set([me.key]);
  const up: Node[] = [];
  for (let by = openerOf(me.key); by && by !== 'hidden' && !seen.has(by.key); ) {
    if (up.length === MAX_TRAIL) break;
    seen.add(by.key);
    up.unshift(by);
    by = openerOf(by.key);
  }

  const children = new Map<string, Node[]>();
  const known = new Map<string, Node>();
  for (const o of openings) if (!isPrivate(o.url)) known.set(o.key, { key: o.key, url: o.url });
  for (const [key, t] of tabByKey) known.set(key, { key, url: stripCredentials(urlOf(t)) });
  for (const n of known.values()) {
    const by = openerOf(n.key);
    if (by && by !== 'hidden') children.set(by.key, [...(children.get(by.key) ?? []), n]);
  }
  const down: TrailRow[] = [];
  const follow = (key: string, depth: number) => {
    for (const n of children.get(key) ?? []) {
      if (seen.has(n.key) || down.length >= MAX_TRAIL) continue;
      seen.add(n.key);
      const row = rowOf(n, depth);
      // One that was closed and not saved is over; what it led to in turn may still be here.
      if (row.state !== 'closed') down.push(row);
      follow(n.key, row.state === 'closed' ? depth : depth + 1);
    }
  };
  follow(me.key, up.length + 1);

  return {
    rows: [
      ...up.map((n, i) => rowOf(n, i)),
      {
        ...rowOf(me, up.length),
        ...(askedTab ? { state: 'open' as const, tabId: askedTab.id } : {}),
        me: true,
      },
      ...down,
    ],
    from: from(me.key),
    start: from(up[0]?.key ?? me.key),
    times: (opened.get(me.key)?.entries ?? []).map((e) => e.at).reverse(),
    now: deps.now(),
  };
}

/** The address of a page that is on somebody's trail, when it may be opened again. */
export async function trailUrl(deps: TrailDeps, key: string): Promise<string | undefined> {
  const own = await deps.db.openings.get(key);
  let url = own?.url;
  if (!url) {
    const rows = await deps.db.openings.toArray();
    url = rows.flatMap((r) => r.entries).find((e) => e.openerKey === key)?.openerUrl;
  }
  return url && isHttpUrl(url) && !deps.isPrivate(url) ? url : undefined;
}
