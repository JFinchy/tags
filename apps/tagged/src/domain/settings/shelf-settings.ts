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
  /**
   * What the sweep does with tabs in a Chrome tab group (§7.9, §7.11): `unit` shelves a whole
   * group when its newest tab is idle; `tab` treats a grouped tab like any other; `never` leaves
   * every grouped tab alone (M2's behaviour). Shared groups are left alone in every mode.
   */
  groups: ShelfGroupMode;
}

export const SHELF_GROUP_MODES = ['unit', 'tab', 'never'] as const;
export type ShelfGroupMode = (typeof SHELF_GROUP_MODES)[number];

export const SHELF_CHOICES = {
  untaggedIdleMs: [12 * HOUR_MS, 24 * HOUR_MS, 3 * DAY_MS],
  taggedIdleMs: [3 * DAY_MS, 7 * DAY_MS, 30 * DAY_MS, null],
  warnLeadMs: [1 * HOUR_MS, 2 * HOUR_MS, 6 * HOUR_MS],
  sweepIntervalMin: [30, 60],
  groups: SHELF_GROUP_MODES,
} as const;

export const DEFAULT_SHELF_SETTINGS: ShelfSettings = {
  enabled: false,
  untaggedIdleMs: 24 * HOUR_MS,
  taggedIdleMs: 7 * DAY_MS,
  warnLeadMs: 2 * HOUR_MS,
  sweepIntervalMin: 30,
  groups: 'unit',
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function choose<T extends number | string | null>(
  raw: unknown,
  allowed: readonly T[],
  fallback: T
): T {
  return (allowed as readonly unknown[]).includes(raw) ? (raw as T) : fallback;
}

/**
 * A user who turned Shelf on before the `groups` setting existed (stored `enabled: true`, no
 * `groups`) gets `'never'`, which is what M2 did: their grouped tabs must not start closing because
 * of an upgrade. New installs, and users whose Shelf is off, get the `'unit'` default.
 */
export function needsGroupsGrandfather(stored: unknown): boolean {
  const shelf = isRecord(stored) && isRecord(stored.shelf) ? stored.shelf : undefined;
  return shelf !== undefined && shelf.enabled === true && shelf.groups === undefined;
}

/** Stored when the grandfather rule was applied; the Shelf view shows its one-time notice for it. */
export const GROUPS_GRANDFATHERED_KEY = 'groupsGrandfathered';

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
    groups: choose(
      shelf.groups,
      SHELF_CHOICES.groups,
      needsGroupsGrandfather(stored) ? 'never' : d.groups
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

/** Persists the grandfather rule (idempotent; best effort: the parse rule already applies it). */
export async function grandfatherShelfGroups(api: ChromeApi): Promise<boolean> {
  try {
    const stored = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];
    if (!needsGroupsGrandfather(stored)) return false;
    const root = stored as Record<string, unknown>;
    await api.storage.sync.set({
      [SETTINGS_KEY]: {
        ...root,
        shelf: { ...(root.shelf as object), groups: 'never', [GROUPS_GRANDFATHERED_KEY]: true },
      },
    });
    return true;
  } catch {
    return false;
  }
}

/** Whether the one-time "Shelf can now shelve tab groups" notice is still owed. */
export async function groupsNoticePending(api: ChromeApi): Promise<boolean> {
  try {
    const stored = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];
    const shelf = isRecord(stored) && isRecord(stored.shelf) ? stored.shelf : {};
    return shelf[GROUPS_GRANDFATHERED_KEY] === true && shelf.groups === 'never';
  } catch {
    return false;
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
    } else if (key === 'groups' && SHELF_CHOICES.groups.includes(value as never)) {
      out.groups = value as ShelfGroupMode;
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
  const marker = needsGroupsGrandfather(stored) ? { [GROUPS_GRANDFATHERED_KEY]: true } : {};
  await api.storage.sync.set({
    [SETTINGS_KEY]: { ...root, shelf: { ...shelfRaw, ...next, ...marker } },
  });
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
