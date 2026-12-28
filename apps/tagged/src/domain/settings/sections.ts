import type { ChromeApi } from '../../platform/chrome-api';
import { InvalidSettingsError, SETTINGS_KEY } from './shelf-settings';

/**
 * The `tags` and `search` sections of the settings object (reset proposal §7.9), stored next to
 * `shelf` under the SAME `storage.sync` key (one `onChanged` event, far below the 8 KB item quota).
 *
 *   { shelf: {...}, tags: { domainSuggestions }, search: { retrievalCounter }, ...unknown keys }
 *
 * Same rules as Shelf's: a read never throws and checks every field on its own (a corrupt
 * `retrievalCounter` does not reset `domainSuggestions`), a storage failure reads as the defaults,
 * and a write keeps every other section and unknown key. A write replaces only the section it
 * names, so saving one section can never clobber another. Callers serialise writes with the
 * `tagged-settings` lock: the read-modify-write below is not atomic across contexts.
 */

export interface TagsSettings {
  /** Suggest tags that other pages on the same site carry (computed on this device). */
  domainSuggestions: boolean;
  /**
   * Write `#tags` after the title of bookmarks INSIDE the Tagged folder (off by default). Never
   * touches adopted bookmarks elsewhere: their tags stay on this device.
   */
  titleTags: boolean;
}

export interface SearchSettings {
  /** Count "saved page opened again" locally. Off records nothing (existing counts stay). */
  retrievalCounter: boolean;
  /** The line on Mondays about the week before (`tags-olsw`). */
  weekLine: boolean;
  /** Mention a button's key, once, after three clicks on it. */
  keyTips: boolean;
}

export const DEFAULT_TAGS_SETTINGS: TagsSettings = {
  domainSuggestions: true,
  titleTags: false,
};
export const DEFAULT_SEARCH_SETTINGS: SearchSettings = {
  retrievalCounter: true,
  weekLine: true,
  keyTips: true,
};

export type SettingsSection = 'tags' | 'search';

interface SectionMap {
  tags: TagsSettings;
  search: SearchSettings;
}

const DEFAULTS: { [K in SettingsSection]: SectionMap[K] } = {
  tags: DEFAULT_TAGS_SETTINGS,
  search: DEFAULT_SEARCH_SETTINGS,
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const bool = (raw: unknown, fallback: boolean): boolean =>
  typeof raw === 'boolean' ? raw : fallback;

/** Turns whatever is stored into valid section settings, field by field. */
export function parseSection<K extends SettingsSection>(stored: unknown, section: K): SectionMap[K];
export function parseSection(
  stored: unknown,
  section: SettingsSection
): SectionMap[SettingsSection] {
  const raw = isRecord(stored) && isRecord(stored[section]) ? stored[section] : {};
  if (section === 'tags') {
    return {
      domainSuggestions: bool(raw.domainSuggestions, DEFAULT_TAGS_SETTINGS.domainSuggestions),
      titleTags: bool(raw.titleTags, DEFAULT_TAGS_SETTINGS.titleTags),
    };
  }
  const known = Object.entries(DEFAULT_SEARCH_SETTINGS);
  return Object.fromEntries(
    known.map(([k, v]) => [k, bool(raw[k], v)])
  ) as unknown as SearchSettings;
}

export const parseTagsSettings = (stored: unknown): TagsSettings => parseSection(stored, 'tags');
export const parseSearchSettings = (stored: unknown): SearchSettings =>
  parseSection(stored, 'search');

/** Reads a section. Never rejects: a `storage.sync` failure reads as the defaults. */
export async function readSection<K extends SettingsSection>(
  api: ChromeApi,
  section: K
): Promise<SectionMap[K]> {
  try {
    const stored = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];
    return parseSection(stored, section);
  } catch {
    return { ...DEFAULTS[section] };
  }
}

/** Validates a patch strictly: an invalid UI request is an error, not a fallback. */
export function validateSectionPatch<K extends SettingsSection>(
  section: K,
  patch: unknown
): Partial<SectionMap[K]> {
  if (!isRecord(patch) || Object.getPrototypeOf(patch) !== Object.prototype) {
    throw new InvalidSettingsError('settings patch must be a plain object');
  }
  const allowed = Object.keys(DEFAULTS[section]);
  const out: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (!allowed.includes(key) || typeof value !== 'boolean') {
      throw new InvalidSettingsError(`invalid ${section} setting: ${key}`);
    }
    out[key] = value;
  }
  return out as Partial<SectionMap[K]>;
}

/**
 * Applies a validated patch to ONE section and writes the object back, keeping every other
 * section and unknown key (top level and inside the section). The section's known fields are
 * rewritten normalised, so a corrupt stored field is repaired. Rejects when `storage.sync` does.
 */
export async function updateSection<K extends SettingsSection>(
  api: ChromeApi,
  section: K,
  patch: Partial<SectionMap[K]>
): Promise<SectionMap[K]> {
  let stored: unknown;
  try {
    stored = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];
  } catch {
    stored = undefined;
  }
  const root = isRecord(stored) ? stored : {};
  const rawSection = isRecord(root[section]) ? (root[section] as Record<string, unknown>) : {};
  const next = { ...parseSection(stored, section), ...patch } as SectionMap[K];
  await api.storage.sync.set({
    [SETTINGS_KEY]: { ...root, [section]: { ...rawSection, ...next } },
  });
  return next;
}
