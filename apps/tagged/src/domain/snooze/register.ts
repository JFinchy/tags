import type { ChromeApi } from '../../platform/chrome-api';
import {
  registerSnoozeNotifications,
  SNOOZE_ALARM,
  type SnoozeDeps,
  syncSnoozeAlarm,
  wakeDueSnoozes,
} from './snooze';

/**
 * Wires snooze into the worker. Call it synchronously at the top level (§7.16 rule 4): the alarm
 * and notification listeners exist before the first await. The `snooze` alarm is only a nudge: the
 * handler and every worker start run the same recompute, `wakeDueSnoozes`, which wakes whatever is
 * due according to the stored rows and then points the alarm at the next one.
 */
export function registerSnooze(
  deps: SnoozeDeps & { api: ChromeApi },
  report: (message: string) => void = () => undefined
): { ready: Promise<void>; stop(): void } {
  const run = () =>
    wakeDueSnoozes(deps)
      .then((r) => {
        if (r.reopened > 0) report(`Woke ${r.reopened} snoozed tabs`);
      })
      .catch((e) => console.error('[tagged] snooze wake failed', e));
  const offAlarm = deps.api.alarms.onAlarm((alarm) => {
    if (alarm.name === SNOOZE_ALARM) void run();
  });
  const offClick = registerSnoozeNotifications(deps.api);
  // Worker start: wake what fell due while the browser was closed, and re-create the alarm.
  const ready = deps.sites
    .ready()
    .catch(() => undefined)
    .then(run)
    .then(() => syncSnoozeAlarm(deps));
  return {
    ready,
    stop() {
      offAlarm();
      offClick();
    },
  };
}
