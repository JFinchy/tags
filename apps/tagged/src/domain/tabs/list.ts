import type { ChromeApi, Tab, TabGroup } from '../../platform/chrome-api';
import { TAB_GROUP_ID_NONE } from '../../platform/chrome-api';
import type { PageMeta, Snooze, Tag, TagColor, TaggedDb } from '../db';
import type { MruTracker } from '../mru';
import { isArchived } from '../old/old';
import type { ReadingRow, ReadingStatus } from '../reading/types';
import { workCollapseOptions } from '../settings';
import type { SiteLookup } from '../sites/registry';
import { untilText } from '../snooze/until';
import { effectiveColors, tagCovers } from '../tags/match';
import { fold } from '../tags/names';
import { siteOf } from '../tags/site';
import { isHttpUrl, matchKeyOf, normalisedKey } from '../url-key';
import {
  createVisibilityFilter,
  frontTabId,
  type PresentingState,
  readPresentingState,
} from '../visibility/filter';
import { chipOf } from '../work/chip';
import { matchWorkspace } from '../workspaces/match';
import { projectTags } from '../workspaces/project-tags';
import type { Workspace } from '../workspaces/types';
import { smallWindowIds } from './small-window';
import { splitQuery, type When, whenOf } from './when';

export const TAB_LIST_FILTERS = [
  'all',
  'open',
  'saved',
  'reading',
  'untagged',
  'dup',
  'idle',
  'asleep',
  'pinned',
  'snoozed',
  'finished',
  'quotes',
  'archived',
] as const;
export type TabListFilter = (typeof TAB_LIST_FILTERS)[number];

export const TAB_LIST_SORTS = ['order', 'recent', 'name', 'site', 'space'] as const;
export type TabListSort = (typeof TAB_LIST_SORTS)[number];

export interface TabsListArgs {
  filter?: TabListFilter;
  sort?: TabListSort;
  query?: string;
  chips?: string[];
  tag?: string;
  excludeTags?: string[];
  workspaceId?: string;
  includeSaved?: boolean;
  /** The workspace the person is in. Its tags are the ones to offer. */
  inWorkspace?: string;
  /** Only that workspace's pages, and the page in front. Counts follow. */
  onlyWorkspace?: boolean;
  savedOffset?: number;
  savedLimit?: number;
}

export interface TabListItem {
  id: string;
  kind: 'tab' | 'saved';
  tabId?: number;
  windowId?: number;
  index?: number;
  key: string;
  url: string;
  title: string;
  site: string;
  favIconUrl?: string;
  open: boolean;
  active?: boolean;
  pinned?: boolean;
  audible?: boolean;
  muted?: boolean;
  asleep?: boolean;
  duplicate?: boolean;
  duplicateCount?: number;
  idle?: boolean;
  heavy?: boolean;
  group?: { id: number; title: string; color: TagColor };
  tags: string[];
  workspaceIds: string[];
  workspaceName?: string;
  note?: string;
  /** How many quotes are saved with it. */
  quotes?: number;
  description?: string;
  workLabel?: string;
  workFailing?: boolean;
  splitPartnerId?: number;
  lastUsed: number;
  /** Out of every list except its own filter, and found by a search. */
  archived?: true;
  reading?: {
    status: ReadingStatus;
    words?: number;
    progress?: number;
    addedAt: number;
    keptAt?: number;
  };
  /** `until`: what it waits for, to come after the word; `wakeAt` is then the limit. */
  snooze?: { id: string; wakeAt: number; failed?: boolean; until?: string };
}

/** A page from an earlier session that is neither open nor saved. */
export interface SeenPage {
  /** Where it is, for `snapshots.restoreTab`. */
  id: string;
  windowId: number;
  tabIndex: number;
  key: string;
  url: string;
  title: string;
  site: string;
  takenAt: number;
}

export interface TabListWindowInfo {
  id: number;
  focused: boolean;
  count: number;
}

export interface TabListTagSlot {
  slot: number;
  name: string;
  color: TagColor;
  emoji?: string;
  count: number;
}

export interface TabsListResult {
  /** The page in front, whatever the filter: it comes first in the dialog. */
  front?: TabListItem;
  /** In a workspace: its own tags and the ones its pages carry. */
  offeredTags?: string[];
  open: TabListItem[];
  saved: TabListItem[];
  totalOpen: number;
  totalSaved: number;
  hasMoreSaved: boolean;
  counts: Record<TabListFilter, number>;
  tagColors: Record<string, TagColor>;
  tagSlots: TabListTagSlot[];
  windows: TabListWindowInfo[];
  presenting: boolean;
  now: number;
  /** The search has a date in it. */
  when?: Pick<When, 'word' | 'label'>;
  /** Only with a date: what was open then and is not in the lists above, newest first. */
  seen?: SeenPage[];
}

export interface TabListDeps {
  api: ChromeApi;
  db: TaggedDb;
  mru: Pick<MruTracker, 'order'>;
  sites: Pick<SiteLookup, 'ready' | 'isPrivateUrl'>;
  now: () => number;
  isPrivate: (url: string) => boolean;
  /** Asks what a choice would show, before it is made. */
  presenting?: PresentingState;
}

const IDLE_MS = 24 * 3_600_000;
const DEFAULT_SAVED_LIMIT = 50;
const MAX_SAVED_LIMIT = 500;
const MAX_SEEN = 50;

interface InternalItem {
  item: TabListItem;
  page?: PageMeta | undefined;
  foldedTitle: string;
  foldedSite: string;
  foldedSpace: string;
  foldedTags: string;
  foldedGroup: string;
  foldedNote: string;
  foldedQuotes: string;
  mruRank: number;
  haystack?: string;
}

function emptyCounts(): Record<TabListFilter, number> {
  return {
    all: 0,
    open: 0,
    saved: 0,
    reading: 0,
    untagged: 0,
    dup: 0,
    idle: 0,
    asleep: 0,
    pinned: 0,
    snoozed: 0,
    finished: 0,
    quotes: 0,
    archived: 0,
  };
}

function matchesFilter(item: TabListItem, filter: TabListFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'open':
      return item.open;
    case 'saved':
      return !item.open && !item.snooze;
    case 'reading':
      return item.reading?.status === 'unread' || item.reading?.status === 'reading';
    case 'untagged':
      return item.tags.length === 0 && !item.pinned;
    case 'dup':
      return item.open && item.duplicate === true;
    case 'idle':
      return item.open && item.idle === true;
    case 'asleep':
      return item.open && item.asleep === true;
    case 'pinned':
      return item.open && item.pinned === true;
    case 'snoozed':
      return item.snooze !== undefined;
    case 'finished':
      return item.reading?.status === 'finished';
    case 'quotes':
      return item.quotes !== undefined;
    case 'archived':
      return item.archived === true;
  }
}

function buildHaystack(entry: InternalItem, includeNote: boolean): string {
  if (entry.haystack !== undefined) return entry.haystack;
  const note = includeNote ? `${entry.foldedNote} ${entry.foldedQuotes}` : '';
  const hay = `${entry.foldedTitle} ${entry.foldedSite} ${entry.foldedTags} ${entry.foldedGroup} ${note}`;
  entry.haystack = hay;
  return hay;
}

function parseSearch(query: string | undefined, chips: readonly string[] | undefined) {
  const words: string[] = [];
  const minus: string[] = [];
  const hash: string[] = [];
  const exactTags: string[] = [];
  const isFlags: string[] = [];
  const notIsFlags: string[] = [];
  const repoFilters: string[] = [];
  const keyFilters: string[] = [];
  if (query) {
    for (const { text: raw, quoted } of splitQuery(query.toLowerCase())) {
      if (!raw) continue;
      if (quoted) (quoted === 'without' ? minus : words).push(raw);
      else if (raw.startsWith('-is:') && raw.length > 4) notIsFlags.push(raw.slice(4));
      else if (raw.startsWith('is:') && raw.length > 3) isFlags.push(raw.slice(3));
      else if (raw.startsWith('=#') && raw.length > 2) exactTags.push(raw.slice(2));
      else if (raw.startsWith('repo:') && raw.length > 5) repoFilters.push(raw.slice(5));
      else if (raw.startsWith('key:') && raw.length > 4) keyFilters.push(raw.slice(4));
      else if (raw.startsWith('-') && raw.length > 1) minus.push(raw.slice(1));
      else if (raw.startsWith('#') && raw.length > 1) hash.push(raw.slice(1));
      else words.push(raw);
    }
  }
  const chipFilters = (chips ?? []).map((c) => {
    const trimmed = c.trim();
    const neg = trimmed.startsWith('-');
    const body = neg ? trimmed.slice(1) : trimmed;
    const isTag = body.startsWith('#');
    return {
      neg,
      isTag,
      text: fold(isTag ? body.slice(1) : body),
    };
  });
  return {
    words,
    minus,
    hash,
    exactTags,
    isFlags,
    notIsFlags,
    repoFilters,
    keyFilters,
    chipFilters,
  };
}

function matchesIsFlag(item: TabListItem, flag: string): boolean {
  switch (flag) {
    case 'open':
      return item.open;
    case 'saved':
      return !item.open && !item.snooze;
    case 'archived':
      return item.archived === true;
    case 'pinned':
      return Boolean(item.pinned);
    case 'audible':
    case 'sound':
      return Boolean(item.audible);
    case 'muted':
      return Boolean(item.muted);
    case 'asleep':
    case 'suspended':
    case 'discarded':
      return Boolean(item.asleep);
    case 'dup':
    case 'duplicate':
      return Boolean(item.duplicate);
    case 'idle':
      return Boolean(item.idle);
    case 'heavy':
      return Boolean(item.heavy);
    case 'untagged':
      return item.tags.length === 0 && !item.pinned;
    case 'reading':
    case 'toread':
      return item.reading?.status === 'unread' || item.reading?.status === 'reading';
    case 'finished':
    case 'read':
      return item.reading?.status === 'finished';
    case 'snoozed':
      return item.snooze !== undefined;
    case 'grouped':
      return item.group !== undefined;
    default:
      return true;
  }
}

/** Whether a page has every word, tag and flag that was asked for. */
function matchesSearch(
  entry: InternalItem,
  parsed: ReturnType<typeof parseSearch>,
  includeNote: boolean
): boolean {
  const it = entry.item;
  if (parsed.isFlags.some((f) => !matchesIsFlag(it, f))) return false;
  if (parsed.notIsFlags.some((f) => matchesIsFlag(it, f))) return false;
  if (parsed.exactTags.some((et) => !it.tags.some((t) => t.toLowerCase() === et))) return false;
  if (
    parsed.repoFilters.some(
      (rf) => !it.url.toLowerCase().includes(rf) && !entry.foldedSite.includes(rf)
    )
  ) {
    return false;
  }
  if (
    parsed.keyFilters.some(
      (kf) =>
        !(it.workLabel?.toLowerCase().includes(kf) ?? false) && !entry.foldedTitle.includes(kf)
    )
  ) {
    return false;
  }
  if (parsed.hash.some((h) => !it.tags.some((t) => t.toLowerCase().startsWith(h)))) return false;
  if (parsed.words.length + parsed.minus.length + parsed.chipFilters.length === 0) return true;
  const hay = buildHaystack(entry, includeNote);
  return (
    parsed.words.every((w) => hay.includes(w)) &&
    !parsed.minus.some((m) => hay.includes(m)) &&
    parsed.chipFilters.every((chip) => {
      const hit = chip.isTag
        ? it.tags.some((t) => tagCovers(chip.text, t))
        : hay.includes(chip.text);
      return hit !== chip.neg;
    })
  );
}

function safeNormalisedKey(url: string): string {
  try {
    return normalisedKey(url);
  } catch {
    return url;
  }
}

function safeSiteOf(url: string): string {
  try {
    return siteOf(url) ?? '';
  } catch {
    return '';
  }
}

/**
 * Worker-side tab & saved-page list builder (tags-qgz7).
 * Fetches all data in one parallel batch, enforces the unified visibility filter (private sites,
 * private windows, Presenting), computes exact filter counts and sort order across ALL matching
 * pages before slicing saved pages.
 */
export async function buildTabList(
  deps: TabListDeps,
  args: TabsListArgs = {}
): Promise<TabsListResult> {
  await deps.sites.ready();
  const filter: TabListFilter = args.filter ?? 'all';
  const sort: TabListSort = args.sort ?? 'order';
  const savedOffset = Math.max(0, args.savedOffset ?? 0);
  const savedLimit = Math.min(MAX_SAVED_LIMIT, Math.max(1, args.savedLimit ?? DEFAULT_SAVED_LIMIT));
  const now = deps.now();

  const [
    tabs,
    tabGroups,
    pages,
    tags,
    workspaces,
    readingRows,
    activeSnoozes,
    openings,
    mruOrder,
    presenting,
    collapse,
  ] = await Promise.all([
    deps.api.tabs.query({}).catch(() => [] as Tab[]),
    deps.api.tabGroups.query({}).catch(() => [] as TabGroup[]),
    deps.db.pages.toArray(),
    deps.db.tags.toArray(),
    deps.db.workspaces.toArray(),
    deps.db.reading.toArray(),
    deps.db.snoozes.where('status').anyOf(['sleeping', 'waking', 'failed']).toArray(),
    deps.db.openings.toArray(),
    deps.mru.order().catch(() => [] as number[]),
    deps.presenting ?? readPresentingState(deps.api),
    workCollapseOptions(deps.api),
  ]);

  // A page looked at in a small window is not one of the person's tabs.
  const small = new Set(await smallWindowIds(deps.api));
  let frontId = await frontTabId(deps.api);
  if (tabs.some((t) => t.id === frontId && small.has(t.windowId))) {
    // It has the keyboard now; the page in front is still the one behind it.
    frontId = tabs
      .filter((t) => t.active && !t.incognito && !small.has(t.windowId))
      .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0]?.id;
  }
  const visibility = createVisibilityFilter({
    isPrivate: deps.isPrivate,
    presenting,
    workspaces,
    activeTabId: frontId,
  });

  // Pre-build lookup maps for O(1) enrichment.
  const tagById = new Map<string, Tag>();
  for (const t of tags) tagById.set(t.id, t);

  const pageByKey = new Map<string, PageMeta>();
  const pageByMatchKey = new Map<string, PageMeta>();
  for (const p of pages) {
    pageByKey.set(p.key, p);
    if (collapse && p.matchKey) {
      if (!pageByMatchKey.has(p.matchKey)) pageByMatchKey.set(p.matchKey, p);
    }
  }

  const readingByKey = new Map<string, ReadingRow>();
  for (const r of readingRows) readingByKey.set(r.key, r);

  const snoozeByKey = new Map<
    string,
    { id: string; wakeAt: number; url: string; title: string; failed?: boolean; until?: string }
  >();
  const names = new Map(workspaces.map((w) => [w.id, w.name]));
  for (const s of activeSnoozes as Snooze[]) {
    const until = s.happened ? undefined : untilText(s.until, names);
    for (const item of s.items) {
      if (!isHttpUrl(item.url)) continue;
      const k = safeNormalisedKey(item.url);
      const prev = snoozeByKey.get(k);
      if (!prev || s.wakeAt < prev.wakeAt) {
        snoozeByKey.set(k, {
          id: s.id,
          wakeAt: s.wakeAt,
          url: item.url,
          title: item.title,
          ...(s.status === 'failed' ? { failed: true } : {}),
          // It can name a workspace that is hidden while presenting.
          ...(until && !presenting.on ? { until } : {}),
        });
      }
    }
  }

  const openingLastAtByKey = new Map<string, number>();
  for (const o of openings) {
    const last = o.entries.at(-1)?.at;
    if (last !== undefined) openingLastAtByKey.set(o.key, last);
  }

  const groupById = new Map<number, TabGroup>();
  for (const g of tabGroups) groupById.set(g.id, g);

  const mruRankByTabId = new Map<number, number>();
  for (let i = 0; i < mruOrder.length; i += 1) {
    mruRankByTabId.set(mruOrder[i] as number, i);
  }

  // Memoize workspace membership per sorted tag-list key for fast 5,000+ page enrichment.
  const workspaceMemo = new Map<string, { ids: string[]; firstName?: string }>();
  const sortedWorkspaces = [...workspaces].sort((a, b) =>
    a.key < b.key ? -1 : a.key > b.key ? 1 : 0
  );
  const workspacesForTags = (
    tagNames: readonly string[]
  ): { ids: string[]; firstName?: string } => {
    if (tagNames.length === 0 || sortedWorkspaces.length === 0) return { ids: [] };
    const memoKey = tagNames.join('\0');
    const cached = workspaceMemo.get(memoKey);
    if (cached) return cached;
    const item = { tagNames: [...tagNames] };
    const ids: string[] = [];
    let firstName: string | undefined;
    for (const w of sortedWorkspaces as Workspace[]) {
      if (matchWorkspace(w, [item]).matched.length > 0) {
        ids.push(w.id);
        if (firstName === undefined) firstName = w.name;
      }
    }
    const result = firstName === undefined ? { ids } : { ids, firstName };
    workspaceMemo.set(memoKey, result);
    return result;
  };

  // Count duplicate URLs among visible open tabs (respecting Presenting mode).
  const allowedTabs = visibility.filterTabs(tabs).filter((t) => !small.has(t.windowId));
  const openCountByKey = new Map<string, number>();
  const tabKeyList: string[] = new Array(allowedTabs.length);
  const tabPageList: Array<PageMeta | undefined> = new Array(allowedTabs.length);
  const tabTagNamesList: string[][] = new Array(allowedTabs.length);
  const tabWsList: Array<{ ids: string[]; firstName?: string }> = new Array(allowedTabs.length);
  const tabVisibleList: boolean[] = new Array(allowedTabs.length);
  const tagNamesFromIds = (tagIds: readonly string[]): string[] => {
    if (tagIds.length === 0) return [];
    const out: string[] = [];
    for (const id of tagIds) {
      const tag = tagById.get(id);
      if (tag) out.push(tag.name);
    }
    out.sort();
    return out;
  };
  for (let i = 0; i < allowedTabs.length; i += 1) {
    const t = allowedTabs[i] as Tab;
    const url = t.url || t.pendingUrl || '';
    const key = safeNormalisedKey(url);
    tabKeyList[i] = key;
    const mk = collapse ? matchKeyOf(url, collapse) : undefined;
    const page = pageByKey.get(key) ?? (mk ? pageByMatchKey.get(mk) : undefined);
    tabPageList[i] = page;
    const tagNames = page ? tagNamesFromIds(page.tagIds) : [];
    tabTagNamesList[i] = tagNames;
    const ws = workspacesForTags(tagNames);
    tabWsList[i] = ws;
    const visible = visibility.isPageVisible({
      url,
      incognito: t.incognito,
      tabId: t.id,
      tagNames,
      workspaceIds: ws.ids,
    });
    tabVisibleList[i] = visible;
    if (visible) {
      openCountByKey.set(key, (openCountByKey.get(key) ?? 0) + 1);
    }
  }

  const openKeysSet = new Set<string>();
  const visibleEntries: InternalItem[] = [];

  // 1. Open tabs first.
  for (let i = 0; i < allowedTabs.length; i += 1) {
    const tab = allowedTabs[i] as Tab;
    const url = tab.url || tab.pendingUrl || '';
    const key = tabKeyList[i] as string;
    openKeysSet.add(key);

    if (!tabVisibleList[i]) continue;
    const page = tabPageList[i];
    const tagNames = tabTagNamesList[i] as string[];
    const ws = tabWsList[i] as { ids: string[]; firstName?: string };

    const reading = readingByKey.get(key) ?? (page ? readingByKey.get(page.key) : undefined);
    const snooze = snoozeByKey.get(key);
    const grp =
      tab.groupId !== undefined && tab.groupId !== TAB_GROUP_ID_NONE
        ? groupById.get(tab.groupId)
        : undefined;
    const tabLastActive = Math.max(tab.lastAccessed ?? 0, openingLastAtByKey.get(key) ?? 0);
    const lastUsed = tabLastActive > 0 ? tabLastActive : (page?.updatedAt ?? 0);
    const asleep = tab.discarded === true || tab.status === 'unloaded';
    const duplicateCount = openCountByKey.get(key) ?? 0;
    const duplicate = duplicateCount > 1;
    const idle = lastUsed > 0 && now - lastUsed > IDLE_MS;
    const title = page?.name?.trim() || tab.title || page?.title || url;
    const site = safeSiteOf(url);
    const note = visibility.visibleNote(page?.note);
    const quotes = visibility.isPresenting ? undefined : page?.quotes;
    const work = collapse ? chipOf(url, title, collapse) : undefined;
    const workLabel = work?.label;

    const item: TabListItem = {
      id: `tab:${tab.id}`,
      kind: 'tab',
      tabId: tab.id,
      windowId: tab.windowId,
      index: tab.index,
      key,
      url,
      title,
      site,
      ...(tab.favIconUrl ? { favIconUrl: tab.favIconUrl } : {}),
      open: true,
      active: tab.active,
      pinned: tab.pinned,
      ...(tab.audible !== undefined ? { audible: tab.audible } : {}),
      ...(tab.muted !== undefined ? { muted: tab.muted } : {}),
      asleep,
      duplicate,
      ...(duplicate ? { duplicateCount } : {}),
      idle,
      ...(grp ? { group: { id: grp.id, title: grp.title ?? '', color: grp.color } } : {}),
      tags: tagNames,
      workspaceIds: ws.ids,
      ...(ws.firstName !== undefined ? { workspaceName: ws.firstName } : {}),
      ...(note !== undefined ? { note } : {}),
      ...(quotes?.length ? { quotes: quotes.length } : {}),
      ...(workLabel !== undefined ? { workLabel } : {}),
      lastUsed,
      ...(reading
        ? {
            reading: {
              status: reading.status,
              ...(reading.words !== undefined ? { words: reading.words } : {}),
              ...(reading.progress !== undefined ? { progress: reading.progress } : {}),
              addedAt: reading.addedAt,
              ...(reading.keptAt !== undefined ? { keptAt: reading.keptAt } : {}),
            },
          }
        : {}),
      ...(snooze
        ? {
            snooze: {
              id: snooze.id,
              wakeAt: snooze.wakeAt,
              ...(snooze.failed ? { failed: true } : {}),
              ...(snooze.until ? { until: snooze.until } : {}),
            },
          }
        : {}),
    };

    visibleEntries.push({
      item,
      page,
      foldedTitle: title.toLowerCase(),
      foldedSite: site.toLowerCase(),
      foldedSpace: ws.firstName ? ws.firstName.toLowerCase() : '~',
      foldedTags: tagNames.join(' ').toLowerCase(),
      foldedGroup: grp?.title ? grp.title.toLowerCase() : '',
      foldedNote: note ? note.toLowerCase() : '',
      foldedQuotes: quotes?.map((q) => q.text.toLowerCase()).join(' ') ?? '',
      mruRank: mruRankByTabId.get(tab.id) ?? Number.MAX_SAFE_INTEGER,
    });
  }

  // 2. Saved pages not currently open.
  const seenSavedKeys = new Set<string>();
  const pushSaved = (key: string, url: string, rawTitle: string, page: PageMeta | undefined) => {
    if (openKeysSet.has(key) || seenSavedKeys.has(key)) return;
    const tagNames = page ? tagNamesFromIds(page.tagIds) : [];
    const ws = workspacesForTags(tagNames);
    if (!visibility.isPageVisible({ url, tagNames, workspaceIds: ws.ids })) return;
    seenSavedKeys.add(key);

    const reading = readingByKey.get(key);
    const snooze = snoozeByKey.get(key);
    const lastUsed = Math.max(
      openingLastAtByKey.get(key) ?? 0,
      page?.updatedAt ?? 0,
      page?.createdAt ?? 0,
      reading?.openedAt ?? 0,
      reading?.addedAt ?? 0
    );
    const title = page?.name?.trim() || rawTitle || url;
    const site = safeSiteOf(url);
    const note = visibility.visibleNote(page?.note);
    const quotes = visibility.isPresenting ? undefined : page?.quotes;
    const work = collapse ? chipOf(url, title, collapse) : undefined;
    const workLabel = work?.label;

    const item: TabListItem = {
      id: `saved:${key}`,
      kind: 'saved',
      key,
      url,
      title,
      site,
      open: false,
      tags: tagNames,
      workspaceIds: ws.ids,
      ...(ws.firstName !== undefined ? { workspaceName: ws.firstName } : {}),
      ...(note !== undefined ? { note } : {}),
      ...(quotes?.length ? { quotes: quotes.length } : {}),
      ...(workLabel !== undefined ? { workLabel } : {}),
      lastUsed,
      ...(!snooze && isArchived(page, lastUsed) ? { archived: true as const } : {}),
      ...(reading
        ? {
            reading: {
              status: reading.status,
              ...(reading.words !== undefined ? { words: reading.words } : {}),
              ...(reading.progress !== undefined ? { progress: reading.progress } : {}),
              addedAt: reading.addedAt,
              ...(reading.keptAt !== undefined ? { keptAt: reading.keptAt } : {}),
            },
          }
        : {}),
      ...(snooze
        ? {
            snooze: {
              id: snooze.id,
              wakeAt: snooze.wakeAt,
              ...(snooze.failed ? { failed: true } : {}),
              ...(snooze.until ? { until: snooze.until } : {}),
            },
          }
        : {}),
    };

    visibleEntries.push({
      item,
      page,
      foldedTitle: title.toLowerCase(),
      foldedSite: site.toLowerCase(),
      foldedSpace: ws.firstName ? ws.firstName.toLowerCase() : '~',
      foldedTags: tagNames.join(' ').toLowerCase(),
      foldedGroup: '',
      foldedNote: note ? note.toLowerCase() : '',
      foldedQuotes: quotes?.map((q) => q.text.toLowerCase()).join(' ') ?? '',
      mruRank: Number.MAX_SAFE_INTEGER,
    });
  };

  for (const page of pages) {
    pushSaved(page.key, page.url, page.title, page);
  }
  for (const [key, s] of snoozeByKey) {
    pushSaved(key, s.url, s.title, pageByKey.get(key));
  }

  const front = visibleEntries.find((e) => frontId !== undefined && e.item.tabId === frontId)?.item;
  const inside = args.inWorkspace
    ? workspaces.find((w) => w.id === args.inWorkspace?.trim())
    : undefined;
  const offeredTags = inside && [
    ...new Set([
      ...inside.include,
      ...visibleEntries
        .filter((e) => e.item.workspaceIds.includes(inside.id))
        .flatMap((e) => e.item.tags),
    ]),
  ];
  if (inside && args.onlyWorkspace) {
    const own = visibleEntries.filter(
      (e) => e.item === front || e.item.workspaceIds.includes(inside.id)
    );
    visibleEntries.splice(0, visibleEntries.length, ...own);
  }

  // 3. Exact filter counts over ALL visible items before applying filter or pagination.
  const counts = emptyCounts();
  for (let i = 0; i < visibleEntries.length; i += 1) {
    const it = (visibleEntries[i] as InternalItem).item;
    if (it.archived) {
      counts.archived += 1;
      continue;
    }
    counts.all += 1;
    if (it.open) {
      counts.open += 1;
      if (it.duplicate) counts.dup += 1;
      if (it.idle) counts.idle += 1;
      if (it.asleep) counts.asleep += 1;
      if (it.pinned) counts.pinned += 1;
    } else if (!it.snooze) {
      counts.saved += 1;
    }
    if (it.reading?.status === 'unread' || it.reading?.status === 'reading') {
      counts.reading += 1;
    } else if (it.reading?.status === 'finished') {
      counts.finished += 1;
    }
    if (it.tags.length === 0 && !it.pinned) counts.untagged += 1;
    if (it.snooze !== undefined) counts.snoozed += 1;
    if (it.quotes !== undefined) counts.quotes += 1;
  }

  // 4. Filter across ALL visible items (filter pill + tag + workspace + query/chips).
  const hasQuery = Boolean(args.query?.trim()) || Boolean(args.chips?.length);
  const when = args.query ? whenOf(args.query, now) : undefined;
  const parsed = hasQuery ? parseSearch(when ? when.rest : args.query, args.chips) : undefined;
  const inTime = (at: number | undefined) =>
    when !== undefined && at !== undefined && at >= when.from && at < when.to;
  const openedAt = new Map(when ? openings.map((o) => [o.key, o.entries.map((e) => e.at)]) : []);
  /** Every moment Tagged knows this page was used or saved. */
  const timesOf = ({ item, page }: InternalItem) => [
    item.lastUsed,
    ...(openedAt.get(item.key) ?? []),
    page?.createdAt,
    item.reading?.addedAt,
    readingByKey.get(item.key)?.openedAt,
  ];
  const tagFilter = args.tag?.trim();
  const excludeTags = (args.excludeTags ?? []).map((t) => t.trim()).filter(Boolean);
  const wsFilter = args.workspaceId?.trim();
  const includeSaved = args.includeSaved !== false;
  const includeNote = !visibility.isPresenting;

  const matchedOpen: InternalItem[] = [];
  const matchedSaved: InternalItem[] = [];
  for (let i = 0; i < visibleEntries.length; i += 1) {
    const entry = visibleEntries[i] as InternalItem;
    const it = entry.item;
    if (!includeSaved && !it.open && (filter === 'all' || filter === 'open')) continue;
    if (!matchesFilter(it, filter)) continue;
    if (it.archived && filter !== 'archived' && !hasQuery) continue;
    if (tagFilter && !it.tags.some((t) => tagCovers(tagFilter, t))) continue;
    if (excludeTags.length > 0 && excludeTags.some((ex) => it.tags.some((t) => tagCovers(ex, t)))) {
      continue;
    }
    if (wsFilter && !it.workspaceIds.includes(wsFilter)) continue;
    if (parsed && !matchesSearch(entry, parsed, includeNote)) continue;
    if (when && !timesOf(entry).some(inTime)) continue;
    if (it.open) matchedOpen.push(entry);
    else matchedSaved.push(entry);
  }

  // Earlier sessions, for what was neither kept nor open any more. They know no tags or workspaces.
  const seen: SeenPage[] = [];
  if (
    when &&
    parsed &&
    includeSaved &&
    filter === 'all' &&
    !tagFilter &&
    !wsFilter &&
    parsed.isFlags.length === 0 &&
    !visibility.isPresenting
  ) {
    const sessions = await deps.db.snapshots
      .where('takenAt')
      .between(when.from, when.to, true, false)
      .toArray();
    sessions.sort((a, b) => b.takenAt - a.takenAt);
    const known = new Set(openKeysSet);
    for (const s of sessions) {
      for (const w of s.windows) {
        for (const [tabIndex, t] of w.tabs.entries()) {
          if (seen.length >= MAX_SEEN || !isHttpUrl(t.url)) continue;
          const key = safeNormalisedKey(t.url);
          if (known.has(key) || pageByKey.has(key) || snoozeByKey.has(key)) continue;
          known.add(key);
          if (!visibility.isPageVisible({ url: t.url, tagNames: [], workspaceIds: [] })) continue;
          const title = t.title || t.url;
          const site = safeSiteOf(t.url);
          const entry: InternalItem = {
            item: {
              id: key,
              kind: 'saved',
              key,
              url: t.url,
              title,
              site,
              open: false,
              tags: [],
              workspaceIds: [],
              lastUsed: s.takenAt,
            },
            foldedTitle: title.toLowerCase(),
            foldedSite: site.toLowerCase(),
            foldedSpace: '~',
            foldedTags: '',
            foldedGroup: '',
            foldedNote: '',
            foldedQuotes: '',
            mruRank: Number.MAX_SAFE_INTEGER,
          };
          if (!matchesSearch(entry, parsed, false)) continue;
          seen.push({
            id: s.id,
            windowId: w.windowId,
            tabIndex,
            key,
            url: t.url,
            title,
            site,
            takenAt: s.takenAt,
          });
        }
      }
    }
  }

  // 5. Sort ALL matching items before slicing saved pages.
  const compare = (a: InternalItem, b: InternalItem): number => {
    switch (sort) {
      case 'recent':
        return (
          Number(Boolean(b.item.active)) - Number(Boolean(a.item.active)) ||
          a.mruRank - b.mruRank ||
          b.item.lastUsed - a.item.lastUsed ||
          (a.foldedTitle < b.foldedTitle ? -1 : a.foldedTitle > b.foldedTitle ? 1 : 0)
        );
      case 'name':
        return a.foldedTitle < b.foldedTitle
          ? -1
          : a.foldedTitle > b.foldedTitle
            ? 1
            : a.item.key < b.item.key
              ? -1
              : a.item.key > b.item.key
                ? 1
                : 0;
      case 'site':
        return a.foldedSite < b.foldedSite
          ? -1
          : a.foldedSite > b.foldedSite
            ? 1
            : a.foldedTitle < b.foldedTitle
              ? -1
              : a.foldedTitle > b.foldedTitle
                ? 1
                : 0;
      case 'space':
        return a.foldedSpace < b.foldedSpace
          ? -1
          : a.foldedSpace > b.foldedSpace
            ? 1
            : a.foldedTitle < b.foldedTitle
              ? -1
              : a.foldedTitle > b.foldedTitle
                ? 1
                : 0;
      case 'order':
        if (a.item.open && b.item.open) {
          return (
            (a.item.windowId ?? 0) - (b.item.windowId ?? 0) ||
            (a.item.index ?? 0) - (b.item.index ?? 0)
          );
        }
        return (
          b.item.lastUsed - a.item.lastUsed ||
          (a.foldedTitle < b.foldedTitle ? -1 : a.foldedTitle > b.foldedTitle ? 1 : 0)
        );
    }
  };

  matchedOpen.sort(compare);
  matchedSaved.sort(compare);

  const slicedSaved = matchedSaved.slice(savedOffset, savedOffset + savedLimit);

  // Build window summary and 1-9 tag rack slots.
  const winCounts = new Map<number, { count: number; focused: boolean }>();
  for (const entry of visibleEntries) {
    const it = entry.item;
    if (!it.open || it.windowId === undefined) continue;
    const prev = winCounts.get(it.windowId);
    winCounts.set(it.windowId, {
      count: (prev?.count ?? 0) + 1,
      focused: Boolean(prev?.focused || it.active),
    });
  }
  const windows: TabListWindowInfo[] = [...winCounts.entries()]
    .map(([id, info]) => ({ id, focused: info.focused, count: info.count }))
    .sort((a, b) => Number(b.focused) - Number(a.focused) || a.id - b.id);

  const colors = effectiveColors(tags);
  const tagPageCounts = new Map<string, number>();
  for (const entry of visibleEntries) {
    for (const tName of entry.item.tags) {
      tagPageCounts.set(tName, (tagPageCounts.get(tName) ?? 0) + 1);
    }
  }
  const usedSlots = new Set<number>();
  const slotted: TabListTagSlot[] = [];
  for (const t of tags) {
    if (t.slot !== undefined && t.slot >= 1 && t.slot <= 9 && !usedSlots.has(t.slot)) {
      usedSlots.add(t.slot);
      slotted.push({
        slot: t.slot,
        name: t.name,
        color: colors[t.name] ?? t.color,
        ...(t.emoji ? { emoji: t.emoji } : {}),
        count: tagPageCounts.get(t.name) ?? 0,
      });
    }
  }
  const oneProject = projectTags(workspaces);
  const unslotted = tags
    .filter((t) => !slotted.some((s) => s.name === t.name) && !oneProject.has(fold(t.name)))
    .sort(
      (a, b) =>
        (tagPageCounts.get(b.name) ?? 0) - (tagPageCounts.get(a.name) ?? 0) ||
        a.createdAt - b.createdAt ||
        a.name.localeCompare(b.name)
    );
  for (const t of unslotted) {
    if (slotted.length >= 9) break;
    let slot = 1;
    while (usedSlots.has(slot) && slot <= 9) slot += 1;
    if (slot > 9) break;
    usedSlots.add(slot);
    slotted.push({
      slot,
      name: t.name,
      color: colors[t.name] ?? t.color,
      ...(t.emoji ? { emoji: t.emoji } : {}),
      count: tagPageCounts.get(t.name) ?? 0,
    });
  }
  slotted.sort((a, b) => a.slot - b.slot);

  return {
    ...(front ? { front } : {}),
    ...(offeredTags ? { offeredTags } : {}),
    open: matchedOpen.map((e) => e.item),
    saved: slicedSaved.map((e) => e.item),
    totalOpen: matchedOpen.length,
    totalSaved: matchedSaved.length,
    hasMoreSaved: savedOffset + slicedSaved.length < matchedSaved.length,
    counts,
    tagColors: colors,
    tagSlots: slotted,
    windows,
    presenting: visibility.isPresenting,
    now,
    ...(when ? { when: { word: when.word, label: when.label }, seen } : {}),
  };
}
