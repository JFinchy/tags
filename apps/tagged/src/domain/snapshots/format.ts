const pad = (n: number) => String(n).padStart(2, '0');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/**
 * "Today 14:30", "Yesterday 09:05" or "12 Dec 18:20" (the year too when it is not this one), in
 * the machine's local time. Day boundaries are calendar days, not 24-hour spans.
 */
export function formatSnapshotTime(takenAt: number, now: number): string {
  const d = new Date(takenAt);
  const clock = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const today = startOfDay(new Date(now));
  const day = startOfDay(d);
  // Compare calendar days through their local midnights, so a 23- or 25-hour day is still one day.
  const yesterday = startOfDay(new Date(new Date(today).setDate(new Date(today).getDate() - 1)));
  if (day === today) return `Today ${clock}`;
  if (day === yesterday) return `Yesterday ${clock}`;
  const date = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return d.getFullYear() === new Date(now).getFullYear()
    ? `${date} ${clock}`
    : `${date} ${d.getFullYear()} ${clock}`;
}

/** "1.2 MB", "340 KB", "12 B". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export const REASON_LABEL: Record<string, string> = {
  alarm: 'Automatic',
  startup: 'Browser start',
  'before-bulk-close': 'Before closing tabs',
  'before-shelf': 'Before Shelf',
  manual: 'Manual',
};
