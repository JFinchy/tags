import type { Tab } from '../../platform/chrome-api';
import { flaggedDuplicateIds } from '../duplicates';
import {
  type PerformanceSettings,
  readPerformanceSettings,
  workCollapseOptions,
} from '../settings';
import { isTaggedUrl } from '../shelf/evaluate';
import { isStashableUrl } from '../stash/stash';
import { PROTECTIONS, type Protection } from '../suspend';
import { gatherCandidates, type PerformanceDeps } from './candidates';
import { lastReading, readCpuSamples } from './cpu';
import { readFlagState } from './flags';
import {
  type BatteryReading,
  type LowPowerState,
  type LowPowerTransition,
  readBattery,
  readLowPowerState,
  readTransitions,
} from './low-power';
import {
  freeFraction,
  isDiscarded,
  type MemoryInfo,
  memoryPressure,
  type PickReason,
  type WindowLoad,
  windowsOverBudget,
} from './memory-policy';
import { memoryStepsStalled } from './memory-steps';
import { readEffectiveShelfSettings } from './shelf-scale';

/**
 * What the Performance view shows ("What's making Chrome heavy?", §7.14): only what Tagged can
 * see. Read-only and cheap enough to call on every render. Tabs on a private site are left out of
 * every list (§7.16 rule 5), exactly as the palette leaves them out.
 */

export interface PerformanceTabRow {
  tabId: number;
  windowId: number;
  title: string;
  url: string;
  idleMs: number;
}

export interface FlaggedRow extends PerformanceTabRow {
  reasons: PickReason[];
  tagged: boolean;
}

export interface PerformanceView {
  now: number;
  settings: PerformanceSettings;
  settingsOk: boolean;
  memory?: {
    capacity: number;
    availableCapacity: number;
    free: number;
    pressure: boolean;
  };
  cpu: { load?: number; at?: number };
  battery: {
    /** The battery check is switched on (Auto with a battery trigger). */
    watching: boolean;
    reading?: BatteryReading;
  };
  lowPower: {
    state: LowPowerState;
    transitions: LowPowerTransition[];
    /** Shelf is on and low power shortens its idle times by 4. */
    shelfScaled: boolean;
  };
  overBudget: Array<WindowLoad & { label: string }>;
  flagged: FlaggedRow[];
  duplicates: number;
  idleOverDay: PerformanceTabRow[];
  audio: PerformanceTabRow[];
  /** How many tabs automatic suspending leaves loaded for each sign of activity. */
  kept: Partial<Record<Protection, number>>;
  /** Suspending for memory stopped: the last steps freed nothing. */
  memoryStalled: boolean;
}

export const IDLE_DAY_MS = 24 * 60 * 60_000;
const MAX_ROWS = 25;

const isProtection = (v: string): v is Protection => (PROTECTIONS as readonly string[]).includes(v);

export async function buildPerformanceView(
  deps: PerformanceDeps,
  memory: MemoryInfo | undefined
): Promise<PerformanceView> {
  const { api, db } = deps;
  const { settings, ok } = await readPerformanceSettings(api);
  const [samples, battery, state, transitions, flagState, gathered, shelf] = await Promise.all([
    readCpuSamples(api),
    readBattery(api),
    readLowPowerState(api),
    readTransitions(api),
    readFlagState(api),
    gatherCandidates(deps, { withTagged: false }),
    readEffectiveShelfSettings(api),
  ]);
  const visible = (t: Tab) => !deps.sites.isPrivateUrl(t.url || t.pendingUrl);
  const row = (t: Tab): PerformanceTabRow => ({
    tabId: t.id,
    windowId: t.windowId,
    title: t.title || t.url || '',
    url: t.url ?? '',
    idleMs: gathered.idle.get(t.id) ?? 0,
  });

  const flaggedRows: FlaggedRow[] = [];
  // One settings read for the whole list, not one per flagged tab (review R2).
  const collapse = await workCollapseOptions(api);
  for (const t of gathered.tabs) {
    const reasons = flagState.flags[String(t.id)];
    if (!reasons || isDiscarded(t) || !visible(t)) continue;
    flaggedRows.push({
      ...row(t),
      reasons,
      tagged: await isTaggedUrl(db, t.url, collapse),
    });
  }
  const loaded = gathered.tabs.filter((t) => !isDiscarded(t) && visible(t));
  const over = windowsOverBudget(gathered.tabs, gathered.windows, settings.memory.tabBudget);
  const free = freeFraction(memory);
  const last = lastReading(samples);
  const kept: PerformanceView['kept'] = {};
  for (const [id, reason] of gathered.exemptions) {
    const tab = gathered.tabs.find((t) => t.id === id);
    if (!tab || !visible(tab) || !isProtection(reason)) continue;
    kept[reason] = (kept[reason] ?? 0) + 1;
  }
  return {
    kept,
    // Only an action that unloads tabs can have stopped.
    memoryStalled:
      settings.memory.action !== 'flag' &&
      settings.memory.freeThreshold !== 'off' &&
      (await memoryStepsStalled(api)),
    now: deps.now(),
    settings,
    settingsOk: ok,
    ...(memory && free !== undefined
      ? {
          memory: {
            capacity: memory.capacity,
            availableCapacity: memory.availableCapacity,
            free,
            pressure: memoryPressure(memory, settings.memory.freeThreshold),
          },
        }
      : {}),
    cpu: last ? { load: last.load, at: last.at } : {},
    battery: {
      watching: settings.lowPower.mode === 'auto' && settings.lowPower.battery !== 'off',
      ...(battery ? { reading: battery } : {}),
    },
    lowPower: {
      state,
      transitions: transitions.slice().reverse(),
      shelfScaled: shelf.settings.enabled && state.on,
    },
    overBudget: over.map((w, i) => ({ ...w, label: `Window ${i + 1}` })),
    flagged: flaggedRows.sort((a, b) => b.idleMs - a.idleMs).slice(0, MAX_ROWS * 4),
    duplicates: (await flaggedDuplicateIds(api, gathered.tabs)).size,
    idleOverDay: loaded
      .filter((t) => !t.active && !t.pinned && isStashableUrl(t.url))
      .map(row)
      .filter((r) => r.idleMs >= IDLE_DAY_MS)
      .sort((a, b) => b.idleMs - a.idleMs)
      .slice(0, MAX_ROWS),
    audio: loaded
      .filter((t) => t.audible === true && !t.active)
      .map(row)
      .slice(0, MAX_ROWS),
  };
}

/** The little the popup shows: low power and the flagged count. */
export interface PerformanceStatus {
  lowPower: { on: boolean; reasons: LowPowerState['reasons'] };
  flagged: number;
}
