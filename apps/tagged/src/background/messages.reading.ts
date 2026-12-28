/**
 * The `reading.*` runtime messages (M4.5-1). Adding and its Undo are palette actions; the rest is
 * the Reading view's, full-tab only.
 */
import type { AiService } from '../domain/ai/service';
import { syncTitlesForPages } from '../domain/bookmarks';
import { describeClosed } from '../domain/bulk/close';
import { DATA_LOCK } from '../domain/data/import';
import type { TagColor, TaggedDb } from '../domain/db';
import {
  linkLines,
  MAX_PASTE_CHARS,
  MAX_PASTE_LINKS,
  type PastedList,
  parseLinks,
} from '../domain/reading/links';
import { type Measure, measureTab } from '../domain/reading/measure';
import { type ReadingPrefs, readReadingPrefs, writeReadingPrefs } from '../domain/reading/prefs';
import {
  type Added,
  addToReading,
  type Incoming,
  listReading,
  markOpened,
  readReadingUndo,
  removeFromReading,
  sealedOrNeedsNoSeal,
  sealReadingUndo,
  setReadingStatus,
  tagReading,
  undoLabel,
  undoReading,
} from '../domain/reading/store';
import { asSuggested, suggestedNames, suggestForArticle } from '../domain/reading/suggest';
import { READING_STATUSES, type ReadingStatus } from '../domain/reading/types';
import type { SiteLookup } from '../domain/sites/registry';
import { type StashOptions, stashTabs } from '../domain/stash';
import { effectiveColors, sameTag } from '../domain/tags/match';
import { siteOf } from '../domain/tags/site';
import { isHttpUrl, normalisedKey } from '../domain/url-key';
import type { ChromeApi, Tab } from '../platform/chrome-api';
import type { LockManager } from '../platform/locks';
import type { Place } from './access';
import { markPartUndone, recordReading } from './closed-steps';
import { markHistoryUndoneById, recordHistorySafe } from './history-wire';

export interface ReadingItem {
  key: string;
  url: string;
  title: string;
  site: string;
  tags: string[];
  status: ReadingStatus;
  addedAt: number;
  openedAt?: number;
  progress?: number;
  words?: number;
  suggested: string[];
}

export interface PasteCounts {
  found: number;
  fresh: number;
  already: number;
  repeated: number;
  private: number;
  notLinks: number;
  /** New links beyond the limit of one add. */
  over: number;
}

export interface AddReply {
  summary: string;
  added: number;
  undo?: string;
}

export interface ReadingMessages {
  'reading.add': {
    args: {
      /** Open tabs. */
      tabIds?: number[];
      /** Saved pages, by key. */
      keys?: string[];
      /** Then stash those tabs: bookmarked and verified first. */
      close?: boolean;
    };
    result: AddReply;
  };
  /** A pasted list, or pages the view already shows. `preview` writes nothing. */
  'reading.addLinks': {
    args: { text?: string; pages?: Incoming[]; preview?: boolean };
    /** `rest`: the links over the limit, for the person to add next. */
    result: AddReply & { counts: PasteCounts; rest?: string };
  };
  'reading.list': {
    args: Record<string, never>;
    result: {
      items: ReadingItem[];
      tagColors: Record<string, TagColor>;
      prefs: ReadingPrefs;
      /** The id that takes back the last change, and what the button calls it. */
      undo?: string;
      undoLabel?: string;
    };
  };
  /** Reads length and position from open tabs, where Tagged already has page access. */
  'reading.measure': { args: Record<string, never>; result: { changed: boolean } };
  'reading.open': { args: { key: string }; result: { tabId: number } };
  'reading.status': {
    args: { keys: string[]; status: ReadingStatus };
    result: { summary: string; undo?: string };
  };
  'reading.keep': {
    args: { keys: string[] };
    result: { summary: string; kept: number };
  };
  'reading.remove': {
    args: { keys: string[]; deletePages: boolean };
    result: { summary: string; undo?: string };
  };
  'reading.tag': {
    args: { key: string; tags: string[] };
    result: { summary: string; undo?: string };
  };
  'reading.undo': { args: { id: string }; result: { summary: string } };
  'reading.prefs': { args: Partial<ReadingPrefs>; result: ReadingPrefs };
}

export type ReadingHandlerDeps = StashOptions & {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  sites: Pick<SiteLookup, 'ready' | 'isPrivateUrl'>;
  isPrivate: (url: string) => boolean;
  defaultTagsFor: (url: string, title?: string) => Promise<readonly string[]>;
  ai?: AiService;
};

export const PRIVATE_NOTE = 'Private pages are never added to Reading.';
const MAX_KEYS = 5000;
const MAX_TABS = 100;
/** Above this, the slower suggestions (same site, the local model) are not computed on adding. */
const DETAILED = 20;
const MODEL_AT_ONCE = 5;
const WORTH_MODEL = 10;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function addSummary(r: { added: number; already: number; private: number; other: number }) {
  const parts = [
    r.added > 0 ? `Added ${r.added} to Reading` : 'Nothing was added to Reading',
    r.already > 0 ? `${r.already} already there` : '',
    r.private > 0 ? `${r.private} private, not added` : '',
    r.other === 1 ? '1 not a web page' : r.other > 1 ? `${r.other} not web pages` : '',
  ];
  return parts.filter(Boolean).join(' · ');
}

/** Keys open in private windows and in no normal one: those addresses came from a private window. */
export async function privateOnlyKeys(api: ChromeApi): Promise<Set<string>> {
  const tabs = await api.tabs.query({ includePrivate: true });
  const keysOf = (incognito: boolean) =>
    tabs.flatMap((t) => {
      const url = t.url || t.pendingUrl;
      return t.incognito === incognito && isHttpUrl(url) ? [normalisedKey(url)] : [];
    });
  const normal = new Set(keysOf(false));
  return new Set(keysOf(true).filter((k) => !normal.has(k)));
}

/**
 * Computes and stores suggestions for articles. With `apply` (only for an add the person makes)
 * the clear ones are applied when they turned that on, as part of the add's Undo. The model is
 * only ever suggested, never applied.
 */
async function suggest(
  deps: ReadingHandlerDeps,
  keys: readonly string[],
  options: {
    undoId?: string;
    apply?: boolean;
    detailed: boolean;
    texts?: ReadonlyMap<string, string>;
  }
): Promise<string | undefined> {
  const { db } = deps;
  const tags = await db.tags.toArray();
  const { autoApply } = await readReadingPrefs(deps.api);
  const apply: Array<{ key: string; names: string[] }> = [];
  for (const key of keys) {
    const page = await db.pages.get(key);
    if (!page) continue;
    const text = options.texts?.get(key) ?? (await db.excerpts.get(key))?.text;
    const found = await suggestForArticle(deps, page, tags, {
      ...(text === undefined ? {} : { text }),
      sameSite: options.detailed,
    });
    await db.reading.update(key, { suggested: asSuggested(found.all, tags) });
    if (options.apply && autoApply && found.clear.length > 0)
      apply.push({ key, names: found.clear });
  }
  if (apply.length === 0) return options.undoId;
  const done = await tagReading(deps, apply, options.undoId);
  await syncTitlesForPages(deps, done.pages).catch(() => undefined);
  return done.undoId ?? options.undoId;
}

/** The local model's ideas, added to the suggestions when (and if) it answers. */
async function askModel(deps: ReadingHandlerDeps, keys: readonly string[]): Promise<void> {
  if (!deps.ai) return;
  for (const key of keys.slice(0, MODEL_AT_ONCE)) {
    const page = await deps.db.pages.get(key);
    if (!page || deps.isPrivate(page.url)) continue;
    const { tags } = await deps.ai.suggestTags(page.url, page.title, 'model');
    if (tags.length === 0) continue;
    await deps.db.transaction('rw', deps.db.reading, deps.db.tags, async () => {
      const row = await deps.db.reading.get(key);
      if (!row || deps.isPrivate(page.url)) return;
      const have = row.suggested ?? [];
      const more = tags.filter((t) => !have.some((h) => sameTag(h.name, t)));
      const known = await deps.db.tags.toArray();
      await deps.db.reading.update(key, {
        suggested: [...have, ...asSuggested(more, known)].slice(0, 8),
      });
    });
  }
}

/** Keeps what a tab said about its article: its length, and how far down it is while reading. */
async function keepMeasure(db: TaggedDb, key: string, read: Measure): Promise<boolean> {
  return db.transaction('rw', db.reading, async () => {
    const row = await db.reading.get(key);
    if (!row) return false;
    // Half or double the length is another page (a wall, a new version): the old numbers go.
    const other =
      row.words !== undefined &&
      read.words > 0 &&
      (read.words < row.words / 2 || read.words > row.words * 2);
    const words =
      read.words > 0 ? (other ? read.words : Math.max(read.words, row.words ?? 0)) : row.words;
    // Only an article being read has a "how far"; it never goes back, and never finishes it.
    const was = other ? 0 : (row.progress ?? 0);
    const far = row.status === 'reading' ? Math.max(read.progress, was) : was;
    const progress = far > 0 ? far : undefined;
    if (words === row.words && progress === row.progress) return false;
    const { progress: _, ...rest } = row;
    await db.reading.put({
      ...rest,
      ...(words === undefined ? {} : { words }),
      ...(progress === undefined ? {} : { progress }),
    });
    return true;
  });
}

/**
 * The Undo is sealed before the lock is let go, so one queued behind the add takes all of it back.
 * With `stashing`, the caller seals instead, once the tabs are stashed: no Undo is offered before
 * that (nor ever, if the worker is killed first).
 */
async function add(
  deps: ReadingHandlerDeps,
  incoming: readonly Incoming[],
  hiddenByWindow: number,
  {
    measures = [],
    stashing = false,
  }: { measures?: ReadonlyArray<{ key: string; read: Measure }>; stashing?: boolean } = {}
): Promise<Added & { undo?: string }> {
  const added = await deps.locks.request(DATA_LOCK, async () => {
    const out = await addToReading(deps, incoming);
    const detailed = out.added.length <= DETAILED;
    const undo = await suggest(deps, out.added, {
      ...(out.undoId === undefined ? {} : { undoId: out.undoId }),
      apply: true,
      detailed,
    });
    for (const { key, read } of measures) await keepMeasure(deps.db, key, read);
    if (!stashing && undo !== undefined) await sealReadingUndo(deps, undo);
    return { ...out, ...(undo === undefined ? {} : { undo }) };
  });
  added.private += hiddenByWindow;
  // Not awaited: a slow model must not hold up the reply.
  if (added.added.length > 0 && added.added.length <= WORTH_MODEL) {
    void askModel(deps, added.added).catch(() => undefined);
  }
  return added;
}

const seal = async (deps: ReadingHandlerDeps, id: string | undefined) => {
  if (id !== undefined) await deps.locks.request(DATA_LOCK, () => sealReadingUndo(deps, id));
};

/** Adds open tabs, and only if asked, closes them through the stash (bookmark verified first). */
export async function addTabsAndKeys(
  deps: ReadingHandlerDeps,
  tabIds: readonly number[],
  keys: readonly string[],
  close: boolean,
  place?: Place
): Promise<AddReply> {
  await deps.sites.ready();
  const settled = await Promise.allSettled(tabIds.map((id) => deps.api.tabs.get(id)));
  const hidden = await privateOnlyKeys(deps.api);
  const incoming: Incoming[] = [];
  const tabs: Tab[] = [];
  const measures: Array<{ key: string; read: Measure }> = [];
  let privateCount = 0;
  let unsupported = 0;
  for (const entry of settled) {
    if (entry.status !== 'fulfilled') continue;
    const tab = entry.value;
    const url = tab.url || tab.pendingUrl;
    if (tab.incognito) privateCount += 1;
    else if (!isHttpUrl(url)) unsupported += 1;
    else if (hidden.has(normalisedKey(url))) privateCount += 1;
    else {
      incoming.push({ url, title: tab.title || url });
      tabs.push(tab);
      if (!deps.isPrivate(url)) {
        const read = await measureTab(deps.api, tab);
        if (read) measures.push({ key: normalisedKey(url), read });
      }
    }
  }
  for (const page of await deps.db.pages.bulkGet([...keys])) {
    if (!page) continue;
    if (hidden.has(page.key)) privateCount += 1;
    else incoming.push({ url: page.url });
  }
  const done = await add(deps, incoming, privateCount, { measures, stashing: close });

  let closed = '';
  let shutting: Parameters<typeof recordReading>[3];
  if (close) {
    try {
      const queued = new Set([...done.added, ...done.already]);
      const shut = tabs.filter((t) => queued.has(normalisedKey((t.url || t.pendingUrl) as string)));
      if (shut.length > 0) {
        const before = await Promise.all(shut.map((t) => describeClosed(deps.api, t, t.index)));
        const result = await stashTabs(deps.api, deps.db, shut, deps);
        shutting = { before, result };
        const kept = shut.length - result.stashed - result.alreadyClosed;
        closed = [
          result.stashed > 0
            ? ` · closed ${plural(result.stashed, 'tab')}, saved as bookmarks`
            : '',
          kept > 0 ? ` · ${plural(kept, 'tab')} left open` : '',
        ].join('');
      }
    } finally {
      await seal(deps, done.undo);
    }
  }
  await recordReading(deps, place, done.undo, shutting).catch(() => undefined);
  const summary = addSummary({
    added: done.added.length,
    already: done.already.length,
    private: done.private,
    other: done.unsupported + unsupported,
  });
  return {
    summary: summary + closed,
    added: done.added.length,
    ...(done.undo === undefined ? {} : { undo: done.undo }),
  };
}

export async function runReadingUndo(deps: ReadingHandlerDeps, id: string) {
  await deps.sites.ready();
  const done = await deps.locks.request(DATA_LOCK, () => undoReading(deps, id));
  if (done.undone) {
    // Tabs an add closed are parts of their own: this Undo leaves them closed, ⌘Z opens them.
    const row = await deps.db.history.get(id).catch(() => undefined);
    if (row?.parts.some((p) => p.id === id)) await markPartUndone(deps, id);
    else await markHistoryUndoneById(deps.db, deps.locks, id, deps.now());
  }
  if (!done.undone) return { summary: 'There is nothing left to undo.' };
  await syncTitlesForPages(deps, done.keys).catch(() => undefined);
  if (done.kept === 0) {
    return {
      summary: done.changed
        ? 'Undone.'
        : 'Nothing was undone: what it changed was merged or removed since.',
    };
  }
  const since = `${plural(done.kept, 'article')} opened or changed since`;
  return {
    summary: done.changed ? `Undone. Kept ${since}.` : `Nothing was undone: kept ${since}.`,
  };
}

async function measureOpen(deps: ReadingHandlerDeps): Promise<boolean> {
  await deps.sites.ready();
  const entries = await listReading(deps);
  if (entries.length === 0) return false;
  const byKey = new Map(entries.map((e) => [e.page.key, e]));
  const done = new Set<string>();
  const refine = new Map<string, string>();
  let changed = false;
  for (const tab of await deps.api.tabs.query({})) {
    if (!isHttpUrl(tab.url) || tab.incognito) continue;
    const key = normalisedKey(tab.url);
    const entry = byKey.get(key);
    if (!entry || done.has(key) || entry.row.status === 'finished') continue;
    const read = await measureTab(deps.api, tab);
    if (!read) continue;
    done.add(key);
    if (await keepMeasure(deps.db, key, read)) changed = true;
    // A link pasted or saved without a title gets the page's, now that it has been seen.
    const title = read.title.trim();
    if (entry.page.title === entry.page.url && title) {
      await deps.db.pages.update(key, { title });
      refine.set(key, '');
      changed = true;
    }
  }
  if (refine.size > 0) {
    await deps.locks.request(DATA_LOCK, () =>
      suggest(deps, [...refine.keys()], { detailed: refine.size <= DETAILED })
    );
    void askModel(deps, [...refine.keys()]).catch(() => undefined);
  }
  return changed;
}

export function createReadingHandlers<Ctx, D extends ReadingHandlerDeps>(guards: {
  bad: () => Error;
  requireFullTab: (ctx: Ctx | undefined) => void;
  placeOf: (ctx: Ctx | undefined) => Place | undefined;
  fromPrivate: (deps: D, ctx: Ctx | undefined) => Promise<boolean>;
  open: (deps: D, key: string) => Promise<{ tabId: number } | undefined>;
}) {
  const { bad, requireFullTab, fromPrivate, open, placeOf } = guards;
  const object = (raw: unknown, allowed: readonly string[]): Record<string, unknown> => {
    if (
      typeof raw !== 'object' ||
      raw === null ||
      Array.isArray(raw) ||
      Object.keys(raw).some((k) => !allowed.includes(k))
    ) {
      throw bad();
    }
    return raw as Record<string, unknown>;
  };
  const list = <T>(raw: unknown, max: number, item: (v: unknown) => v is T): T[] => {
    if (raw === undefined) return [];
    if (!Array.isArray(raw) || raw.length > max || !raw.every(item)) throw bad();
    return raw;
  };
  const isKey = (v: unknown): v is string => typeof v === 'string' && v.length <= 8192;
  const isTabId = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;
  const keysOf = (raw: unknown) => {
    const keys = list(raw, MAX_KEYS, isKey);
    if (keys.length === 0) throw bad();
    return keys;
  };
  const idOf = (v: unknown): string => {
    if (typeof v !== 'string' || v.length === 0 || v.length > 100) throw bad();
    return v;
  };
  const locked = <T>(deps: D, work: () => Promise<T>) => deps.locks.request(DATA_LOCK, work);

  return {
    async 'reading.add'(raw: unknown, deps: D, ctx?: Ctx) {
      const args = object(raw, ['tabIds', 'keys', 'close']);
      const tabIds = list(args.tabIds, MAX_TABS, isTabId);
      const keys = list(args.keys, MAX_KEYS, isKey);
      if (tabIds.length + keys.length === 0) throw bad();
      if (args.close !== undefined && typeof args.close !== 'boolean') throw bad();
      if (await fromPrivate(deps, ctx)) return { summary: PRIVATE_NOTE, added: 0 };
      return addTabsAndKeys(deps, [...new Set(tabIds)], keys, args.close === true, placeOf(ctx));
    },

    async 'reading.addLinks'(raw: unknown, deps: D, ctx?: Ctx) {
      requireFullTab(ctx);
      const args = object(raw, ['text', 'pages', 'preview']);
      const { text } = args;
      if (text !== undefined && (typeof text !== 'string' || text.length > MAX_PASTE_CHARS)) {
        throw bad();
      }
      const pages = list(
        args.pages,
        MAX_TABS,
        (v): v is Incoming =>
          typeof v === 'object' &&
          v !== null &&
          isKey((v as Incoming).url) &&
          ((v as Incoming).title === undefined || isKey((v as Incoming).title))
      );
      const pasted: PastedList =
        text === undefined ? { links: pages, notLinks: 0, repeated: 0 } : parseLinks(text);
      await deps.sites.ready();
      const refused = await fromPrivate(deps, ctx);
      const hidden = await privateOnlyKeys(deps.api);
      const counts: PasteCounts = {
        found: pasted.links.length,
        fresh: 0,
        already: 0,
        repeated: pasted.repeated,
        private: 0,
        notLinks: pasted.notLinks,
        over: 0,
      };
      const fresh: Incoming[] = [];
      const queued = new Set((await listReading(deps)).map((e) => e.page.key));
      for (const link of pasted.links) {
        if (!isHttpUrl(link.url)) {
          counts.notLinks += 1;
          continue;
        }
        const key = normalisedKey(link.url);
        if (refused || hidden.has(key) || deps.isPrivate(link.url)) counts.private += 1;
        else if (queued.has(key)) counts.already += 1;
        else fresh.push(link);
      }
      const over = fresh.splice(MAX_PASTE_LINKS);
      counts.fresh = fresh.length;
      counts.over = over.length;
      if (args.preview === true || fresh.length === 0) {
        return { counts, summary: '', added: 0 };
      }
      const done = await add(deps, fresh, 0);
      await recordReading(deps, placeOf(ctx), done.undo).catch(() => undefined);
      const summary = addSummary({
        added: done.added.length,
        already: counts.already + done.already.length,
        private: counts.private + done.private,
        other: counts.notLinks,
      });
      return {
        counts,
        summary:
          over.length === 0
            ? summary
            : `${summary} · ${over.length} more than the ${MAX_PASTE_LINKS} limit, not added`,
        ...(over.length === 0 ? {} : { rest: linkLines(over) }),
        added: done.added.length,
        ...(done.undo === undefined ? {} : { undo: done.undo }),
      };
    },

    async 'reading.list'(raw: unknown, deps: D, ctx?: Ctx) {
      requireFullTab(ctx);
      object(raw, []);
      await deps.sites.ready();
      const [entries, tags, prefs, undo] = await Promise.all([
        listReading(deps),
        deps.db.tags.toArray(),
        readReadingPrefs(deps.api),
        readReadingUndo(deps.db),
      ]);
      const names = new Map(tags.map((t) => [t.id, t.name]));
      const items: ReadingItem[] = entries.map(({ row, page }) => {
        const own = page.tagIds.flatMap((id) => names.get(id) ?? []);
        return {
          key: page.key,
          url: page.url,
          title: page.title,
          site: siteOf(page.url) ?? '',
          tags: own,
          status: row.status,
          addedAt: row.addedAt,
          ...(row.openedAt === undefined ? {} : { openedAt: row.openedAt }),
          ...(row.progress === undefined ? {} : { progress: row.progress }),
          ...(row.words === undefined ? {} : { words: row.words }),
          suggested: suggestedNames(row.suggested, (id) => names.get(id)).filter(
            (s) => !own.some((o) => sameTag(o, s))
          ),
        };
      });
      const label = undo && sealedOrNeedsNoSeal(undo) && undoLabel(undo, (id) => names.get(id));
      return {
        items,
        tagColors: effectiveColors(tags),
        prefs,
        ...(label ? { undo: undo?.id, undoLabel: label } : {}),
      };
    },

    async 'reading.measure'(raw: unknown, deps: D, ctx?: Ctx) {
      requireFullTab(ctx);
      object(raw, []);
      return { changed: await measureOpen(deps) };
    },

    async 'reading.open'(raw: unknown, deps: D, ctx?: Ctx) {
      requireFullTab(ctx);
      const key = idOrKey(object(raw, ['key']).key);
      // Only what is in the queue.
      if (!(await deps.db.reading.get(key))) throw bad();
      const opened = await open(deps, key);
      if (!opened) throw bad();
      await markOpened(deps, key);
      return { tabId: opened.tabId };
    },

    async 'reading.status'(raw: unknown, deps: D, ctx?: Ctx) {
      requireFullTab(ctx);
      const args = object(raw, ['keys', 'status']);
      const status = READING_STATUSES.find((s) => s === args.status);
      if (!status) throw bad();
      const keys = keysOf(args.keys);
      const beforeRows = await deps.db.reading.bulkGet(keys);
      const done = await locked(deps, () => setReadingStatus(deps, keys, status));
      if (done.undoId) {
        const afterRows = await deps.db.reading.bulkGet(keys);
        const kept = keys
          .map((k, i) => ({ k, before: beforeRows[i], after: afterRows[i] }))
          .filter((entry) => entry.before !== undefined || entry.after !== undefined);
        if (kept.length > 0) {
          await recordHistorySafe(deps.db, {
            id: done.undoId,
            kind: 'reading.change',
            label: `Marked ${plural(done.changed, 'article')} ${status}`,
            place: 'dialog',
            at: deps.now(),
            urls: kept.map((entry) => entry.k),
            isPrivate: deps.isPrivate,
            parts: kept.map((entry, i) => ({
              id: `rd-${i}`,
              payload: {
                key: entry.k,
                url: entry.k,
                ...(entry.before ? { beforeReading: entry.before } : {}),
                ...(entry.after ? { afterReading: entry.after } : {}),
              },
            })),
          });
        }
      }
      return {
        summary: `Marked ${plural(done.changed, 'article')} ${status}.`,
        ...(done.undoId ? { undo: done.undoId } : {}),
      };
    },

    async 'reading.keep'(raw: unknown, deps: D, ctx?: Ctx) {
      requireFullTab(ctx);
      const args = object(raw, ['keys']);
      const keys = keysOf(args.keys);
      const at = deps.now();
      let kept = 0;
      await locked(deps, async () => {
        await deps.db.transaction('rw', deps.db.reading, async () => {
          const rows = await deps.db.reading.bulkGet(keys);
          for (const row of rows) {
            if (!row) continue;
            await deps.db.reading.put({ ...row, keptAt: at });
            kept += 1;
          }
        });
      });
      return {
        summary: `Kept ${plural(kept, 'page')} for another month.`,
        kept,
      };
    },

    async 'reading.remove'(raw: unknown, deps: D, ctx?: Ctx) {
      requireFullTab(ctx);
      const args = object(raw, ['keys', 'deletePages']);
      if (typeof args.deletePages !== 'boolean') throw bad();
      const keys = keysOf(args.keys);
      const deletePages = args.deletePages;
      // The text is read, deleted and kept for Undo in one go: "Delete saved text" waits for it.
      const done = await locked(deps, async () => {
        const beforeRows = await deps.db.reading.bulkGet(keys);
        const [beforePages, excerpts, summaries] = deletePages
          ? await Promise.all([
              deps.db.pages.bulkGet(keys),
              deps.db.excerpts.bulkGet(keys),
              deps.db.summaries.bulkGet(keys),
            ])
          : [[], [], []];
        const removed = await removeFromReading(deps, keys, deletePages);
        if (removed.undoId) {
          await recordHistorySafe(deps.db, {
            id: removed.undoId,
            kind: 'reading.change',
            label: `Removed ${plural(removed.removed, 'article')} from Reading`,
            place: 'dialog',
            at: deps.now(),
            urls: keys,
            isPrivate: deps.isPrivate,
            parts: keys.map((k, i) => ({
              id: `rd-${i}`,
              payload: {
                key: k,
                url: k,
                ...(beforeRows[i] ? { beforeReading: beforeRows[i] } : {}),
                ...(beforePages[i] ? { beforePage: beforePages[i] } : {}),
                ...(excerpts[i] ? { excerpt: excerpts[i] } : {}),
                ...(summaries[i] ? { summary: summaries[i] } : {}),
              },
            })),
          });
        }
        return removed;
      });
      return {
        summary: deletePages
          ? `Removed ${plural(done.removed, 'article')} and deleted the saved page with its tags and note. Any bookmark stays, so the page can come back without them.`
          : `Removed ${plural(done.removed, 'article')} from Reading. The saved page is kept.`,
        ...(done.undoId ? { undo: done.undoId } : {}),
      };
    },

    async 'reading.tag'(raw: unknown, deps: D, ctx?: Ctx) {
      requireFullTab(ctx);
      const args = object(raw, ['key', 'tags']);
      const key = idOrKey(args.key);
      const names = list(
        args.tags,
        20,
        (v): v is string => typeof v === 'string' && v.length <= 200
      );
      if (names.length === 0) throw bad();
      await deps.sites.ready();
      try {
        const done = await locked(deps, async () => {
          // Only what is still on offer: a stale view must not remake a renamed or deleted tag.
          const known = new Map((await deps.db.tags.toArray()).map((t) => [t.id, t.name]));
          const row = await deps.db.reading.get(key);
          const offered = suggestedNames(row?.suggested, (id) => known.get(id));
          const still = names.filter((n) => offered.some((o) => sameTag(o, n)));
          if (still.length === 0) return undefined;
          const out = await tagReading(deps, [{ key, names: still }]);
          if (out.undoId !== undefined) await sealReadingUndo(deps, out.undoId);
          return out;
        });
        if (!done) return { summary: 'That tag was renamed or deleted. Nothing was added.' };
        await syncTitlesForPages(deps, done.pages).catch(() => undefined);
        await seal(deps, done.undoId);
        await recordReading(deps, placeOf(ctx), done.undoId).catch(() => undefined);
        return {
          summary: done.pages.length > 0 ? `Added ${names.map((n) => `#${n}`).join(' ')}.` : '',
          ...(done.undoId ? { undo: done.undoId } : {}),
        };
      } catch (e) {
        if (e instanceof Error && e.name === 'InvalidTagNameError') throw bad();
        throw e;
      }
    },

    async 'reading.undo'(raw: unknown, deps: D) {
      return runReadingUndo(deps, idOf(object(raw, ['id']).id));
    },

    async 'reading.prefs'(raw: unknown, deps: D, ctx?: Ctx) {
      requireFullTab(ctx);
      const args = object(raw, ['layout', 'sort', 'autoApply']);
      if (
        (args.layout !== undefined && args.layout !== 'tiles' && args.layout !== 'list') ||
        (args.sort !== undefined && !['added', 'length', 'opened'].includes(args.sort as string)) ||
        (args.autoApply !== undefined && typeof args.autoApply !== 'boolean')
      ) {
        throw bad();
      }
      return writeReadingPrefs(deps.api, args as Partial<ReadingPrefs>);
    },
  };

  function idOrKey(v: unknown): string {
    if (!isKey(v) || v.length === 0) throw bad();
    return v;
  }
}
