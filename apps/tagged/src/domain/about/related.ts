import type { RecogniseOptions } from '@tag-manager/url';
import { recogniseWorkObject } from '@tag-manager/url';
import { itemUrl, lookupRef } from '../github/ref';
import type { GithubItem } from '../github/types';
import { sameTag } from '../tags/match';
import { fold } from '../tags/names';
import { isHttpUrl, pageIdentityKeys } from '../url-key';
import { tidyTitle } from '../work/chip';
import type { WorkspacePage } from '../workspaces/pages';

/** A page that goes with another one, and why Tagged thinks so. */
export interface Related {
  url: string;
  title: string;
  why: string;
  /** Strong enough to start ticked. */
  sure: boolean;
  /** Set when it is open in a normal window. */
  tabId?: number;
}

export interface AboutInput {
  page: { url: string; title: string; tagNames: readonly string[] };
  /** Saved and open pages, newest first, never private ones (`collectPages`). */
  pages: readonly WorkspacePage[];
  /** What the GitHub connection holds already. Nothing when it is not connected. */
  github?: ReadonlyMap<string, GithubItem> | undefined;
  work: RecogniseOptions | undefined;
  isPrivate: (url: string) => boolean;
}

const MAX_SIMILAR = 3;
const MAX_NUMBER = 5;
const MAX_LINKED = 12;
/** Words that say nothing about what a page is about. */
const PLAIN = new Set(
  'about from with your this that into pull request requests issue issues page pages search words github'.split(
    ' '
  )
);

const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, '');

/** A title without what its website adds to every page. */
export function plainTitle(url: string, title: string, work: RecogniseOptions | undefined): string {
  const object = work && recogniseWorkObject(url, title, work);
  return (object && tidyTitle(object, title)) || title;
}

function wordsOf(url: string, title: string, work: RecogniseOptions | undefined): Set<string> {
  const host = hostOf(url);
  return new Set(
    fold(plainTitle(url, title, work))
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length > 4 && !PLAIN.has(w) && !/^\d+$/.test(w) && !host.includes(w))
  );
}

/** What GitHub says goes with the page. Every one of these is written down there, so all are sure. */
function linked({ page, github, work, isPrivate }: AboutInput): Omit<Related, 'tabId'>[] {
  if (!github || !work) return [];
  const same = (url: string) => lookupRef(url, work, isPrivate)?.key;
  const own = same(page.url);
  const item = own === undefined ? undefined : github.get(own);
  const out: Omit<Related, 'tabId'>[] = [];
  const add = (url: string, title: string, why: string) =>
    out.push({ url, title, why, sure: true });
  const nameOf = (url: string) => {
    const key = same(url);
    const known = key === undefined ? undefined : github.get(key);
    if (known?.title) return known.title;
    const { hostname, pathname } = new URL(url);
    if (key !== undefined)
      return key.replace('#', ` ${known?.kind === 'pr' ? 'pull request ' : '#'}`);
    const last = decodeURIComponentSafe(pathname.split('/').filter(Boolean).at(-1) ?? '');
    return last ? `${last}, ${hostname}` : hostname;
  };
  const closes = item?.closes ?? [];
  const links = item?.links ?? [];
  for (const url of closes) add(url, nameOf(url), 'It closes this issue');
  for (const url of links)
    if (!closes.includes(url)) add(url, nameOf(url), 'Linked in its description');
  if (item?.preview)
    add(item.preview, `Preview of pull request ${item.number}`, 'Its preview site');
  const issues = new Set([...closes, ...links].map(same).filter((k) => k !== undefined));
  const keys = pageIdentityKeys(page.url, work);
  const isPage = (url: string) => pageIdentityKeys(url, work).some((k) => keys.includes(k));
  for (const other of github.values()) {
    if (other.key === own || other.kind !== 'pr' || other.movedTo || other.unavailable) continue;
    const url = itemUrl(other.repo, other.number);
    if (other.closes?.some(isPage)) add(url, nameOf(url), 'It closes this issue');
    else if (other.links?.some(isPage)) add(url, nameOf(url), 'Its description links here');
    else if (
      [...(other.closes ?? []), ...(other.links ?? [])].some((u) => {
        const key = same(u);
        return key !== undefined && key !== own && issues.has(key);
      }) ||
      other.tickets?.some((t) => item?.tickets?.includes(t))
    )
      add(url, nameOf(url), 'Mentions the same issue');
  }
  return out.slice(0, MAX_LINKED);
}

function decodeURIComponentSafe(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/**
 * Everything that goes with a page, the sure ones first: what GitHub links it to, then pages with
 * the same tags, similar titles or the same number in them. Only a list: nothing is added.
 */
export function relatedTo(input: AboutInput): Related[] {
  const { page, pages, work, isPrivate } = input;
  const own = new Set(pageIdentityKeys(page.url, work));
  const others = pages.filter(
    (p) =>
      isHttpUrl(p.url) &&
      !isPrivate(p.url) &&
      !pageIdentityKeys(p.url, work).some((k) => own.has(k))
  );
  const site = hostOf(page.url);
  const words = wordsOf(page.url, page.title, work);
  const sharedTags = (p: WorkspacePage) =>
    p.tagNames.filter((t) => page.tagNames.some((own) => sameTag(own, t)));
  const similar = others
    .map((p) => {
      const same = [...wordsOf(p.url, p.title, work)].filter((w) => words.has(w)).length;
      const score = sharedTags(p).length * 2 + Number(hostOf(p.url) === site) + same * 2;
      return { p, score };
    })
    .filter(({ score }) => score > 1)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_SIMILAR)
    .map(({ p }) => p);
  const number = /\d{3,}/.exec(new URL(page.url).pathname)?.[0];
  const has = number && new RegExp(`(^|\\D)${number}(\\D|$)`);
  const numbered = has
    ? others
        .filter((p) => has.test(p.title) || has.test(new URL(p.url).pathname))
        .slice(0, MAX_NUMBER)
    : [];

  const out: Related[] = [];
  const seen = new Set<string>(own);
  const add = (found: Related) => {
    // One page saved under http and https is one page here.
    const keys = [...pageIdentityKeys(found.url, work), found.url.replace(/^\w+:/, '')];
    if (keys.some((k) => seen.has(k))) return;
    for (const k of keys) seen.add(k);
    out.push(found);
  };
  for (const found of linked(input)) {
    if (!isHttpUrl(found.url) || isPrivate(found.url)) continue;
    // A page you have goes by the name you know it by.
    const keys = pageIdentityKeys(found.url, work);
    const mine = others.find((p) => pageIdentityKeys(p.url, work).some((k) => keys.includes(k)));
    add(mine ? { ...found, ...shown(mine) } : found);
  }
  for (const p of [...similar, ...numbered]) {
    const tags = sharedTags(p);
    add({
      ...shown(p),
      why: tags.length
        ? `Also tagged ${tags.map((t) => `#${t}`).join(' ')}`
        : hostOf(p.url) === site
          ? 'Same website'
          : 'Similar title',
      sure: tags.length > 0,
    });
  }
  return out.sort((a, b) => Number(b.sure) - Number(a.sure));
}

const shown = (p: WorkspacePage) => ({
  url: p.url,
  title: p.title,
  ...(p.tab ? { tabId: p.tab.id } : {}),
});
