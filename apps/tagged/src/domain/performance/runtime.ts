import type { Alarm, Tab } from '../../platform/chrome-api';
import { createCalm } from '../calm';
import { partnerOf } from '../layouts/panes';
import {
  type PerformanceSettings,
  readPerformanceSettings,
  readShelfSettings,
  subscribePerformanceSettings,
} from '../settings';
import { SHELF_ALARM } from '../shelf/sweep';
import { isStashableUrl } from '../stash/stash';
import { takesCalls } from '../suspend';
import { exemptionContext, type PerformanceDeps } from './candidates';
import { latestAbove, readCpuSamples, sampleCpu } from './cpu';
import { applyFlagAction, type FlagAction, type FlagActionResult } from './flag-actions';
import {
  EMPTY_FLAGS,
  flaggedTabIds,
  forgetFlag,
  moveFlag,
  readFlagState,
  writeFlagState,
} from './flags';
import {
  activeTriggers,
  type BatteryReading,
  clearBattery,
  evaluateLowPower,
  INITIAL_LOW_POWER,
  type LowPowerState,
  readBattery,
  readLowPowerState,
  recordTransition,
  transitioned,
  writeBattery,
  writeLowPowerState,
} from './low-power';
import { endLowPower, lightenBackground } from './low-power-actions';
import { applyMemoryPolicy, type MemoryOutcome } from './memory-actions';
import {
  activeSplitIds,
  isDiscarded,
  MEMORY_STEP,
  type MemoryInfo,
  splitViewIdOf,
} from './memory-policy';
import { moveClaim, muteTabs, readClaims, releaseClaim, unmuteShown } from './mute';
import { createOffscreenManager, type OffscreenManager } from './offscreen';
import { buildPerformanceView, type PerformanceStatus, type PerformanceView } from './view';

/**
 * The performance runtime: the one place that wires the memory policy (§7.12), low power mode
 * (§7.14), the offscreen battery document and the alarms together. The worker builds one and the
 * message router asks it questions; tests build one over the fakes.
 *
 * Every pass is a `check(source)`: it reads the settings and the world again, decides, applies
 * and re-syncs the alarms, so it is idempotent and a missed alarm costs nothing (§7.16 rule 2).
 * Checks run one at a time under a cross-context lock.
 *
 * Alarms (`alarms` permission, no warning):
 *  - `memory-check`, every 5 minutes, while any memory or low-power feature is on AND Shelf is
 *    off (§7.12). Shelf's own sweep alarm triggers the same check, so while Shelf is on the sweep
 *    is the cadence and this alarm stands down. Consequence worth knowing: with Shelf on and a
 *    30-minute sweep, the 10-minute low-power off-timer is evaluated on each sweep rather than
 *    every 10 minutes.
 *  - `cpu-watch`, every 30 s (Chrome's minimum alarm period, checked by the contract suite), only
 *    while the newest CPU reading is above the threshold: it is what gets the "2 minutes above"
 *    verdict without waking the worker every 30 s all day.
 */

export const MEMORY_CHECK_ALARM = 'memory-check';
export const CPU_WATCH_ALARM = 'cpu-watch';
export const MEMORY_CHECK_PERIOD_MIN = 5;
export const CPU_WATCH_PERIOD_MIN = 0.5;
export const PERFORMANCE_LOCK = 'tagged-performance';
/** Set after the first check of a browser session: until it exists nothing is closed (§7.16 rule 3). */
export const PRIMED_KEY = 'tagged.perf.primed';
/** A burst of new tabs (a session restore) becomes one budget check this long after the last. */
export const TAB_CREATED_DEBOUNCE_MS = 1500;

export type CheckSource =
  | 'memory-alarm'
  | 'shelf-sweep'
  | 'cpu-watch'
  | 'tab-created'
  | 'settings'
  | 'battery'
  | 'startup'
  | 'manual';

interface SourcePlan {
  /** Take a CPU sample and re-evaluate low power. */
  lowPower: boolean;
  /** Take a memory step (the rate limit: one step per memory or Shelf check). */
  memoryStep: boolean;
}
const PLAN: Record<CheckSource, SourcePlan> = {
  'memory-alarm': { lowPower: true, memoryStep: true },
  'shelf-sweep': { lowPower: true, memoryStep: true },
  'cpu-watch': { lowPower: true, memoryStep: false },
  'tab-created': { lowPower: false, memoryStep: false },
  settings: { lowPower: true, memoryStep: false },
  battery: { lowPower: true, memoryStep: false },
  startup: { lowPower: true, memoryStep: false },
  manual: { lowPower: true, memoryStep: false },
};

export interface CheckResult {
  settings: PerformanceSettings;
  lowPower: LowPowerState;
  memory?: MemoryOutcome;
  suspended: number;
  muted: number;
}

export interface BatteryReport {
  supported: boolean;
  level?: number;
  charging?: boolean;
}

export interface PerformanceRuntime {
  check(source: CheckSource): Promise<CheckResult>;
  /** Re-reads the settings and brings alarms, the offscreen document and the state in line. */
  sync(): Promise<CheckResult>;
  view(): Promise<PerformanceView>;
  status(): Promise<PerformanceStatus>;
  flagAction(
    action: FlagAction,
    onShelved?: PerformanceDeps['onShelved']
  ): Promise<FlagActionResult>;
  /** `>low power`: the session-only manual switch. */
  setManual(on: boolean): Promise<{ summary: string; state: LowPowerState }>;
  toggleManual(): Promise<{ summary: string; state: LowPowerState }>;
  /** The offscreen page reported the battery. */
  recordBattery(report: BatteryReport): Promise<void>;
  /** A browser start: everything low power did to pages and extensions is undone, then decided again. */
  browserStarted(): Promise<void>;
  /** Synchronous, cached: for background work that must decide without awaiting. */
  isLowPower(): boolean;
  /** The first check of this worker life (alarms, offscreen, state). Never rejects. Call once. */
  start(): Promise<void>;
  /** Subscribes every listener. Call synchronously at the top level of the worker. */
  register(): () => void;
  readonly offscreen: OffscreenManager;
}

const isoNow = (deps: PerformanceDeps) => deps.now();

export function createPerformanceRuntime(
  deps: PerformanceDeps,
  options: { offscreen?: OffscreenManager } = {}
): PerformanceRuntime {
  const { api } = deps;
  const offscreen = options.offscreen ?? createOffscreenManager(api);
  let cached: LowPowerState = { ...INITIAL_LOW_POWER };
  let budgetOn = false;
  const calm = createCalm({ api, locks: deps.locks, sites: deps.sites, now: deps.now });
  // Both the memory policy and low power move tabs around: ids that a discard swaps must be followed.
  const wiredDeps: PerformanceDeps = {
    ...deps,
    onReplaced: async (oldId, newId) => {
      await deps.onReplaced?.(oldId, newId);
      await Promise.all([moveFlag(api, oldId, newId), moveClaim(api, oldId, newId)]);
    },
  };

  const memoryInfo = (): Promise<MemoryInfo | undefined> =>
    api.system.memory.getInfo().then(
      (m) => m,
      () => undefined
    );

  async function commit(prev: LowPowerState, next: LowPowerState): Promise<void> {
    if (JSON.stringify(prev) !== JSON.stringify(next)) await writeLowPowerState(api, next);
    if (transitioned(prev, next)) {
      await recordTransition(api, { at: deps.now(), on: next.on, reasons: next.reasons }).catch(
        () => undefined
      );
    }
    cached = next;
  }

  async function syncAlarm(name: string, wanted: boolean, periodMin: number): Promise<void> {
    if (!wanted) {
      await api.alarms.clear(name);
      return;
    }
    const existing = await api.alarms.get(name);
    if (existing?.periodInMinutes === periodMin) return;
    await api.alarms.create(name, { delayInMinutes: periodMin, periodInMinutes: periodMin });
  }

  async function syncOffscreen(settings: PerformanceSettings): Promise<void> {
    const wanted = settings.lowPower.mode === 'auto' && settings.lowPower.battery !== 'off';
    try {
      if (wanted) await offscreen.ensure('BATTERY_STATUS');
      else {
        await offscreen.release('BATTERY_STATUS');
        await clearBattery(api);
      }
    } catch (e) {
      console.error('[tagged] offscreen sync failed', e);
    }
  }

  async function runCheck(source: CheckSource): Promise<CheckResult> {
    const plan = PLAN[source];
    const { settings } = await readPerformanceSettings(api);
    const memoryOn = settings.memory.freeThreshold !== 'off' || settings.memory.tabBudget !== 'off';
    const lowPowerOn = settings.lowPower.mode !== 'off';
    budgetOn = settings.memory.tabBudget !== 'off';
    const at = isoNow(deps);
    const result: CheckResult = {
      settings,
      lowPower: cached,
      suspended: 0,
      muted: 0,
    };

    const info = memoryOn || lowPowerOn ? await memoryInfo() : undefined;
    let samples = await readCpuSamples(api);
    if (plan.lowPower && lowPowerOn && settings.lowPower.cpuThreshold !== 'off') {
      samples = await sampleCpu(api, at);
    }
    const prev = await readLowPowerState(api);
    let next = prev;
    if (plan.lowPower) {
      next = evaluateLowPower(samples, info, await readBattery(api), settings, prev, at);
      await commit(prev, next);
    } else cached = prev;
    result.lowPower = next;

    if (next.on && plan.lowPower) {
      const r = await lightenBackground(wiredDeps, settings);
      result.suspended = r.suspended;
      result.muted = r.muted;
    } else if (!next.on) {
      await endLowPower(wiredDeps); // only the claims it holds: nothing if there are none
    }

    if (memoryOn) {
      const primed = await isPrimed();
      result.memory = await applyMemoryPolicy(wiredDeps, settings.memory, info, {
        step: plan.memoryStep ? MEMORY_STEP : 0,
        allowClose: primed,
      });
    } else if (Object.keys((await readFlagState(api)).flags).length > 0) {
      await writeFlagState(api, EMPTY_FLAGS);
    }
    await markPrimed();

    // §7.12: the 5-minute alarm exists for the case Shelf is not sweeping. While Shelf is on its
    // sweep alarm is the cadence (the listener above maps it to `shelf-sweep`).
    const shelfOn = (await readShelfSettings(api)).settings.enabled;
    await syncAlarm(
      MEMORY_CHECK_ALARM,
      (memoryOn || lowPowerOn) && !shelfOn,
      MEMORY_CHECK_PERIOD_MIN
    );
    const watchCpu =
      settings.lowPower.mode === 'auto' &&
      settings.lowPower.cpuThreshold !== 'off' &&
      latestAbove(samples, settings.lowPower.cpuThreshold);
    await syncAlarm(CPU_WATCH_ALARM, watchCpu, CPU_WATCH_PERIOD_MIN);
    await syncOffscreen(settings);
    return result;
  }

  const isPrimed = async (): Promise<boolean> => {
    try {
      return (await api.storage.session.get(PRIMED_KEY))[PRIMED_KEY] === true;
    } catch {
      return false;
    }
  };
  const markPrimed = async (): Promise<void> => {
    try {
      await api.storage.session.set({ [PRIMED_KEY]: true });
    } catch {
      // Without it nothing is ever closed by the memory action: the safe direction.
    }
  };

  const check = (source: CheckSource): Promise<CheckResult> =>
    // Lighter pages and paused extensions follow the state, even when the rest of a check failed.
    deps.locks
      .request(PERFORMANCE_LOCK, () => runCheck(source))
      .finally(() => calm.reconcile());

  async function setManual(on: boolean) {
    const done = deps.locks.request(PERFORMANCE_LOCK, async () => {
      const { settings } = await readPerformanceSettings(api);
      const prev = await readLowPowerState(api);
      if (settings.lowPower.mode === 'off') {
        return {
          summary: 'Low power mode is off in Settings. Turn it on there first.',
          state: prev,
        };
      }
      if (settings.lowPower.mode === 'on') {
        return {
          summary: 'Low power is set to always on in Settings, so it cannot be toggled here.',
          state: prev,
        };
      }
      const at = deps.now();
      const info = await memoryInfo();
      const samples = await readCpuSamples(api);
      const battery = await readBattery(api);
      let next: LowPowerState;
      if (on) {
        next = evaluateLowPower(samples, info, battery, settings, { ...prev, manual: true }, at);
      } else if (activeTriggers(samples, info, battery, settings, at).length === 0) {
        // Nothing else is heavy: off now, not after the 10-minute lull.
        next = { on: false, since: at, reasons: [], manual: false };
      } else {
        next = evaluateLowPower(samples, info, battery, settings, { ...prev, manual: false }, at);
      }
      await commit(prev, next);
      if (next.on) await lightenBackground(wiredDeps, settings);
      else await endLowPower(wiredDeps);
      const why = next.reasons.filter((r) => r !== 'manual');
      return {
        summary: on
          ? 'Low power is on: background tabs are being muted and suspended.'
          : next.on
            ? `Manual switch off, but low power stays on because of ${why.join(', ')}.`
            : 'Low power off: muted tabs are unmuted.',
        state: next,
      };
    });
    return done.finally(() => calm.reconcile());
  }

  /** Mutes one tab that just started making sound in the background (low power is on). */
  async function muteIfBackground(tab: Tab): Promise<void> {
    if (tab.incognito === true) return; // muting records the tab's id: never for a private one
    if (tab.active || isDiscarded(tab) || tab.muted === true || !isStashableUrl(tab.url)) return;
    if (deps.sites.resolve(tab.url ?? '').fields.memory === 'keep-loaded') return;
    if (takesCalls(tab.url)) return; // muted, you would not hear the others
    const split = splitViewIdOf(tab);
    if (split !== undefined && activeSplitIds(await api.tabs.query({})).has(split)) return;
    await muteTabs(api, [tab], () => cached.on);
  }

  async function onActivated(tabId: number): Promise<void> {
    if ((await readClaims(api)).length === 0) return;
    // You switched to a tab Tagged muted: it must be audible now, low power or not. A split comes
    // on screen whole, so its other pane too.
    const tabs = await api.tabs.query({});
    const tab = tabs.find((t) => t.id === tabId);
    const partner = tab && partnerOf(tabs, tab)?.id;
    await unmuteShown(api, partner === undefined ? [tabId] : [tabId, partner]);
  }

  let pendingBudgetCheck: ReturnType<typeof setTimeout> | undefined;
  const scheduleBudgetCheck = () => {
    if (!budgetOn) return;
    clearTimeout(pendingBudgetCheck);
    pendingBudgetCheck = setTimeout(() => {
      check('tab-created').catch((e) => console.error('[tagged] budget check failed', e));
    }, TAB_CREATED_DEBOUNCE_MS);
  };

  const fail = (what: string) => (e: unknown) => console.error(`[tagged] ${what} failed`, e);

  const runtime: PerformanceRuntime = {
    check,
    sync: () => check('settings'),
    view: async () => buildPerformanceView(wiredDeps, await memoryInfo()),
    status: async () => {
      const tabs = await api.tabs.query({});
      const flagged = await flaggedTabIds(
        api,
        tabs.filter((t) => !deps.sites.isPrivateUrl(t.url || t.pendingUrl))
      );
      const state = await readLowPowerState(api);
      cached = state;
      return { lowPower: { on: state.on, reasons: state.reasons }, flagged: flagged.size };
    },
    flagAction: (action, onShelved) =>
      deps.locks.request(PERFORMANCE_LOCK, () =>
        applyFlagAction(onShelved ? { ...wiredDeps, onShelved } : wiredDeps, action)
      ),
    setManual,
    toggleManual: async () => setManual(!(await readLowPowerState(api)).manual),
    recordBattery: async (r) => {
      const at = deps.now();
      const reading: BatteryReading =
        r.supported && typeof r.level === 'number' && typeof r.charging === 'boolean'
          ? { supported: true, level: r.level, charging: r.charging, at }
          : { supported: false, at };
      await writeBattery(api, reading);
      await check('battery');
    },
    browserStarted: async () => {
      await calm.restoreAll();
      await check('startup').catch(fail('startup check'));
    },
    isLowPower: () => cached.on,
    offscreen,
    start: async () => {
      try {
        cached = await readLowPowerState(api);
        await check('startup');
      } catch (e) {
        console.error('[tagged] performance startup failed', e);
      }
    },
    register() {
      const offs: Array<() => void> = [
        api.alarms.onAlarm((alarm: Alarm) => {
          const source: CheckSource | undefined =
            alarm.name === MEMORY_CHECK_ALARM
              ? 'memory-alarm'
              : alarm.name === CPU_WATCH_ALARM
                ? 'cpu-watch'
                : alarm.name === SHELF_ALARM
                  ? 'shelf-sweep'
                  : undefined;
          if (source) check(source).catch(fail(`${source} check`));
        }),
        subscribePerformanceSettings(api, () => {
          check('settings').catch(fail('settings check'));
        }),
        api.tabs.onCreated(() => scheduleBudgetCheck()),
        api.tabs.onActivated(({ tabId }) => {
          onActivated(tabId).catch(fail('unmute on activate'));
        }),
        api.tabs.onUpdated((id, change, tab) => {
          if (change.muted === false) void releaseClaim(api, id).catch(() => undefined);
          if (change.audible === true && cached.on) muteIfBackground(tab).catch(fail('mute'));
        }),
        api.tabs.onRemoved((id) => {
          void Promise.all([forgetFlag(api, id), releaseClaim(api, id)]).catch(() => undefined);
        }),
        api.tabs.onReplaced((added, removed) => {
          void Promise.all([moveFlag(api, removed, added), moveClaim(api, removed, added)]).catch(
            () => undefined
          );
        }),
        () => clearTimeout(pendingBudgetCheck),
        calm.register(),
      ];
      return () => {
        for (const off of offs) off();
      };
    },
  };
  return runtime;
}

export type { PerformanceDeps };
export { exemptionContext };
