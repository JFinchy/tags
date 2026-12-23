import type { ChromeApi } from '../../platform/chrome-api';
import type { TaggedDb } from '../db';
import { privateItem } from './ref';
import { readState, readToken } from './store';
import type { GithubItem } from './types';

/** Older than this (one sweep and a margin) and a state is what it was, not what it is. */
export const STALE_MS = 45 * 60_000;

export interface LiveChip {
  text: string;
  tone: 'good' | 'bad' | 'done' | 'muted';
  stale: boolean;
  /** Open, and nothing is known about its checks: the person has to look on GitHub. */
  checksOnGithub?: true;
}

export function ago(at: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - at) / 60_000));
  if (minutes < 60) return `${Math.max(1, minutes)}m ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
}

export const isStale = (item: GithubItem, now: number, unreachable: boolean) =>
  unreachable ||
  item.failed === true ||
  now - item.fetchedAt > STALE_MS ||
  item.fetchedAt - now > 5 * 60_000;

/** Why there is no state to show: moved, or out of reach. */
function missing(item: GithubItem): string | undefined {
  if (item.movedTo) return `moved to ${item.movedTo}`;
  if (item.unavailable === 'sso') return 'needs SSO';
  return item.unavailable ? 'no access or removed' : undefined;
}

export function liveChip(
  item: GithubItem,
  now: number,
  unreachable: boolean
): LiveChip | undefined {
  const gone = missing(item);
  const stale = isStale(item, now, unreachable);
  if (gone) {
    const text = stale ? `${gone} · checked ${ago(item.fetchedAt, now)}` : gone;
    return { text, tone: 'muted', stale };
  }
  if (!item.state) return undefined;
  const parts: string[] = [];
  if (item.state === 'merged' && item.mergedAt !== undefined) {
    parts.push(`merged ${ago(item.mergedAt, now)}`);
  } else {
    parts.push(stale && item.state !== 'merged' ? `was ${item.state}` : item.state);
  }
  if (item.checks) parts.push(`checks ${item.checks}`);
  if (item.queue && !item.queueUnsure) parts.push('review requested');
  if (stale) parts.push(`checked ${ago(item.fetchedAt, now)}`);
  const tone = stale
    ? 'muted'
    : item.checks === 'failing'
      ? 'bad'
      : item.state === 'merged' || item.state === 'closed'
        ? 'done'
        : 'good';
  const unchecked = !item.checks && (item.state === 'open' || item.state === 'draft');
  return {
    text: parts.join(' · '),
    tone,
    stale,
    ...(unchecked ? { checksOnGithub: true as const } : {}),
  };
}

export interface GithubView {
  items: Map<string, GithubItem>;
  /** The last attempt failed, so nothing cached is known to be current. */
  unreachable: boolean;
}

/** The cache, for the palette: nothing when not connected, and no private site's rows. */
export async function readGithubView(deps: {
  api: ChromeApi;
  db: TaggedDb;
  isPrivate: (url: string) => boolean;
}): Promise<GithubView | undefined> {
  const { api, db, isPrivate } = deps;
  if (!(await readToken(api))) return undefined;
  if (isPrivate('https://github.com/') || isPrivate('https://api.github.com/')) return undefined;
  const rows = (await db.githubItems.toArray()).filter((r) => !privateItem(r, isPrivate));
  return {
    items: new Map(rows.map((r) => [r.key, r])),
    unreachable: (await readState(api)).problem !== undefined,
  };
}
