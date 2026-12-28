import { type RecogniseOptions, recogniseWorkObject, type WorkKind } from '@tag-manager/url';
import type { ChromeApi } from '../../platform/chrome-api';
import type { TaggedDb } from '../db';
import type { MruTracker } from '../mru';
import { isMailSite } from '../suspend/protect';
import { isHttpUrl, normalisedKey, stripCredentials } from '../url-key';
import { workOptions } from '../work/options';
import { startOfDay } from './clock';

/**
 * "What I did today" (`tags-73st`): the pages used today, sorted by kind, as text to paste. Built
 * from what Tagged knows anyway, on this device, and handed to nobody: it is shown to the person
 * and that is all. Private sites, private windows and mail are left out.
 */
export const DAY_KINDS = [
  'Pull requests',
  'Issues and tickets',
  'Decisions',
  'Design',
  'Sites and dashboards',
  'Read',
] as const;
export type DayKind = (typeof DAY_KINDS)[number];

export interface DayPage {
  url: string;
  title: string;
  kind: DayKind;
}

export const NOTHING_TODAY = 'Nothing yet today.';

const WORK_KIND: Partial<Record<WorkKind, DayKind>> = {
  pr: 'Pull requests',
  mr: 'Pull requests',
  issue: 'Issues and tickets',
  ticket: 'Issues and tickets',
  story: 'Issues and tickets',
  task: 'Issues and tickets',
  'sentry-issue': 'Issues and tickets',
  preview: 'Sites and dashboards',
};

function kindOf(url: URL, title: string, work: WorkKind | undefined): DayKind {
  const known = work && WORK_KIND[work];
  if (known) return known;
  if (/\b(adrs?|decisions?)\b/i.test(`${url.pathname.replaceAll('_', ' ')} ${title}`)) {
    return 'Decisions';
  }
  const host = url.hostname;
  if (/(^|\.)figma\.com$/.test(host)) return 'Design';
  if (
    /^(localhost|127\.0\.0\.1|\[::1\])$|\.localhost$/.test(host) ||
    /(^|[.-])(staging|preview|grafana|status|dashboard)([.-]|$)/.test(host)
  ) {
    return 'Sites and dashboards';
  }
  return 'Read';
}

/** One line each, whatever is in a page's title. */
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
const address = (url: string) => {
  const u = new URL(url);
  return `${u.host}${u.pathname === '/' ? '' : u.pathname}`;
};

export interface TodayDeps {
  api: ChromeApi;
  db: TaggedDb;
  mru: Pick<MruTracker, 'activations'>;
  now: () => number;
  isPrivate: (url: string) => boolean;
}

/** The pages used since the day began: of each kind the last used first. */
export async function pagesToday(deps: TodayDeps): Promise<DayPage[]> {
  const since = startOfDay(deps.now());
  const [tabs, fronted, openings, options] = await Promise.all([
    deps.api.tabs.query({}),
    deps.mru.activations(),
    deps.db.openings.toArray(),
    workOptions(deps.api),
  ]);
  const used: Array<{ url: string; title?: string | undefined; at: number }> = [];
  const open = new Set<string>();
  for (const tab of tabs) {
    const url = tab.url || tab.pendingUrl;
    if (tab.incognito || !isHttpUrl(url)) continue;
    open.add(normalisedKey(url));
    used.push({
      url,
      title: tab.title,
      at: Math.max(tab.lastAccessed ?? 0, fronted.get(tab.id) ?? 0),
    });
  }
  for (const row of openings) {
    // Of a page that is open, its tab knows better: it may have been opened and never looked at.
    if (open.has(row.key)) continue;
    used.push({ url: row.url, at: row.entries.at(-1)?.at ?? 0 });
  }

  const pages = new Map<string, DayPage>();
  const recent = used.filter((p) => p.at >= since).sort((a, b) => b.at - a.at);
  const saved = await deps.db.pages.bulkGet(recent.map((p) => normalisedKey(p.url)));
  for (const [i, p] of recent.entries()) {
    if (!isHttpUrl(p.url) || deps.isPrivate(p.url) || isMailSite(p.url)) continue;
    const url = stripCredentials(p.url);
    const title =
      oneLine(saved[i]?.name ?? '') ||
      oneLine(p.title ?? '') ||
      oneLine(saved[i]?.title ?? '') ||
      address(url);
    const work = recognise(url, title, options);
    // The files and the talk of one pull request are one thing that was done.
    const key = work?.matchKey ?? normalisedKey(url);
    if (!pages.has(key))
      pages.set(key, { url, title, kind: kindOf(new URL(url), title, work?.kind) });
  }
  const order = (p: DayPage) => DAY_KINDS.indexOf(p.kind);
  return [...pages.values()].sort((a, b) => order(a) - order(b));
}

const recognise = (url: string, title: string, options: RecogniseOptions | undefined) =>
  options && recogniseWorkObject(url, title, options);

/** The pages as text: a heading for each kind, and a line for each page. */
export function todayText(pages: readonly DayPage[], { links }: { links: boolean }): string {
  const parts = DAY_KINDS.flatMap((kind) => {
    const lines = pages
      .filter((p) => p.kind === kind)
      .map((p) => `- ${p.title}${links ? ` (${p.url})` : ''}`);
    return lines.length > 0 ? [[kind, ...lines].join('\n')] : [];
  });
  return parts.join('\n\n') || NOTHING_TODAY;
}
