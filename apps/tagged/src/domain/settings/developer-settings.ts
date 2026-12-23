import {
  learnPrefixFromKey,
  normaliseTicketPrefix,
  type RecogniseOptions,
  type WorkProvider,
} from '@tag-manager/url';
import type { ChromeApi, StorageChange } from '../../platform/chrome-api';
import { InvalidSettingsError, SETTINGS_KEY } from './shelf-settings';

/**
 * The Developer settings section (reset proposal §7.9, §7.17): the master switch, the provider
 * toggles, the ticket-key prefix allowlist (learned + manual), "PR sub-pages as one page" and
 * auto-tags — all defaulting ON because the target user is a developer and Tier 0 needs no
 * permission. Stored in `storage.sync` under the shared `tagged.settings` key, one section, with
 * the same rules as Shelf's: a read checks every field on its own and never throws, a write
 * keeps every other section and unknown keys, a patch from the UI is validated strictly.
 *
 * The UI is M3-3's Developer section; this module is the keys, the defaults and the prefix store
 * hook (`addTicketPrefix`, `learnTicketPrefix`, `removeTicketPrefix`) it writes through. Like
 * every section write, serialise read-modify-write with the `tagged-settings` lock when the
 * caller holds one.
 */

export interface DeveloperSettings {
  /** Master switch for chips, auto-tags, threads and dev scopes (§7.9 "on"). */
  enabled: boolean;
  /** Add `#pr` / `#repo/{owner}/{repo}` / ticket keys when stashing (§7.9 "on"). */
  autoTags: boolean;
  /** Count a PR's `/files` and `/commits` as the same page for duplicates (§7.9 "on"). */
  subPagesAsOne: boolean;
  /** Learned and manual ticket-key prefixes, upper-case, at most `MAX_TICKET_PREFIXES`. */
  prefixes: string[];
  /** Per-provider recognition switches (§7.9 "each can be switched off"). */
  providers: Record<WorkProvider, boolean>;
}

/** Every provider the recogniser knows, all on by default. */
export const WORK_PROVIDERS: readonly WorkProvider[] = [
  'github',
  'gitlab',
  'bitbucket',
  'jira',
  'linear',
  'shortcut',
  'asana',
  'sentry',
  'vercel',
  'netlify',
  'custom',
];

export const MAX_TICKET_PREFIXES = 64;

export const DEFAULT_DEVELOPER_SETTINGS: DeveloperSettings = {
  enabled: true,
  autoTags: true,
  subPagesAsOne: true,
  prefixes: [],
  providers: Object.fromEntries(WORK_PROVIDERS.map((p) => [p, true])) as Record<
    WorkProvider,
    boolean
  >,
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Normalises a stored prefix list: valid, unique, upper-case, capped (invalid entries dropped). */
export function parsePrefixes(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const prefix = normaliseTicketPrefix(entry);
    if (prefix === undefined || out.includes(prefix)) continue;
    out.push(prefix);
    if (out.length >= MAX_TICKET_PREFIXES) break;
  }
  return out;
}

function parseProviders(raw: unknown): Record<WorkProvider, boolean> {
  const stored = isRecord(raw) ? raw : {};
  return Object.fromEntries(WORK_PROVIDERS.map((p) => [p, stored[p] !== false])) as Record<
    WorkProvider,
    boolean
  >;
}

/** Turns whatever is stored into valid developer settings, field by field. */
export function parseDeveloperSettings(stored: unknown): DeveloperSettings {
  const dev = isRecord(stored) && isRecord(stored.developer) ? stored.developer : {};
  return {
    enabled: dev.enabled !== false,
    autoTags: dev.autoTags !== false,
    subPagesAsOne: dev.subPagesAsOne !== false,
    prefixes: parsePrefixes(dev.prefixes),
    providers: parseProviders(dev.providers),
  };
}

export interface DeveloperSettingsRead {
  settings: DeveloperSettings;
  /** False when `storage.sync` could not be read (the defaults, all on, are in effect). */
  ok: boolean;
}

/** Reads the Developer settings. Never rejects. */
export async function readDeveloperSettings(api: ChromeApi): Promise<DeveloperSettingsRead> {
  try {
    const stored = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];
    return { settings: parseDeveloperSettings(stored), ok: true };
  } catch {
    return { settings: { ...DEFAULT_DEVELOPER_SETTINGS }, ok: false };
  }
}

/**
 * The identity options for every "one PR = one page" surface (§7.17): `undefined` when the
 * Developer master switch or the sub-pages toggle is off (strict keys only), otherwise the
 * provider switches (§7.9). The duplicates engine, the Shelf's tagged lookup and the
 * archive-reopen jump all read it from here, so they can never split apart (review #1/#3).
 */
export async function workCollapseOptions(api: ChromeApi): Promise<RecogniseOptions | undefined> {
  const { settings } = await readDeveloperSettings(api);
  if (!settings.enabled || !settings.subPagesAsOne) return undefined;
  return { providers: settings.providers };
}

const BOOLEAN_KEYS = new Set(['enabled', 'autoTags', 'subPagesAsOne']);

function validatePrefixesPatch(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((p) => typeof p === 'string')) {
    throw new InvalidSettingsError('invalid Developer setting: prefixes');
  }
  if (value.length > MAX_TICKET_PREFIXES) {
    throw new InvalidSettingsError(`at most ${MAX_TICKET_PREFIXES} ticket prefixes`);
  }
  const normalised: string[] = [];
  for (const p of value as string[]) {
    const one = normaliseTicketPrefix(p);
    if (one === undefined) throw new InvalidSettingsError(`invalid ticket prefix: ${p}`);
    if (!normalised.includes(one)) normalised.push(one);
  }
  return normalised;
}

function validateProvidersPatch(value: unknown): Record<WorkProvider, boolean> {
  if (!isRecord(value)) {
    throw new InvalidSettingsError('invalid Developer setting: providers');
  }
  const providers: Partial<Record<WorkProvider, boolean>> = {};
  for (const [id, on] of Object.entries(value)) {
    if (!(WORK_PROVIDERS as readonly string[]).includes(id) || typeof on !== 'boolean') {
      throw new InvalidSettingsError(`invalid provider: ${id}`);
    }
    providers[id as WorkProvider] = on;
  }
  return providers as Record<WorkProvider, boolean>;
}

/** Validates a patch strictly (an invalid UI request is an error, not a fallback). */
export function validateDeveloperPatch(patch: unknown): Partial<DeveloperSettings> {
  if (!isRecord(patch) || Object.getPrototypeOf(patch) !== Object.prototype) {
    throw new InvalidSettingsError('settings patch must be a plain object');
  }
  const out: Partial<DeveloperSettings> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (BOOLEAN_KEYS.has(key)) {
      if (typeof value !== 'boolean') {
        throw new InvalidSettingsError(`invalid Developer setting: ${key}`);
      }
      out[key as 'enabled' | 'autoTags' | 'subPagesAsOne'] = value;
    } else if (key === 'prefixes') {
      out.prefixes = validatePrefixesPatch(value);
    } else if (key === 'providers') {
      out.providers = validateProvidersPatch(value);
    } else {
      throw new InvalidSettingsError(`invalid Developer setting: ${key}`);
    }
  }
  return out;
}

/**
 * A patch may name a subset of providers (`{ providers: { github: false } }`): providers left
 * out keep their stored value, or default to on when none is stored.
 */
export type DeveloperSettingsPatch = Partial<Omit<DeveloperSettings, 'providers'>> & {
  providers?: Partial<Record<WorkProvider, boolean>>;
};

/**
 * Applies a validated patch and writes the section, keeping other sections and unknown keys
 * (top level and inside `developer`). The result is re-parsed, so a partial `providers` patch
 * comes back as the full record. Rejects when `storage.sync` does (quota, rate limit).
 */
export async function updateDeveloperSettings(
  api: ChromeApi,
  patch: DeveloperSettingsPatch
): Promise<DeveloperSettings> {
  let stored: unknown;
  try {
    stored = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];
  } catch {
    stored = undefined;
  }
  const root = isRecord(stored) ? stored : {};
  const rawSection = isRecord(root.developer) ? root.developer : {};
  const parsed = parseDeveloperSettings(stored);
  const merged = {
    ...parsed,
    ...patch,
    // A partial providers patch keeps the other switches as they are, instead of resetting them.
    providers: { ...parsed.providers, ...(patch.providers ?? {}) },
  };
  const next = parseDeveloperSettings({ developer: merged });
  await api.storage.sync.set({
    [SETTINGS_KEY]: { ...root, developer: { ...rawSection, ...next } },
  });
  return next;
}

/**
 * Calls `listener` with the new settings whenever the settings key changes in `storage.sync`,
 * including changes made on another device. Returns the unsubscribe function.
 */
export function subscribeDeveloperSettings(
  api: ChromeApi,
  listener: (settings: DeveloperSettings) => void
): () => void {
  return api.storage.onChanged((changes: Record<string, StorageChange>, area) => {
    if (area !== 'sync') return;
    const change = changes[SETTINGS_KEY];
    if (change) listener(parseDeveloperSettings(change.newValue));
  });
}

/**
 * Adds a manual prefix (`§7.9 "plus manual entries"`). Normalised (`eng` → `ENG`); a prefix that
 * cannot be one is an error; re-adding a known prefix is a no-op that still returns it.
 */
export async function addTicketPrefix(api: ChromeApi, prefix: string): Promise<string> {
  const normalised = normaliseTicketPrefix(prefix);
  if (normalised === undefined) throw new InvalidSettingsError(`invalid ticket prefix: ${prefix}`);
  const { settings } = await readDeveloperSettings(api);
  if (settings.prefixes.includes(normalised)) return normalised;
  if (settings.prefixes.length >= MAX_TICKET_PREFIXES) {
    throw new InvalidSettingsError(`at most ${MAX_TICKET_PREFIXES} ticket prefixes`);
  }
  await updateDeveloperSettings(api, { prefixes: [...settings.prefixes, normalised] });
  return normalised;
}

/**
 * Learns the prefix of a ticket key Tagged already recognised (`ENG-142` → `ENG`), the hook the
 * M3-3 settings surface calls when you open a ticket. Returns `undefined` when the input is not
 * one key (learning never scans free text) — then nothing is written. Otherwise `{ prefix,
 * stored }`: `stored` is whether the prefix is in the allowlist after the call, so a full list
 * answers `stored: false` (the skip the caller must be able to tell from a learn; review #11).
 */
export async function learnTicketPrefix(
  api: ChromeApi,
  key: string
): Promise<{ prefix: string; stored: boolean } | undefined> {
  const prefix = learnPrefixFromKey(key);
  if (prefix === undefined) return undefined;
  const { settings } = await readDeveloperSettings(api);
  if (settings.prefixes.includes(prefix)) return { prefix, stored: true };
  if (settings.prefixes.length >= MAX_TICKET_PREFIXES) return { prefix, stored: false };
  await updateDeveloperSettings(api, { prefixes: [...settings.prefixes, prefix] });
  return { prefix, stored: true };
}

/** Removes a prefix (normalised first). A missing or already-absent prefix is a no-op. */
export async function removeTicketPrefix(api: ChromeApi, prefix: string): Promise<void> {
  const normalised = normaliseTicketPrefix(prefix);
  if (normalised === undefined) throw new InvalidSettingsError(`invalid ticket prefix: ${prefix}`);
  const { settings } = await readDeveloperSettings(api);
  const next = settings.prefixes.filter((p) => p !== normalised);
  if (next.length !== settings.prefixes.length) {
    await updateDeveloperSettings(api, { prefixes: next });
  }
}

/** The learned + manual prefixes, upper-case. Never rejects (a read failure reads as none). */
export async function listTicketPrefixes(api: ChromeApi): Promise<string[]> {
  const { settings } = await readDeveloperSettings(api);
  return settings.prefixes;
}
