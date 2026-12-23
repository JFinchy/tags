import { type StashedGroup, TAG_COLORS, type TagColor } from '../db';
import { READING_STATUSES } from '../reading/types';
import { parseYmd } from '../retrieval/weeks';
import { MAX_DESCRIPTION, validateSiteRuleInput } from '../sites/types';
import { MAX_TAG_NAME_LENGTH, normaliseTagName, tagKey } from '../tags/names';
import { isHttpUrl, normalisedKey, stripCredentials } from '../url-key';
import { validateWorkspaceInput } from '../workspaces/store';
import { MAX_WORKSPACES, type WorkspaceInput } from '../workspaces/types';
import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  type ExportedPage,
  type ExportedReading,
  type ExportedTag,
  MAX_IMPORT_CHARS,
} from './format';
import { mergePage } from './merge';

/**
 * Validates an export file BEFORE anything is written. Nothing here touches the database.
 *
 * Rules: a size cap; `format` and `version` must match (a newer file is "made by a newer Tagged");
 * every row is shape-checked with length caps and read through own properties only, and keys such
 * as `__proto__`, `constructor` and `prototype` are never read, copied or assigned; tag names go
 * through `normaliseTagName`; unknown colours fall back; dates are clamped; rows with the same
 * page key are merged; bad rows are counted and the good ones kept.
 */

export const MAX_TAGS = 100_000;
export const MAX_PAGES = 500_000;
export const MAX_GROUPS = 10_000;
/** Chrome Sync holds at most 512 items in all, so more rules than this could never be kept. */
export const MAX_SITES = 400;
export const MAX_TITLE = 2_000;
export const MAX_URL = 8_192;
export const MAX_NOTE = 1_000_000;
export const MAX_TAGS_PER_PAGE = 100;
export const MAX_GROUP_PAGES = 5_000;
const MAX_ID = 200;
const MAX_DATE = 4_102_444_800_000; // 2100-01-01
const MAX_COUNT = 1_000_000_000;

export type ParseError =
  | 'too-large'
  | 'not-json'
  | 'not-a-tagged-export'
  | 'newer-version'
  | 'unsupported-version'
  | 'malformed';

export const ERROR_TEXT: Record<ParseError, string> = {
  'too-large': 'That file is larger than 50 MB, so it was not read.',
  'not-json': 'That file is not valid JSON.',
  'not-a-tagged-export': 'That file is not a Tagged export.',
  'newer-version': 'That export was made by a newer Tagged. Update Tagged to import it.',
  'unsupported-version': 'That export has a version this Tagged does not understand.',
  malformed: 'That file is damaged: its contents are not in the expected shape.',
};

export interface ImportRejects {
  tags: number;
  pages: number;
  groups: number;
  /** Tag names on pages dropped because they were not valid names. */
  tagNames: number;
  /** Rows with the same page key as an earlier row, merged into it. */
  mergedDuplicates: number;
  sites: number;
  workspaces: number;
  /** Present only when a reading row was dropped. */
  reading?: number;
}

export interface ValidatedSite {
  rule: ReturnType<typeof validateSiteRuleInput>;
  description: string;
  createdAt: number;
  updatedAt: number;
}

export interface ValidatedExport {
  tags: ExportedTag[];
  pages: ExportedPage[];
  stashedGroups: StashedGroup[];
  retrievalWeeks: Record<string, number>;
  /** Only the fields of each settings section that passed the same checks as a settings write. */
  settings: {
    tags: Record<string, boolean>;
    search: Record<string, boolean>;
    shelf: Record<string, unknown>;
  };
  adoptedFolderCount: number;
  /** Validated site rules (descriptions included). Absent from a v1 file written before M2b. */
  sites: ValidatedSite[];
  workspaces: WorkspaceInput[];
  reading: ExportedReading[];
  rejected: ImportRejects;
}

export type ParseResult = { ok: true; data: ValidatedExport } | { ok: false; error: ParseError };

const has = (o: object, k: string): boolean => Object.hasOwn(o, k);
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const own = (o: Record<string, unknown>, k: string): unknown => (has(o, k) ? o[k] : undefined);
const str = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.length <= max ? v : undefined;
const clampDate = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v)
    ? Math.min(Math.max(Math.trunc(v), 0), MAX_DATE)
    : undefined;
const count = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(Math.max(Math.trunc(v), 0), MAX_COUNT) : 0;

function arrayField(root: Record<string, unknown>, name: string, max: number): unknown[] | 'bad' {
  const v = own(root, name);
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > max) return 'bad';
  return v;
}

function validTagName(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length > MAX_TAG_NAME_LENGTH * 4) return undefined;
  const name = normaliseTagName(raw);
  return name && name.length <= MAX_TAG_NAME_LENGTH ? name : undefined;
}

const color = (v: unknown, name: string, colorForName: (n: string) => TagColor): TagColor =>
  typeof v === 'string' && (TAG_COLORS as readonly string[]).includes(v)
    ? (v as TagColor)
    : colorForName(name);

export function parseExport(text: unknown, colorForName: (n: string) => TagColor): ParseResult {
  if (typeof text !== 'string') return { ok: false, error: 'not-json' };
  if (text.length > MAX_IMPORT_CHARS) return { ok: false, error: 'too-large' };
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return { ok: false, error: 'not-json' };
  }
  if (!isObj(root) || own(root, 'format') !== EXPORT_FORMAT) {
    return { ok: false, error: 'not-a-tagged-export' };
  }
  const version = own(root, 'version');
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return { ok: false, error: 'unsupported-version' };
  }
  if (version > EXPORT_VERSION) return { ok: false, error: 'newer-version' };
  if (version !== EXPORT_VERSION) return { ok: false, error: 'unsupported-version' };

  const rawTags = arrayField(root, 'tags', MAX_TAGS);
  const rawPages = arrayField(root, 'pages', MAX_PAGES);
  const rawGroups = arrayField(root, 'stashedGroups', MAX_GROUPS);
  if (rawTags === 'bad' || rawPages === 'bad' || rawGroups === 'bad') {
    return { ok: false, error: 'malformed' };
  }
  const rejected: ImportRejects = {
    tags: 0,
    pages: 0,
    groups: 0,
    tagNames: 0,
    mergedDuplicates: 0,
    sites: 0,
    workspaces: 0,
  };

  // ---- tags (unique by case-folded key; the first row wins, later ones only lower createdAt) ----
  const tagsByKey = new Map<string, ExportedTag>();
  const usedIds = new Set<string>();
  for (const row of rawTags) {
    if (!isObj(row)) {
      rejected.tags += 1;
      continue;
    }
    const name = validTagName(own(row, 'name'));
    const id = str(own(row, 'id'), MAX_ID);
    if (!name || !id || id.trim() === '') {
      rejected.tags += 1;
      continue;
    }
    const key = tagKey(name);
    const createdAt = clampDate(own(row, 'createdAt')) ?? 0;
    const have = tagsByKey.get(key);
    if (have) {
      have.createdAt = Math.min(have.createdAt, createdAt);
      continue;
    }
    // An id used twice for different tags would alias them: the later one gets a derived id on import.
    tagsByKey.set(key, {
      id: usedIds.has(id) ? `${id}#${tagsByKey.size}` : id,
      name,
      key,
      color: color(own(row, 'color'), name, colorForName),
      ...(own(row, 'colorSet') === true ? { colorSet: true } : {}),
      ...(own(row, 'inherits') === true ? { inherits: true } : {}),
      createdAt,
    });
    usedIds.add(id);
  }

  // ---- pages ----
  const pagesByKey = new Map<string, ExportedPage>();
  for (const row of rawPages) {
    if (!isObj(row)) {
      rejected.pages += 1;
      continue;
    }
    const rawUrl = str(own(row, 'url'), MAX_URL);
    if (rawUrl === undefined || !isHttpUrl(rawUrl)) {
      rejected.pages += 1;
      continue;
    }
    const url = stripCredentials(rawUrl);
    const key = normalisedKey(url);
    const note = own(row, 'note');
    if (note !== undefined && (typeof note !== 'string' || note.length > MAX_NOTE)) {
      rejected.pages += 1;
      continue;
    }
    const names: string[] = [];
    const rawNames = own(row, 'tags');
    if (Array.isArray(rawNames)) {
      for (const n of rawNames.slice(0, MAX_TAGS_PER_PAGE)) {
        const name = validTagName(n);
        if (name) names.push(name);
        else rejected.tagNames += 1;
      }
    } else if (rawNames !== undefined) rejected.tagNames += 1;
    const title = (typeof own(row, 'title') === 'string' ? (own(row, 'title') as string) : '')
      .slice(0, MAX_TITLE)
      .trim();
    const createdAt = clampDate(own(row, 'createdAt')) ?? 0;
    const updatedAt = clampDate(own(row, 'updatedAt')) ?? createdAt;
    const page: ExportedPage = {
      key,
      url,
      title: title || url,
      tags: names,
      tagIds: [],
      retrievals: count(own(row, 'retrievals')),
      createdAt,
      updatedAt: Math.max(createdAt, updatedAt),
    };
    if (typeof note === 'string' && note.trim()) page.note = note;
    if (own(row, 'source') === 'adopted') page.source = 'adopted';
    const earlier = pagesByKey.get(key);
    if (earlier) {
      rejected.mergedDuplicates += 1;
      const merged = mergePage(
        { ...earlier, tagIds: earlier.tags } as never,
        { ...page, tagIds: page.tags } as never
      );
      earlier.tags = [...merged.tagIds];
      earlier.retrievals = merged.retrievals;
      earlier.createdAt = merged.createdAt;
      earlier.updatedAt = merged.updatedAt;
      if (merged.note !== undefined) earlier.note = merged.note;
      else delete earlier.note;
      if (merged.source) earlier.source = merged.source;
      continue;
    }
    pagesByKey.set(key, page);
  }
  // Tag names are deduplicated by folded name per page; a tag the tag list lacks is created on import.
  for (const page of pagesByKey.values()) {
    const seen = new Map<string, string>();
    for (const n of page.tags) if (!seen.has(tagKey(n))) seen.set(tagKey(n), n);
    page.tags = [...seen.values()];
  }

  // ---- stashed groups ----
  const groups = new Map<string, StashedGroup>();
  for (const row of rawGroups) {
    if (!isObj(row)) {
      rejected.groups += 1;
      continue;
    }
    const id = str(own(row, 'id'), MAX_ID);
    const title = str(own(row, 'title'), MAX_TITLE) ?? '';
    const keys = own(row, 'pageKeys');
    if (!id || !Array.isArray(keys) || keys.length > MAX_GROUP_PAGES) {
      rejected.groups += 1;
      continue;
    }
    const pageKeys = keys.filter((k): k is string => typeof k === 'string' && k.length <= MAX_URL);
    const c = own(row, 'color');
    groups.set(id, {
      id,
      title,
      color:
        typeof c === 'string' && (TAG_COLORS as readonly string[]).includes(c)
          ? (c as TagColor)
          : 'grey',
      pageKeys: [...new Set(pageKeys)],
      stashedAt: clampDate(own(row, 'stashedAt')) ?? 0,
    });
  }

  // ---- site rules (optional; each validated exactly like one typed into the form) ----
  const sites: ValidatedSite[] = [];
  const rawSites = own(root, 'sites');
  if (rawSites !== undefined) {
    if (!Array.isArray(rawSites)) rejected.sites += 1;
    else {
      const seen = new Set<string>();
      for (const row of rawSites.slice(0, MAX_SITES)) {
        try {
          const rule = validateSiteRuleInput(row);
          const description = isObj(row) ? own(row, 'description') : undefined;
          if (
            seen.has(rule.pattern) ||
            (description !== undefined &&
              (typeof description !== 'string' || description.length > MAX_DESCRIPTION))
          ) {
            rejected.sites += 1;
            continue;
          }
          seen.add(rule.pattern);
          sites.push({
            rule,
            description: typeof description === 'string' ? description : '',
            createdAt: clampDate(isObj(row) ? own(row, 'createdAt') : undefined) ?? 0,
            updatedAt: clampDate(isObj(row) ? own(row, 'updatedAt') : undefined) ?? 0,
          });
        } catch {
          rejected.sites += 1;
        }
      }
      rejected.sites += Math.max(0, rawSites.length - MAX_SITES);
    }
  }

  // ---- workspaces (optional) ----
  const workspaces: WorkspaceInput[] = [];
  const rawWorkspaces = own(root, 'workspaces');
  if (rawWorkspaces !== undefined) {
    if (!Array.isArray(rawWorkspaces)) rejected.workspaces += 1;
    else {
      for (const row of rawWorkspaces.slice(0, MAX_WORKSPACES)) {
        try {
          workspaces.push(validateWorkspaceInput(row));
        } catch {
          rejected.workspaces += 1;
        }
      }
      rejected.workspaces += Math.max(0, rawWorkspaces.length - MAX_WORKSPACES);
    }
  }

  // ---- the reading queue (optional) ----
  const reading = readReading(own(root, 'reading'), rejected);

  // ---- retrieval weeks ----
  const weeks: Record<string, number> = {};
  const rawWeeks = own(root, 'retrievalWeeks');
  if (isObj(rawWeeks)) {
    for (const k of Object.keys(rawWeeks)) {
      const n = own(rawWeeks, k);
      if (parseYmd(k) && typeof n === 'number' && Number.isSafeInteger(n) && n > 0) {
        weeks[k] = Math.min(n, MAX_COUNT);
      }
    }
  }

  return {
    ok: true,
    data: {
      tags: [...tagsByKey.values()],
      pages: [...pagesByKey.values()],
      stashedGroups: [...groups.values()],
      retrievalWeeks: weeks,
      settings: readSettings(own(root, 'settings')),
      sites,
      workspaces,
      reading,
      adoptedFolderCount: Array.isArray(own(root, 'adoptedFolders'))
        ? (own(root, 'adoptedFolders') as unknown[]).length
        : 0,
      rejected,
    },
  };
}

/** A row is kept by the page key its address normalises to; a bad one is counted and dropped. */
function readReading(raw: unknown, rejected: ImportRejects): ExportedReading[] {
  if (raw === undefined) return [];
  const out = new Map<string, ExportedReading>();
  let bad = Array.isArray(raw) ? Math.max(0, raw.length - MAX_PAGES) : 1;
  for (const row of Array.isArray(raw) ? raw.slice(0, MAX_PAGES) : []) {
    const url = isObj(row) ? str(own(row, 'key'), MAX_URL) : undefined;
    const status = isObj(row) ? READING_STATUSES.find((s) => s === own(row, 'status')) : undefined;
    if (!isObj(row) || url === undefined || !isHttpUrl(url) || !status) {
      bad += 1;
      continue;
    }
    const key = normalisedKey(stripCredentials(url));
    const openedAt = clampDate(own(row, 'openedAt'));
    const finishedAt = clampDate(own(row, 'finishedAt'));
    const progress = own(row, 'progress');
    const words = count(own(row, 'words'));
    out.set(key, {
      key,
      status,
      addedAt: clampDate(own(row, 'addedAt')) ?? 0,
      ...(openedAt === undefined ? {} : { openedAt }),
      ...(finishedAt === undefined || status !== 'finished' ? {} : { finishedAt }),
      ...(typeof progress === 'number' && progress >= 0 && progress <= 1 ? { progress } : {}),
      ...(words > 0 ? { words } : {}),
    });
  }
  if (bad > 0) rejected.reading = bad;
  return [...out.values()];
}

const BOOL_FIELDS = {
  tags: ['domainSuggestions', 'titleTags'],
  search: ['retrievalCounter'],
} as const;

/** Only fields that are present AND valid; `shelf.enabled` is left out on purpose (it closes tabs). */
function readSettings(raw: unknown): ValidatedExport['settings'] {
  const out: ValidatedExport['settings'] = { tags: {}, search: {}, shelf: {} };
  if (!isObj(raw)) return out;
  for (const section of ['tags', 'search'] as const) {
    const s = own(raw, section);
    if (!isObj(s)) continue;
    for (const f of BOOL_FIELDS[section]) {
      const v = own(s, f);
      if (typeof v === 'boolean') out[section][f] = v;
    }
  }
  const shelf = own(raw, 'shelf');
  if (isObj(shelf)) {
    for (const f of ['untaggedIdleMs', 'taggedIdleMs', 'warnLeadMs', 'sweepIntervalMin'] as const) {
      const v = own(shelf, f);
      if (v === null || typeof v === 'number') out.shelf[f] = v;
    }
  }
  return out;
}
