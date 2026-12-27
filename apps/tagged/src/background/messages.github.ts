import type { RecogniseOptions } from '@tag-manager/url';
import { openReviewCommandId, type PaletteCommandItem } from '../domain/commands';
import { MAX_BATCH } from '../domain/github/query';
import { itemUrl, lookupRef } from '../domain/github/ref';
import type { GithubService, GithubStatus } from '../domain/github/service';
import {
  type GithubSettings,
  readGithubSettings,
  updateGithubSettings,
} from '../domain/github/settings';
import type { GithubItem } from '../domain/github/types';
import { ago, type GithubView, isStale, liveChip, readGithubView } from '../domain/github/view';
import { splitIdOf } from '../domain/layouts/panes';
import { focusTab } from '../domain/mru';
import type { RankedResult } from '../domain/palette';
import { type ShelfDeps, shelveOneTab } from '../domain/shelf';
import { workOptions } from '../domain/work/options';
import { urlOf } from '../domain/work/tabs';
import type { Tab } from '../platform/chrome-api';
import type { Place } from './access';
import { recordShelved } from './closed-steps';

/** The `github.*` messages (full tab only) and what the connected account adds to the palette. */
export interface GithubMessages {
  'github.status': {
    args: Record<string, never>;
    result: GithubStatus & { settings: GithubSettings };
  };
  'github.connect': { args: { token: string }; result: { connected: boolean; message: string } };
  'github.disconnect': { args: Record<string, never>; result: { disconnected: true } };
  /** Reads at once, after the host permission was granted again. */
  'github.reconnect': { args: Record<string, never>; result: { read: boolean } };
  'github.settings': {
    args: { patch: Partial<GithubSettings> };
    result: { settings: GithubSettings };
  };
  /** Tabs of merged or closed pull requests, a batch at a time, leaving out those already `seen`. */
  'github.finished': { args: { seen: number[] }; result: { tabs: FinishedTab[]; more: number } };
  'github.shelve': {
    args: { tabs: Array<{ tabId: number; url: string }> };
    result: { summary: string };
  };
}

export interface FinishedTab {
  tabId: number;
  url: string;
  title: string;
  /** `owner/repo #n`. */
  name: string;
  state: string;
  ticked: boolean;
  /** Why it starts unticked. */
  reason?: string;
  /** A pane of a split view: only ticked tabs are closed, so the other pane may stay. */
  split?: boolean;
}

interface Deps extends ShelfDeps {
  isPrivate: (url: string) => boolean;
  github?: GithubService;
}

export function createGithubHandlers<Ctx>(wire: {
  bad: () => Error;
  requireFullTab: (ctx: Ctx | undefined) => void;
  placeOf: (ctx: Ctx | undefined) => Place | undefined;
}) {
  const only = (raw: unknown, keys: string): Record<string, unknown> => {
    if (
      raw === null ||
      typeof raw !== 'object' ||
      Array.isArray(raw) ||
      Object.keys(raw).join() !== keys
    ) {
      throw wire.bad();
    }
    return raw as Record<string, unknown>;
  };
  const need = (deps: Deps) => {
    if (!deps.github) throw wire.bad();
    return deps.github;
  };
  return {
    'github.status': async (raw: unknown, deps: Deps, ctx?: Ctx) => {
      wire.requireFullTab(ctx);
      only(raw, '');
      const status = await need(deps).status();
      return { ...status, settings: await readGithubSettings(deps.api) };
    },
    'github.connect': async (raw: unknown, deps: Deps, ctx?: Ctx) => {
      wire.requireFullTab(ctx);
      const { token } = only(raw, 'token');
      if (typeof token !== 'string' || token.length > 300) throw wire.bad();
      try {
        return await need(deps).connect(token.trim());
      } catch {
        // Never the error itself: it must not be able to carry the token into a log.
        return { connected: false, message: 'Could not connect. Nothing was saved.' };
      }
    },
    'github.disconnect': async (raw: unknown, deps: Deps, ctx?: Ctx) => {
      wire.requireFullTab(ctx);
      only(raw, '');
      await need(deps).disconnect();
      return { disconnected: true as const };
    },
    'github.reconnect': async (raw: unknown, deps: Deps, ctx?: Ctx) => {
      wire.requireFullTab(ctx);
      only(raw, '');
      return { read: (await need(deps).sweep(true)) === 'sent' };
    },
    'github.settings': async (raw: unknown, deps: Deps, ctx?: Ctx) => {
      wire.requireFullTab(ctx);
      const patch = only(raw, 'patch').patch;
      if (
        patch === null ||
        typeof patch !== 'object' ||
        Object.entries(patch).some(
          ([k, v]) => (k !== 'offerShelve' && k !== 'reviewQueue') || typeof v !== 'boolean'
        )
      ) {
        throw wire.bad();
      }
      return { settings: await updateGithubSettings(deps, patch as Partial<GithubSettings>) };
    },
    'github.finished': async (raw: unknown, deps: Deps, ctx?: Ctx) => {
      wire.requireFullTab(ctx);
      const { seen } = only(raw, 'seen');
      if (!Array.isArray(seen) || !seen.every(Number.isInteger)) throw wire.bad();
      await deps.sites.ready();
      return listFinished(deps, await workOptions(deps.api), new Set(seen as number[]));
    },
    'github.shelve': async (raw: unknown, deps: Deps, ctx?: Ctx) => {
      wire.requireFullTab(ctx);
      const { tabs } = only(raw, 'tabs');
      const valid = (t: unknown) => {
        const { tabId, url } = (t ?? {}) as { tabId?: unknown; url?: unknown };
        return Number.isInteger(tabId) && typeof url === 'string';
      };
      if (!Array.isArray(tabs) || tabs.length > MAX_BATCH || !tabs.every(valid)) throw wire.bad();
      await deps.sites.ready();
      const work = await workOptions(deps.api);
      return recordShelved(deps, wire.placeOf(ctx), 'tab', (onShelved) =>
        shelveFinished({ ...deps, onShelved }, work, tabs as Array<{ tabId: number; url: string }>)
      );
    },
  };
}

/** The cached row for a page, when there is one. */
function rowFor(
  view: GithubView,
  url: string,
  work: RecogniseOptions,
  isPrivate: (url: string) => boolean
): GithubItem | undefined {
  const ref = lookupRef(url, work, isPrivate);
  return ref && view.items.get(ref.key);
}

export interface GithubLookup {
  view: GithubView;
  chips(results: RankedResult[]): RankedResult[];
  ticketsOf(url: string): readonly string[] | undefined;
  previewFor(url: string): string | undefined;
}

/** What the cache adds to the palette, or `undefined` when there is nothing to add. */
export async function githubLookup(
  deps: Deps,
  work: RecogniseOptions | undefined
): Promise<GithubLookup | undefined> {
  if (!work || work.providers?.github === false) return undefined;
  const view = await readGithubView(deps);
  if (!view) return undefined;
  const row = (url: string) => rowFor(view, url, work, deps.isPrivate);
  return {
    view,
    chips: (results) =>
      results.map((r) => {
        if (r.kind === 'workspace' || !r.work) return r;
        const item = row(r.kind === 'tab' ? (r.tab.url ?? '') : r.page.url);
        const live = item && liveChip(item, deps.now(), view.unreachable);
        return live ? { ...r, work: { ...r.work, live } } : r;
      }),
    ticketsOf: (url) => row(url)?.tickets,
    previewFor: (url) => {
      const preview = row(url)?.preview;
      return preview && !deps.isPrivate(preview) ? preview : undefined;
    },
  };
}

// A moved or unreachable row has no state, so it never counts.
const finished = (item: GithubItem | undefined) =>
  item?.kind === 'pr' && (item.state === 'merged' || item.state === 'closed');

/** Tabs, never private ones, whose pull request the cache says is merged or closed. */
function finishedTabs(
  tabs: readonly Tab[],
  view: GithubView,
  work: RecogniseOptions,
  isPrivate: (url: string) => boolean
): Tab[] {
  return tabs.filter(
    (t) => t.incognito !== true && finished(rowFor(view, urlOf(t), work, isPrivate))
  );
}

export async function githubCommands(
  deps: Deps,
  work: RecogniseOptions | undefined,
  tabs: readonly Tab[],
  current: string
): Promise<PaletteCommandItem[]> {
  const found = await githubLookup(deps, work);
  if (!found || !work) return [];
  const { view } = found;
  const settings = await readGithubSettings(deps.api);
  const out: PaletteCommandItem[] = [];
  const preview = found.previewFor(current);
  if (preview) {
    out.push({
      id: 'open-preview',
      title: 'Open preview',
      subtitle: new URL(preview).host,
      keywords: ['deployment', 'pull request'],
    });
  }
  const done = settings.offerShelve ? finishedTabs(tabs, view, work, deps.isPrivate) : [];
  if (done.length > 0) {
    out.push({
      id: 'shelve-merged',
      title: `Shelve ${done.length} ${done.length === 1 ? 'tab' : 'tabs'} of merged or closed PRs`,
      subtitle: 'choose which; bookmarked first, with Undo on the Shelf',
      keywords: ['github', 'done', 'close'],
    });
  }
  if (!settings.reviewQueue) return out;
  const now = deps.now();
  for (const item of view.items.values()) {
    if (!item.queue) continue;
    const stale = item.queueUnsure
      ? ` · not confirmed, last listed ${ago(item.queuedAt ?? item.fetchedAt, now)}`
      : isStale(item, now, view.unreachable)
        ? ` · checked ${ago(item.fetchedAt, now)}`
        : '';
    out.push({
      id: openReviewCommandId(item.key),
      title: `Review: ${item.title || item.key}`,
      subtitle: `Waiting on my review · ${item.repo} #${item.number}${stale}`,
      keywords: ['github', 'pull request', 'queue'],
    });
  }
  return out;
}

type Reply = { summary: string; closeSurface?: boolean };

/** Opens the queue row's page, or jumps to the tab already on it. */
export async function runOpenReview(
  deps: Deps,
  work: RecogniseOptions | undefined,
  key: string
): Promise<Reply> {
  const found = await githubLookup(deps, work);
  const item = found?.view.items.get(key);
  if (!work || !item?.queue) return { summary: 'That review is no longer in the queue.' };
  const tabs = await deps.api.tabs.query({});
  const open = tabs.find(
    (t) => t.incognito !== true && lookupRef(urlOf(t), work, deps.isPrivate)?.key === key
  );
  if (open) await focusTab(deps.api, open.id);
  else await deps.api.tabs.create({ url: itemUrl(item.repo, item.number), active: true });
  return { summary: `${open ? 'Jumped to' : 'Opened'} ${key}`, closeSurface: true };
}

export async function runOpenPreview(
  deps: Deps,
  work: RecogniseOptions | undefined,
  current: string
): Promise<Reply> {
  const preview = (await githubLookup(deps, work))?.previewFor(current);
  if (!preview) return { summary: 'No preview deployment is known for this page.' };
  await deps.api.tabs.create({ url: preview, active: true });
  return { summary: 'Opened the preview', closeSurface: true };
}

/** Sub-pages of a pull request where a comment, review or file edit may be half written. */
const WRITING = /\/pull\/\d+\/(files|changes|commits\/[^/]+|conflicts|edit|review)(\/|$)/;
const RECENT_MS = 10 * 60_000;

function mayBeInUse(tab: Tab, now: number): string | undefined {
  if (WRITING.test(new URL(urlOf(tab)).pathname)) return 'a page where you may be writing';
  if (tab.active || now - (tab.lastAccessed ?? 0) < RECENT_MS) {
    return 'active in the last 10 minutes';
  }
  return undefined;
}

/** The list behind "shelve tabs of merged or closed PRs". Nothing is closed by looking at it. */
async function listFinished(
  deps: Deps,
  work: RecogniseOptions | undefined,
  seen: ReadonlySet<number>
): Promise<{ tabs: FinishedTab[]; more: number }> {
  const found = await githubLookup(deps, work);
  if (!found || !work) return { tabs: [], more: 0 };
  const { view } = found;
  const now = deps.now();
  const all = finishedTabs(await deps.api.tabs.query({}), view, work, deps.isPrivate).filter(
    (t) => !seen.has(t.id)
  );
  const tabs = all.slice(0, MAX_BATCH).flatMap((tab) => {
    const item = rowFor(view, urlOf(tab), work, deps.isPrivate);
    if (!item) return [];
    const reason =
      deps.sites.resolve(urlOf(tab)).fields.shelf === 'never'
        ? 'its site is set to never shelve'
        : mayBeInUse(tab, now);
    return [
      {
        tabId: tab.id,
        url: urlOf(tab),
        title: tab.title || urlOf(tab),
        name: `${item.repo} #${item.number}`,
        state: liveChip(item, now, view.unreachable)?.text ?? '',
        ticked: !reason,
        ...(reason ? { reason } : {}),
        ...(splitIdOf(tab) === undefined ? {} : { split: true }),
      },
    ];
  });
  return { tabs, more: all.length - tabs.length };
}

/**
 * The click on the list's button. GitHub is asked again first, so a reopened pull request or an
 * old cache never closes a tab.
 */
async function shelveFinished(
  deps: Deps,
  work: RecogniseOptions | undefined,
  chosen: ReadonlyArray<{ tabId: number; url: string }>
): Promise<{ summary: string }> {
  if (!work || !deps.github) return { summary: 'GitHub is not connected.' };
  const asked = deps.now();
  const urls = chosen.map((t) => t.url);
  if ((await deps.github.refresh(urls, false)) !== 'sent') {
    return { summary: 'Could not check with GitHub, so nothing was closed.' };
  }
  const fresh = await githubLookup(deps, work);
  const confirmed = (url: string) => {
    const item = fresh && rowFor(fresh.view, url, work, deps.isPrivate);
    return finished(item) && !item?.failed && (item?.fetchedAt ?? 0) >= asked;
  };
  // A closed tab is not one "left open". A private one is refused by `shelveOneTab` itself.
  const open = new Set((await deps.api.tabs.query({})).map((t) => t.id));
  let shelved = 0;
  let kept = 0;
  let why = '';
  for (const { tabId, url } of chosen) {
    if (!open.has(tabId)) continue;
    if (!confirmed(url)) {
      kept += 1;
      why = 'it no longer reads as merged or closed';
      continue;
    }
    const r = await shelveOneTab(deps, tabId, (now) => now === url, true);
    if (r.status === 'shelved') shelved += 1;
    else if (r.status !== 'not-found') {
      kept += 1;
      why = r.status === 'kept' ? r.reason : r.error;
    }
  }
  const left = kept > 0 ? `; left ${kept} open (${why.replace(/\.$/, '')})` : '';
  return { summary: `Shelved ${shelved} ${shelved === 1 ? 'tab' : 'tabs'}${left}.` };
}
