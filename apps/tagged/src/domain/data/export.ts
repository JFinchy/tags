import type { ChromeApi } from '../../platform/chrome-api';
import { readSelection } from '../bookmarks/scope';
import { exportLeft } from '../day/left';
import type { TaggedDb } from '../db';
import { RETRIEVAL_META_KEY, sanitiseCounter } from '../retrieval/counter';
import { SETTINGS_KEY } from '../settings';
import { exportedSettings } from '../settings/portable';
import type { SiteLookup } from '../sites/registry';
import { isPrivatePath } from '../sites/saved-paths';
import { loadSiteRules } from '../sites/store';
import { listWorkspaces } from '../workspaces/store';
import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  type ExportedPage,
  type ExportedSite,
  type ExportedWorkspace,
  type TaggedExport,
} from './format';

export interface BuiltExport {
  json: string;
  filename: string;
  counts: { tags: number; pages: number; stashedGroups: number };
}

const two = (n: number) => String(n).padStart(2, '0');
export function exportFilename(at: number): string {
  const d = new Date(at);
  return `tagged-export-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}.json`;
}

async function adoptedFolderPaths(api: ChromeApi): Promise<Array<{ title: string; path: string }>> {
  const selection = await readSelection(api);
  const out: Array<{ title: string; path: string }> = [];
  for (const id of selection.folderIds) {
    try {
      const names: string[] = [];
      let node = await api.bookmarks.get(id);
      const title = node.title;
      for (let i = 0; i < 32; i += 1) {
        names.unshift(node.title);
        if (!node.parentId) break;
        node = await api.bookmarks.get(node.parentId);
      }
      out.push({ title, path: names.filter(Boolean).join('/') });
    } catch {
      // A folder that no longer exists is simply not listed.
    }
  }
  return out;
}

const RULE_OPTIONS = [
  'name',
  'defaultTags',
  'duplicates',
  'shelf',
  'memory',
  'private',
  'autoTags',
  'openBeside',
  'openIn',
  'homeUrl',
] as const;

async function exportSites(api: ChromeApi, db: TaggedDb): Promise<ExportedSite[]> {
  const { rules } = await loadSiteRules(api);
  const notes = new Map((await db.siteNotes.toArray()).map((n) => [n.id, n.description]));
  return rules.map((r) => ({
    pattern: r.pattern,
    ...Object.fromEntries(RULE_OPTIONS.flatMap((k) => (r[k] === undefined ? [] : [[k, r[k]]]))),
    ...(notes.get(r.id) ? { description: notes.get(r.id) as string } : {}),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }));
}

async function exportWorkspaces(
  db: TaggedDb,
  isPrivate: (url: string) => boolean
): Promise<ExportedWorkspace[]> {
  const left = new Map((await db.workspaceLeft.toArray()).map((row) => [row.id, row]));
  return (await listWorkspaces(db)).map((w) => {
    const { id, name, color, include, exclude, emoji, note, kinds, lastRun } = w;
    const steps = w.steps?.filter((s) => !isPrivate(s.url)) ?? [];
    const { at, url, title } = left.get(id) ?? {};
    const page = url && !isPrivate(url) ? { url, ...(title ? { title } : {}) } : {};
    return {
      name,
      color,
      include,
      exclude,
      ...(emoji ? { emoji } : {}),
      ...(note ? { note } : {}),
      ...(kinds ? { kinds } : {}),
      ...(steps.length > 0 ? { steps } : {}),
      ...(steps.length > 0 && lastRun ? { lastRun } : {}),
      ...(at === undefined ? {} : { left: { at, ...page } }),
    };
  });
}

/** Addresses, query presets, saved paths and refusals, without anything on a private site. */
async function exportExtras(
  db: TaggedDb,
  isPrivate: (url: string) => boolean
): Promise<Pick<TaggedExport, 'environments' | 'queryPresets' | 'savedPaths' | 'refusals'>> {
  const [environments, presets, savedPaths, refusals] = await db.transaction(
    'r',
    db.devEnvironments,
    db.queryPresets,
    db.savedPaths,
    db.refusals,
    () =>
      Promise.all([
        db.devEnvironments.toArray(),
        db.queryPresets.toArray(),
        db.savedPaths.toArray(),
        db.refusals.toArray(),
      ])
  );
  const onSite = (site: string | undefined) => site !== undefined && isPrivate(`https://${site}/`);
  const out: Pick<TaggedExport, 'environments' | 'queryPresets' | 'savedPaths' | 'refusals'> = {
    // A preset is a name and query options: no address in it.
    queryPresets: presets.map(({ id, name, params, createdAt }) => ({
      id,
      name,
      params,
      createdAt,
    })),
    environments: environments
      .filter((e) => !isPrivate(e.origin) && !onSite(e.site))
      .map(({ id, label, origin, site, createdAt }) => ({
        id,
        label,
        origin,
        ...(site === undefined ? {} : { site }),
        createdAt,
      })),
    savedPaths: savedPaths.filter((p) => !isPrivatePath(p, environments, isPrivate)),
    refusals: refusals.filter((r) => !isPrivate(r.key)),
  };
  for (const key of ['environments', 'queryPresets', 'savedPaths', 'refusals'] as const) {
    if (out[key]?.length === 0) delete out[key];
  }
  return out;
}

/** Builds the export. The button in Settings and the e2e harness both call exactly this. */
export async function buildExport(
  api: ChromeApi,
  db: TaggedDb,
  options: {
    now: () => number;
    appVersion: string;
    /** Pages and groups of private sites, as resolved NOW, are left out of the file (§7.16 rule 5). */
    sites: Pick<SiteLookup, 'ready' | 'isPrivateUrl'>;
  }
): Promise<BuiltExport> {
  await options.sites.ready();
  const [tags, pages, groups, weekly, reading] = await db.transaction(
    'r',
    db.tags,
    db.pages,
    db.stashedGroups,
    db.meta,
    db.reading,
    () =>
      Promise.all([
        db.tags.toArray(),
        db.pages.toArray(),
        db.stashedGroups.toArray(),
        db.meta.get(RETRIEVAL_META_KEY),
        db.reading.toArray(),
      ])
  );
  let stored: unknown;
  try {
    stored = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];
  } catch {
    stored = undefined;
  }
  const queued = new Set(reading.map((r) => r.key));
  const nameOf = new Map(tags.map((t) => [t.id, t.name]));
  const exportedPages: ExportedPage[] = [];
  for (const p of pages) {
    if (options.sites.isPrivateUrl(p.url)) continue;
    // Adopted pages with nothing of the user's on them are re-derived from the bookmarks.
    if (
      p.source === 'adopted' &&
      p.tagIds.length === 0 &&
      !p.note &&
      !p.name &&
      !p.quotes?.length &&
      p.archivedAt === undefined &&
      p.retrievals === 0 &&
      !queued.has(p.key)
    )
      continue;
    const ids = p.tagIds.filter((id) => nameOf.has(id));
    const row: ExportedPage = {
      key: p.key,
      url: p.url,
      title: p.title,
      tags: ids.map((id) => nameOf.get(id) as string),
      tagIds: ids,
      retrievals: p.retrievals,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    };
    if (p.note) row.note = p.note;
    if (p.name) row.name = p.name;
    if (p.quotes?.length) row.quotes = p.quotes;
    if (p.archivedAt !== undefined) row.archivedAt = p.archivedAt;
    if (p.keptAt !== undefined) row.keptAt = p.keptAt;
    if (p.source) row.source = p.source;
    exportedPages.push(row);
  }
  const exportedGroups = groups.flatMap((g) => {
    const pageKeys = g.pageKeys.filter((k) => !options.sites.isPrivateUrl(k));
    // A group that only held private pages says nothing a reader may see.
    if (pageKeys.length === 0 && g.pageKeys.length > 0) return [];
    // The Shelf's Undo state (`shelf`, `pending`) belongs to this browser session.
    const { id, title, color, stashedAt } = g;
    return [{ id, title, color, pageKeys, stashedAt }];
  });
  const at = options.now();
  const file: TaggedExport = {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: at,
    app: { version: options.appVersion },
    settings: exportedSettings(stored),
    tags: tags.map((t) => ({
      id: t.id,
      name: t.name,
      key: t.key,
      color: t.color,
      ...(t.colorSet ? { colorSet: true } : {}),
      ...(t.inherits ? { inherits: true } : {}),
      createdAt: t.createdAt,
      ...(t.emoji ? { emoji: t.emoji } : {}),
      ...(t.about ? { about: t.about } : {}),
      ...(t.slot === undefined ? {} : { slot: t.slot }),
    })),
    pages: exportedPages,
    stashedGroups: exportedGroups,
    retrievalWeeks: sanitiseCounter(weekly?.value).weeks,
  };
  const exportedKeys = new Set(exportedPages.map((p) => p.key));
  const queue = reading
    .filter((r) => exportedKeys.has(r.key))
    .map(({ suggested: _, ...row }) => row);
  if (queue.length > 0) file.reading = queue;
  const sites = await exportSites(api, db);
  if (sites.length > 0) file.sites = sites;
  const isPrivate = (url: string) => options.sites.isPrivateUrl(url);
  const workspaces = await exportWorkspaces(db, isPrivate);
  if (workspaces.length > 0) file.workspaces = workspaces;
  Object.assign(file, await exportExtras(db, isPrivate));
  const dayLeft = await exportLeft(db, isPrivate);
  if (dayLeft) file.dayLeft = dayLeft;
  const adopted = await adoptedFolderPaths(api);
  if (adopted.length > 0) file.adoptedFolders = adopted;
  return {
    json: JSON.stringify(file),
    filename: exportFilename(at),
    counts: {
      tags: file.tags.length,
      pages: file.pages.length,
      stashedGroups: exportedGroups.length,
    },
  };
}
