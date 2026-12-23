import { type ChromeApi, TAB_GROUP_ID_NONE, type Tab } from '../../platform/chrome-api';
import type { TaggedDb } from '../db';
import type { SiteLookup } from '../sites/registry';
import { tagCovers, termName } from '../tags/match';
import { fold } from '../tags/names';
import { isHttpUrl, normalisedKey } from '../url-key';
import { readLinks } from '../workspaces/links';
import { recordCorrection } from './learned';

/**
 * Watches the person move tabs between tab groups, for two things that only ever ASK:
 *  - learned rules: a move from one named group to another is a correction;
 *  - tag on drag: a tab moved into a linked workspace group offers the workspace's tags.
 * Tagged's own moves (`isOwnMove`), shared groups, private and incognito tabs are ignored.
 */
export const LAST_GROUP_KEY = 'tagged.lastGroup';
export const TAG_OFFERS_KEY = 'tagged.tagOffers';
/** Chrome can report a drag between groups as leave-then-join: a leave this recent still counts. */
export const LEFT_GRACE_MS = 10_000;
/** A tab this young that lands in its opener's group was put there by Chrome, not dragged. */
export const NEW_TAB_MS = 2_000;
const MAX_OFFERS = 5;

export interface TagOffer {
  tabId: number;
  url: string;
  title: string;
  workspace: string;
  tags: string[];
}

interface Seen {
  id: number;
  title: string;
  shared: boolean;
  leftAt?: number;
  /** When the tab was created, while it has not been in a group. */
  born?: number;
}

const UNGROUPED: Seen = { id: TAB_GROUP_ID_NONE, title: '', shared: false };

export interface GroupWatchDeps {
  api: ChromeApi;
  db: TaggedDb;
  sites: Pick<SiteLookup, 'ready' | 'isPrivateUrl'>;
  now: () => number;
  isOwnMove: (tabId: number) => boolean;
}

export async function readTagOffers(api: ChromeApi): Promise<TagOffer[]> {
  const raw = (await api.storage.session.get(TAG_OFFERS_KEY))[TAG_OFFERS_KEY];
  return Array.isArray(raw) ? (raw as TagOffer[]) : [];
}

export async function writeTagOffers(api: ChromeApi, offers: TagOffer[]): Promise<void> {
  if (offers.length === 0) await api.storage.session.remove(TAG_OFFERS_KEY);
  else await api.storage.session.set({ [TAG_OFFERS_KEY]: offers.slice(-MAX_OFFERS) });
}

async function readSeen(api: ChromeApi): Promise<Record<string, Seen>> {
  return ((await api.storage.session.get(LAST_GROUP_KEY))[LAST_GROUP_KEY] ?? {}) as Record<
    string,
    Seen
  >;
}

async function groupOf(api: ChromeApi, groupId: number): Promise<Seen | undefined> {
  try {
    const g = await api.tabGroups.get(groupId);
    return { id: g.id, title: (g.title ?? '').trim(), shared: g.shared === true };
  } catch {
    return undefined;
  }
}

async function offerTags(deps: GroupWatchDeps, tab: Tab, url: string, groupId: number) {
  const workspaceId = (await readLinks(deps.api))[groupId];
  if (!workspaceId) return;
  const workspace = await deps.db.workspaces.get(workspaceId);
  if (!workspace) return;
  const page = await deps.db.pages.get(normalisedKey(url));
  const own = (await deps.db.tags.bulkGet(page?.tagIds ?? [])).flatMap((t) => (t ? [t.name] : []));
  // Offer what the page does not already satisfy (a child of an included tag does).
  const tags = [
    ...new Set(
      workspace.include
        .filter((term) => !own.some((n) => tagCovers(term, n)))
        .map(termName)
        .filter((n) => !workspace.exclude.some((e) => tagCovers(e, n)))
    ),
  ];
  const others = (await readTagOffers(deps.api)).filter((o) => o.tabId !== tab.id);
  await writeTagOffers(
    deps.api,
    tags.length === 0
      ? others
      : [
          ...others,
          { tabId: tab.id, url, title: tab.title || url, workspace: workspace.name, tags },
        ]
  );
}

const writeSeen = (api: ChromeApi, seen: Record<string, Seen>) =>
  api.storage.session.set({ [LAST_GROUP_KEY]: seen });

async function seenAs(api: ChromeApi, tab: Tab): Promise<Seen | undefined> {
  const groupId = tab.groupId ?? TAB_GROUP_ID_NONE;
  return groupId === TAB_GROUP_ID_NONE ? UNGROUPED : groupOf(api, groupId);
}

/** Chrome puts a link opened from a grouped tab into that group: not the person's move. */
async function placedByOpener(deps: GroupWatchDeps, prev: Seen, tab: Tab, groupId: number) {
  if (prev.born === undefined || deps.now() - prev.born > NEW_TAB_MS) return false;
  if (tab.openerTabId === undefined) return false;
  const opener = await deps.api.tabs.get(tab.openerTabId).catch(() => undefined);
  return opener?.groupId === groupId;
}

export async function handleGroupChange(
  deps: GroupWatchDeps,
  tabId: number,
  groupId: number,
  tab: Tab
): Promise<void> {
  const { api } = deps;
  // A private window's tabs, and the titles of its groups, are never stored.
  if (tab.incognito === true) return;
  const seen = await readSeen(api);
  const prev = seen[tabId];
  const own = deps.isOwnMove(tabId);
  if (groupId === TAB_GROUP_ID_NONE) {
    // A leave Tagged made itself must not turn the next join into a correction.
    if (!prev || own) seen[tabId] = UNGROUPED;
    else if (prev.id !== TAB_GROUP_ID_NONE) seen[tabId] = { ...prev, leftAt: deps.now() };
    await writeSeen(api, seen);
    return;
  }
  const group = await groupOf(api, groupId);
  if (!group) return;
  seen[tabId] = group;
  await writeSeen(api, seen);
  // Only a tab that was already here, ungrouped or elsewhere, can have been moved.
  if (own || group.shared || !prev || prev.id === group.id) return;
  if (await placedByOpener(deps, prev, tab, groupId)) return;
  await deps.sites.ready();
  const url = tab.url || tab.pendingUrl;
  if (!isHttpUrl(url) || deps.sites.isPrivateUrl(url)) return;
  await offerTags(deps, tab, url, groupId);
  if (prev.id === TAB_GROUP_ID_NONE || prev.shared) return;
  if (prev.leftAt !== undefined && deps.now() - prev.leftAt > LEFT_GRACE_MS) return;
  // The old group's title as it is now, when it still exists (and it may have been shared since).
  const before = (await groupOf(api, prev.id)) ?? prev;
  if (before.shared || !group.title || !before.title || fold(before.title) === fold(group.title)) {
    return;
  }
  await recordCorrection(deps.db, { kind: 'group', url, value: group.title }, deps.now());
}

/** Subscribes synchronously; events are handled one at a time. */
export function registerGroupWatch(deps: GroupWatchDeps): { idle(): Promise<void> } {
  let chain: Promise<unknown> = Promise.resolve();
  const enqueue = (work: () => Promise<unknown>) => {
    chain = chain.then(work).catch((e) => console.error('[tagged] group watch failed', e));
  };
  const { api } = deps;
  // Where every tab is now, so the first move after a worker restart is understood.
  enqueue(async () => {
    const seen = await readSeen(api);
    for (const t of await api.tabs.query({})) {
      if (seen[t.id]) continue;
      const where = await seenAs(api, t);
      if (where) seen[t.id] = where;
    }
    await writeSeen(api, seen);
  });
  api.tabs.onCreated((tab) => {
    if (tab.incognito === true) return;
    const born = deps.now();
    enqueue(async () => {
      const where = await seenAs(api, tab);
      if (!where) return;
      const seen = await readSeen(api);
      seen[tab.id] = where === UNGROUPED ? { ...UNGROUPED, born } : where;
      await writeSeen(api, seen);
    });
  });
  api.tabs.onRemoved((tabId) => {
    enqueue(async () => {
      const seen = await readSeen(api);
      delete seen[tabId];
      await writeSeen(api, seen);
    });
  });
  api.tabs.onUpdated((tabId, change, tab) => {
    const groupId = change.groupId;
    if (groupId !== undefined) enqueue(() => handleGroupChange(deps, tabId, groupId, tab));
  });
  return {
    idle: async () => {
      await chain;
    },
  };
}

export async function purgePrivateTagOffers(api: ChromeApi, isPrivate: (url: string) => boolean) {
  const offers = await readTagOffers(api);
  await writeTagOffers(
    api,
    offers.filter((o) => !isPrivate(o.url))
  );
}
