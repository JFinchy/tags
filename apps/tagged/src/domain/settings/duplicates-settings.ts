import { DUPLICATE_MATCH_MODES, type DuplicateMatchMode } from '@tag-manager/url';
import type { ChromeApi, StorageChange } from '../../platform/chrome-api';
import { InvalidSettingsError, SETTINGS_KEY } from './shelf-settings';

/**
 * The `duplicates` section of the settings object (reset proposal §7.9, §7.10), next to `shelf`,
 * `tags` and `search` under the same `storage.sync` key. Same rules as the other sections: a read
 * never throws and checks each field alone; a write replaces only this section and keeps every
 * other section and unknown key.
 *
 * The default is the safe one (§8 Q5, §7.16 rule 8): `flag` marks both tabs and closes nothing.
 * Per-site rules override these two fields one by one.
 */

export const GLOBAL_DUPLICATE_ACTIONS = ['allow', 'jump', 'close-old', 'flag'] as const;
export type GlobalDuplicateAction = (typeof GLOBAL_DUPLICATE_ACTIONS)[number];

export interface DuplicateSettings {
  action: GlobalDuplicateAction;
  match: DuplicateMatchMode;
}

export const DEFAULT_DUPLICATE_SETTINGS: DuplicateSettings = {
  action: 'flag',
  match: 'ignore-hash',
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export function parseDuplicateSettings(stored: unknown): DuplicateSettings {
  const raw = isRecord(stored) && isRecord(stored.duplicates) ? stored.duplicates : {};
  return {
    action: (GLOBAL_DUPLICATE_ACTIONS as readonly unknown[]).includes(raw.action)
      ? (raw.action as GlobalDuplicateAction)
      : DEFAULT_DUPLICATE_SETTINGS.action,
    match: (DUPLICATE_MATCH_MODES as readonly unknown[]).includes(raw.match)
      ? (raw.match as DuplicateMatchMode)
      : DEFAULT_DUPLICATE_SETTINGS.match,
  };
}

/** Never rejects. `ok: false` means the defaults are in effect because `storage.sync` failed. */
export async function readDuplicateSettings(
  api: ChromeApi
): Promise<{ settings: DuplicateSettings; ok: boolean }> {
  try {
    const stored = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];
    return { settings: parseDuplicateSettings(stored), ok: true };
  } catch {
    return { settings: { ...DEFAULT_DUPLICATE_SETTINGS }, ok: false };
  }
}

export function validateDuplicatePatch(patch: unknown): Partial<DuplicateSettings> {
  if (!isRecord(patch) || Object.getPrototypeOf(patch) !== Object.prototype) {
    throw new InvalidSettingsError('settings patch must be a plain object');
  }
  const out: Partial<DuplicateSettings> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'action' && (GLOBAL_DUPLICATE_ACTIONS as readonly unknown[]).includes(value)) {
      out.action = value as GlobalDuplicateAction;
    } else if (key === 'match' && (DUPLICATE_MATCH_MODES as readonly unknown[]).includes(value)) {
      out.match = value as DuplicateMatchMode;
    } else {
      throw new InvalidSettingsError(`invalid duplicates setting: ${key}`);
    }
  }
  return out;
}

export async function updateDuplicateSettings(
  api: ChromeApi,
  patch: Partial<DuplicateSettings>
): Promise<DuplicateSettings> {
  let stored: unknown;
  try {
    stored = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];
  } catch {
    stored = undefined;
  }
  const root = isRecord(stored) ? stored : {};
  const raw = isRecord(root.duplicates) ? root.duplicates : {};
  const next = { ...parseDuplicateSettings(stored), ...patch };
  await api.storage.sync.set({ [SETTINGS_KEY]: { ...root, duplicates: { ...raw, ...next } } });
  return next;
}

export function subscribeDuplicateSettings(
  api: ChromeApi,
  listener: (settings: DuplicateSettings) => void
): () => void {
  return api.storage.onChanged((changes: Record<string, StorageChange>, area) => {
    if (area !== 'sync') return;
    const change = changes[SETTINGS_KEY];
    if (change) listener(parseDuplicateSettings(change.newValue));
  });
}
