import type { ChromeApi } from '../../platform/chrome-api';
import { type Closing, wouldCloseMore } from './closers';
import {
  DEFAULT_DAY_SETTINGS,
  parseDaySettings,
  updateDaySettings,
  validateDayPatch,
} from './day-settings';
import {
  DEFAULT_DEVELOPER_SETTINGS,
  MAX_TICKET_PREFIXES,
  parseDeveloperSettings,
  updateDeveloperSettings,
  validateDeveloperPatch,
} from './developer-settings';
import {
  DEFAULT_DUPLICATE_SETTINGS,
  parseDuplicateSettings,
  updateDuplicateSettings,
  validateDuplicatePatch,
} from './duplicates-settings';
import {
  DEFAULT_GROUP_SETTINGS,
  parseGroupSettings,
  updateGroupSettings,
  validateGroupPatch,
} from './group-settings';
import {
  DEFAULT_LOOK_SETTINGS,
  parseLookSettings,
  updateLookSettings,
  validateLookPatch,
} from './look-settings';
import {
  DEFAULT_LOW_POWER_SETTINGS,
  DEFAULT_MEMORY_SETTINGS,
  parsePerformanceSettings,
  updatePerformanceSettings,
  validatePerformancePatch,
} from './performance-settings';
import {
  DEFAULT_SEARCH_SETTINGS,
  DEFAULT_TAGS_SETTINGS,
  parseSearchSettings,
  parseTagsSettings,
  updateSection,
  validateSectionPatch,
} from './sections';
import {
  DEFAULT_SHELF_SETTINGS,
  parseShelfSettings,
  SETTINGS_KEY,
  updateShelfSettings,
  validateShelfPatch,
} from './shelf-settings';

/** The settings as an export holds them, and as an import may apply them. */
type Patch = Record<string, unknown>;

export function exportedSettings(stored: unknown): Record<string, unknown> {
  const { memory, lowPower } = parsePerformanceSettings(stored);
  // Lighter pages and pausing extensions need access asked on the device: not portable.
  const { lightenPages: _l, pauseExtensions: _p, ...power } = lowPower;
  return {
    shelf: parseShelfSettings(stored),
    tags: parseTagsSettings(stored),
    search: parseSearchSettings(stored),
    developer: parseDeveloperSettings(stored),
    duplicates: parseDuplicateSettings(stored),
    groups: parseGroupSettings(stored),
    memory,
    lowPower: power,
    look: parseLookSettings(stored),
    day: parseDaySettings(stored),
  };
}

/** `never`: what a file may not switch on, because it needs access asked on the device. */
const SECTIONS: Record<
  string,
  {
    keys: string[];
    validate: (patch: Patch) => object;
    never?: (key: string) => boolean;
  }
> = {
  shelf: {
    keys: Object.keys(DEFAULT_SHELF_SETTINGS),
    validate: validateShelfPatch,
  },
  tags: {
    keys: Object.keys(DEFAULT_TAGS_SETTINGS),
    validate: (p) => validateSectionPatch('tags', p),
  },
  search: {
    keys: Object.keys(DEFAULT_SEARCH_SETTINGS),
    validate: (p) => validateSectionPatch('search', p),
  },
  developer: { keys: Object.keys(DEFAULT_DEVELOPER_SETTINGS), validate: validateDeveloperPatch },
  duplicates: {
    keys: Object.keys(DEFAULT_DUPLICATE_SETTINGS),
    validate: validateDuplicatePatch,
  },
  groups: { keys: Object.keys(DEFAULT_GROUP_SETTINGS), validate: validateGroupPatch },
  memory: {
    keys: Object.keys(DEFAULT_MEMORY_SETTINGS),
    validate: (p) => validatePerformancePatch({ memory: p }).memory ?? {},
  },
  lowPower: {
    keys: Object.keys(DEFAULT_LOW_POWER_SETTINGS),
    validate: (p) => validatePerformancePatch({ lowPower: p }).lowPower ?? {},
    never: (k) => k === 'lightenPages' || k === 'pauseExtensions',
  },
  look: {
    keys: ['theme', ...Object.keys(DEFAULT_LOOK_SETTINGS)],
    validate: validateLookPatch,
  },
  day: { keys: Object.keys(DEFAULT_DAY_SETTINGS), validate: validateDayPatch },
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export type ImportedSettings = Record<string, Patch>;

/** Only known fields that are present AND pass the same check as a change made in Settings. */
export function readSettings(raw: unknown): ImportedSettings {
  const out: ImportedSettings = {};
  if (!isRecord(raw)) return out;
  for (const [name, section] of Object.entries(SECTIONS)) {
    const from = Object.hasOwn(raw, name) ? raw[name] : undefined;
    if (!isRecord(from)) continue;
    const kept: Patch = {};
    for (const key of section.keys) {
      if (!Object.hasOwn(from, key) || section.never?.(key)) continue;
      try {
        Object.assign(kept, section.validate({ [key]: from[key] }));
      } catch {
        // A bad field costs only itself.
      }
    }
    if (Object.keys(kept).length > 0) out[name] = kept;
  }
  return out;
}

const WRITE: Record<string, (api: ChromeApi, patch: never) => Promise<unknown>> = {
  shelf: updateShelfSettings,
  tags: (api, p) => updateSection(api, 'tags', p),
  search: (api, p) => updateSection(api, 'search', p),
  // Ticket prefixes are a list the person builds up: the file adds to it.
  developer: async (api, p: { prefixes?: string[] }) => {
    const stored = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];
    const mine = parseDeveloperSettings(stored).prefixes;
    const prefixes =
      p.prefixes && [...new Set([...mine, ...p.prefixes])].slice(0, MAX_TICKET_PREFIXES);
    await updateDeveloperSettings(api, { ...p, ...(prefixes ? { prefixes } : {}) });
  },
  duplicates: updateDuplicateSettings,
  groups: updateGroupSettings,
  memory: (api, p) => updatePerformanceSettings(api, { memory: p }),
  lowPower: (api, p) => updatePerformanceSettings(api, { lowPower: p }),
  look: updateLookSettings,
  day: updateDaySettings,
};

export interface AppliedSettings {
  applied: string[];
  /** Left out because they would close more tabs than now (`closers.ts`). */
  leftOut: string[];
}

/** The part of a section's patch that closes nothing more; the rest is named in `leftOut`. */
function harmless(
  name: string,
  patch: Patch,
  now: Patch,
  closing: Closing,
  leftOut: string[]
): Patch {
  const out: Patch = {};
  for (const [key, value] of Object.entries(patch)) {
    const id = `${name}.${key}`;
    if (key === 'providers') {
      const mine = now[key] as Patch;
      const all = Object.entries(value as Patch);
      const kept = all.filter(([p, on]) => !wouldCloseMore(id, on, mine[p], closing));
      if (kept.length < all.length) leftOut.push(id);
      out[key] = Object.fromEntries(kept);
    } else if (wouldCloseMore(id, value, now[key], closing)) leftOut.push(id);
    // Shelf is never switched on or off by a file.
    else if (id !== 'shelf.enabled') out[key] = value;
  }
  return out;
}

/** Writes what `readSettings` kept. The caller holds the `tagged-settings` lock. */
export async function applySettings(
  api: ChromeApi,
  settings: ImportedSettings,
  closing: Closing
): Promise<AppliedSettings> {
  const stored = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];
  const now = exportedSettings(stored) as Record<string, Patch>;
  const out: AppliedSettings = { applied: [], leftOut: [] };
  for (const [name, section] of Object.entries(settings)) {
    const patch = harmless(name, section, now[name] ?? {}, closing, out.leftOut);
    if (Object.keys(patch).length === 0) continue;
    await WRITE[name]?.(api, patch as never);
    out.applied.push(...Object.keys(patch).map((k) => `${name}.${k}`));
  }
  return out;
}
