import { DAY_MS, HOUR_MS, MINUTE_MS } from '../domain/settings';

/** "shelves in 2h" style, rounded: minutes under an hour, then hours, then days. */
export function formatShelvesIn(ms: number): string {
  if (ms <= 0) return 'shelves soon';
  if (ms < HOUR_MS) {
    const minutes = Math.max(1, Math.ceil(ms / MINUTE_MS));
    return minutes >= 60 ? 'shelves in 1h' : `shelves in ${minutes}m`;
  }
  if (ms < 2 * DAY_MS) return `shelves in ${Math.round(ms / HOUR_MS)}h`;
  return `shelves in ${Math.round(ms / DAY_MS)}d`;
}

/** "3h", "2d", "45m": how long ago, for idle times and "shelved 6h ago". */
export function formatAge(ms: number): string {
  const v = Math.max(0, ms);
  if (v < HOUR_MS) return `${Math.max(1, Math.round(v / MINUTE_MS))}m`;
  if (v < 2 * DAY_MS) return `${Math.round(v / HOUR_MS)}h`;
  return `${Math.round(v / DAY_MS)}d`;
}

export function formatNextSweep(nextSweepAt: number | undefined, now: number): string {
  if (nextSweepAt === undefined) return 'next sweep not scheduled';
  const min = Math.max(0, Math.ceil((nextSweepAt - now) / MINUTE_MS));
  return min <= 1 ? 'next sweep in under a minute' : `next sweep in ${min} min`;
}

export function choiceLabel(ms: number | null): string {
  if (ms === null) return 'Never';
  if (ms >= DAY_MS) return `${Math.round(ms / DAY_MS)} day${ms === DAY_MS ? '' : 's'}`;
  return `${Math.round(ms / HOUR_MS)} hour${ms === HOUR_MS ? '' : 's'}`;
}
