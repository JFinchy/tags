import { workObjectMatchKey } from '@tag-manager/url';
import type { Table } from 'dexie';
import { bookmarkNodeExists, type ChromeApi } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import { collectAdoptable } from '../bookmarks/adopt';
import { loadSelection, taggedTreeBookmarks } from '../bookmarks/scope';
import { applyTitleTags, syncTitlesForPages, titleTagsEnabled } from '../bookmarks/title-sync';
import { readLeft, writeLeft } from '../day/left';
import type { PageMeta, StashedGroup, Tag, TaggedDb } from '../db';
import type { ReadingRow } from '../reading/types';
import { MAX_REFUSALS } from '../refusals/store';
import { pruneWeeks, RETRIEVAL_META_KEY, sanitiseCounter } from '../retrieval/counter';
import { systemTimeZone, weekStartOf } from '../retrieval/weeks';
import { SETTINGS_KEY } from '../settings';
import { type Closing, closingNow, harmlessRule } from '../settings/closers';
import { applySettings } from '../settings/portable';
import { BUILTIN_SITE_RULE, isBuiltinSiteRule } from '../sites/builtins';
import type { SiteRegistry } from '../sites/registry';
import { MAX_SAVED_PATHS, onItsSite } from '../sites/saved-paths';
import { validateSiteRuleInput } from '../sites/types';
import { colorForName, fold, tagKey } from '../tags/names';
import { combineNotes, isHttpUrl, normalisedKey, stripCredentials } from '../url-key';
import { findByName, saveWorkspace } from '../workspaces/store';
import type { Workspace } from '../workspaces/types';
import { MAX_WORKSPACES } from '../workspaces/types';
import { mergePage, mergeTag, pagesEqual } from './merge';
import {
  ERROR_TEXT,
  type ImportRejects,
  MAX_ENVIRONMENTS,
  MAX_PRESETS,
  type ParseError,
  parseExport,
  type ValidatedExport,
} from './validate';

export const DATA_LOCK = 'tagged-data';
const SETTINGS_LOCK = 'tagged-settings';

/** Rows of the file that differ from what was here, which stayed (local wins). */
export interface KeptYours {
  tags?: number;
  /** Pages whose note or own name the file words differently. */
  pages?: number;
  reading?: number;
  environments?: number;
  presets?: number;
  savedPaths?: number;
}

export interface ImportReport {
  ok: true;
  tagsAdded: number;
  tagsMerged: number;
  pagesAdded: number;
  pagesMerged: number;
  pagesUnchanged: number;
  groupsAdded: number;
  /** Site rules added (a rule whose pattern already exists here is kept as it is). */
  sitesAdded: number;
  /** Rules here that differ from the file's and were left as they are. */
  sitesKept: number;
  /** Workspaces added (one whose name exists here is kept as it is). */
  workspacesAdded: number;
  /** Local workspaces that kept their definition because the name clashed. */
  workspacesKept: number;
  /** Valid ones not added because of the limit (invalid ones are in `rejected.workspaces`). */
  workspacesOverLimit: number;
  /** Pages bound to an existing bookmark after the import. */
  rebound: number;
  rejected: ImportRejects;
  settingsApplied: string[];
  settingsError?: string;
  adoptedFolderCount: number;
  /** Each present only when the file added some. */
  readingAdded?: number;
  environmentsAdded?: number;
  presetsAdded?: number;
  savedPathsAdded?: number;
  refusalsAdded?: number;
  /** The file's last End of day is on offer now. */
  dayLeftAdded?: true;
  /** In the file, not imported: developer setup needs "Also import settings". */
  environmentsSkipped?: number;
  presetsSkipped?: number;
  keptYours?: KeptYours;
  /** Settings of the file left out because they would close more tabs than now. */
  settingsLeftOut?: string[];
  /** Site rules that came in without the options that would close more tabs. */
  rulesLimited?: number;
  /** Saved paths dropped: they pointed away from their site's addresses. */
  savedPathsElsewhere?: number;
}
export type ImportOutcome = ImportReport | { ok: false; error: ParseError; message: string };

export interface ImportDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  /**
   * The live site registry. Imported rules go through it, so the cache enforces a private rule at
   * once (even when the sync write failed and the rule is local-only). Required.
   */
  sites: SiteRegistry;
}

const CHUNK = 1000;

/** Equal content, whatever the order of keys; ids and dates say nothing. */
const content = (row: object) =>
  JSON.stringify(row, (key, value) =>
    key === 'id' || key === 'createdAt'
      ? undefined
      : value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).sort())
        : value
  );

/**
 * Addresses, query presets, saved paths and refusals. Local wins: a row is added only when neither
 * its id nor its name within its site is taken. Needs a `rw` transaction on the four tables.
 */
async function mergeExtras(
  db: TaggedDb,
  data: ValidatedExport,
  kept: KeptYours
): Promise<
  Pick<
    ImportReport,
    | 'environmentsAdded'
    | 'presetsAdded'
    | 'savedPathsAdded'
    | 'savedPathsElsewhere'
    | 'refusalsAdded'
    | 'dayLeftAdded'
  >
> {
  const named = (site: string | undefined, name: string) => `${site ?? ''}\n${fold(name.trim())}`;
  const addNew = async <T extends { id: string }>(
    table: Table<T, string>,
    incoming: readonly T[],
    nameOf: (row: T) => string,
    max: number,
    list: 'environments' | 'presets' | 'savedPaths'
  ) => {
    const have = await table.toArray();
    const ids = new Set(have.map((r) => r.id));
    const names = new Set(have.map(nameOf));
    const same = new Set(have.map(content));
    const add = incoming.filter((row) => {
      if (ids.has(row.id) || names.has(nameOf(row))) {
        if (!same.has(content(row))) kept[list] = (kept[list] ?? 0) + 1;
        return false;
      }
      ids.add(row.id);
      names.add(nameOf(row));
      return true;
    });
    const room = add.slice(0, Math.max(0, max - have.length));
    const full = add.length - room.length;
    if (full > 0) {
      const name = list === 'presets' ? 'queryPresets' : list;
      data.rejected[name] = (data.rejected[name] ?? 0) + full;
    }
    await table.bulkAdd(room);
    return room.length;
  };
  const environmentsAdded = await addNew(
    db.devEnvironments,
    data.environments,
    (e) => named(e.site, e.label),
    MAX_ENVIRONMENTS,
    'environments'
  );
  const presetsAdded = await addNew(
    db.queryPresets,
    data.queryPresets,
    (p) => fold(p.name),
    MAX_PRESETS,
    'presets'
  );
  // After the addresses: a path may be pinned to one the file brings.
  const addresses = await db.devEnvironments.toArray();
  const own = data.savedPaths.filter((p) => onItsSite(p, addresses));
  const savedPathsElsewhere = data.savedPaths.length - own.length;
  const savedPathsAdded = await addNew(
    db.savedPaths,
    own,
    (p) => named(p.site, p.name),
    MAX_SAVED_PATHS,
    'savedPaths'
  );
  const known = await db.refusals.bulkGet(data.refusals.map((r) => r.key));
  const fresh = new Map(data.refusals.flatMap((r, i) => (known[i] ? [] : [[r.key, r] as const])));
  const room = Math.max(0, MAX_REFUSALS - (await db.refusals.count()));
  const refusals = [...fresh.values()].slice(0, room);
  await db.refusals.bulkAdd(refusals);
  const dayLeft = data.dayLeft && !(await readLeft(db)) ? data.dayLeft : undefined;
  if (dayLeft) await writeLeft(db, dayLeft);
  return {
    ...(environmentsAdded > 0 ? { environmentsAdded } : {}),
    ...(presetsAdded > 0 ? { presetsAdded } : {}),
    ...(savedPathsAdded > 0 ? { savedPathsAdded } : {}),
    ...(savedPathsElsewhere > 0 ? { savedPathsElsewhere } : {}),
    ...(refusals.length > 0 ? { refusalsAdded: refusals.length } : {}),
    ...(dayLeft ? { dayLeftAdded: true as const } : {}),
  };
}

/** Whether the file words a tag differently from the row that stays. */
const tagLost = (stays: Tag, file: ValidatedExport['tags'][number]) =>
  file.name !== stays.name ||
  (file.colorSet === true && file.color !== stays.color) ||
  (file.emoji !== undefined && file.emoji !== stays.emoji) ||
  (file.about !== undefined && file.about !== stays.about) ||
  (file.slot !== undefined && file.slot !== stays.slot);

/**
 * Merges a validated file into the local data in ONE Dexie transaction (a crash halfway leaves
 * nothing half-imported). Never replaces, never creates a bookmark, never touches a bookmark.
 */
/** The rows an import added, as they were when its transaction ended. */
export interface ImportMade {
  pages: PageMeta[];
  reading: ReadingRow[];
  tags: Tag[];
  workspaces: Workspace[];
  groups: StashedGroup[];
}

export async function mergeIntoDb(
  db: TaggedDb,
  data: ValidatedExport,
  onMade?: (made: ImportMade) => void
): Promise<
  Omit<
    ImportReport,
    | 'ok'
    | 'rebound'
    | 'rejected'
    | 'settingsApplied'
    | 'adoptedFolderCount'
    | 'sitesAdded'
    | 'sitesKept'
  >
> {
  const out = {
    tagsAdded: 0,
    tagsMerged: 0,
    pagesAdded: 0,
    pagesMerged: 0,
    pagesUnchanged: 0,
    groupsAdded: 0,
    workspacesAdded: 0,
    workspacesKept: 0,
    workspacesOverLimit: 0,
  } as {
    [K in
      | 'tagsAdded'
      | 'tagsMerged'
      | 'pagesAdded'
      | 'pagesMerged'
      | 'pagesUnchanged'
      | 'groupsAdded'
      | 'workspacesAdded'
      | 'workspacesKept'
      | 'workspacesOverLimit']: number;
  } & Pick<
    ImportReport,
    | 'readingAdded'
    | 'environmentsAdded'
    | 'presetsAdded'
    | 'savedPathsAdded'
    | 'savedPathsElsewhere'
    | 'refusalsAdded'
    | 'dayLeftAdded'
    | 'keptYours'
  >;
  const kept: KeptYours = {};
  const keep = (what: keyof KeptYours) => {
    kept[what] = (kept[what] ?? 0) + 1;
  };
  const tables = [
    db.tags,
    db.pages,
    db.stashedGroups,
    db.meta,
    db.workspaces,
    db.workspaceLeft,
    db.reading,
    db.devEnvironments,
    db.queryPresets,
    db.savedPaths,
    db.refusals,
  ];
  await db.transaction('rw', tables, async () => {
    // Read in here, where nothing else can write: a page saved meanwhile is not the import's.
    const keysOf = async (table: { toCollection(): { primaryKeys(): PromiseLike<unknown[]> } }) =>
      new Set<unknown>(onMade ? await table.toCollection().primaryKeys() : []);
    const had = {
      pages: await keysOf(db.pages),
      tags: await keysOf(db.tags),
      workspaces: await keysOf(db.workspaces),
      groups: await keysOf(db.stashedGroups),
    };
    // ---- workspaces: local wins; the file fills a missing emoji or note ----
    for (const { kinds, steps, lastRun, left, ...w } of data.workspaces) {
      const mine = await findByName(db, w.name);
      if (mine) {
        const gaps = {
          ...(!mine.emoji && w.emoji ? { emoji: w.emoji } : {}),
          ...(!mine.note && w.note ? { note: w.note } : {}),
          ...(mine.kinds === undefined && kinds ? { kinds } : {}),
          ...(!mine.steps && steps ? { steps, ...(lastRun ? { lastRun } : {}) } : {}),
        };
        if (Object.keys(gaps).length > 0) await db.workspaces.update(mine.id, gaps);
        if (left && !(await db.workspaceLeft.get(mine.id))) {
          await db.workspaceLeft.put({ id: mine.id, ...left });
        }
        out.workspacesKept += 1;
        continue;
      }
      if ((await db.workspaces.count()) >= MAX_WORKSPACES) {
        out.workspacesOverLimit += 1;
        continue;
      }
      const added = await saveWorkspace(db, w, Date.now());
      await db.workspaces.update(added.id, {
        ...(kinds ? { kinds } : {}),
        ...(steps ? { steps } : {}),
        ...(steps && lastRun ? { lastRun } : {}),
      });
      if (left) await db.workspaceLeft.put({ id: added.id, ...left });
      out.workspacesAdded += 1;
    }
    // ---- tags ----
    const byKey = new Map<string, Tag>((await db.tags.toArray()).map((t) => [t.key, t]));
    const ids = new Set([...byKey.values()].map((t) => t.id));
    const slots = new Set([...byKey.values()].flatMap((t) => (t.slot ? [t.slot] : [])));
    for (const incoming of data.tags) {
      const local = byKey.get(incoming.key);
      if (local) {
        const merged = mergeTag(local, incoming, slots);
        if (JSON.stringify(merged) !== JSON.stringify(local)) await db.tags.put(merged);
        if (merged.slot) slots.add(merged.slot);
        byKey.set(local.key, merged);
        if (tagLost(merged, incoming)) keep('tags');
        out.tagsMerged += 1;
        continue;
      }
      const id = ids.has(incoming.id) ? crypto.randomUUID() : incoming.id;
      const tag: Tag = {
        id,
        name: incoming.name,
        key: incoming.key,
        color: incoming.color,
        ...(incoming.colorSet ? { colorSet: true } : {}),
        ...(incoming.inherits ? { inherits: true } : {}),
        createdAt: incoming.createdAt,
        ...(incoming.emoji ? { emoji: incoming.emoji } : {}),
        ...(incoming.about ? { about: incoming.about } : {}),
        ...(incoming.slot && !slots.has(incoming.slot) ? { slot: incoming.slot } : {}),
      };
      await db.tags.add(tag);
      // Its number key may be another tag's here.
      if (tagLost(tag, incoming)) keep('tags');
      if (tag.slot) slots.add(tag.slot);
      ids.add(id);
      byKey.set(tag.key, tag);
      out.tagsAdded += 1;
    }
    // ---- pages ----
    const chunkByMatchKey = new Map<string, PageMeta>();
    for (let start = 0; start < data.pages.length; start += CHUNK) {
      const chunk = data.pages.slice(start, start + CHUNK);
      const existing = await db.pages.bulkGet(chunk.map((p) => p.key));
      const puts: PageMeta[] = [];
      for (const [i, p] of chunk.entries()) {
        const tagIds: string[] = [];
        for (const name of p.tags) {
          const key = tagKey(name);
          let tag = byKey.get(key);
          if (!tag) {
            tag = {
              id: crypto.randomUUID(),
              name,
              key,
              color: colorForName(name),
              inherits: true,
              createdAt: p.createdAt,
            };
            await db.tags.add(tag);
            byKey.set(key, tag);
            out.tagsAdded += 1;
          }
          if (!tagIds.includes(tag.id)) tagIds.push(tag.id);
        }
        const matchKey = workObjectMatchKey(p.url);
        const incoming: PageMeta = {
          key: p.key,
          url: p.url,
          title: p.title,
          tagIds,
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
          retrievals: p.retrievals,
          ...(p.note ? { note: p.note } : {}),
          ...(p.name ? { name: p.name } : {}),
          ...(p.quotes ? { quotes: p.quotes } : {}),
          ...(p.archivedAt === undefined ? {} : { archivedAt: p.archivedAt }),
          ...(p.keptAt === undefined ? {} : { keptAt: p.keptAt }),
          ...(p.source ? { source: p.source } : {}),
          ...(matchKey !== undefined ? { matchKey } : {}),
        };
        let local = existing[i];
        let matchedByMatchKey = false;
        if (local && matchKey !== undefined) {
          const inBatch = chunkByMatchKey.get(matchKey);
          if (inBatch && inBatch.key === local.key) {
            local = inBatch;
            matchedByMatchKey = true;
          }
        }
        if (!local && matchKey !== undefined) {
          const inBatch = chunkByMatchKey.get(matchKey);
          if (inBatch) {
            local = inBatch;
            matchedByMatchKey = true;
          } else {
            const byMk = await db.pages.where('matchKey').equals(matchKey).first();
            if (byMk) {
              local = byMk;
              matchedByMatchKey = true;
            }
          }
        }
        if (!local) {
          puts.push(incoming);
          if (matchKey !== undefined) chunkByMatchKey.set(matchKey, incoming);
          out.pagesAdded += 1;
        } else {
          const merged = mergePage(local, incoming);
          if (matchedByMatchKey) {
            const joined = combineNotes(local.note, incoming.note);
            if (joined !== undefined) merged.note = joined;
            else delete merged.note;
            if (local.matchKey === undefined && matchKey !== undefined) {
              merged.matchKey = matchKey;
            }
          }
          if (
            !matchedByMatchKey &&
            (['note', 'name'] as const).some(
              (f) => incoming[f]?.trim() && incoming[f] !== merged[f]
            )
          ) {
            keep('pages');
          }
          if (matchKey !== undefined) chunkByMatchKey.set(matchKey, merged);
          if (pagesEqual(local, merged)) out.pagesUnchanged += 1;
          else {
            const idx = puts.findIndex((x) => x.key === merged.key);
            if (idx >= 0) puts[idx] = merged;
            else puts.push(merged);
            out.pagesMerged += 1;
          }
        }
      }
      if (puts.length > 0) await db.pages.bulkPut(puts);
    }
    // ---- the reading queue: local state wins; a row needs its page ----
    for (const row of data.reading) {
      const mine = await db.reading.get(row.key);
      if (mine) {
        const { suggested: _, ...state } = mine;
        if (content(state) !== content(row)) keep('reading');
        continue;
      }
      if (!(await db.pages.get(row.key))) continue;
      await db.reading.add(row);
      out.readingAdded = (out.readingAdded ?? 0) + 1;
    }
    Object.assign(out, await mergeExtras(db, data, kept));
    // ---- stashed groups: add the ones we do not have ----
    for (const g of data.stashedGroups) {
      if (!(await db.stashedGroups.get(g.id))) {
        await db.stashedGroups.put(g);
        out.groupsAdded += 1;
      }
    }
    if (Object.keys(kept).length > 0) out.keptYours = kept;
    // ---- retrieval weeks: the larger count per week ----
    if (Object.keys(data.retrievalWeeks).length > 0) {
      const stored = sanitiseCounter((await db.meta.get(RETRIEVAL_META_KEY))?.value);
      const weeks = { ...stored.weeks };
      let changed = false;
      for (const [week, n] of Object.entries(data.retrievalWeeks)) {
        if ((weeks[week] ?? 0) < n) {
          weeks[week] = n;
          changed = true;
        }
      }
      if (changed) {
        const anchor = weekStartOf(Date.now(), systemTimeZone());
        await db.meta.put({
          key: RETRIEVAL_META_KEY,
          value: { v: 1, weeks: pruneWeeks(weeks, anchor), recent: stored.recent },
        });
      }
    }
    if (onMade) {
      const pages = (await db.pages.toArray()).filter((p) => !had.pages.has(p.key));
      const reading = await db.reading.bulkGet(pages.map((p) => p.key));
      onMade({
        pages,
        reading: reading.flatMap((r) => (r ? [r] : [])),
        tags: (await db.tags.toArray()).filter((t) => !had.tags.has(t.id)),
        workspaces: (await db.workspaces.toArray()).filter((w) => !had.workspaces.has(w.id)),
        groups: (await db.stashedGroups.toArray()).filter((g) => !had.groups.has(g.id)),
      });
    }
  });
  return out;
}

async function resolves(api: ChromeApi, id: string): Promise<boolean> {
  // Only "not found" means gone; a transient failure rejects instead of replacing a live pointer.
  return (await bookmarkNodeExists(api, id))?.url !== undefined;
}

/** After an import: binds imported pages to bookmarks that already exist (Tagged tree first, then adopted). Creates nothing. */
export async function rebindBookmarks(
  deps: ImportDeps,
  keys: ReadonlySet<string>
): Promise<number> {
  const { api, db } = deps;
  const found = new Map<string, string>();
  const take = (nodes: Array<{ id: string; url?: string }>) => {
    for (const n of nodes) {
      if (!isHttpUrl(n.url)) continue;
      const key = normalisedKey(stripCredentials(n.url));
      if (keys.has(key) && !found.has(key)) found.set(key, n.id);
    }
  };
  take(await taggedTreeBookmarks(api, db));
  take(await collectAdoptable(api, db, await loadSelection(api, db)));
  let bound = 0;
  for (const [key, bookmarkId] of found) {
    const page = await db.pages.get(key);
    // A live pointer is never overwritten; one to a bookmark that is gone is fair game.
    if (page && (page.bookmarkId === undefined || !(await resolves(api, page.bookmarkId)))) {
      await db.pages.update(key, { bookmarkId });
      bound += 1;
    }
  }
  return bound;
}

/** Whether the editable fields of two rules match. */
const sameRule = (a: unknown, b: unknown) =>
  JSON.stringify(validateSiteRuleInput(a)) === JSON.stringify(validateSiteRuleInput(b));

/**
 * Site rules (§7.10). A rule whose pattern already exists here is kept as it is (local wins, like
 * every other merge). Rules that change behaviour (Shelf, duplicate actions, memory, default tags)
 * come in only with "Import settings"; a PRIVATE rule always comes in, stripped to the pattern,
 * name and the flag, because losing one silently would expose a site the user hid.
 */
async function importSites(
  deps: ImportDeps,
  data: ValidatedExport,
  includeSettings: boolean
): Promise<{ sitesAdded: number; sitesKept: number; rulesLimited?: number }> {
  if (data.sites.length === 0) return { sitesAdded: 0, sitesKept: 0 };
  const closing = await readClosing(deps);
  const here = [...deps.sites.rules()];
  const have = new Set(here.map((r) => r.pattern));
  let added = 0;
  let kept = 0;
  let limited = 0;
  for (const site of data.sites) {
    const safe = harmlessRule(site.rule, closing, here);
    // The built-in rule is always there; one nobody edited gives way to the file's version.
    const untouched = deps.sites
      .rules()
      .find((r) => r.pattern === site.rule.pattern && isBuiltinSiteRule(r.id) && r.updatedAt === 0);
    if (untouched) {
      // Writing an identical rule would still mark ours as edited.
      if (includeSettings && !sameRule(site.rule, untouched)) {
        if (safe.limited) limited += 1;
        if (!sameRule(safe.rule, untouched)) await deps.sites.update(untouched.id, safe.rule);
        if (site.description) await deps.sites.setNote(untouched.id, site.description);
      }
      continue;
    }
    if (have.has(site.rule.pattern)) {
      const mine = deps.sites.rules().find((r) => r.pattern === site.rule.pattern);
      // A built-in nobody edited in the file's world is not a version of ours to report.
      const edited = site.rule.pattern !== BUILTIN_SITE_RULE.pattern || site.updatedAt > 0;
      const noted = mine && site.description && (await deps.sites.getNote(mine.id));
      const otherNote = site.description !== '' && noted !== site.description;
      if (edited && mine && (!sameRule(site.rule, mine) || otherNote)) kept += 1;
      continue;
    }
    const rule = includeSettings
      ? safe.rule
      : site.rule.private === true
        ? {
            pattern: site.rule.pattern,
            ...(site.rule.name === undefined ? {} : { name: site.rule.name }),
            private: true as const,
          }
        : undefined;
    if (!rule) continue;
    let id: string;
    try {
      // The registry updates its live cache before anything else, so a private rule is enforced
      // at once even if the sync write failed (it is then kept on this device).
      id = (await deps.sites.create(rule, { createdAt: site.createdAt })).rule.id;
    } catch {
      continue; // an over-size rule is skipped, the rest still import
    }
    if (includeSettings && site.description) await deps.sites.setNote(id, site.description);
    have.add(rule.pattern);
    added += 1;
    if (includeSettings && safe.limited) limited += 1;
  }
  return { sitesAdded: added, sitesKept: kept, ...(limited ? { rulesLimited: limited } : {}) };
}

/** What closes tabs here before the file; if that cannot be read, assume everything does. */
async function readClosing(deps: ImportDeps): Promise<Closing> {
  await deps.sites.ready();
  try {
    const stored = (await deps.api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];
    return closingNow(stored, deps.sites.rules());
  } catch {
    return { shelf: true, duplicates: true, memory: true };
  }
}

/**
 * Validates the whole file first (nothing is written if it is rejected), then merges it.
 * `includeSettings` is off unless the user ticked the box.
 */
export async function importExport(
  deps: ImportDeps,
  text: unknown,
  options: { includeSettings: boolean; onMade?: (made: ImportMade) => void }
): Promise<ImportOutcome> {
  const parsed = parseExport(text, colorForName);
  if (!parsed.ok) return { ok: false, error: parsed.error, message: ERROR_TEXT[parsed.error] };
  const data = parsed.data;
  return deps.locks.request(DATA_LOCK, async () => {
    // Site rules first: if anything below fails, the privacy rules are already in force.
    const siteCounts = await deps.locks.request(SETTINGS_LOCK, () =>
      importSites(deps, data, options.includeSettings)
    );
    // A private site's page is stored hidden, but never queued (§7.18).
    await deps.sites.ready();
    data.reading = data.reading.filter((r) => !deps.sites.isPrivateUrl(r.key));
    data.refusals = data.refusals.filter((r) => !deps.sites.isPrivateUrl(r.key));
    data.workspaces = data.workspaces.map(({ steps, lastRun, ...w }) => {
      const kept = steps?.filter((s) => !deps.sites.isPrivateUrl(s.url)) ?? [];
      return kept.length > 0 ? { ...w, steps: kept, ...(lastRun ? { lastRun } : {}) } : w;
    });
    if (data.dayLeft) {
      const tabs = data.dayLeft.tabs.filter((t) => !deps.sites.isPrivateUrl(t.url));
      data.dayLeft = { ...data.dayLeft, tabs };
    }
    for (const w of data.workspaces) {
      if (w.left?.url && deps.sites.isPrivateUrl(w.left.url)) w.left = { at: w.left.at };
    }
    // Addresses and presets say where Tagged takes a tab and what it adds there: settings.
    const skipped: Pick<ImportReport, 'environmentsSkipped' | 'presetsSkipped'> = {};
    if (!options.includeSettings) {
      if (data.environments.length > 0) skipped.environmentsSkipped = data.environments.length;
      if (data.queryPresets.length > 0) skipped.presetsSkipped = data.queryPresets.length;
      data.environments = [];
      data.queryPresets = [];
    }
    const merged = await mergeIntoDb(deps.db, data, options.onMade);
    const keys = new Set(data.pages.map((p) => p.key));
    const rebound = await rebindBookmarks(deps, keys);
    const report: ImportReport = {
      ok: true,
      ...merged,
      ...siteCounts,
      ...skipped,
      rebound,
      rejected: data.rejected,
      settingsApplied: [],
      adoptedFolderCount: data.adoptedFolderCount,
    };
    if (options.includeSettings) {
      try {
        const titleTagsBefore = await titleTagsEnabled(deps.api);
        // The rules just added brought nothing that closes, so what closes is as it was.
        const done = await deps.locks.request(SETTINGS_LOCK, async () =>
          applySettings(deps.api, data.settings, await readClosing(deps))
        );
        report.settingsApplied = done.applied;
        if (done.leftOut.length > 0) report.settingsLeftOut = done.leftOut;
        // Same path as the toggle in Settings: the Tagged-tree titles follow the setting.
        const titleTagsAfter = await titleTagsEnabled(deps.api);
        if (titleTagsAfter !== titleTagsBefore) await applyTitleTags(deps, titleTagsAfter);
      } catch (e) {
        report.settingsError = e instanceof Error ? e.message : String(e);
      }
    }
    // `#tags` in titles: bring the Tagged-tree titles of the imported pages in line (no-op when off).
    await syncTitlesForPages(deps, [...keys]);
    return report;
  });
}
