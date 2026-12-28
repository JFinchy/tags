import type { ChromeApi } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import type { TaggedDb } from '../db';
import { GITHUB_ORIGIN, type Problem } from './client';
import { privateItem } from './ref';

/** Both `storage.local` only: never synced, never exported. */
export const GITHUB_TOKEN_KEY = 'tagged.github.token';
export const GITHUB_STATE_KEY = 'tagged.github.state';
export const GITHUB_ALARM = 'github-refresh';
export const GITHUB_LOCK = 'tagged-github';

export interface GithubState {
  login?: string;
  /** When the last batch was sent, written before sending: a dead worker does not retry at once. */
  lastBatchAt?: number;
  lastTouchAt?: number;
  lastOkAt?: number;
  blockedUntil?: number;
  failures?: number;
  problem?: Problem;
}

let session = new AbortController();
/** The life of one connection: aborted when it ends, so a late answer can tell it is late. */
export const githubSession = (): AbortSignal => session.signal;
/** Disconnect, Reset and a new token: running requests stop and their replies are dropped. */
export function endGithubSession(): void {
  session.abort();
  session = new AbortController();
}

export async function readToken(api: ChromeApi): Promise<string | undefined> {
  const token = (await api.storage.local.get(GITHUB_TOKEN_KEY))[GITHUB_TOKEN_KEY];
  return typeof token === 'string' && token ? token : undefined;
}

export async function readState(api: ChromeApi): Promise<GithubState> {
  const state = (await api.storage.local.get(GITHUB_STATE_KEY))[GITHUB_STATE_KEY];
  return typeof state === 'object' && state !== null ? (state as GithubState) : {};
}

export const writeState = (api: ChromeApi, state: GithubState) =>
  api.storage.local.set({ [GITHUB_STATE_KEY]: state });

/** Gives api.github.com back, unless all-sites access or a developer profile still wants it. */
export async function releaseGithubHost(deps: { api: ChromeApi; db: TaggedDb }): Promise<void> {
  const { api, db } = deps;
  try {
    if (await api.permissions.contains({ origins: ['<all_urls>'] })) return;
    const host = GITHUB_ORIGIN.slice(0, -2);
    const used = [
      ...(await db.authProfiles.toArray()).map((p) => p.pattern),
      ...(await db.devEnvironments.toArray()).map((e) => e.origin),
    ].some((u) => u === host || u.startsWith(`${host}/`));
    if (!used) await api.permissions.remove({ origins: [GITHUB_ORIGIN] });
  } catch {
    // The permission stays; nothing is sent without a token.
  }
}

/** Disconnect and Reset: the token, the cache, the poll and the host, all gone. */
export function forgetGithub(deps: {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
}): Promise<void> {
  // Before waiting: whoever holds the lock may be waiting on GitHub.
  endGithubSession();
  return deps.locks.request(GITHUB_LOCK, async () => {
    await deps.api.storage.local.remove([GITHUB_TOKEN_KEY, GITHUB_STATE_KEY]);
    // And again: a request may have started, with the old token, while this waited.
    endGithubSession();
    await deps.db.githubItems.clear();
    await deps.api.alarms.clear(GITHUB_ALARM);
    await releaseGithubHost(deps);
  });
}

/** A site that turns private leaves the cache. */
export async function purgePrivateGithub(db: TaggedDb, isPrivate: (url: string) => boolean) {
  const off = isPrivate('https://github.com/') || isPrivate('https://api.github.com/');
  await db.githubItems
    .filter(
      (r) =>
        off ||
        privateItem(r, isPrivate) ||
        [r.preview, ...(r.links ?? [])].some((url) => url !== undefined && isPrivate(url))
    )
    .delete();
}
