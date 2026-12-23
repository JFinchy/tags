import type { ChromeApi } from '../../platform/chrome-api';
import { readSelection } from '../bookmarks/scope';
import type { TaggedDb } from '../db';
import { RETRIEVAL_META_KEY, sanitiseCounter } from '../retrieval/counter';
import {
  parseSearchSettings,
  parseShelfSettings,
  parseTagsSettings,
  SETTINGS_KEY,
} from '../settings';
import type { SiteLookup } from '../sites/registry';
import { loadSiteRules } from '../sites/store';
import { listWorkspaces } from '../workspaces/store';
import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  type ExportedPage,
  type ExportedSite,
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

async function exportSites(api: ChromeApi, db: TaggedDb): Promise<ExportedSite[]> {
  const { rules } = await loadSiteRules(api);
  const notes = new Map((await db.siteNotes.toArray()).map((n) => [n.id, n.description]));
  return rules.map((r) => ({
    pattern: r.pattern,
    ...(r.name === undefined ? {} : { name: r.name }),
    ...(r.defaultTags === undefined ? {} : { defaultTags: r.defaultTags }),
    ...(r.duplicates === undefined ? {} : { duplicates: r.duplicates }),
    ...(r.shelf === undefined ? {} : { shelf: r.shelf }),
    ...(r.memory === undefined ? {} : { memory: r.memory }),
    ...(r.private === undefined ? {} : { private: r.private }),
    ...(r.autoTags === undefined ? {} : { autoTags: r.autoTags }),
    ...(notes.get(r.id) ? { description: notes.get(r.id) as string } : {}),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }));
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
    if (p.source) row.source = p.source;
    exportedPages.push(row);
  }
  const exportedGroups = groups.flatMap((g) => {
    const pageKeys = g.pageKeys.filter((k) => !options.sites.isPrivateUrl(k));
    // A group that only held private pages says nothing a reader may see.
    return pageKeys.length === 0 && g.pageKeys.length > 0 ? [] : [{ ...g, pageKeys }];
  });
  const at = options.now();
  const file: TaggedExport = {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: at,
    app: { version: options.appVersion },
    settings: {
      shelf: parseShelfSettings(stored),
      tags: parseTagsSettings(stored),
      search: parseSearchSettings(stored),
    },
    tags: tags.map((t) => ({
      id: t.id,
      name: t.name,
      key: t.key,
      color: t.color,
      ...(t.colorSet ? { colorSet: true } : {}),
      ...(t.inherits ? { inherits: true } : {}),
      createdAt: t.createdAt,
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
  const workspaces = await listWorkspaces(db);
  if (workspaces.length > 0) {
    file.workspaces = workspaces.map(({ name, color, include, exclude }) => ({
      name,
      color,
      include,
      exclude,
    }));
  }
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
