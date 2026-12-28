import {
  type RecogniseOptions,
  recogniseWorkObject,
  type WorkObject,
  workObjectMatchKey,
} from '@tag-manager/url';
import MiniSearch from 'minisearch';
import type { PageMeta, Tag, TagColor } from '../db';
import { pageOrigin } from '../dev/environments';
import { keyCovers, segmentPrefix, termName, termWithin } from '../tags/match';
import { fold, naturalCompare } from '../tags/names';
import { normalisedKey, pageIdentityKeys } from '../url-key';
import type { WorkChip } from '../work/chip';
import { mentions, parseRef, resolveRef, type ThreadPage, type ThreadRef } from '../work/ref';
import type { ParsedQuery } from './parse';

/**
 * Palette ranking (reset proposal §7.6: "open tabs first (MRU-ranked), then archive, then
 * workspaces"; §7.1: tag filter, then keyword score blended with recency).
 *
 * Decisions:
 *  - Filtering comes first and is exact: every term must appear (as a substring, case-folded) in
 *    title, URL, tags or note; no negated term may appear in title or URL; every include tag must
 *    be on the page and no exclude tag may be (exclude wins, also over an include of the same
 *    tag); `is:` scopes narrow. The same filter runs on all three groups.
 *  - Open tabs keep MRU order, whatever the keyword score (that is the "jump" list). Tabs the
 *    tracker has not seen come after, newest `lastAccessed` first.
 *  - A page that is open AND archived appears once, as the open tab, with `archived: true`. The
 *    open tab inherits the page's tags, so tag filters and scopes see one thing.
 *  - Archive score = 0.7 x keyword (MiniSearch, normalised to the best hit, prefix matching) +
 *    0.3 x recency (30-day half-ish decay) + a small retrieval bonus. With no terms it is
 *    recency alone. Ties break on `updatedAt` then key, so the order is deterministic.
 *  - Positive terms match title, URL, tags and note; negated terms match only title and URL
 *    (as the mockup does), so `-draft` never hides a page for its tag or note.
 *  - A tag id that no longer exists (deleted, or from another device) is dropped by
 *    `resolveArchive`: the page shows up untagged.
 *  - A trailing `#au` (the parser's partial tag) filters to pages having a tag that starts with it.
 *  - Scopes `pr`, `issue`, `ticket` and the `repo:` / `key:` filters come from the URL and title
 *    (§7.17); without `work` (Developer features off) they are accepted and ignored. `shelved`
 *    matches archive items flagged `shelved` (M2).
 *  - With `thread` (`@ENG-142`, `@tags#482`), `@` mode also lists the tabs and saved pages of
 *    the thread, ahead of the workspaces.
 *  - `#dev` membership (M3, §3.8): the tag `dev` OR the page's origin being one of `devOrigins`
 *    (the stored environment origins). Widening one tag only — no second index — and it applies
 *    to `-#dev` as well. Without `devOrigins` the tag alone decides, as before M3.
 *  - Workspaces are matched by name (terms and negated terms) and by their tags (include tags must
 *    all be in the workspace definition; exclude tags must not be). A scope or kv filter hides
 *    them: those describe pages.
 */

export interface OpenTab {
  id: number;
  windowId: number;
  index?: number;
  url: string;
  title: string;
  pinned?: boolean;
  /** Discarded / suspended. */
  suspended?: boolean;
  lastAccessed?: number;
  favIconUrl?: string;
  /** Shelf will close this tab at this time (set only inside the warning window, §7.9). */
  shelvesAt?: number;
  /** The title of the tab that opened this one (lineage). */
  openedFrom?: string;
  /** A pane of a split view: stashing it takes the other pane too (§7.15). */
  split?: boolean;
  /** Another open tab has the same page (§7.10 duplicates, action `flag`): `is:dup` matches it. */
  duplicate?: boolean;
  /** Tagged flagged it for memory or tab-budget pressure (§7.12): `is:flagged` matches it. */
  flagged?: boolean;
}

export interface WorkspaceStub {
  id: string;
  name: string;
  /** The workspace's include tags. */
  tags: string[];
  color?: TagColor;
}

export interface ArchiveInput {
  page: PageMeta;
  /** Resolved tag names (see `resolveArchive`). */
  tagNames: string[];
  /** In the Shelf subfolder (M2). */
  shelved?: boolean;
  /** Asleep: closed until a set time by Snooze (M2b). */
  snoozed?: boolean;
}

export type RankedResult =
  | {
      kind: 'tab';
      key: string;
      tab: OpenTab;
      /** The page is also in the archive. */
      archived: boolean;
      page?: PageMeta;
      tagNames: string[];
      work?: WorkChip;
      /** Joined by meaning only: listed with the saved pages (see `search/merge.ts`). */
      viaMeaning?: boolean;
    }
  | {
      kind: 'archive';
      key: string;
      page: PageMeta;
      tagNames: string[];
      shelved: boolean;
      snoozed?: boolean;
      score: number;
      work?: WorkChip;
    }
  | { kind: 'workspace'; key: string; workspace: WorkspaceStub };

export interface RankInput {
  query: ParsedQuery;
  openTabs: readonly OpenTab[];
  /** Tab ids, most recently activated first (`MruTracker.order()`). */
  mruOrder: readonly number[];
  archive: ArchiveIndex;
  workspaces?: readonly WorkspaceStub[];
  now: number;
  /** Cap per group; default unlimited. */
  limitPerGroup?: number;
  /** Stored dev-environment origins (`http://localhost:3000`): widens `#dev` membership (M3). */
  devOrigins?: ReadonlySet<string>;
  /** What recognises work objects; absent when Developer features are off (§7.9). */
  work?: RecogniseOptions;
  /** `@` mode only: also list this thread's tabs and saved pages. */
  thread?: ThreadRef;
  /** Ticket keys the connected GitHub account names for a pull request's page. */
  ticketsOf?: (url: string) => readonly string[] | undefined;
}

/** Joins pages with their tag names. Unknown tag ids are dropped, and so are ghost records (see below). */
export function resolveArchive(
  pages: readonly PageMeta[],
  tags: readonly Tag[],
  shelvedKeys: ReadonlySet<string> = new Set(),
  snoozedKeys: ReadonlySet<string> = new Set()
): ArchiveInput[] {
  const byId = new Map(tags.map((t) => [t.id, t.name]));
  return pages.flatMap((page) => {
    const tagNames = page.tagIds.flatMap((id) => {
      const name = byId.get(id);
      return name === undefined ? [] : [name];
    });
    // A record with no bookmark, no (surviving) tag and no note is a ghost: it exists only for
    // its retrieval counter, and the page is not in the archive. Tagged-but-never-stashed pages
    // stay findable by their tag.
    if (page.bookmarkId === undefined && tagNames.length === 0 && !page.note && !page.quotes)
      return [];
    return [
      { page, tagNames, shelved: shelvedKeys.has(page.key), snoozed: snoozedKeys.has(page.key) },
    ];
  });
}

interface Entry {
  input: ArchiveInput;
  sig: string;
  tagKeys: string[];
  /** Folded title + url + tags + note, for term filtering. */
  hay: string;
  /** Folded title + url, for negated terms. */
  titleUrl: string;
}

const SEARCH_FIELDS = ['title', 'url', 'tags', 'note'] as const;

/**
 * The archive, indexed. Build it once and `sync` it when pages or tags change: `rank` then costs
 * a filter pass and a MiniSearch query, not an index build.
 */
export class ArchiveIndex {
  private entries = new Map<string, Entry>();
  private byMatchKey = new Map<string, Entry[]>();
  /** Work done so far, so a test (or a profiler) can see whether queries reuse the index. */
  readonly stats = { added: 0, discarded: 0, vacuums: 0 };
  private search = new MiniSearch<{
    id: string;
    title: string;
    url: string;
    tags: string;
    note: string;
  }>({
    fields: [...SEARCH_FIELDS],
    idField: 'id',
    tokenize: (text) => text.split(/[^\p{L}\p{N}]+/u).filter(Boolean),
    processTerm: (term) => fold(term),
  });

  constructor(items: readonly ArchiveInput[] = []) {
    this.sync(items);
  }

  get size(): number {
    return this.entries.size;
  }

  /** Brings the index in line with `items`, touching only what changed. */
  sync(items: readonly ArchiveInput[]): void {
    const next = new Set<string>();
    const discardedBefore = this.stats.discarded;
    for (const input of items) {
      const key = input.page.key;
      next.add(key);
      const sig = `${input.page.updatedAt}|${input.page.title}|${input.tagNames.join('\u0000')}|${input.shelved ? 1 : 0}|${input.snoozed ? 1 : 0}`;
      const old = this.entries.get(key);
      if (old?.sig === sig) {
        old.input = input;
        continue;
      }
      if (old) {
        this.search.discard(key);
        this.stats.discarded += 1;
      }
      const { page, tagNames } = input;
      this.stats.added += 1;
      this.search.add({
        id: key,
        title: page.title,
        url: page.url,
        tags: tagNames.join(' '),
        note: page.note ?? '',
      });
      const titleUrl = fold(`${page.title} ${page.url}`);
      this.entries.set(key, {
        input,
        sig,
        tagKeys: tagNames.map(fold),
        hay: fold(`${titleUrl} ${tagNames.join(' ')} ${page.note ?? ''}`),
        titleUrl,
      });
    }
    for (const key of [...this.entries.keys()]) {
      if (!next.has(key)) {
        this.entries.delete(key);
        this.search.discard(key);
        this.stats.discarded += 1;
      }
    }
    // Discards leave dead entries behind; clean up only when this sync made some.
    if (this.stats.discarded > discardedBefore) {
      this.stats.vacuums += 1;
      this.search.vacuum().catch(() => undefined);
    }
    this.byMatchKey.clear();
    for (const entry of this.entries.values()) {
      const mk = entry.input.page.matchKey ?? workObjectMatchKey(entry.input.page.url);
      if (!mk) continue;
      const bucket = this.byMatchKey.get(mk) ?? [];
      bucket.push(entry);
      this.byMatchKey.set(mk, bucket);
    }
  }

  /** @internal */
  all(): IterableIterator<Entry> {
    return this.entries.values();
  }

  /** @internal */
  get(key: string): Entry | undefined {
    return this.entries.get(key);
  }

  /**
   * Finds the archive entry for `url`: strict key first, then (when `work` is enabled) via
   * `pageIdentityKeys` and `matchKey` so sub-pages and base PR pages join both ways (§7.17).
   */
  findForUrl(url: string, work: RecogniseOptions | undefined): Entry | undefined {
    const strict = this.entries.get(normalisedKey(url));
    if (strict) return strict;
    if (work === undefined) return undefined;
    for (const key of pageIdentityKeys(url, work)) {
      const entry = this.entries.get(key);
      if (entry) return entry;
    }
    const mk = workObjectMatchKey(url, work);
    if (mk !== undefined) {
      const matches = this.byMatchKey.get(mk);
      if (matches && matches.length > 0) return matches[0];
    }
    return undefined;
  }

  /** @internal keyword scores for `terms` (AND, prefix), keyed by page key. */
  scores(terms: readonly string[], allowed: ReadonlySet<string>): Map<string, number> {
    const out = new Map<string, number>();
    if (terms.length === 0 || allowed.size === 0) return out;
    const hits = this.search.search(terms.join(' '), {
      combineWith: 'AND',
      prefix: true,
      boost: { title: 3, tags: 2, url: 1, note: 1 },
      filter: (r) => allowed.has(r.id as string),
    });
    for (const h of hits) out.set(h.id as string, h.score);
    return out;
  }
}

interface Filterable {
  tagKeys: string[];
  hay: string;
  titleUrl: string;
  pinned: boolean;
  suspended: boolean;
  shelved: boolean;
  snoozed: boolean;
  open: boolean;
  duplicate: boolean;
  flagged: boolean;
  /** In `#dev`: carries the tag, or sits on a stored dev-environment origin (M3). */
  dev: boolean;
  page: ThreadPage;
}

/** In `#dev`: carries the tag, or the page's origin is a stored dev environment (M3). */
function isDevPage(
  url: string,
  tagKeys: readonly string[],
  devOrigins: ReadonlySet<string> | undefined
): boolean {
  if (tagKeys.some((k) => keyCovers('dev', k))) return true;
  if (devOrigins === undefined || devOrigins.size === 0) return false;
  const origin = pageOrigin(url);
  return origin !== undefined && devOrigins.has(origin);
}

const KINDS: Record<string, readonly WorkObject['kind'][]> = {
  pr: ['pr', 'mr'],
  issue: ['issue', 'sentry-issue'],
  ticket: ['ticket', 'story', 'task'],
};

const objectOf = (f: Filterable, work: RecogniseOptions) =>
  recogniseWorkObject(f.page.url, f.page.title, work);

/** Whether a scope is true of the item; `undefined` when there is no data to tell. */
function scopeHolds(f: Filterable, scope: string, work?: RecogniseOptions): boolean | undefined {
  const kinds = KINDS[scope];
  if (kinds) {
    if (!work) return undefined;
    const object = objectOf(f, work);
    return object !== undefined && kinds.includes(object.kind);
  }
  switch (scope) {
    case 'pinned':
      return f.pinned;
    case 'untagged':
      return f.tagKeys.length === 0;
    case 'suspended':
      return f.suspended;
    case 'shelved':
      return f.shelved;
    case 'snoozed':
      return f.snoozed;
    case 'open':
      return f.open;
    case 'dup':
      return f.duplicate;
    case 'flagged':
      return f.flagged;
    default:
      return undefined;
  }
}

/** `repo:tags` or `repo:owner/tags`; `key:ENG-142` or `key:tags#482`. */
function kvHolds(f: Filterable, key: string, value: string, work: RecogniseOptions): boolean {
  const repo = objectOf(f, work)?.repo?.toLowerCase();
  if (key === 'repo') {
    return repo !== undefined && (repo === value || repo.split('/').pop() === value);
  }
  const typed = parseRef(value);
  const ref = typed && resolveRef(typed, repo ? [repo] : []);
  return ref !== undefined && mentions(f.page, ref, work);
}

function workHolds(f: Filterable, input: RankInput): boolean {
  const { work, thread, query } = input;
  if (!work) return true;
  if (thread && !mentions(f.page, thread, work)) return false;
  if (query.negKv.some(([k, v]) => kvHolds(f, k, v, work))) return false;
  return query.kv.every(([k, v]) => kvHolds(f, k, v, work));
}

function matches(f: Filterable, input: RankInput): boolean {
  const q = input.query;
  const include = q.include;
  const prefix =
    q.partialToken?.kind === 'tag' && !q.partialToken.negated && q.completion
      ? termName(q.completion.prefix)
      : '';
  // `dev` is membership of the widened `#dev` set (tag or dev origin); other tags are the page's own.
  const has = (t: string) => (t === 'dev' ? f.dev : f.tagKeys.some((k) => keyCovers(t, k)));
  // Exclude wins, so test it first.
  if (q.exclude.some((t) => has(t))) return false;
  if (include.some((t) => !has(t))) return false;
  // The token being typed is a tag PREFIX; `#dev` must reach dev-origin pages even when no `dev`
  // tag exists yet (knownTags then keeps the token partial), so the widened set counts here too.
  if (
    prefix &&
    !f.tagKeys.some((t) => segmentPrefix(t, prefix)) &&
    !(f.dev && 'dev'.startsWith(prefix))
  ) {
    return false;
  }
  if (q.negTerms.some((t) => f.titleUrl.includes(t))) return false;
  if (q.terms.some((t) => !f.hay.includes(t))) return false;
  for (const s of q.scopes) if (scopeHolds(f, s, input.work) === false) return false;
  for (const s of q.negScopes) if (scopeHolds(f, s, input.work) === true) return false;
  return workHolds(f, input);
}

const DAY = 86_400_000;
const recency = (updatedAt: number, now: number) =>
  1 / (1 + Math.max(0, now - updatedAt) / (30 * DAY));
const retrievalBonus = (n: number) => 0.05 * Math.min(1, Math.log1p(n) / 3);

function rankOpenTabs(input: RankInput, archived: Map<string, ArchiveInput>): RankedResult[] {
  const { query: q, mruOrder } = input;
  const rank = new Map(mruOrder.map((id, i) => [id, i]));
  const out: Array<{ r: RankedResult; tab: OpenTab }> = [];
  for (const tab of input.openTabs) {
    const page =
      archived.get(normalisedKey(tab.url)) ?? input.archive.findForUrl(tab.url, input.work)?.input;
    const tagNames = page?.tagNames ?? [];
    const titleUrl = fold(`${tab.title} ${tab.url}`);
    const tagKeys = tagNames.map(fold);
    const ok = matches(
      {
        tagKeys,
        hay: fold(`${titleUrl} ${tagNames.join(' ')} ${page?.page.note ?? ''}`),
        titleUrl,
        pinned: tab.pinned ?? false,
        suspended: tab.suspended ?? false,
        shelved: false,
        snoozed: false,
        open: true,
        duplicate: tab.duplicate ?? false,
        flagged: tab.flagged ?? false,
        dev: isDevPage(tab.url, tagKeys, input.devOrigins),
        page: { url: tab.url, title: tab.title, tagNames, tickets: input.ticketsOf?.(tab.url) },
      },
      input
    );
    if (!ok) continue;
    out.push({
      tab,
      r: {
        kind: 'tab',
        key: `tab:${tab.id}`,
        tab,
        archived: page !== undefined,
        page: page?.page,
        tagNames,
      },
    });
  }
  const pos = (id: number) => rank.get(id) ?? Number.POSITIVE_INFINITY;
  out.sort(
    (a, b) =>
      pos(a.tab.id) - pos(b.tab.id) ||
      (b.tab.lastAccessed ?? 0) - (a.tab.lastAccessed ?? 0) ||
      a.tab.windowId - b.tab.windowId ||
      (a.tab.index ?? 0) - (b.tab.index ?? 0) ||
      a.tab.id - b.tab.id
  );
  return out.map((o) => o.r);
}

function rankArchive(input: RankInput, openKeys: ReadonlySet<string>): RankedResult[] {
  const { query: q, now } = input;
  const passing: Entry[] = [];
  for (const e of input.archive.all()) {
    if (openKeys.has(e.input.page.key)) continue; // shown once, as the open tab
    const ok = matches(
      {
        tagKeys: e.tagKeys,
        hay: e.hay,
        titleUrl: e.titleUrl,
        pinned: false,
        suspended: false,
        shelved: e.input.shelved ?? false,
        snoozed: e.input.snoozed ?? false,
        open: false,
        duplicate: false,
        flagged: false,
        dev: isDevPage(e.input.page.url, e.tagKeys, input.devOrigins),
        page: {
          url: e.input.page.url,
          title: e.input.page.title,
          tagNames: e.input.tagNames,
          tickets: input.ticketsOf?.(e.input.page.url),
        },
      },
      input
    );
    if (ok) passing.push(e);
  }
  const keyword = input.archive.scores(q.terms, new Set(passing.map((e) => e.input.page.key)));
  const best = Math.max(0, ...keyword.values());
  const scored = passing.map((e) => {
    const { page } = e.input;
    const kw = best > 0 ? (keyword.get(page.key) ?? 0) / best : 0;
    const score =
      q.terms.length > 0
        ? 0.7 * kw + 0.3 * recency(page.updatedAt, now) + retrievalBonus(page.retrievals)
        : recency(page.updatedAt, now) + retrievalBonus(page.retrievals);
    return { e, score };
  });
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      b.e.input.page.updatedAt - a.e.input.page.updatedAt ||
      (a.e.input.page.key < b.e.input.page.key
        ? -1
        : a.e.input.page.key > b.e.input.page.key
          ? 1
          : 0)
  );
  return scored.map(({ e, score }) => ({
    kind: 'archive' as const,
    key: `page:${e.input.page.key}`,
    page: e.input.page,
    tagNames: e.input.tagNames,
    shelved: e.input.shelved ?? false,
    snoozed: e.input.snoozed ?? false,
    score,
  }));
}

function rankWorkspaces(input: RankInput): RankedResult[] {
  const q = input.query;
  const workspaceMode = q.mode === 'workspaces';
  if (!workspaceMode && q.scopes.length + q.negScopes.length + q.kv.length + q.negKv.length > 0)
    return [];
  const terms = q.terms;
  const out: Array<{ w: WorkspaceStub; starts: number }> = [];
  for (const w of input.workspaces ?? []) {
    const name = fold(w.name);
    const tagKeys = w.tags.map(fold);
    if (!workspaceMode) {
      // The stub's tags are its include terms, so a term within the query term answers it.
      if (q.exclude.some((t) => tagKeys.some((k) => termWithin(k, t)))) continue;
      if (q.include.some((t) => !tagKeys.some((k) => termWithin(k, t)))) continue;
      if (q.negTerms.some((t) => name.includes(t))) continue;
    }
    if (terms.some((t) => !name.includes(t))) continue;
    out.push({ w, starts: terms.length > 0 && terms.every((t) => name.startsWith(t)) ? 0 : 1 });
  }
  out.sort(
    (a, b) =>
      a.starts - b.starts || naturalCompare(a.w.name, b.w.name) || (a.w.id < b.w.id ? -1 : 1)
  );
  return out.map(({ w }) => ({ kind: 'workspace' as const, key: `ws:${w.id}`, workspace: w }));
}

/**
 * Ranks everything for one parsed query. Commands (`>`) and dev (`!`) modes are not ranked here
 * (M1c); `@` lists workspaces; everything else returns open tabs, then archive, then workspaces.
 */
export function rank(input: RankInput): RankedResult[] {
  const q = input.query;
  if (q.mode === 'commands' || q.mode === 'dev') return [];
  const cap = <T>(list: T[]) =>
    input.limitPerGroup === undefined ? list : list.slice(0, input.limitPerGroup);
  if (q.mode === 'workspaces') {
    const workspaces = cap(rankWorkspaces(input));
    if (!input.thread) return workspaces;
    // The typed words are the thread itself, matched by `mentions`, not as a keyword.
    return [...rankPages({ ...input, query: { ...q, terms: [] } }, cap), ...workspaces];
  }
  return [...rankPages(input, cap), ...cap(rankWorkspaces(input))];
}

function rankPages(input: RankInput, cap: <T>(list: T[]) => T[]): RankedResult[] {
  const archivedOpen = new Map<string, ArchiveInput>();
  for (const tab of input.openTabs) {
    const entry = input.archive.findForUrl(tab.url, input.work);
    if (entry) {
      archivedOpen.set(entry.input.page.key, entry.input);
      archivedOpen.set(normalisedKey(tab.url), entry.input);
    }
  }
  const tabs = rankOpenTabs(input, archivedOpen);
  const openKeys = new Set(archivedOpen.keys());
  return [...cap(tabs), ...cap(rankArchive(input, openKeys))];
}
