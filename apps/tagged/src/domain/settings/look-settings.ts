import type { ChromeApi } from '../../platform/chrome-api';
import { InvalidSettingsError, SETTINGS_KEY } from './shelf-settings';

/**
 * How the new interface looks: the `look` section of the shared settings object. In the settings,
 * never in `localStorage`, which Chrome keeps apart for every website the dialog sits in. The
 * dialog and the full page remember their own sort order and layout.
 */
export const SORT_ORDERS = ['order', 'recent', 'name', 'site', 'space'] as const;
export const LAYOUTS = ['big', 'short', 'grid'] as const;

export interface LookSettings {
  /** A theme's id. Absent: follow the system. */
  theme?: string;
  /** Tint the frame with the workspace's colour. */
  tint: boolean;
  sort: (typeof SORT_ORDERS)[number];
  layout: (typeof LAYOUTS)[number];
  pageSort: (typeof SORT_ORDERS)[number];
  pageLayout: (typeof LAYOUTS)[number];
}

export const DEFAULT_LOOK_SETTINGS: LookSettings = {
  tint: true,
  sort: 'order',
  layout: 'short',
  pageSort: 'order',
  pageLayout: 'short',
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const VALID: Record<keyof LookSettings, (v: unknown) => boolean> = {
  theme: (v) => typeof v === 'string' && /^[a-z0-9-]{1,40}$/.test(v),
  tint: (v) => typeof v === 'boolean',
  sort: (v) => (SORT_ORDERS as readonly unknown[]).includes(v),
  layout: (v) => (LAYOUTS as readonly unknown[]).includes(v),
  pageSort: (v) => (SORT_ORDERS as readonly unknown[]).includes(v),
  pageLayout: (v) => (LAYOUTS as readonly unknown[]).includes(v),
};

export function parseLookSettings(stored: unknown): LookSettings {
  const raw = isRecord(stored) && isRecord(stored.look) ? stored.look : {};
  const good = Object.entries(VALID).flatMap(([k, ok]) => (ok(raw[k]) ? [[k, raw[k]]] : []));
  return { ...DEFAULT_LOOK_SETTINGS, ...Object.fromEntries(good) };
}

/** `theme: null` forgets the chosen theme: back to following the system. */
export type LookPatch = Omit<Partial<LookSettings>, 'theme'> & { theme?: string | null };

export function validateLookPatch(patch: unknown): LookPatch {
  if (!isRecord(patch) || Object.getPrototypeOf(patch) !== Object.prototype) {
    throw new InvalidSettingsError('settings patch must be a plain object');
  }
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'theme' && value === null) continue;
    if (!Object.hasOwn(VALID, key) || !VALID[key as keyof LookSettings](value)) {
      throw new InvalidSettingsError(`invalid look setting: ${key}`);
    }
  }
  return patch as LookPatch;
}

/** Never rejects: a storage failure reads as the defaults. */
export async function readLookSettings(api: ChromeApi): Promise<LookSettings> {
  try {
    return parseLookSettings((await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY]);
  } catch {
    return { ...DEFAULT_LOOK_SETTINGS };
  }
}

/** Writes this section only, keeping every other section and unknown key. */
export async function updateLookSettings(api: ChromeApi, patch: LookPatch): Promise<LookSettings> {
  const stored = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];
  const root = isRecord(stored) ? stored : {};
  const raw = { ...(isRecord(root.look) ? root.look : {}) };
  const { theme, ...rest } = validateLookPatch(patch);
  const next: LookSettings = { ...parseLookSettings(stored), ...rest };
  if (theme === null) {
    delete raw.theme;
    delete next.theme;
  } else if (theme !== undefined) next.theme = theme;
  await api.storage.sync.set({ [SETTINGS_KEY]: { ...root, look: { ...raw, ...next } } });
  return next;
}
