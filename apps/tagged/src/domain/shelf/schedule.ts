import type { ChromeApi } from '../../platform/chrome-api';
import { readShelfSettings, type ShelfSettings } from '../settings';
import { writeLastSweep } from './activity';
import { SHELF_ALARM } from './sweep';

/**
 * Keeps the `shelf-sweep` alarm in line with the settings (§7.1): created when Shelf is on,
 * cleared when it is off, re-created whenever the interval changes. It is safe to call at every
 * worker start: an alarm that already has the right period is left alone, so a worker that wakes
 * often does not keep pushing the next sweep back.
 */
export async function syncShelfAlarm(
  api: ChromeApi,
  settings: ShelfSettings,
  now: () => number = Date.now
): Promise<'created' | 'kept' | 'cleared' | 'absent'> {
  if (!settings.enabled) {
    return (await api.alarms.clear(SHELF_ALARM)) ? 'cleared' : 'absent';
  }
  const existing = await api.alarms.get(SHELF_ALARM);
  if (existing?.periodInMinutes === settings.sweepIntervalMin) return 'kept';
  if (existing === undefined) {
    // Shelf was off (or has no alarm): "the last sweep" is now, so re-enabling after a long off
    // period is not mistaken for waking from sleep.
    await writeLastSweep(api, { at: now() }).catch(() => undefined);
  }
  await api.alarms.create(SHELF_ALARM, {
    delayInMinutes: settings.sweepIntervalMin,
    periodInMinutes: settings.sweepIntervalMin,
  });
  return 'created';
}

/** Reads the settings and syncs the alarm. Never rejects (a failed read means Shelf off). */
export async function syncShelfAlarmFromStorage(
  api: ChromeApi,
  now: () => number = Date.now
): Promise<void> {
  const { settings } = await readShelfSettings(api);
  try {
    await syncShelfAlarm(api, settings, now);
  } catch (e) {
    console.error('[tagged] shelf alarm sync failed', e);
  }
}
