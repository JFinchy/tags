import type { ChromeApi, Tab } from '../../platform/chrome-api';
import { getOrCreateSessionId } from '../../platform/session';
import type { Snooze, SnoozeUntil, TaggedDb } from '../db';
import { broughtBack } from '../presenting/put-away';
import { siteOf } from '../tags/site';
import { isHttpUrl } from '../url-key';
import { readActiveWorkspace } from '../workspaces/switch';
import { SNOOZE_LOCK, type SnoozeDeps } from './snooze';

/**
 * Snooze until something happens (`tags-bqyu`): a pull request is merged or closed, a workspace is
 * switched to or opened, a website is opened again.
 *
 * The row is an ordinary snooze whose `wakeAt` is the limit, two weeks on. Nothing here opens a
 * tab: what happened only moves `wakeAt` to now, in one write, and the usual wake does the rest.
 * So a page comes back whatever goes wrong: nobody saw the event, GitHub was disconnected, the
 * workspace is gone, or the worker died right after noticing.
 *
 * What happened is read from what is stored (the GitHub cache, the active workspace, the open
 * tabs), never from having heard an event, so a worker that was not running finds out later.
 */

export const UNTIL_LIMIT_MS = 14 * 24 * 3_600_000;
/** The workspace opened last, which does not have to be the active one: `{ id, at }`. */
export const OPENED_WORKSPACE_KEY = 'tagged.openedWorkspace';
/** After Chrome starts, tabs that are being restored were not opened by anybody. */
export const RESTORE_GRACE_MS = 20_000;

const pageOf = (t: Tab) => t.url || t.pendingUrl || '';

/** Tabs on `site`, never those of private windows. */
export const tabsOnSite = (tabs: readonly Tab[], site: string): Tab[] =>
  tabs.filter((t) => t.incognito !== true && isHttpUrl(pageOf(t)) && siteOf(pageOf(t)) === site);

/** What is open on the site when the wait starts: none of these is "opened again". */
export async function seenNow(
  api: ChromeApi,
  until: SnoozeUntil | undefined
): Promise<Snooze['seen']> {
  if (until?.kind !== 'site') return undefined;
  const [tabs, sessionId] = await Promise.all([api.tabs.query({}), getOrCreateSessionId(api)]);
  return { sessionId, tabIds: tabsOnSite(tabs, until.site).map((t) => t.id) };
}

/** Why this wait makes no sense now. Nothing has been closed yet when this is asked. */
export async function refuseUntil(
  deps: Pick<SnoozeDeps, 'api' | 'db' | 'sites'>,
  until: SnoozeUntil
): Promise<string | undefined> {
  if (until.kind === 'pr') {
    if (deps.sites.isPrivateUrl(until.url)) return 'That pull request is on a private site.';
    const item = await deps.db.githubItems.get(until.key);
    if (item?.state === 'merged' || item?.state === 'closed') {
      return `Pull request ${until.number} is already ${item.state}.`;
    }
    return item?.state ? undefined : 'Tagged does not know that pull request.';
  }
  if (until.kind === 'workspace') {
    const space = await deps.db.workspaces.get(until.id);
    if (!space) return 'That workspace no longer exists.';
    const active = await readActiveWorkspace(deps.api);
    return active?.id === until.id ? `You are in ${space.name} already.` : undefined;
  }
  return deps.sites.isPrivateUrl(`https://${until.site}/`) ? 'That is a private site.' : undefined;
}

interface World {
  now: number;
  sessionId: string;
  tabs: Tab[];
  active: Awaited<ReturnType<typeof readActiveWorkspace>>;
  opened?: { id: string; at: number };
  /** Tabs that woken snoozes or the end of presenting opened: Tagged did that, not the person. */
  ours: ReadonlySet<number>;
  replaced: ReadonlyMap<number, number>;
}

/** What to write on the row, or nothing. */
async function look(db: TaggedDb, row: Snooze, world: World): Promise<Partial<Snooze> | undefined> {
  const { until } = row;
  const { now, sessionId } = world;
  if (until?.kind === 'pr') {
    const state = (await db.githubItems.get(until.key))?.state;
    return state === 'merged' || state === 'closed'
      ? { wakeAt: now, happened: { at: now, as: state } }
      : undefined;
  }
  if (until?.kind === 'workspace') {
    const active = world.active?.id === until.id;
    const { opened } = world;
    if (!active && !(opened?.id === until.id && opened.at >= row.createdAt)) return undefined;
    const windowId = active ? world.active?.windowId : undefined;
    return {
      wakeAt: now,
      happened: { at: now },
      ...(windowId === undefined ? {} : { back: { sessionId, windowId } }),
    };
  }
  if (until?.kind !== 'site') return undefined;
  const here = tabsOnSite(world.tabs, until.site);
  const { seen } = row;
  // A new session has new tab ids: what it restores was open before.
  const first = seen?.sessionId !== sessionId;
  const since = first ? now : seen?.since;
  if (!seen || first || (since !== undefined && Math.abs(now - since) < RESTORE_GRACE_MS)) {
    return { seen: { sessionId, tabIds: here.map((t) => t.id), since } };
  }
  const known = new Set(seen.tabIds);
  /** Chrome gives a tab it unloads a new id, perhaps more than once. */
  const isKnown = (id: number): boolean => {
    if (known.has(id) || world.ours.has(id)) return true;
    const before = world.replaced.get(id);
    return before !== undefined && isKnown(before);
  };
  const fresh = here.find((t) => !isKnown(t.id));
  if (fresh) {
    const { windowId, index } = fresh;
    return {
      wakeAt: now,
      happened: { at: now },
      back: { sessionId, windowId, index: index + 1 },
    };
  }
  // A tab that left the site is forgotten, so coming back to it counts.
  const ids = here.map((t) => t.id);
  const same = ids.length === known.size && ids.every((id) => known.has(id));
  return same ? undefined : { seen: { ...seen, tabIds: ids } };
}

/**
 * Looks whether anything a snooze waits for has happened, and makes those snoozes due. Returns how
 * many became due. `replaced` maps a tab id Chrome just gave out to the one it stood for.
 */
export function checkWaits(
  deps: SnoozeDeps,
  replaced: ReadonlyMap<number, number> = new Map()
): Promise<number> {
  const { api, db } = deps;
  return deps.locks.request(SNOOZE_LOCK, async () => {
    const rows = (await db.snoozes.where('status').equals('sleeping').toArray()).filter(
      (r) => r.until && !r.happened
    );
    if (rows.length === 0) return 0;
    await deps.sites.ready();
    const sessionId = await getOrCreateSessionId(api);
    const forSite = rows.some((r) => r.until?.kind === 'site');
    const tabs = forSite
      ? (await api.tabs.query({})).filter((t) => !deps.sites.isPrivateUrl(pageOf(t)))
      : [];
    const ours = new Set<number>();
    if (forSite) {
      await db.snoozes.each((r) => {
        for (const i of r.items) {
          if (i.openedTabId !== undefined && i.openedSessionId === sessionId) {
            ours.add(i.openedTabId);
          }
        }
      });
      for (const id of await broughtBack(deps, tabs)) ours.add(id);
    }
    const opened = (await api.storage.session.get(OPENED_WORKSPACE_KEY))[OPENED_WORKSPACE_KEY];
    const world: World = {
      now: deps.now(),
      sessionId,
      tabs,
      active: await readActiveWorkspace(api),
      opened: opened as World['opened'],
      ours,
      replaced,
    };
    let due = 0;
    for (const row of rows) {
      const change = await look(db, row, world);
      if (!change) continue;
      await db.snoozes.update(row.id, change);
      if (change.happened) due += 1;
    }
    return due;
  });
}

/** A workspace was opened, which counts as switching to it. */
export const noteWorkspaceOpened = (api: ChromeApi, id: string, at: number) =>
  api.storage.session.set({ [OPENED_WORKSPACE_KEY]: { id, at } }).catch(() => undefined);

/** Names of workspaces as they are now; one that is gone has none, and only the date is left. */
export type SpaceNames = ReadonlyMap<string, string>;
export const spaceNames = async (db: TaggedDb): Promise<SpaceNames> =>
  new Map((await db.workspaces.toArray()).map((w) => [w.id, w.name]));

/** "you switch to Lisbon trip", to come after "until". */
export function untilText(until: SnoozeUntil | undefined, names: SpaceNames): string | undefined {
  if (until?.kind === 'pr') return `pull request ${until.number} is merged or closed`;
  if (until?.kind === 'site') return `you open ${until.site} again`;
  const name = until && names.get(until.id);
  return name === undefined ? undefined : `you switch to ${name}`;
}

/** "You switched to Lisbon trip", for a snooze that this woke. */
export function happenedText(row: Snooze, names: SpaceNames): string | undefined {
  const { until, happened } = row;
  if (!until || !happened) return undefined;
  if (until.kind === 'pr') return `Pull request ${until.number} was ${happened.as ?? 'closed'}`;
  if (until.kind === 'site') return `You opened ${until.site} again`;
  const name = names.get(until.id);
  return name === undefined ? undefined : `You switched to ${name}`;
}
