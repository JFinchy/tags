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
import { EXPORT_FORMAT, EXPORT_VERSION, type ExportedPage, type TaggedExport } from './format';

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

/** Builds the export. The button in Settings and the e2e harness both call exactly this. */
export async function buildExport(
  api: ChromeApi,
  db: TaggedDb,
  options: { now: () => number; appVersion: string }
): Promise<BuiltExport> {
  const [tags, pages, groups, weekly] = await db.transaction(
    'r',
    db.tags,
    db.pages,
    db.stashedGroups,
    db.meta,
    () =>
      Promise.all([
        db.tags.toArray(),
        db.pages.toArray(),
        db.stashedGroups.toArray(),
        db.meta.get(RETRIEVAL_META_KEY),
      ])
  );
  let stored: unknown;
  try {
    stored = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];
  } catch {
    stored = undefined;
  }
  const nameOf = new Map(tags.map((t) => [t.id, t.name]));
  const exportedPages: ExportedPage[] = [];
  for (const p of pages) {
    // Adopted pages with nothing of the user's on them are re-derived from the bookmarks.
    if (p.source === 'adopted' && p.tagIds.length === 0 && !p.note && p.retrievals === 0) continue;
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
      createdAt: t.createdAt,
    })),
    pages: exportedPages,
    stashedGroups: groups,
    retrievalWeeks: sanitiseCounter(weekly?.value).weeks,
  };
  const adopted = await adoptedFolderPaths(api);
  if (adopted.length > 0) file.adoptedFolders = adopted;
  return {
    json: JSON.stringify(file),
    filename: exportFilename(at),
    counts: { tags: file.tags.length, pages: file.pages.length, stashedGroups: groups.length },
  };
}
