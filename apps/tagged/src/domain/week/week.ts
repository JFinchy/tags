import type { ChromeApi } from '../../platform/chrome-api';
import { LATER_KEY } from '../context/news-later';
import type { PageMeta, TagColor, TaggedDb } from '../db';
import { readRetrievalStats, systemTimeZone } from '../retrieval';
import { addWeeks, localDate, parseYmd, type WeekStart, weekStartOf } from '../retrieval/weeks';
import type { SiteRule } from '../sites/types';
import { effectiveColors, sameTag, tagCovers } from '../tags/match';
import { normalisedKey } from '../url-key';

/** What came of a week of saving (`tags-olsw`). Counted from what is there anyway, on this device. */
export interface WeekPage {
  key: string;
  url: string;
  title: string;
  site: string;
}
export interface Week {
  /** Its Monday. On a Monday it is the week that just ended, else the running one. */
  start: WeekStart;
  ended: boolean;
  saved: number;
  /** The same number as Settings, Search shows for that week. */
  found: number;
  closed: number;
  paidOff: Array<WeekPage & { times: number }>;
  unopened: Array<WeekPage & { addedAt: number; words?: number }>;
  emptyTags: Array<{ id: string; name: string; color: TagColor; emoji?: string }>;
  now: number;
}
export interface WeekDeps {
  api: ChromeApi;
  db: TaggedDb;
  now: () => number;
  isPrivate: (url: string) => boolean;
  rules: () => readonly SiteRule[];
}

const SHOWN = 5;
const LATER_MS = 10 * 60_000;
/** A tag the person keeps although it is empty, in the list of what was put off. */
export const keptId = (tagId: string) => `week:keep:${tagId}`;

export const isMonday = (now: number, timeZone = systemTimeZone()) => {
  const { y, m, d } = localDate(now, timeZone);
  const monday = parseYmd(weekStartOf(now, timeZone));
  return monday?.y === y && monday.m === m && monday.d === d;
};

const newest = <T>(list: T[], at: (item: T) => number) =>
  list.sort((a, b) => at(b) - at(a)).slice(0, SHOWN);

/** Tags no page has, and that nothing else needs: a workspace, a site rule, or a tag under it. */
async function emptyTags(deps: WeekDeps, pages: PageMeta[]): Promise<Week['emptyTags']> {
  const [tags, spaces, later] = await Promise.all([
    deps.db.tags.toArray(),
    deps.db.workspaces.toArray(),
    deps.db.meta.get(LATER_KEY),
  ]);
  const colors = effectiveColors(tags);
  const used = new Set(pages.flatMap((p) => p.tagIds));
  const kept = (later?.value ?? {}) as Record<string, unknown>;
  const needed = [
    ...spaces.flatMap((w) => [...w.include, ...w.exclude]),
    ...deps.rules().flatMap((r) => r.defaultTags ?? []),
  ];
  return tags
    .filter(
      (t) =>
        !used.has(t.id) &&
        !Object.hasOwn(kept, keptId(t.id)) &&
        !needed.some((n) => sameTag(n, t.name)) &&
        !tags.some((o) => o.id !== t.id && tagCovers(t.name, o.name))
    )
    .map(({ id, name, color, emoji }) => ({
      id,
      name,
      color: colors[name] ?? color,
      ...(emoji ? { emoji } : {}),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function readWeek(deps: WeekDeps, timeZone = systemTimeZone()): Promise<Week> {
  const now = deps.now();
  const current = weekStartOf(now, timeZone);
  const ended = isMonday(now, timeZone);
  const start = ended ? addWeeks(current, -1) : current;
  // In the person's own days, so that a change of the clock does not move a page to another week.
  const inWeek = (at: number) => weekStartOf(at, timeZone) === start;

  const [all, stats, log, reading, openings, tabs] = await Promise.all([
    deps.db.pages.toArray(),
    readRetrievalStats(deps.db, now, timeZone),
    deps.db.shelfLog.toArray(),
    deps.db.reading.filter((r) => r.status === 'unread').toArray(),
    deps.db.openings.toArray(),
    deps.api.tabs.query({}),
  ]);
  const pages = all.filter((p) => p.source !== 'adopted' && !deps.isPrivate(p.url));
  const byKey = new Map(pages.map((p) => [p.key, p]));
  const opened = new Map(openings.map((o) => [o.key, o.entries.map((e) => e.at)]));
  const open = new Set(tabs.map((t) => normalisedKey(t.url || t.pendingUrl || '')));
  const show = (p: PageMeta): WeekPage => ({
    key: p.key,
    url: p.url,
    title: p.name?.trim() || p.title || p.url,
    site: new URL(p.url).hostname.replace(/^www\./, ''),
  });

  const paid = pages.flatMap((p) => {
    if (p.retrievals < 1) return [];
    const at = opened
      .get(p.key)
      ?.filter((t) => inWeek(t) && t > p.createdAt + LATER_MS)
      .at(-1);
    return at === undefined ? [] : [{ p, at }];
  });
  const waiting = reading.flatMap((r) => {
    const p = byKey.get(r.key);
    const since = opened.get(r.key)?.some((t) => t > r.addedAt + LATER_MS);
    return p && !r.openedAt && !since && !open.has(r.key) ? [{ p, r }] : [];
  });
  return {
    start,
    ended,
    saved: pages.filter((p) => inWeek(p.createdAt)).length,
    found: stats.recent.find((w) => w.weekStart === start)?.count ?? 0,
    closed: log
      .filter((l) => inWeek(l.shelvedAt) && !l.undoneAt && !l.interrupted)
      .reduce((n, l) => n + (l.tabCount ?? 1), 0),
    paidOff: newest(paid, (x) => x.at).map(({ p }) => ({ ...show(p), times: p.retrievals })),
    unopened: newest(waiting, (x) => x.r.addedAt).map(({ p, r }) => ({
      ...show(p),
      addedAt: r.addedAt,
      ...(r.words ? { words: r.words } : {}),
    })),
    emptyTags: await emptyTags(deps, all),
    now,
  };
}
