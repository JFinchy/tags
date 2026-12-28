import type { TabListFilter, TabListItem, TabListSort } from '../../../domain/tabs/list';

export type TabsLayout = 'big' | 'short' | 'grid';

export const FILTER_LABELS: Record<TabListFilter, string> = {
  all: 'All',
  open: 'Open',
  saved: 'Saved',
  reading: 'To read',
  untagged: 'Untagged',
  dup: 'Duplicates',
  idle: 'Idle',
  asleep: 'Suspended',
  pinned: 'Pinned',
  snoozed: 'Snoozed',
  finished: 'Already read',
  quotes: 'Quotes',
  archived: 'Archived',
};

export const DIALOG_FILTER_KEYS: readonly TabListFilter[] = [
  'all',
  'reading',
  'untagged',
  'dup',
  'idle',
  'saved',
  'snoozed',
  'quotes',
  'archived',
];

export const FULL_FILTER_KEYS: readonly TabListFilter[] = [
  'all',
  'open',
  'saved',
  'reading',
  'untagged',
  'dup',
  'idle',
  'asleep',
  'pinned',
  'snoozed',
  'quotes',
  'finished',
  'archived',
];

/** Filters that are there only when something is in them. */
export const hideEmpty = (k: TabListFilter): boolean =>
  k === 'snoozed' || k === 'quotes' || k === 'archived';

export const SORT_KEYS: readonly TabListSort[] = ['order', 'recent', 'name', 'site', 'space'];

export const SORT_LABELS: Record<TabListSort, string> = {
  order: 'Tab order',
  recent: 'Recently used',
  name: 'Name',
  site: 'Website',
  space: 'Workspace',
};

export const sortLabel = (sort: TabListSort, filter: TabListFilter): string =>
  filter === 'reading' && sort === 'order' ? 'Reading time' : SORT_LABELS[sort];

export const EMPTY_FILTER_TEXT: Partial<Record<TabListFilter, string>> = {
  reading: 'All caught up. Press ⌥R on any page to read it later.',
  untagged: 'Everything is tagged. Lovely.',
  dup: 'No duplicates. Nothing is open twice.',
  idle: 'Nothing is gathering dust.',
  saved: 'Nothing saved yet. ⌥S saves a page and closes its tab.',
  asleep: 'Every tab is awake.',
  snoozed: 'Nothing snoozed right now.',
  archived: 'Nothing is archived.',
  quotes: 'No quotes yet. Select text on a page, open Tagged and save it.',
};

export interface SearchChip {
  text: string;
  not: boolean;
  tag: boolean;
}

export function chipToQueryArg(chip: SearchChip): string {
  return `${chip.not ? '-' : ''}${chip.tag ? '#' : ''}${chip.text}`;
}

export function chipFromWord(raw: string): SearchChip | null {
  const m = /^(-?)(#?)(.+)$/.exec(raw.trim());
  if (!m || (!m[1] && !m[2]) || !m[3]) return null;
  return { text: m[3].toLowerCase(), not: Boolean(m[1]), tag: Boolean(m[2]) };
}

export function searchWordsForHighlight(query: string): string[] {
  if (!query || /^[>@!]/.test(query)) return [];
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 1 && /^[^->@!#]/.test(w) && !w.includes(':'));
}

export function formatAge(item: TabListItem, now: number): string {
  if (item.active) return 'now';
  if (!item.lastUsed || item.lastUsed <= 0) return '';
  const diffH = Math.floor((now - item.lastUsed) / 3_600_000);
  if (diffH < 1) return 'just now';
  if (diffH < 24) return `${diffH}h ago`;
  const diffD = Math.round(diffH / 24);
  return `${diffD}d ago`;
}

export function formatWakeTime(wakeAt: number): string {
  return new Date(wakeAt).toLocaleString('en-US', {
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function readingMinutes(item: TabListItem): number | undefined {
  const words = item.reading?.words;
  if (words === undefined || words <= 0) return undefined;
  return Math.max(1, Math.round(words / 220));
}

export const MONTH_MS = 30 * 24 * 3_600_000;

export function isReadingStale(item: TabListItem, now: number): boolean {
  if (!item.reading || item.reading.status !== 'unread') return false;
  const since = Math.max(item.reading.addedAt, item.reading.keptAt ?? 0);
  return now - since > MONTH_MS;
}

export function tagNamesFromInput(raw: string): string[] {
  return [
    ...new Set(
      raw
        .split(',')
        .map((s) => s.trim().replace(/^#+/, '').toLowerCase())
        .filter((s) => s.length > 0 && s.length <= 60)
    ),
  ];
}

export function safeUrlDisplay(url: string): string {
  try {
    const u = new URL(url);
    return u.host + u.pathname;
  } catch {
    return url;
  }
}

export function renderHighlighted(
  text: string,
  words: readonly string[]
): Array<{ text: string; mark: boolean }> {
  if (words.length === 0) return [{ text, mark: false }];
  const escaped = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`(${escaped.join('|')})`, 'gi');
  const parts = text.split(re);
  return parts
    .filter((p) => p.length > 0)
    .map((part, idx) => ({ text: part, mark: idx % 2 === 1 }));
}

export function cycleValue<T>(list: readonly T[], current: T, delta = 1): T {
  const idx = list.indexOf(current);
  const next = (idx + delta + list.length) % list.length;
  return list[next] as T;
}

export function parseTabsHash(hash: string): {
  filter?: TabListFilter;
  query?: string;
  tag?: string;
  workspaceId?: string;
  includeSaved?: boolean;
} {
  const idx = hash.indexOf('?');
  if (idx < 0) return {};
  const params = new URLSearchParams(hash.slice(idx + 1));
  const out: ReturnType<typeof parseTabsHash> = {};
  const f = params.get('filter');
  if (f && f in FILTER_LABELS) out.filter = f as TabListFilter;
  const q = params.get('q');
  if (q !== null) out.query = q;
  const tag = params.get('tag');
  if (tag !== null) out.tag = tag;
  const ws = params.get('ws');
  if (ws !== null) out.workspaceId = ws;
  if (params.get('saved') === '0') out.includeSaved = false;
  return out;
}

export function buildTabsHash(state: {
  filter: TabListFilter;
  query: string;
  tag?: string;
  workspaceId?: string;
  includeSaved: boolean;
}): string {
  const params = new URLSearchParams();
  if (state.filter !== 'all') params.set('filter', state.filter);
  if (state.query) params.set('q', state.query);
  if (state.tag) params.set('tag', state.tag);
  if (state.workspaceId) params.set('ws', state.workspaceId);
  if (!state.includeSaved) params.set('saved', '0');
  const s = params.toString();
  return s ? `#tabs?${s}` : '#tabs';
}
