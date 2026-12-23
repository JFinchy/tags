/**
 * Snooze presets (§7.13), pure: the times are wall-clock times in the person's time zone, built
 * with the local-date constructor so "9:00" stays 9:00 across a daylight-saving change (adding
 * 24 hours of milliseconds would not).
 *
 *  - Later today:   now + 3 hours; from 21:00 on, tomorrow 09:00 instead.
 *  - This evening:  today 18:00; not offered from 17:00 on.
 *  - Tomorrow:      tomorrow 09:00.
 *  - This weekend:  the coming Saturday 09:00; on a Saturday or Sunday, NEXT Saturday.
 *  - Next week:     the coming Monday 09:00 (a Monday asks for the Monday after).
 *  - Custom:        no time: the caller asks for one.
 */

export type SnoozePresetId =
  | 'later-today'
  | 'this-evening'
  | 'tomorrow'
  | 'this-weekend'
  | 'next-week'
  | 'custom';

export interface SnoozePreset {
  id: SnoozePresetId;
  label: string;
  /** When it wakes; `undefined` for Custom. */
  at?: number;
  /** A short "Sat, 9:00 AM" style line to show beside the label, in the person's locale. */
  detail?: string;
}

const HOUR = 3_600_000;

/** `base` moved by `days` calendar days, at `hour`:00 local time. */
function at(base: Date, days: number, hour: number): Date {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + days, hour, 0, 0, 0);
}

export function snoozePresets(now: number, locale?: string): SnoozePreset[] {
  const d = new Date(now);
  const hour = d.getHours();
  const dow = d.getDay(); // 0 Sunday .. 6 Saturday
  const out: SnoozePreset[] = [];
  const fmt = (ms: number, today: boolean) => {
    const date = new Date(ms);
    const time = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(
      date
    );
    if (today) return time;
    const day = new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(date);
    return `${day}, ${time}`;
  };
  const add = (id: SnoozePresetId, label: string, when: number, today = false) =>
    out.push({ id, label, at: when, detail: fmt(when, today) });

  if (hour >= 21) {
    add('later-today', 'Later today', at(d, 1, 9).getTime());
  } else {
    add('later-today', 'Later today', now + 3 * HOUR, true);
  }
  if (hour < 17) add('this-evening', 'This evening', at(d, 0, 18).getTime(), true);
  add('tomorrow', 'Tomorrow', at(d, 1, 9).getTime());
  const toSaturday = dow === 6 ? 7 : dow === 0 ? 6 : 6 - dow;
  add('this-weekend', 'This weekend', at(d, toSaturday, 9).getTime());
  const toMonday = dow === 0 ? 1 : 8 - dow;
  add('next-week', 'Next week', at(d, toMonday, 9).getTime());
  out.push({ id: 'custom', label: 'Custom…' });
  return out;
}

/** The farthest a snooze may be set: a year from now. */
export const SNOOZE_MAX_AHEAD_MS = 366 * 24 * HOUR;

/** Whether `wakeAt` is a time a snooze may use: finite and at most about a year ahead. A past time is fine (wakes next run). */
export function validWakeAt(wakeAt: unknown, now: number): wakeAt is number {
  return (
    typeof wakeAt === 'number' &&
    Number.isFinite(wakeAt) &&
    wakeAt <= now + SNOOZE_MAX_AHEAD_MS &&
    wakeAt >= 0
  );
}
