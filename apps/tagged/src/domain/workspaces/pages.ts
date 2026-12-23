import type { ChromeApi, Tab } from '../../platform/chrome-api';
import type { TaggedDb } from '../db';
import { resolveArchive } from '../palette';
import { workCollapseOptions } from '../settings';
import type { SiteLookup } from '../sites/registry';
import { isHttpUrl, normalisedKey, pageIdentityKeys } from '../url-key';

/** A page a workspace can match: saved, open, or both. Private and incognito pages never appear. */
export interface WorkspacePage {
  key: string;
  url: string;
  title: string;
  tagNames: string[];
  updatedAt: number;
  /** Set when the page is open in a normal window. */
  tab?: Tab;
}

interface Group {
  keys: Set<string>;
  records: ReturnType<typeof resolveArchive>;
}

export async function collectPages(
  api: ChromeApi,
  db: TaggedDb,
  sites: Pick<SiteLookup, 'ready' | 'isPrivateUrl'>
): Promise<WorkspacePage[]> {
  await sites.ready();
  const [pages, tags, tabs, collapse] = await Promise.all([
    db.pages.toArray(),
    db.tags.toArray(),
    api.tabs.query({}),
    workCollapseOptions(api),
  ]);
  const visible = pages.filter((p) => isHttpUrl(p.url) && !sites.isPrivateUrl(p.url));
  // Records of one page (a PR and its `/files`) share an identity key: they are one page with the
  // union of their tags, so an exclude tag on any of them wins.
  const groups = new Map<string, Group>();
  for (const { page, tagNames } of resolveArchive(visible, tags)) {
    const keys = new Set([page.key, ...pageIdentityKeys(page.url, collapse)]);
    const merged: Group = { keys, records: [{ page, tagNames }] };
    for (const other of new Set([...keys].flatMap((k) => groups.get(k) ?? []))) {
      for (const k of other.keys) keys.add(k);
      merged.records.push(...other.records);
    }
    for (const k of keys) groups.set(k, merged);
  }
  const out = new Map<string, WorkspacePage>();
  // Identity key -> page key, so an open `/pull/1/files` tab is the saved PR, not a second page.
  const alias = new Map<string, string>();
  for (const { keys, records } of new Set(groups.values())) {
    // The base record (the one the others resolve to) stands for the page, else the newest.
    const base = records.find(({ page }) =>
      records.every((r) => pageIdentityKeys(r.page.url, collapse).includes(page.key))
    );
    const newest = [...records].sort((a, b) => b.page.updatedAt - a.page.updatedAt)[0];
    const { page } = (base ?? newest) as (typeof records)[number];
    out.set(page.key, {
      key: page.key,
      url: page.url,
      title: page.title,
      tagNames: [...new Set(records.flatMap((r) => r.tagNames))],
      updatedAt: Math.max(...records.map((r) => r.page.updatedAt)),
    });
    for (const k of keys) alias.set(k, page.key);
  }
  for (const tab of tabs) {
    const url = tab.url || tab.pendingUrl;
    if (tab.incognito === true || !isHttpUrl(url) || sites.isPrivateUrl(url)) continue;
    const found = pageIdentityKeys(url, collapse)
      .map((k) => alias.get(k))
      .find((k) => k !== undefined);
    const page = found === undefined ? undefined : out.get(found);
    if (page) {
      page.tab ??= tab;
    } else {
      // An open page nothing was saved about has no tags, so no workspace can match it.
      const key = normalisedKey(url);
      out.set(key, { key, url, title: tab.title || url, tagNames: [], updatedAt: 0, tab });
    }
  }
  return [...out.values()].sort((a, b) => b.updatedAt - a.updatedAt || a.key.localeCompare(b.key));
}
