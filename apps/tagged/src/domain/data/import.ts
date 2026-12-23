import { bookmarkNodeExists, type ChromeApi } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import { collectAdoptable } from '../bookmarks/adopt';
import { loadSelection, taggedTreeBookmarks } from '../bookmarks/scope';
import { applyTitleTags, syncTitlesForPages, titleTagsEnabled } from '../bookmarks/title-sync';
import type { PageMeta, Tag, TaggedDb } from '../db';
import { pruneWeeks, RETRIEVAL_META_KEY, sanitiseCounter } from '../retrieval/counter';
import { systemTimeZone, weekStartOf } from '../retrieval/weeks';
import {
  InvalidSettingsError,
  updateSection,
  updateShelfSettings,
  validateShelfPatch,
} from '../settings';
import { BUILTIN_SITE_RULE, isBuiltinSiteRule } from '../sites/builtins';
import type { SiteRegistry } from '../sites/registry';
import { validateSiteRuleInput } from '../sites/types';
import { colorForName, tagKey } from '../tags/names';
import { isHttpUrl, normalisedKey, stripCredentials } from '../url-key';
import { findByName, saveWorkspace } from '../workspaces/store';
import { MAX_WORKSPACES } from '../workspaces/types';
import { mergePage, mergeTag, pagesEqual } from './merge';
import {
  ERROR_TEXT,
  type ImportRejects,
  type ParseError,
  parseExport,
  type ValidatedExport,
} from './validate';

export const DATA_LOCK = 'tagged-data';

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
  /** Present only when the file added something to Reading. */
  readingAdded?: number;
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

/**
 * Merges a validated file into the local data in ONE Dexie transaction (a crash halfway leaves
 * nothing half-imported). Never replaces, never creates a bookmark, never touches a bookmark.
 */
export async function mergeIntoDb(
  db: TaggedDb,
  data: ValidatedExport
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
  } & { readingAdded?: number };
  const tables = [db.tags, db.pages, db.stashedGroups, db.meta, db.workspaces, db.reading];
  await db.transaction('rw', tables, async () => {
    // ---- workspaces: local wins; only names we do not have are added ----
    for (const w of data.workspaces) {
      if (await findByName(db, w.name)) {
        out.workspacesKept += 1;
        continue;
      }
      if ((await db.workspaces.count()) >= MAX_WORKSPACES) {
        out.workspacesOverLimit += 1;
        continue;
      }
      await saveWorkspace(db, w, Date.now());
      out.workspacesAdded += 1;
    }
    // ---- tags ----
    const byKey = new Map<string, Tag>((await db.tags.toArray()).map((t) => [t.key, t]));
    const ids = new Set([...byKey.values()].map((t) => t.id));
    for (const incoming of data.tags) {
      const local = byKey.get(incoming.key);
      if (local) {
        const merged = mergeTag(local, incoming);
        if (merged.createdAt !== local.createdAt) await db.tags.put(merged);
        byKey.set(local.key, merged);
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
      };
      await db.tags.add(tag);
      ids.add(id);
      byKey.set(tag.key, tag);
      out.tagsAdded += 1;
    }
    // ---- pages ----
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
        const incoming: PageMeta = {
          key: p.key,
          url: p.url,
          title: p.title,
          tagIds,
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
          retrievals: p.retrievals,
          ...(p.note ? { note: p.note } : {}),
          ...(p.source ? { source: p.source } : {}),
        };
        const local = existing[i];
        if (!local) {
          puts.push(incoming);
          out.pagesAdded += 1;
        } else {
          const merged = mergePage(local, incoming);
          if (pagesEqual(local, merged)) out.pagesUnchanged += 1;
          else {
            puts.push(merged);
            out.pagesMerged += 1;
          }
        }
      }
      if (puts.length > 0) await db.pages.bulkPut(puts);
    }
    // ---- the reading queue: local state wins; a row needs its page ----
    for (const row of data.reading) {
      if ((await db.reading.get(row.key)) || !(await db.pages.get(row.key))) continue;
      await db.reading.add(row);
      out.readingAdded = (out.readingAdded ?? 0) + 1;
    }
    // ---- stashed groups: add the ones we do not have ----
    for (const g of data.stashedGroups) {
      if (!(await db.stashedGroups.get(g.id))) {
        await db.stashedGroups.put(g);
        out.groupsAdded += 1;
      }
    }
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

async function applySettings(api: ChromeApi, data: ValidatedExport): Promise<string[]> {
  const applied: string[] = [];
  if (Object.keys(data.settings.tags).length > 0) {
    await updateSection(api, 'tags', data.settings.tags as never);
    applied.push(...Object.keys(data.settings.tags).map((k) => `tags.${k}`));
  }
  if (Object.keys(data.settings.search).length > 0) {
    await updateSection(api, 'search', data.settings.search as never);
    applied.push(...Object.keys(data.settings.search).map((k) => `search.${k}`));
  }
  const shelf: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data.settings.shelf)) {
    try {
      Object.assign(shelf, validateShelfPatch({ [k]: v }));
    } catch (e) {
      if (!(e instanceof InvalidSettingsError)) throw e;
    }
  }
  if (Object.keys(shelf).length > 0) {
    await updateShelfSettings(api, shelf);
    applied.push(...Object.keys(shelf).map((k) => `shelf.${k}`));
  }
  return applied;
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
): Promise<{ sitesAdded: number; sitesKept: number }> {
  if (data.sites.length === 0) return { sitesAdded: 0, sitesKept: 0 };
  await deps.sites.ready();
  const have = new Set(deps.sites.rules().map((r) => r.pattern));
  let added = 0;
  let kept = 0;
  for (const site of data.sites) {
    // The built-in rule is always there; one nobody edited gives way to the file's version.
    const untouched = deps.sites
      .rules()
      .find((r) => r.pattern === site.rule.pattern && isBuiltinSiteRule(r.id) && r.updatedAt === 0);
    if (untouched) {
      // Writing an identical rule would still mark ours as edited.
      if (includeSettings && !sameRule(site.rule, untouched)) {
        await deps.sites.update(untouched.id, site.rule);
        if (site.description) await deps.sites.setNote(untouched.id, site.description);
      }
      continue;
    }
    if (have.has(site.rule.pattern)) {
      const mine = deps.sites.rules().find((r) => r.pattern === site.rule.pattern);
      // A built-in nobody edited in the file's world is not a version of ours to report.
      const edited = site.rule.pattern !== BUILTIN_SITE_RULE.pattern || site.updatedAt > 0;
      if (edited && mine && !sameRule(site.rule, mine)) kept += 1;
      continue;
    }
    const rule = includeSettings
      ? site.rule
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
  }
  return { sitesAdded: added, sitesKept: kept };
}

/**
 * Validates the whole file first (nothing is written if it is rejected), then merges it.
 * `includeSettings` is off unless the user ticked the box.
 */
export async function importExport(
  deps: ImportDeps,
  text: unknown,
  options: { includeSettings: boolean }
): Promise<ImportOutcome> {
  const parsed = parseExport(text, colorForName);
  if (!parsed.ok) return { ok: false, error: parsed.error, message: ERROR_TEXT[parsed.error] };
  const data = parsed.data;
  return deps.locks.request(DATA_LOCK, async () => {
    // Site rules first: if anything below fails, the privacy rules are already in force.
    const siteCounts = await importSites(deps, data, options.includeSettings);
    // A private site's page is stored hidden, but never queued (§7.18).
    await deps.sites.ready();
    data.reading = data.reading.filter((r) => !deps.sites.isPrivateUrl(r.key));
    const merged = await mergeIntoDb(deps.db, data);
    const keys = new Set(data.pages.map((p) => p.key));
    const rebound = await rebindBookmarks(deps, keys);
    const report: ImportReport = {
      ok: true,
      ...merged,
      ...siteCounts,
      rebound,
      rejected: data.rejected,
      settingsApplied: [],
      adoptedFolderCount: data.adoptedFolderCount,
    };
    if (options.includeSettings) {
      try {
        const titleTagsBefore = await titleTagsEnabled(deps.api);
        report.settingsApplied = await applySettings(deps.api, data);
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
