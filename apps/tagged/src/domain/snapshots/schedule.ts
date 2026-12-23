import type { ChromeApi } from '../../platform/chrome-api';
import { newestSnapshot, type SnapshotDeps, takeSnapshot } from './store';

/**
 * When snapshots are taken on their own (M2-3, §7.16 rules 2 and 4).
 *
 *  - `snapshot`: a periodic alarm, every 30 minutes. Idempotent: re-creating it at each worker
 *    start leaves an alarm with the right period alone, and the handler only looks at the open
 *    tabs now, never at how many times it fired.
 *  - `snapshot-startup`: a one-shot alarm set when the browser starts, firing 2 minutes later. A
 *    delay (rather than "the first periodic alarm", up to 30 minutes away) gets the pre-restart
 *    state replaced soon, and the delay lets the browser restore its session first. Chrome keeps
 *    an alarm across a worker sleep, which an in-memory `setTimeout` would not survive. If the
 *    session restored nothing (no http(s) page open) the startup snapshot is skipped, so a bare
 *    new-tab window never becomes the newest snapshot.
 */

export const SNAPSHOT_ALARM = 'snapshot';
export const SNAPSHOT_STARTUP_ALARM = 'snapshot-startup';
export const SNAPSHOT_PERIOD_MIN = 30;
export const SNAPSHOT_STARTUP_DELAY_MIN = 2;

/** Creates the periodic alarm unless one with the right period exists. Safe at every worker start. */
export async function syncSnapshotAlarm(api: ChromeApi): Promise<'created' | 'kept'> {
  const existing = await api.alarms.get(SNAPSHOT_ALARM);
  if (existing?.periodInMinutes === SNAPSHOT_PERIOD_MIN) return 'kept';
  await api.alarms.create(SNAPSHOT_ALARM, {
    delayInMinutes: SNAPSHOT_PERIOD_MIN,
    periodInMinutes: SNAPSHOT_PERIOD_MIN,
  });
  return 'created';
}

/** Called from `runtime.onStartup`. Re-creating the one-shot alarm just moves it. */
export function scheduleStartupSnapshot(api: ChromeApi): Promise<void> {
  return api.alarms.create(SNAPSHOT_STARTUP_ALARM, { delayInMinutes: SNAPSHOT_STARTUP_DELAY_MIN });
}

/**
 * Subscribes the alarm listener. Call it synchronously at the top level of the background script;
 * `ready` then creates the periodic alarm.
 */
/** While low power is on (§7.14) a periodic snapshot is skipped if the newest one is younger than this. */
export const LOW_POWER_SNAPSHOT_MIN_GAP_MS = 29 * 60_000;

export function registerSnapshots(
  deps: SnapshotDeps,
  report: (message: string) => void = () => undefined,
  options: { isLowPower?: () => boolean } = {}
): { stop(): void; ready: Promise<void> } {
  const off = deps.api.alarms.onAlarm((alarm) => {
    const reason =
      alarm.name === SNAPSHOT_ALARM
        ? 'alarm'
        : alarm.name === SNAPSHOT_STARTUP_ALARM
          ? 'startup'
          : undefined;
    if (reason === undefined) return;
    // Low power keeps the snapshots (they are the safety net) but never more often than every 30 minutes.
    const run = async () => {
      if (reason === 'alarm' && options.isLowPower?.()) {
        const newest = await newestSnapshot(deps.db);
        if (newest && deps.now() - newest.takenAt < LOW_POWER_SNAPSHOT_MIN_GAP_MS) {
          return { status: 'deferred' as const };
        }
      }
      return takeSnapshot(deps, reason);
    };
    run().then(
      (r) => {
        if (r.status === 'stored') report(`Snapshot saved (${r.snapshot.tabCount} tabs)`);
      },
      (e) => console.error('[tagged] snapshot failed', e)
    );
  });
  const ready = syncSnapshotAlarm(deps.api).then(
    () => undefined,
    (e) => console.error('[tagged] snapshot alarm sync failed', e)
  );
  return { stop: off, ready };
}
