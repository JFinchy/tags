import type { From } from '../../../domain/trail/trail';

const DAY = 86_400_000;

/** What Chrome does not tell is said, not guessed. */
export const fromText = (from: From): string =>
  from === 'unknown'
    ? 'Typed, a bookmark or another app. Chrome does not say which'
    : from === 'hidden'
      ? 'Opened from a page that is not shown'
      : `Opened from “${from.title}”`;

/** Today, 1:50 PM. Tuesday, 10:05 AM. Dec 7, 10:00 PM. */
export function whenOpened(at: number, now: number): string {
  const day = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((day(now) - day(at)) / DAY);
  const then = new Date(at);
  const date =
    days === 0
      ? 'Today'
      : days === 1
        ? 'Yesterday'
        : days > 1 && days < 7
          ? then.toLocaleDateString('en-US', { weekday: 'long' })
          : then.toLocaleDateString('en-US', {
              month: 'short',
              day: 'numeric',
              ...(then.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }),
            });
  const time = then.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return `${date}, ${time.replace(/\s/g, ' ')}`;
}

/** Times in the last week. */
export const recent = (times: readonly number[], now: number): number =>
  times.filter((t) => now - t < 7 * DAY).length;
