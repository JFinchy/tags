import type { ChromeApi } from '../../platform/chrome-api';
import type { PerformanceSettings } from '../settings';
import { type CpuRaw, sustainedAbove } from './cpu';
import { type MemoryInfo, memoryPressure } from './memory-policy';

/**
 * Low power mode (§7.14), the decision half. `evaluateLowPower` is a pure, idempotent function:
 * the same inputs and `now` give the same state however often it runs, so a missed alarm costs
 * nothing (§7.16 rule 2).
 *
 * In `auto`, any one trigger turns it on; it turns off after 10 minutes below EVERY threshold
 * (hysteresis), and the timer restarts whenever a trigger fires again in that window:
 *  - cpu: busy above the threshold for 2 minutes (a pure function over the stored samples);
 *  - memory: free memory below the same threshold as the memory policy;
 *  - battery: on battery power ("unplugged"), or on battery power AND below the level. A machine
 *    on the charger is not power-limited, so a low level alone does not trigger. A browser
 *    without a battery (`unsupported`) has no battery trigger;
 *  - manual: the palette's `>low power` (a session-only switch).
 * `on` means always on (reason `manual`); `off` disables low power entirely, manual included.
 */

export type LowPowerReason = 'cpu' | 'memory' | 'battery' | 'manual';

export const LOW_POWER_HYSTERESIS_MS = 10 * 60_000;

export interface LowPowerState {
  on: boolean;
  /** When the current on/off state began (ms). 0 when it has never been on. */
  since: number;
  /** What turned it on (while off: empty). Kept while it lingers through the hysteresis. */
  reasons: LowPowerReason[];
  /** The session-only manual switch (`>low power`). */
  manual: boolean;
  /** While on and below every threshold: when that began. The off timer. */
  belowSince?: number;
}

export const INITIAL_LOW_POWER: LowPowerState = { on: false, since: 0, reasons: [], manual: false };

export type BatteryReading =
  | { supported: true; level: number; charging: boolean; at: number }
  | { supported: false; at: number };

const REASON_ORDER: LowPowerReason[] = ['cpu', 'memory', 'battery', 'manual'];
const ordered = (r: Iterable<LowPowerReason>): LowPowerReason[] =>
  REASON_ORDER.filter((x) => new Set(r).has(x));

/** The triggers that fire right now, ignoring the on/off hysteresis. */
export function activeTriggers(
  samples: readonly CpuRaw[],
  memory: MemoryInfo | undefined,
  battery: BatteryReading | undefined,
  settings: PerformanceSettings,
  now: number
): LowPowerReason[] {
  const out: LowPowerReason[] = [];
  const { cpuThreshold, battery: trigger } = settings.lowPower;
  if (cpuThreshold !== 'off' && sustainedAbove(samples, cpuThreshold, now)) out.push('cpu');
  if (memoryPressure(memory, settings.memory.freeThreshold)) out.push('memory');
  if (trigger !== 'off' && battery?.supported === true && !battery.charging) {
    if (trigger === 'unplugged' || battery.level < trigger) out.push('battery');
  }
  return out;
}

export function evaluateLowPower(
  samples: readonly CpuRaw[],
  memory: MemoryInfo | undefined,
  battery: BatteryReading | undefined,
  settings: PerformanceSettings,
  prev: LowPowerState,
  now: number
): LowPowerState {
  const mode = settings.lowPower.mode;
  if (mode === 'off') {
    return {
      on: false,
      since: prev.on || prev.manual ? now : prev.since,
      reasons: [],
      manual: false,
    };
  }
  if (mode === 'on') {
    return {
      on: true,
      since: prev.on ? prev.since : now,
      reasons: ['manual'],
      manual: prev.manual,
    };
  }
  const triggers = activeTriggers(samples, memory, battery, settings, now);
  const reasons = ordered(prev.manual ? [...triggers, 'manual'] : triggers);
  if (reasons.length > 0) {
    return { on: true, since: prev.on ? prev.since : now, reasons, manual: prev.manual };
  }
  if (!prev.on) return { on: false, since: prev.since, reasons: [], manual: prev.manual };
  // On, and below every threshold: it goes off only after the hysteresis, and `belowSince` is the
  // timer. Evaluating again with the same `now` keeps it, so the function stays idempotent.
  const belowSince = prev.belowSince ?? now;
  if (now - belowSince >= LOW_POWER_HYSTERESIS_MS) {
    return { on: false, since: now, reasons: [], manual: prev.manual };
  }
  return { on: true, since: prev.since, reasons: prev.reasons, manual: prev.manual, belowSince };
}

/** Whether the state changed in a way worth a line in the transition log. */
export function transitioned(prev: LowPowerState, next: LowPowerState): boolean {
  return prev.on !== next.on || prev.reasons.join() !== next.reasons.join();
}

// ---- storage -------------------------------------------------------------------------------

export const LOW_POWER_STATE_KEY = 'tagged.lowpower.state';
export const LOW_POWER_LOG_KEY = 'tagged.lowpower.log';
export const BATTERY_KEY = 'tagged.lowpower.battery';
export const LOW_POWER_LOG_MAX = 50;

export interface LowPowerTransition {
  at: number;
  on: boolean;
  reasons: LowPowerReason[];
}

const isReason = (v: unknown): v is LowPowerReason =>
  typeof v === 'string' && (REASON_ORDER as string[]).includes(v);
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function parseLowPowerState(raw: unknown): LowPowerState {
  if (typeof raw !== 'object' || raw === null) return { ...INITIAL_LOW_POWER };
  const r = raw as Record<string, unknown>;
  return {
    on: r.on === true,
    since: isTime(r.since) ? r.since : 0,
    reasons: Array.isArray(r.reasons) ? ordered(r.reasons.filter(isReason)) : [],
    manual: r.manual === true,
    ...(isTime(r.belowSince) ? { belowSince: r.belowSince } : {}),
  };
}

export async function readLowPowerState(api: ChromeApi): Promise<LowPowerState> {
  try {
    return parseLowPowerState(
      (await api.storage.session.get(LOW_POWER_STATE_KEY))[LOW_POWER_STATE_KEY]
    );
  } catch {
    return { ...INITIAL_LOW_POWER };
  }
}

export async function writeLowPowerState(api: ChromeApi, state: LowPowerState): Promise<void> {
  await api.storage.session.set({ [LOW_POWER_STATE_KEY]: state });
}

/** Whether low power is on, read from storage (for code that has no cached gate). Never rejects. */
export async function isLowPowerOn(api: ChromeApi): Promise<boolean> {
  return (await readLowPowerState(api)).on;
}

export function parseTransitions(raw: unknown): LowPowerTransition[] {
  if (!Array.isArray(raw)) return [];
  return (raw as unknown[])
    .filter(
      (t): t is LowPowerTransition =>
        typeof t === 'object' && t !== null && isTime((t as LowPowerTransition).at)
    )
    .map((t) => ({
      at: t.at,
      on: t.on === true,
      reasons: Array.isArray(t.reasons) ? ordered(t.reasons.filter(isReason)) : [],
    }))
    .slice(-LOW_POWER_LOG_MAX);
}

/** The last 50 on/off changes, oldest first. `storage.local`, so it survives a browser restart. */
export async function readTransitions(api: ChromeApi): Promise<LowPowerTransition[]> {
  try {
    return parseTransitions((await api.storage.local.get(LOW_POWER_LOG_KEY))[LOW_POWER_LOG_KEY]);
  } catch {
    return [];
  }
}

export async function recordTransition(api: ChromeApi, t: LowPowerTransition): Promise<void> {
  const log = await readTransitions(api);
  await api.storage.local.set({ [LOW_POWER_LOG_KEY]: [...log, t].slice(-LOW_POWER_LOG_MAX) });
}

export function parseBattery(raw: unknown): BatteryReading | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  if (!isTime(r.at)) return undefined;
  if (r.supported === false) return { supported: false, at: r.at };
  if (r.supported === true && isTime(r.level) && typeof r.charging === 'boolean') {
    return {
      supported: true,
      level: Math.min(1, Math.max(0, r.level)),
      charging: r.charging,
      at: r.at,
    };
  }
  return undefined;
}

export async function readBattery(api: ChromeApi): Promise<BatteryReading | undefined> {
  try {
    return parseBattery((await api.storage.session.get(BATTERY_KEY))[BATTERY_KEY]);
  } catch {
    return undefined;
  }
}

export async function writeBattery(api: ChromeApi, reading: BatteryReading): Promise<void> {
  await api.storage.session.set({ [BATTERY_KEY]: reading });
}

export async function clearBattery(api: ChromeApi): Promise<void> {
  try {
    await api.storage.session.remove(BATTERY_KEY);
  } catch {
    // Nothing to do: a stale reading is replaced by the next report.
  }
}
