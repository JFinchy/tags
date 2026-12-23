/**
 * "Open in" (§7.10, §7.11 Sites routing): a NEW tab of a matching page joins the rule's tab group
 * or goes to the site's own window. A tab is looked at once, shortly after it opens. Anything that
 * suggests it is not simply a new page (restored, reopened, moved, pinned, opened by Tagged) means
 * it is left where it is.
 */

import { type ChromeApi, TAB_GROUP_ID_NONE, type Tab } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import type { TaggedDb } from '../db';
import type { OpenMarkers } from '../duplicates/opened';
import { sharedGroupIdsOrUnknown } from '../groups/shared';
import { focusTab } from '../mru';
import { splitViewIdOf } from '../performance/memory-policy';
import { fold } from '../tags/names';
import { isHttpUrl, normalisedKey } from '../url-key';
import { privateMarkOf, type SiteLookup } from './registry';
import { matcherFor, matchingRules } from './resolve';
import type { SiteRule } from './types';

/** A burst or a drag has happened by now. */
export const ROUTE_SETTLE_MS = 750;
/** A blank tab first gets an address within this long, or it is no longer "new". */
export const ROUTE_NEW_MS = 30_000;
/** This many tabs with no opener inside `BURST_MS` is a restore or "open all", not a link. */
export const ROUTE_BURST = 3;
export const BURST_MS = 2_000;
export const ROUTE_STARTUP_MS = 30_000;
export const ROUTE_STATE_KEY = 'tagged.route.seen';
export const ROUTE_STARTED_KEY = 'tagged.route.started';
const MAX_CLOSED = 200;

export interface RoutingDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  sites: SiteLookup & { rules(): readonly SiteRule[] };
  markers: Pick<OpenMarkers, 'peek'>;
  /** Whether Tagged itself just moved this tab; any other move is the person's. */
  isOwnMove?: (tabId: number) => boolean;
  /** "Open beside" (§7.15) comes first: a tab it placed is not routed as well. */
  besideTook?: (tabId: number) => Promise<boolean> | undefined;
  detectBrowserStart?: boolean;
  settleMs?: number;
}

interface Birth {
  at: number;
  windowId: number;
  groupId: number;
  openerTabId?: number;
  /** It has an address and is waiting out the settle time. */
  decided?: boolean;
}

/** Page keys are kept as hashes: enough to know a URL was closed, nothing to read back. */
const hash = (url: string) => {
  let h = 0x811c9dc5;
  for (const c of normalisedKey(url)) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  return h.toString(36);
};

interface Seen {
  open: Record<string, string>;
  closed: string[];
  /** The private rules when these were taken (`privateMarkOf`). */
  mark?: string;
}

/**
 * A hash cannot be asked whether its page is private now, and the hash of a guessable address
 * confirms a visit: whatever was taken under other private rules goes.
 */
export async function purgePrivateRouting(deps: Pick<RoutingDeps, 'api' | 'db'>) {
  const got = await deps.api.storage.session.get(ROUTE_STATE_KEY);
  const seen = got[ROUTE_STATE_KEY] as Seen | undefined;
  if (seen && seen.mark !== privateMarkOf(deps.db)) {
    await deps.api.storage.session.remove(ROUTE_STATE_KEY);
  }
}

/** A new tab page: the tab is still on its way. */
const isBlank = (url: string | undefined) =>
  !url || url === 'about:blank' || /^(chrome|edge):\/\/(newtab|new-tab-page)/.test(url);

export function openInFor(url: string, rules: readonly SiteRule[]) {
  const matched = matchingRules(url, rules);
  const rule = matched.find((r) => r.openIn !== undefined);
  if (!rule?.openIn || rule.openIn === 'anywhere') return undefined;
  return { rule, openIn: rule.openIn };
}

async function normalWindows(api: ChromeApi) {
  return (await api.windows.getAll()).filter(
    (w) => w.incognito !== true && (w.type ?? 'normal') === 'normal'
  );
}

async function toGroup(api: ChromeApi, tab: Tab, name: string): Promise<boolean> {
  const windows = new Set((await normalWindows(api)).map((w) => w.id));
  const named = (await api.tabGroups.query({})).filter(
    (g) => fold((g.title ?? '').trim()) === fold(name) && windows.has(g.windowId)
  );
  const own = named.filter((g) => g.shared !== true);
  // Only a shared group has the name: nothing goes into it, and no twin is made beside it.
  if (own.length === 0 && named.length > 0) return false;
  const group = own.find((g) => g.windowId === tab.windowId) ?? own[0];
  if (group) {
    if (group.id === tab.groupId) return false;
    await api.tabs.group({ tabIds: tab.id, groupId: group.id });
    return true;
  }
  const id = await api.tabs.group({
    tabIds: tab.id,
    createProperties: { windowId: tab.windowId },
  });
  await api.tabGroups.update(id, { title: name });
  return true;
}

/** The site's own window: one holding only pages of this rule, else a new one. */
async function toWindow(api: ChromeApi, tab: Tab, rule: SiteRule): Promise<boolean> {
  const matcher = matcherFor(rule);
  if (!matcher) return false;
  const windows = new Set((await normalWindows(api)).map((w) => w.id));
  const all = await api.tabs.query({});
  const ofSite = (t: Tab) => matcher.test(t.pendingUrl || t.url || '');
  const holdsOnlyIt = (windowId: number) => {
    const others = all.filter((t) => t.windowId === windowId && t.id !== tab.id);
    return others.length > 0 && others.every(ofSite);
  };
  // Alone, or already among its own: it is where it belongs.
  if (!all.some((t) => t.windowId === tab.windowId && t.id !== tab.id && !ofSite(t))) return false;
  const target = [...windows].find((id) => id !== tab.windowId && holdsOnlyIt(id));
  if (target === undefined) await api.windows.create({ tabId: tab.id, focused: tab.active });
  else await api.tabs.move(tab.id, { windowId: target, index: -1 });
  return true;
}

export function registerRouting(deps: RoutingDeps) {
  const { api, now } = deps;
  const fresh = new Map<number, Birth>();
  /** Recent web tabs nothing opened: each ages out by time or when it closes. */
  let bare: Array<{ id: number; at: number }> = [];
  const burst = new Set<number>();
  const pending = new Set<Promise<unknown>>();
  let startedAt: number | undefined;
  let chain: Promise<unknown> = Promise.resolve();
  const enqueue = (work: () => Promise<unknown>) => {
    chain = chain.then(work).catch((e) => console.error('[tagged] routing failed', e));
    return chain;
  };
  const noteBrowserStart = () => {
    startedAt = now();
  };

  const readSeen = async (): Promise<Seen> => {
    const raw = (await api.storage.session.get(ROUTE_STATE_KEY))[ROUTE_STATE_KEY] as
      | Partial<Seen>
      | undefined;
    const mark = privateMarkOf(deps.db);
    if (raw?.mark !== mark) return { open: {}, closed: [], mark };
    return { open: raw.open ?? {}, closed: raw.closed ?? [], mark };
  };
  const writeSeen = (seen: Seen) => api.storage.session.set({ [ROUTE_STATE_KEY]: seen });
  const record = async (tabs: readonly Tab[]) => {
    await deps.sites.ready();
    const web = tabs.flatMap((tab) => {
      const url = tab.url || tab.pendingUrl;
      return tab.incognito !== true && isHttpUrl(url) ? [{ id: tab.id, url }] : [];
    });
    if (web.length === 0) return;
    const seen = await readSeen();
    // Asked only now: a site can turn private during the read, and nothing may then be written
    // under the new rules' mark, where the purge would keep it.
    const changed = web.flatMap(({ id, url }) => {
      if (deps.sites.isPrivateUrl(url)) return [];
      const h = hash(url);
      return seen.open[id] === h ? [] : [{ id, h }];
    });
    if (changed.length === 0) return;
    for (const { id, h } of changed) seen.open[id] = h;
    await writeSeen(seen);
  };
  const remember = (tab: Tab) => {
    enqueue(() => record([tab]));
  };

  enqueue(async () => {
    if (deps.detectBrowserStart) {
      const got = await api.storage.session.get(ROUTE_STARTED_KEY);
      if (got[ROUTE_STARTED_KEY] === undefined) {
        noteBrowserStart();
        await api.storage.session.set({ [ROUTE_STARTED_KEY]: now() });
      }
    }
    // What is open now, so a tab closed after a worker restart can still be recognised: one read
    // and one write for all of them, and neither while no rule routes anything.
    await deps.sites.ready();
    if (!deps.sites.rules().some((r) => r.openIn && r.openIn !== 'anywhere')) return;
    await record(await api.tabs.query({}));
  });

  async function route(tabId: number, born: Birth): Promise<void> {
    await deps.sites.ready();
    // Pinned, moved to another window or closed while it settled.
    if (fresh.get(tabId) !== born) return;
    fresh.delete(tabId);
    if (startedAt !== undefined && now() - startedAt < ROUTE_STARTUP_MS) return;
    if (burst.has(tabId)) return;
    if (await deps.besideTook?.(tabId)) return;
    const tab = await api.tabs.get(tabId).catch(() => undefined);
    if (!tab || tab.incognito === true || tab.pinned || tab.discarded) return;
    // Moving a pane out would break the split the person made.
    if (splitViewIdOf(tab) !== undefined) return;
    const url = tab.url || tab.pendingUrl;
    if (!isHttpUrl(url) || deps.sites.isPrivateUrl(url)) return;
    // Dragged to another window or group since it opened.
    if (tab.windowId !== born.windowId) return;
    const groupId = tab.groupId ?? TAB_GROUP_ID_NONE;
    const opener =
      born.openerTabId === undefined
        ? undefined
        : await api.tabs.get(born.openerTabId).catch(() => undefined);
    // Nothing opened it and it was born in a group: the person opened it there by hand.
    if (born.openerTabId === undefined && born.groupId !== TAB_GROUP_ID_NONE) return;
    // Chrome itself puts a link into its opener's group.
    if (groupId !== born.groupId && groupId !== opener?.groupId) return;
    const found = openInFor(url, deps.sites.rules());
    if (!found) return;
    if (!(await normalWindows(api)).some((w) => w.id === tab.windowId)) return;
    const shared = await sharedGroupIdsOrUnknown(api, tab.windowId);
    if (shared === undefined || shared.has(groupId)) return;
    const key = normalisedKey(url);
    // "Duplicate tab": the copy stays beside the one it was copied from.
    if (opener?.url && normalisedKey(opener.url) === key) return;
    // The duplicate rule is about to jump to the open one.
    if (
      deps.sites.resolve(url).fields.duplicateAction === 'jump' &&
      (await api.tabs.query({})).some((t) => t.id !== tab.id && normalisedKey(t.url ?? '') === key)
    ) {
      return;
    }
    // Reopen closed tab, or a restored window: the same page was closed and nothing opened this.
    if (born.openerTabId === undefined && (await readSeen()).closed.includes(hash(url))) return;
    const moved = found.openIn.startsWith('group:')
      ? await toGroup(api, tab, found.openIn.slice('group:'.length))
      : await toWindow(api, tab, found.rule);
    if (moved && tab.active) await focusTab(api, tab.id).catch(() => undefined);
  }

  /** The tab has an address: it is decided now or never. */
  function decide(tabId: number, born: Birth): void {
    born.decided = true;
    const work = new Promise<void>((done) =>
      setTimeout(done, deps.settleMs ?? ROUTE_SETTLE_MS)
    ).then(() => enqueue(() => route(tabId, born)));
    pending.add(work);
    void work.finally(() => pending.delete(work));
  }

  const offs = [
    api.tabs.onCreated((tab) => {
      remember(tab);
      if (tab.incognito === true || tab.pinned || tab.discarded || tab.status === 'unloaded')
        return;
      const url = tab.url || tab.pendingUrl;
      // Synchronously: the duplicate engine uses the mark up a moment later.
      if (deps.markers.peek(tab.id, url)) return;
      const at = now();
      // Web pages only: a new tab page or our own pages are not a restore.
      if (tab.openerTabId === undefined && isHttpUrl(url)) {
        bare = [...bare.filter((t) => at - t.at < BURST_MS), { id: tab.id, at }].slice(
          -ROUTE_BURST
        );
        if (bare.length >= ROUTE_BURST) for (const t of bare) burst.add(t.id);
      }
      const born: Birth = {
        at,
        windowId: tab.windowId,
        groupId: tab.groupId ?? TAB_GROUP_ID_NONE,
        ...(tab.openerTabId === undefined ? {} : { openerTabId: tab.openerTabId }),
      };
      fresh.set(tab.id, born);
      if (!isBlank(url)) decide(tab.id, born);
    }),
    api.tabs.onUpdated((id, change, tab) => {
      if (change.url !== undefined) remember(tab);
      const born = fresh.get(id);
      if (!born) return;
      if (change.pinned === true || tab.windowId !== born.windowId) {
        fresh.delete(id);
        return;
      }
      const url = change.url ?? tab.url ?? tab.pendingUrl;
      if (born.decided || isBlank(url)) return;
      if (now() - born.at > ROUTE_NEW_MS || deps.markers.peek(id, url)) fresh.delete(id);
      else decide(id, born);
    }),
    api.tabs.onMoved((id) => {
      if (!deps.isOwnMove?.(id)) fresh.delete(id);
    }),
    api.tabs.onRemoved((id) => {
      fresh.delete(id);
      burst.delete(id);
      bare = bare.filter((t) => t.id !== id);
      enqueue(async () => {
        await deps.sites.ready();
        const seen = await readSeen();
        const h = seen.open[id];
        if (h === undefined) return;
        delete seen.open[id];
        seen.closed = [...seen.closed.filter((x) => x !== h), h].slice(-MAX_CLOSED);
        await writeSeen(seen);
      });
    }),
  ];

  return {
    noteBrowserStart,
    async idle(): Promise<void> {
      await chain;
      while (pending.size > 0) await Promise.all(pending);
      await chain;
    },
    stop: () => {
      for (const off of offs) off();
    },
  };
}
