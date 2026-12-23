import type { ChromeApi, StorageChange } from '../../platform/chrome-api';
import { InvalidSettingsError, SETTINGS_KEY } from './shelf-settings';

/** The two low-power switches that change other things: this device's own, never synced. */
export const CALM_SWITCHES_KEY = 'tagged.calm.switches';

/**
 * The `memory` and `lowPower` sections of the settings object (§7.9 "Performance & low power",
 * §7.12, §7.14), next to `shelf`, `groups` and the rest under the same `storage.sync` key. Same
 * rules as the other sections: a read never throws and checks each field alone (a corrupt
 * `cpuThreshold` does not reset `memory.action`); a write replaces only the fields in the patch and
 * keeps every other section and unknown key.
 *
 * Defaults follow §8 Q5 and §7.16 rule 8: memory pressure only FLAGS tabs, nothing closes, and
 * the tab budget is off. Low power is `auto`, which only suspends or mutes background tabs and
 * brings Shelf forward when Shelf is already on.
 */

export const FREE_THRESHOLDS = ['off', 0.25, 0.15, 0.1] as const;
export const MEMORY_ACTIONS = ['flag', 'suspend', 'shelve-untagged'] as const;
export const TAB_BUDGETS = ['off', 25, 50, 100] as const;
export const LOW_POWER_MODES = ['off', 'auto', 'on'] as const;
export const CPU_THRESHOLDS = ['off', 0.7, 0.85] as const;
export const BATTERY_TRIGGERS = ['off', 'unplugged', 0.2] as const;
export const SUSPEND_IDLE_MINUTES = [5, 15, 30] as const;

export type FreeThreshold = (typeof FREE_THRESHOLDS)[number];
export type MemoryAction = (typeof MEMORY_ACTIONS)[number];
export type TabBudget = (typeof TAB_BUDGETS)[number];
export type LowPowerMode = (typeof LOW_POWER_MODES)[number];
export type CpuThreshold = (typeof CPU_THRESHOLDS)[number];
export type BatteryTrigger = (typeof BATTERY_TRIGGERS)[number];
export type SuspendIdleMin = (typeof SUSPEND_IDLE_MINUTES)[number];

export interface MemorySettings {
  /** Free memory below this fraction of the machine's total is "pressure". `off`: never. */
  freeThreshold: FreeThreshold;
  action: MemoryAction;
  /** Loaded tabs per normal window above this count is "over budget". `off`: no budget. */
  tabBudget: TabBudget;
}

export interface LowPowerSettings {
  mode: LowPowerMode;
  /** CPU busy above this for 2 minutes turns low power on (Auto). */
  cpuThreshold: CpuThreshold;
  /** `unplugged`: on battery power. A number: charge below it while unplugged. */
  battery: BatteryTrigger;
  /** Background tabs idle this long are suspended while low power is on. */
  suspendIdleMin: SuspendIdleMin;
  /** Stop animations and background media on open pages. Needs the all-sites grant. */
  lightenPages: boolean;
  /** Pause the extensions the person picked. Needs `management`. */
  pauseExtensions: boolean;
}

export interface PerformanceSettings {
  memory: MemorySettings;
  lowPower: LowPowerSettings;
}

export const DEFAULT_MEMORY_SETTINGS: MemorySettings = {
  freeThreshold: 0.15,
  action: 'flag',
  tabBudget: 'off',
};

export const DEFAULT_LOW_POWER_SETTINGS: LowPowerSettings = {
  mode: 'auto',
  cpuThreshold: 0.7,
  battery: 0.2,
  suspendIdleMin: 15,
  lightenPages: false,
  pauseExtensions: false,
};

export const DEFAULT_PERFORMANCE_SETTINGS: PerformanceSettings = {
  memory: DEFAULT_MEMORY_SETTINGS,
  lowPower: DEFAULT_LOW_POWER_SETTINGS,
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function choose<T extends number | string>(raw: unknown, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly unknown[]).includes(raw) ? (raw as T) : fallback;
}

export function parseMemorySettings(stored: unknown): MemorySettings {
  const raw = isRecord(stored) && isRecord(stored.memory) ? stored.memory : {};
  const d = DEFAULT_MEMORY_SETTINGS;
  return {
    freeThreshold: choose(raw.freeThreshold, FREE_THRESHOLDS, d.freeThreshold),
    action: choose(raw.action, MEMORY_ACTIONS, d.action),
    tabBudget: choose(raw.tabBudget, TAB_BUDGETS, d.tabBudget),
  };
}

export function parseLowPowerSettings(stored: unknown): LowPowerSettings {
  const raw = isRecord(stored) && isRecord(stored.lowPower) ? stored.lowPower : {};
  const d = DEFAULT_LOW_POWER_SETTINGS;
  return {
    mode: choose(raw.mode, LOW_POWER_MODES, d.mode),
    cpuThreshold: choose(raw.cpuThreshold, CPU_THRESHOLDS, d.cpuThreshold),
    battery: choose(raw.battery, BATTERY_TRIGGERS, d.battery),
    suspendIdleMin: choose(raw.suspendIdleMin, SUSPEND_IDLE_MINUTES, d.suspendIdleMin),
    // Never from `storage.sync`: see `CALM_SWITCHES_KEY`.
    lightenPages: false,
    pauseExtensions: false,
  };
}

export function parsePerformanceSettings(stored: unknown): PerformanceSettings {
  return { memory: parseMemorySettings(stored), lowPower: parseLowPowerSettings(stored) };
}

type CalmSwitches = Pick<LowPowerSettings, 'lightenPages' | 'pauseExtensions'>;

/** Off when unreadable: nothing starts that this device's person did not turn on. */
async function readSwitches(api: ChromeApi): Promise<CalmSwitches> {
  let raw: unknown;
  try {
    raw = (await api.storage.local.get(CALM_SWITCHES_KEY))[CALM_SWITCHES_KEY];
  } catch {
    raw = undefined;
  }
  const on = isRecord(raw) ? raw : {};
  return { lightenPages: on.lightenPages === true, pauseExtensions: on.pauseExtensions === true };
}

const withoutSwitches = (raw: Record<string, unknown>): Record<string, unknown> => {
  const { lightenPages: _l, pauseExtensions: _p, ...rest } = raw;
  return rest;
};

/** An older synced value of a switch is taken out of `storage.sync`. */
export async function dropSyncedSwitches(api: ChromeApi): Promise<void> {
  const root = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];
  if (!isRecord(root) || !isRecord(root.lowPower)) return;
  const lowPower = withoutSwitches(root.lowPower);
  if (Object.keys(lowPower).length === Object.keys(root.lowPower).length) return;
  await api.storage.sync.set({ [SETTINGS_KEY]: { ...root, lowPower } });
}

/** Never rejects. `ok: false` means the defaults are in effect because `storage.sync` failed. */
export async function readPerformanceSettings(
  api: ChromeApi
): Promise<{ settings: PerformanceSettings; ok: boolean }> {
  try {
    const stored = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];
    const settings = parsePerformanceSettings(stored);
    Object.assign(settings.lowPower, await readSwitches(api));
    return { settings, ok: true };
  } catch {
    return { settings: structuredClone(DEFAULT_PERFORMANCE_SETTINGS), ok: false };
  }
}

export interface PerformancePatch {
  memory?: Partial<MemorySettings>;
  lowPower?: Partial<LowPowerSettings>;
}

const MEMORY_CHOICES: { [K in keyof MemorySettings]: readonly unknown[] } = {
  freeThreshold: FREE_THRESHOLDS,
  action: MEMORY_ACTIONS,
  tabBudget: TAB_BUDGETS,
};
const LOW_POWER_CHOICES: { [K in keyof LowPowerSettings]: readonly unknown[] } = {
  mode: LOW_POWER_MODES,
  cpuThreshold: CPU_THRESHOLDS,
  battery: BATTERY_TRIGGERS,
  suspendIdleMin: SUSPEND_IDLE_MINUTES,
  lightenPages: [true, false],
  pauseExtensions: [true, false],
};

function validateSection<T extends object>(
  name: string,
  raw: unknown,
  choices: Record<string, readonly unknown[]>
): Partial<T> {
  if (!isRecord(raw) || Object.getPrototypeOf(raw) !== Object.prototype) {
    throw new InvalidSettingsError(`${name} patch must be a plain object`);
  }
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    const allowed = Object.hasOwn(choices, key) ? choices[key] : undefined;
    if (!allowed?.includes(value))
      throw new InvalidSettingsError(`invalid ${name} setting: ${key}`);
    out[key] = value;
  }
  return out as Partial<T>;
}

/** Validates a patch strictly: an invalid UI request is an error, not a fallback. */
export function validatePerformancePatch(patch: unknown): PerformancePatch {
  if (!isRecord(patch) || Object.getPrototypeOf(patch) !== Object.prototype) {
    throw new InvalidSettingsError('settings patch must be a plain object');
  }
  const out: PerformancePatch = {};
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'memory') out.memory = validateSection('memory', value, MEMORY_CHOICES);
    else if (key === 'lowPower') {
      out.lowPower = validateSection('lowPower', value, LOW_POWER_CHOICES);
    } else throw new InvalidSettingsError(`invalid performance section: ${key}`);
  }
  return out;
}

/**
 * Applies a validated patch and writes the result, keeping unknown keys (top level and inside each
 * section). The known fields are rewritten normalised, so a corrupt stored field is repaired.
 * Rejects when `storage.sync` does: the caller reports it.
 */
export async function updatePerformanceSettings(
  api: ChromeApi,
  patch: PerformancePatch
): Promise<PerformanceSettings> {
  let stored: unknown;
  try {
    stored = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];
  } catch {
    stored = undefined;
  }
  const root = isRecord(stored) ? stored : {};
  const current = parsePerformanceSettings(stored);
  Object.assign(current.lowPower, await readSwitches(api));
  const next: PerformanceSettings = {
    memory: { ...current.memory, ...patch.memory },
    lowPower: { ...current.lowPower, ...patch.lowPower },
  };
  const memoryRaw = isRecord(root.memory) ? root.memory : {};
  const lowPowerRaw = isRecord(root.lowPower) ? root.lowPower : {};
  await api.storage.sync.set({
    [SETTINGS_KEY]: {
      ...root,
      memory: { ...memoryRaw, ...next.memory },
      lowPower: withoutSwitches({ ...lowPowerRaw, ...next.lowPower }),
    },
  });
  if (patch.lowPower && ('lightenPages' in patch.lowPower || 'pauseExtensions' in patch.lowPower)) {
    const { lightenPages, pauseExtensions } = next.lowPower;
    await api.storage.local.set({ [CALM_SWITCHES_KEY]: { lightenPages, pauseExtensions } });
  }
  return next;
}

export function subscribePerformanceSettings(
  api: ChromeApi,
  listener: (settings: PerformanceSettings) => void
): () => void {
  return api.storage.onChanged((changes: Record<string, StorageChange>, area) => {
    if (area !== 'sync') return;
    const change = changes[SETTINGS_KEY];
    if (change) listener(parsePerformanceSettings(change.newValue));
  });
}
