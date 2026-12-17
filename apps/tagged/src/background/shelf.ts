import { subscribeShelfSettings } from '../domain/settings';
import { runShelfSweep, SHELF_ALARM, type ShelfDeps, summariseSweep } from '../domain/shelf';
import { syncShelfAlarmFromStorage } from '../domain/shelf/schedule';
import type { ChromeApi } from '../platform/chrome-api';

/**
 * Wires Shelf into the worker. Called synchronously at the top level of the background script
 * (§7.16 rule 4): the alarm listener and the settings listener exist before the first await, so
 * the event that woke the worker is not missed. The alarm is then re-created idempotently.
 */
export function registerShelf(
  deps: ShelfDeps,
  report: (message: string) => void = () => undefined
): { stop(): void; ready: Promise<void> } {
  const { api } = deps;
  const offAlarm = api.alarms.onAlarm((alarm) => {
    if (alarm.name !== SHELF_ALARM) return;
    runShelfSweep(deps)
      .then((r) => {
        if (r.status === 'ok' && r.shelved + r.failed + r.leftOpen > 0) report(summariseSweep(r));
      })
      .catch((e) => console.error('[tagged] shelf sweep failed', e));
  });
  // A change made here or on another device reschedules the alarm.
  const offSettings = subscribeShelfSettings(api, () => {
    void syncShelfAlarmFromStorage(api, deps.now);
  });
  const ready = syncShelfAlarmFromStorage(api, deps.now);
  return {
    ready,
    stop() {
      offAlarm();
      offSettings();
    },
  };
}

/** Opens the welcome page on a fresh install (never on an update or a browser update). */
export async function handleInstalled(
  api: ChromeApi,
  details: { reason: string },
  runtimeUrl: (path: string) => string
): Promise<boolean> {
  if (details.reason !== 'install') return false;
  await api.tabs.create({ url: runtimeUrl('/tagged.html#welcome'), active: true });
  return true;
}
