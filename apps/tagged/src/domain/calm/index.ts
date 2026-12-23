/**
 * The parts of low power that need extra access (§7.14): lighter pages and paused extensions.
 * `reconcile` reads the state and settings itself and brings both in line, so every caller (worker
 * start, each performance check, a tab loading) just calls it.
 */

import type { ChromeApi } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import { readLowPowerState } from '../performance/low-power';
import {
  dropSyncedSwitches,
  readPerformanceSettings,
  updatePerformanceSettings,
} from '../settings';
import type { SiteLookup } from '../sites/registry';
import { dropPaused, endSpell, MANAGEMENT, pauseExtensions, resumeExtensions } from './extensions';
import { CALM_LOCK } from './lock';
import { ALL_SITES, lightenPages, restorePages } from './pages';
import { noteActive, seedActive } from './recent';

export { CALM_LOCK };

export interface CalmDeps {
  now: () => number;
  api: ChromeApi;
  locks: LockManager;
  sites: SiteLookup;
}

const report = (e: unknown) => console.error('[tagged] calm pages failed', e);

/** Undoes everything, whatever the state says: browser start and Reset. */
export async function restoreCalm(deps: Pick<CalmDeps, 'api' | 'locks'>): Promise<void> {
  await deps.locks.request(CALM_LOCK, async () => {
    await restorePages(deps.api).catch(report);
    await resumeExtensions(deps.api).catch(report);
    await endSpell(deps.api).catch(report);
  });
}

export function createCalm(deps: CalmDeps) {
  const { api } = deps;
  /** Only while low power is on is a tab event worth a pass (read, not cached: workers die). */
  const ifOn = (fresh?: ReadonlySet<number>) => {
    void readLowPowerState(api).then(({ on }) => (on ? reconcile(fresh) : undefined));
  };

  async function run(fresh: ReadonlySet<number>): Promise<void> {
    await deps.locks.request('tagged-settings', () => dropSyncedSwitches(api)).catch(report);
    const on = (await readLowPowerState(api)).on;
    const { lowPower } = (await readPerformanceSettings(api)).settings;
    const granted = lowPower.lightenPages && (await api.permissions.contains(ALL_SITES));
    // Access taken away: the switch goes off, so access given later for something else starts
    // nothing.
    if (lowPower.lightenPages && !granted) {
      await deps.locks.request('tagged-settings', () =>
        updatePerformanceSettings(api, { lowPower: { lightenPages: false } })
      );
    }
    const lighten = on && granted;
    await (lighten ? lightenPages(deps, fresh) : restorePages(api)).catch(report);
    if (on && lowPower.pauseExtensions && (await api.permissions.contains(MANAGEMENT))) {
      await pauseExtensions(api).catch(report);
    } else {
      await resumeExtensions(api).catch(report);
      if (!on) await endSpell(api);
    }
  }

  /** Never rejects. */
  const reconcile = (fresh: ReadonlySet<number> = new Set()): Promise<void> =>
    deps.locks.request(CALM_LOCK, () => run(fresh)).catch(report);

  /** Subscribes synchronously (§7.16 rule 4). */
  function register(): () => void {
    void deps.locks.request(CALM_LOCK, () => seedActive(api)).catch(report);
    const offs = [
      // A page that loads has lost what it had; one that is switched to gets its media back.
      api.tabs.onUpdated((id, change) => {
        if (change.status === 'complete') ifOn(new Set([id]));
      }),
      api.tabs.onActivated((info) => {
        // Noted whether or not low power is on: it may come on a moment after a tab was left.
        void deps.locks.request(CALM_LOCK, () => noteActive(api, deps.now(), info)).catch(report);
        ifOn();
      }),
      // Undone at once, not at the next check.
      api.permissions.onRemoved(() => void reconcile()),
      // Turned on by the person (or by us): it is no longer ours to turn on later.
      api.management.onEnabled(({ id }) => {
        void deps.locks.request(CALM_LOCK, () => dropPaused(api, id)).catch(report);
      }),
    ];
    return () => {
      for (const off of offs) off();
    };
  }

  return { reconcile, register, restoreAll: () => restoreCalm(deps) };
}
