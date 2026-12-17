import type { ChromeApi, StorageChange } from '../../platform/chrome-api';

/**
 * Shelf settings (reset proposal §7.9), stored in `storage.sync` under ONE key so a change on
 * another device arrives as a single `storage.onChanged` event and the whole object stays far
 * below the 8 KB per-item quota. Shape: `{ shelf: { enabled, untaggedIdleMs, taggedIdleMs,
 * warnLeadMs, sweepIntervalMin }, ...unknown keys }`.
 *
 * Decisions:
 *  - Reads never throw and never trust the store: every field is checked against the allowed
 *    choices and falls back to its default on its own (a corrupt `warnLeadMs` does not reset
 *    `enabled`). A `storage.sync` failure reads as the defaults, which means Shelf OFF.
 *  - `taggedIdleMs: null` means "never shelve tagged tabs"; a missing field is the default (7d).
 *  - Unknown keys (a newer version's settings, another feature's) are preserved on write.
 */

export const SETTINGS_KEY = 'tagged.settings';

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

export interface ShelfSettings {
  /** Off until the user accepts Shelf at onboarding (or turns it on in settings). */
  enabled: boolean;
  /** Idle time before an untagged tab is shelved. */
  untaggedIdleMs: number;
  /** Idle time before a tagged tab is shelved; `null` = never. */
  taggedIdleMs: number | null;
  /** How long before shelving a tab shows the warning. */
  warnLeadMs: number;
  /** Minutes between sweeps (the alarm period). */
  sweepIntervalMin: number;
}

export const SHELF_CHOICES = {
  untaggedIdleMs: [12 * HOUR_MS, 24 * HOUR_MS, 3 * DAY_MS],
  taggedIdleMs: [3 * DAY_MS, 7 * DAY_MS, 30 * DAY_MS, null],
  warnLeadMs: [1 * HOUR_MS, 2 * HOUR_MS, 6 * HOUR_MS],
  sweepIntervalMin: [30, 60],
} as const;

export const DEFAULT_SHELF_SETTINGS: ShelfSettings = {
  enabled: false,
  untaggedIdleMs: 24 * HOUR_MS,
  taggedIdleMs: 7 * DAY_MS,
  warnLeadMs: 2 * HOUR_MS,
  sweepIntervalMin: 30,
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function choose<T extends number | null>(raw: unknown, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly unknown[]).includes(raw) ? (raw as T) : fallback;
}

/** Turns whatever is stored into valid settings, field by field. */
export function parseShelfSettings(stored: unknown): ShelfSettings {
  const shelf = isRecord(stored) && isRecord(stored.shelf) ? stored.shelf : {};
  const d = DEFAULT_SHELF_SETTINGS;
  return {
    enabled: shelf.enabled === true,
    untaggedIdleMs: choose(shelf.untaggedIdleMs, SHELF_CHOICES.untaggedIdleMs, d.untaggedIdleMs),
    taggedIdleMs: choose<number | null>(
      shelf.taggedIdleMs,
      SHELF_CHOICES.taggedIdleMs,
      d.taggedIdleMs
    ),
    warnLeadMs: choose(shelf.warnLeadMs, SHELF_CHOICES.warnLeadMs, d.warnLeadMs),
    sweepIntervalMin: choose(
      shelf.sweepIntervalMin,
      SHELF_CHOICES.sweepIntervalMin,
      d.sweepIntervalMin
    ),
  };
}

export interface SettingsRead {
  settings: ShelfSettings;
  /** False when `storage.sync` could not be read (the defaults, so Shelf off, are in effect). */
  ok: boolean;
}

/** Reads the Shelf settings. Never rejects. */
export async function readShelfSettings(api: ChromeApi): Promise<SettingsRead> {
  try {
    const stored = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];
    return { settings: parseShelfSettings(stored), ok: true };
  } catch {
    return { settings: { ...DEFAULT_SHELF_SETTINGS }, ok: false };
  }
}

export class InvalidSettingsError extends Error {}

/** Validates a patch strictly (unlike a read, an invalid UI request is an error, not a fallback). */
export function validateShelfPatch(patch: unknown): Partial<ShelfSettings> {
  if (!isRecord(patch) || Object.getPrototypeOf(patch) !== Object.prototype) {
    throw new InvalidSettingsError('settings patch must be a plain object');
  }
  const out: Partial<ShelfSettings> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'enabled' && typeof value === 'boolean') out.enabled = value;
    else if (key === 'untaggedIdleMs' && SHELF_CHOICES.untaggedIdleMs.includes(value as never)) {
      out.untaggedIdleMs = value as number;
    } else if (key === 'taggedIdleMs' && SHELF_CHOICES.taggedIdleMs.includes(value as never)) {
      out.taggedIdleMs = value as number | null;
    } else if (key === 'warnLeadMs' && SHELF_CHOICES.warnLeadMs.includes(value as never)) {
      out.warnLeadMs = value as number;
    } else if (
      key === 'sweepIntervalMin' &&
      SHELF_CHOICES.sweepIntervalMin.includes(value as never)
    ) {
      out.sweepIntervalMin = value as number;
    } else {
      throw new InvalidSettingsError(`invalid Shelf setting: ${key}`);
    }
  }
  return out;
}

/**
 * Applies a validated patch and writes the result, keeping unknown keys (top level and inside
 * `shelf`). The known fields are rewritten normalised, so a corrupt stored field is repaired.
 * Rejects when `storage.sync` does (quota, rate limit): the caller reports it.
 */
export async function updateShelfSettings(
  api: ChromeApi,
  patch: Partial<ShelfSettings>
): Promise<ShelfSettings> {
  let stored: unknown;
  try {
    stored = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];
  } catch {
    stored = undefined;
  }
  const root = isRecord(stored) ? stored : {};
  const shelfRaw = isRecord(root.shelf) ? root.shelf : {};
  const next = { ...parseShelfSettings(stored), ...patch };
  await api.storage.sync.set({ [SETTINGS_KEY]: { ...root, shelf: { ...shelfRaw, ...next } } });
  return next;
}

/**
 * Calls `listener` with the new settings whenever the settings key changes in `storage.sync`,
 * including changes made on another device. Returns the unsubscribe function.
 */
export function subscribeShelfSettings(
  api: ChromeApi,
  listener: (settings: ShelfSettings) => void
): () => void {
  return api.storage.onChanged((changes: Record<string, StorageChange>, area) => {
    if (area !== 'sync') return;
    const change = changes[SETTINGS_KEY];
    if (change) listener(parseShelfSettings(change.newValue));
  });
}
