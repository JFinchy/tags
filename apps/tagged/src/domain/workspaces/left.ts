import type { ChromeApi } from '../../platform/chrome-api';
import type { TaggedDb } from '../db';
import { lookupRef } from '../github/ref';
import { HISTORY_RETENTION_MS } from '../history/store';
import { workCollapseOptions } from '../settings';
import { isHttpUrl, normalisedKey, pageIdentityKeys, stripCredentials } from '../url-key';
import { matchWorkspace } from './match';
import { collectPages, type WorkspacePage } from './pages';

/**
 * Where you were when you left a workspace (tags-qza8): the time, and the page, if one of its own
 * was open. The note is the workspace's own `note`. A table of its own, so that no list that
 * carries a workspace along carries this too.
 */
export interface LeftRow {
  /** The workspace. */
  id: string;
  at: number;
  url?: string;
  title?: string;
}

/** Cards that wait to be answered. Session storage: a browser start asks nothing old. */
export const PICKUP_KEY = 'tagged.pickup';
export interface Pickup {
  /** Came back to this one: what happened between the two times is news. */
  back?: { id: string; since: number; until: number };
  /** Left this one: is there something to note? */
  ask?: { id: string };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

export async function readPickup(api: ChromeApi): Promise<Pickup> {
  const raw = await api.storage.session
    .get(PICKUP_KEY)
    .then((s) => s[PICKUP_KEY])
    .catch(() => undefined);
  if (!isObj(raw)) return {};
  const { back, ask } = raw;
  return {
    ...(isObj(back) &&
    typeof back.id === 'string' &&
    typeof back.since === 'number' &&
    typeof back.until === 'number'
      ? { back: { id: back.id, since: back.since, until: back.until } }
      : {}),
    ...(isObj(ask) && typeof ask.id === 'string' ? { ask: { id: ask.id } } : {}),
  };
}

export async function writePickup(api: ChromeApi, next: Pickup): Promise<void> {
  if (next.back || next.ask) await api.storage.session.set({ [PICKUP_KEY]: next });
  else await api.storage.session.remove(PICKUP_KEY);
}

const keyOf = (url: string): string | undefined => {
  try {
    return normalisedKey(url);
  } catch {
    return undefined;
  }
};

interface LeftDeps {
  api: ChromeApi;
  db: TaggedDb;
  now: () => number;
}

/**
 * Remembers the page of `id` that was used last in the window. The active tab is often Tagged's
 * own page, so it is the newest one that belongs. None there: the page from last time stays.
 * `pages` holds no private page (`collectPages`).
 */
export async function rememberLeft(
  { api, db, now }: LeftDeps,
  id: string,
  windowId: number | undefined,
  pages: readonly WorkspacePage[]
): Promise<void> {
  const workspace = await db.workspaces.get(id);
  if (!workspace) return;
  const own = new Set(
    matchWorkspace(workspace, pages).matched.flatMap((p) => [
      p.key,
      ...(p.tab ? [keyOf(p.tab.url || p.tab.pendingUrl || '')] : []),
    ])
  );
  const tabs = windowId === undefined ? [] : await api.tabs.query({ windowId }).catch(() => []);
  const last = tabs
    .filter((t) => {
      const url = t.url || t.pendingUrl;
      return t.incognito !== true && isHttpUrl(url) && own.has(keyOf(url));
    })
    .sort(
      (a, b) => Number(b.active) - Number(a.active) || (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0)
    )[0];
  await db.transaction('rw', db.workspaceLeft, db.workspaces, async () => {
    // Of a deleted workspace, once Undo cannot bring it back.
    const known = new Set(await db.workspaces.toCollection().primaryKeys());
    const old = now() - HISTORY_RETENTION_MS;
    await db.workspaceLeft.filter((row) => !known.has(row.id) && row.at < old).delete();
    const { url, title } = (await db.workspaceLeft.get(id)) ?? {};
    await db.workspaceLeft.put({
      id,
      at: now(),
      ...(last
        ? {
            url: stripCredentials((last.url || last.pendingUrl) as string),
            ...(last.title ? { title: last.title } : {}),
          }
        : url
          ? { url, ...(title ? { title } : {}) }
          : {}),
    });
  });
}

/** The workspace's page that was left, which may be open or saved under a shorter address. */
export async function pageLeft(
  left: LeftRow | undefined,
  matched: readonly WorkspacePage[],
  api: ChromeApi
): Promise<WorkspacePage | undefined> {
  if (!left?.url || !isHttpUrl(left.url)) return undefined;
  const key = keyOf(left.url);
  const keys = pageIdentityKeys(left.url, await workCollapseOptions(api));
  return (
    matched.find((p) => p.key === key) ??
    matched.find((p) => p.tab && keyOf(p.tab.url || p.tab.pendingUrl || '') === key) ??
    matched.find((p) => keys.includes(p.key))
  );
}

/** What happened to the pages of a workspace between two times, in a few words. */
export async function newsSince(
  db: TaggedDb,
  matched: readonly WorkspacePage[],
  since: number,
  until: number
): Promise<string[]> {
  const within = (at: number | undefined) => at !== undefined && at > since && at <= until;
  const refs = new Set(matched.flatMap((p) => lookupRef(p.url, {}, () => false)?.key ?? []));
  const found = (await db.githubItems.bulkGet([...refs]))
    .flatMap((item) => item ?? [])
    .sort((a, b) => a.number - b.number);
  const items = found.flatMap((item) => {
    const name = `${item.kind === 'issue' ? 'issue' : 'pull request'} ${item.number}`;
    if (item.state === 'merged' && within(item.mergedAt)) return [`${name} was merged`];
    if (item.state === 'closed' && within(item.closedAt)) return [`${name} was closed`];
    return [];
  });
  const saved = await db.pages.bulkGet(matched.map((p) => p.key));
  const added = saved.filter((p) => within(p?.createdAt)).length;
  const shown = items.slice(0, 3);
  return [
    ...shown,
    ...(items.length > shown.length ? [`${items.length - shown.length} more on GitHub`] : []),
    ...(added ? [`${added} ${added === 1 ? 'page was' : 'pages were'} added`] : []),
  ];
}

const DAY = 86_400_000;
/** "earlier today", "yesterday at 5:40 PM", "on Monday", "on December 3". */
export function whenLeft(at: number, now: number): string {
  const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  // Rounded: a day with a clock change is an hour longer or shorter.
  const days = Math.round((midnight(now) - midnight(at)) / DAY);
  const date = new Date(at);
  if (days <= 0) return 'earlier today';
  if (days === 1) {
    return `yesterday at ${date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
  }
  if (days < 7) return `on ${date.toLocaleDateString('en-US', { weekday: 'long' })}`;
  return `on ${date.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    ...(date.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }),
  })}`;
}

/** The page goes, the time stays. */
export async function purgePrivateLeft(
  db: TaggedDb,
  isPrivate: (url: string) => boolean
): Promise<void> {
  await db.workspaceLeft
    .filter((row) => row.url !== undefined && isPrivate(row.url))
    .modify((row) => {
      delete row.url;
      delete row.title;
    });
}

/** Left without going to another one. */
export async function noteLeaving(
  deps: LeftDeps & { sites: Parameters<typeof collectPages>[2] },
  id: string,
  windowId: number | undefined
): Promise<void> {
  try {
    await rememberLeft(deps, id, windowId, await collectPages(deps.api, deps.db, deps.sites));
    await writePickup(deps.api, { ask: { id } });
  } catch {
    // Leaving always works, remembered or not.
  }
}
