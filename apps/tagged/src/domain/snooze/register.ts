import type { ChromeApi } from '../../platform/chrome-api';
import { PRESENTING_STATE_KEY, readPresentingState } from '../visibility/filter';
import { ACTIVE_WORKSPACE_KEY } from '../workspaces/switch';
import {
  registerSnoozeNotifications,
  SNOOZE_ALARM,
  type SnoozeDeps,
  syncSnoozeAlarm,
  wakeDueSnoozes,
} from './snooze';
import { checkWaits, OPENED_WORKSPACE_KEY } from './until';

/**
 * Wires snooze into the worker. Call it synchronously at the top level (§7.16 rule 4): the alarm
 * and notification listeners exist before the first await. The `snooze` alarm is only a nudge: the
 * handler and every worker start run the same recompute, `wakeDueSnoozes`, which wakes whatever is
 * due according to the stored rows and then points the alarm at the next one.
 * What a snooze waits for (`until.ts`) is looked at on the same terms: a tab, a workspace or the
 * GitHub cache changing is only a reason to look.
 * While presenting nothing opens by itself: what is due waits, and opens when presenting stops.
 */
export function registerSnooze(
  deps: SnoozeDeps & { api: ChromeApi },
  report: (message: string) => void = () => undefined
): { ready: Promise<void>; check(): Promise<void>; stop(): void } {
  const run = () =>
    readPresentingState(deps.api)
      .then(async ({ on }) => {
        if (on) return;
        const r = await wakeDueSnoozes(deps);
        if (r.reopened > 0) report(`Woke ${r.reopened} snoozed tabs`);
      })
      .catch((e) => console.error('[tagged] snooze wake failed', e));
  // Many events at once are one look: the next begins after the one that is going.
  const replaced = new Map<number, number>();
  let queued: Promise<void> | undefined;
  let last: Promise<unknown> = Promise.resolve();
  const check = (): Promise<void> => {
    queued ??= last
      .then(() => {
        queued = undefined;
        return checkWaits(deps, replaced);
      })
      .then((due) => (due > 0 ? run() : undefined))
      .catch((e) => console.error('[tagged] snooze: could not look what happened', e));
    last = queued;
    return queued;
  };
  const offTabs = [
    deps.api.tabs.onCreated(() => void check()),
    deps.api.tabs.onUpdated((_id, change) => {
      if (change.url !== undefined) void check();
    }),
    deps.api.tabs.onReplaced((added, removed) => {
      if (added !== removed) replaced.set(added, removed);
      void check();
    }),
  ];
  const offAlarm = deps.api.alarms.onAlarm((alarm) => {
    if (alarm.name === SNOOZE_ALARM) void run();
  });
  const offStop = deps.api.storage.onChanged((changes) => {
    if (PRESENTING_STATE_KEY in changes) void run();
    if (ACTIVE_WORKSPACE_KEY in changes || OPENED_WORKSPACE_KEY in changes) void check();
  });
  const offClick = registerSnoozeNotifications(deps.api);
  // Worker start: wake what fell due while the browser was closed, and re-create the alarm.
  const ready = deps.sites
    .ready()
    .catch(() => undefined)
    .then(check)
    .then(run)
    .then(() => syncSnoozeAlarm(deps));
  return {
    ready,
    check,
    stop() {
      for (const off of offTabs) off();
      offAlarm();
      offStop();
      offClick();
    },
  };
}
