import { type DayLeft, parseLeft } from '../day/left';
import { type StashedGroup, TAG_COLORS, type TagColor } from '../db';
import { type Environment, normaliseOrigin, normaliseSite } from '../dev/environments';
import type { QueryPreset } from '../dev/presets';
import { parsePreset } from '../dev/store';
import { type LastRun, readLastRun, readSteps, type WorkspaceStep } from '../project/steps';
import { readQuotes } from '../quotes/quotes';
import { READING_STATUSES } from '../reading/types';
import { MAX_REFUSALS, type RefusalRow } from '../refusals/store';
import { parseYmd } from '../retrieval/weeks';
import { type ImportedSettings, readSettings } from '../settings/portable';
import { MAX_SAVED_PATHS, parseSavedPath, type SavedPath } from '../sites/saved-paths';
import { MAX_DESCRIPTION, validateSiteRuleInput } from '../sites/types';
import { MAX_TAG_NAME_LENGTH, normaliseTagName, tagKey } from '../tags/names';
import {
  emojiOf,
  MAX_ABOUT,
  MAX_PAGE_NAME,
  MAX_WORKSPACE_NOTE,
  slotOf,
  textOf,
} from '../text-fields';
import { isHttpUrl, normalisedKey, stripCredentials } from '../url-key';
import type { LeftRow } from '../workspaces/left';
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
export const MAX_ENVIRONMENTS = 500;
export const MAX_PRESETS = 500;
const MAX_LABEL = 64;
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

/** A workspace, and what only its own screen changes: how it is shown and its steps. */
export type ImportedWorkspace = WorkspaceInput & {
  kinds?: boolean;
  steps?: WorkspaceStep[];
  lastRun?: LastRun;
  /** The page that was used last in it (`workspaces/left.ts`). */
  left?: Omit<LeftRow, 'id'>;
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
  /** Present only when a row of that kind was dropped. */
  reading?: number;
  environments?: number;
  queryPresets?: number;
  savedPaths?: number;
  refusals?: number;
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
  settings: ImportedSettings;
  adoptedFolderCount: number;
  /** Validated site rules (descriptions included). Absent from a v1 file written before M2b. */
  sites: ValidatedSite[];
  workspaces: ImportedWorkspace[];
  reading: ExportedReading[];
  environments: Environment[];
  queryPresets: QueryPreset[];
  savedPaths: SavedPath[];
  refusals: RefusalRow[];
  dayLeft?: DayLeft;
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
  const usedSlots = new Set<number>();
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
      ...tagExtras(row, usedSlots),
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
    const name = textOf(own(row, 'name'), MAX_PAGE_NAME);
    if (name !== undefined) page.name = name;
    const quotes = readQuotes(own(row, 'quotes'));
    if (quotes) page.quotes = quotes;
    for (const mark of ['archivedAt', 'keptAt'] as const) {
      const at = clampDate(own(row, mark));
      if (at !== undefined) page[mark] = at;
    }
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
      if (merged.name !== undefined) earlier.name = merged.name;
      if (merged.quotes) earlier.quotes = merged.quotes;
      if (merged.archivedAt !== undefined) earlier.archivedAt = merged.archivedAt;
      if (merged.keptAt !== undefined) earlier.keptAt = merged.keptAt;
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
  const workspaces: ImportedWorkspace[] = [];
  const rawWorkspaces = own(root, 'workspaces');
  if (rawWorkspaces !== undefined) {
    if (!Array.isArray(rawWorkspaces)) rejected.workspaces += 1;
    else {
      for (const row of rawWorkspaces.slice(0, MAX_WORKSPACES)) {
        try {
          const input = validateWorkspaceInput(isObj(row) ? withGoodExtras(row) : row);
          const steps = isObj(row) ? readSteps(own(row, 'steps')) : [];
          const lastRun = isObj(row) ? readLastRun(own(row, 'lastRun')) : undefined;
          const left = isObj(row) ? readLeft(own(row, 'left')) : undefined;
          workspaces.push({
            ...input,
            ...(isObj(row) && own(row, 'kinds') === true ? { kinds: true } : {}),
            ...(steps.length > 0 ? { steps, ...(lastRun ? { lastRun } : {}) } : {}),
            ...(left ? { left } : {}),
          });
        } catch {
          rejected.workspaces += 1;
        }
      }
      rejected.workspaces += Math.max(0, rawWorkspaces.length - MAX_WORKSPACES);
    }
  }

  // ---- addresses, query presets, saved paths, refused suggestions (UI-0, optional) ----
  const environments = readList(root, 'environments', MAX_ENVIRONMENTS, readEnvironment, rejected);
  const queryPresets = readList(root, 'queryPresets', MAX_PRESETS, readPreset, rejected);
  const savedPaths = readList(root, 'savedPaths', MAX_SAVED_PATHS, readSavedPath, rejected);
  const refusals = readList(root, 'refusals', MAX_REFUSALS, readRefusal, rejected);

  // ---- the last End of day (optional); its windows and groups are another browser's ----
  const { sessionId: _theirs, ...dayLeft } = parseLeft(own(root, 'dayLeft')) ?? { at: -1 };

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
      environments,
      queryPresets,
      savedPaths,
      refusals,
      ...('tabs' in dayLeft ? { dayLeft } : {}),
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
    const keptAt = clampDate(own(row, 'keptAt'));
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
      ...(keptAt === undefined ? {} : { keptAt }),
    });
  }
  if (bad > 0) rejected.reading = bad;
  return [...out.values()];
}

function tagExtras(
  row: Record<string, unknown>,
  usedSlots: Set<number>
): Pick<ExportedTag, 'emoji' | 'about' | 'slot'> {
  const emoji = emojiOf(own(row, 'emoji'));
  const about = textOf(own(row, 'about'), MAX_ABOUT);
  const given = slotOf(own(row, 'slot'));
  // One number key holds one tag: the first row keeps it.
  const slot = given !== undefined && !usedSlots.has(given) ? given : undefined;
  if (slot !== undefined) usedSlots.add(slot);
  return {
    ...(emoji === undefined ? {} : { emoji }),
    ...(about === undefined ? {} : { about }),
    ...(slot === undefined ? {} : { slot }),
  };
}

/** A workspace row without an emoji or note that would get the whole row refused. */
function withGoodExtras(row: Record<string, unknown>): Record<string, unknown> {
  const { emoji, note, ...rest } = row;
  const good = { emoji: emojiOf(emoji), note: textOf(note, MAX_WORKSPACE_NOTE) };
  return {
    ...rest,
    ...(good.emoji === undefined ? {} : { emoji: good.emoji }),
    ...(good.note === undefined ? {} : { note: good.note }),
  };
}

/** An optional list: each row read on its own, bad and surplus ones counted under its name. */
function readList<T>(
  root: Record<string, unknown>,
  name: 'environments' | 'queryPresets' | 'savedPaths' | 'refusals',
  max: number,
  read: (row: Record<string, unknown>) => T | undefined,
  rejected: ImportRejects
): T[] {
  const raw = own(root, name);
  if (raw === undefined) return [];
  const rows = Array.isArray(raw) ? raw : [];
  const out = rows.slice(0, max).flatMap((row) => (isObj(row) ? [read(row)] : [undefined]));
  const good = out.filter((v): v is T => v !== undefined);
  const bad = Array.isArray(raw) ? raw.length - good.length : 1;
  if (bad > 0) rejected[name] = bad;
  return good;
}

function readEnvironment(row: Record<string, unknown>): Environment | undefined {
  const id = textOf(own(row, 'id'), MAX_ID);
  const label = textOf(own(row, 'label'), MAX_LABEL)?.trim();
  const origin = str(own(row, 'origin'), MAX_URL);
  const site = own(row, 'site');
  if (!id || !label || !origin || (site !== undefined && typeof site !== 'string')) return;
  try {
    return {
      id,
      label,
      origin: normaliseOrigin(origin),
      ...(site ? { site: normaliseSite(site) } : {}),
      createdAt: clampDate(own(row, 'createdAt')) ?? 0,
    };
  } catch {
    return;
  }
}

function readPreset(row: Record<string, unknown>): QueryPreset | undefined {
  try {
    return { ...parsePreset(row), createdAt: clampDate(own(row, 'createdAt')) ?? 0 };
  } catch {
    return;
  }
}

function readSavedPath(row: Record<string, unknown>): SavedPath | undefined {
  const path = parseSavedPath(row);
  return path && { ...path, createdAt: clampDate(own(row, 'createdAt')) ?? 0 };
}

/** Where a workspace was left. A page that cannot be one costs itself, not the time. */
function readLeft(raw: unknown): Omit<LeftRow, 'id'> | undefined {
  if (!isObj(raw)) return undefined;
  const at = clampDate(own(raw, 'at'));
  if (at === undefined) return undefined;
  const url = str(own(raw, 'url'), MAX_URL);
  if (url === undefined || !isHttpUrl(url)) return { at };
  const title = str(own(raw, 'title'), MAX_TITLE);
  return { at, url: stripCredentials(url), ...(title ? { title } : {}) };
}

function readRefusal(row: Record<string, unknown>): RefusalRow | undefined {
  const url = str(own(row, 'key'), MAX_URL);
  if (url === undefined || !isHttpUrl(url)) return;
  return { key: normalisedKey(stripCredentials(url)), at: clampDate(own(row, 'at')) ?? 0 };
}
