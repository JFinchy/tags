import type { ChromeApi } from '../../platform/chrome-api';
import type { TaggedDb } from '../db';
import { readDaySettings } from '../settings/day-settings';
import { dayName, daysSince, startOfDay } from './clock';
import { readLeft } from './left';

/**
 * The reminder: a line inside Tagged, from the chosen time until the day turns. Never a
 * notification, a sound or a badge, and off unless the person chose a time.
 */
export async function remindNow(deps: {
  api: ChromeApi;
  db: TaggedDb;
  now: () => number;
}): Promise<{ day: string; text: string } | undefined> {
  const { remindAt } = await readDaySettings(deps.api);
  if (remindAt === 'never') return undefined;
  const now = deps.now();
  const [hours = 0, minutes = 0] = remindAt.split(':').map(Number);
  if (now < new Date(startOfDay(now)).setHours(hours, minutes, 0, 0)) return undefined;
  const left = await readLeft(deps.db);
  // Wrapped up already today.
  if (left && daysSince(left.at, now) === 0) return undefined;
  const clock = `${hours % 12 || 12}:${String(minutes).padStart(2, '0')}`;
  return { day: dayName(now), text: `It is past ${clock}. Ready to wrap up?` };
}
