import { TAB_GROUP_ID_NONE, type Tab } from '../../platform/chrome-api';
import { MAX_SNAPSHOT_URL } from '../snapshots/capture';
import { urlVerdict } from '../snapshots/restore';
import { siteOf } from '../tags';

/**
 * Bulk tab actions, planned as pure functions of the tabs (§3.8). A plan never touches the browser;
 * the executors in this folder re-read every tab right before acting on it.
 */

export const BULK_CONFIRM_ABOVE = 10;

/** `close-listed`: exactly the tabs of a preview, in any window. Always with `only`. */
export type CloseAction =
  | 'close-site'
  | 'close-site-all'
  | 'close-right'
  | 'close-others'
  | 'close-listed';

/** The URL a tab shows: the committed one, else the one it is loading. */
export const tabUrl = (t: Pick<Tab, 'url' | 'pendingUrl'>): string =>
  t.url ? t.url : (t.pendingUrl ?? '');

/**
 * Which site a page is on: the registrable domain (`github.io` subdomains are separate sites), or
 * the host for an IP or `localhost`; for a non-web page the scheme and host (`chrome://settings`).
 */
export function siteKey(url: string): string {
  const site = siteOf(url);
  if (site !== undefined) return site;
  try {
    const u = new URL(url);
    if (u.host) return `${u.protocol}//${u.host}`;
    return u.protocol === 'about:' ? `about:${u.pathname}` : u.protocol;
  } catch {
    return url;
  }
}

/**
 * Whether a closed tab with this URL can be brought back: a snapshot keeps it (non-empty, at most
 * 8 KB) and a restore or Undo may open it (http(s) or about:blank; not chrome://, file://, view-source:,
 * extension pages and the like). A tab that fails this is never closed by a bulk action: closing it
 * would lose it.
 */
export const isRecoverableUrl = (url: string): boolean =>
  url !== '' && url.length <= MAX_SNAPSHOT_URL && urlVerdict(url) === 'ok';

export interface SkipCounts {
  /** Matched, but it is the tab the palette is running in. */
  host: number;
  pinned: number;
  /** Playing sound. */
  audible: number;
  /** A close is already pending for it (a stash or a Shelf sweep is mid-way). */
  journal: number;
  /** A snapshot would not keep it or a restore could not reopen it (file://, chrome://, a huge URL ...). */
  unrecoverable: number;
  /** On a private site: a snapshot never records it, so closing it could not be undone (§7.16 rule 5). */
  private: number;
  /** In a group shared with other people (§7.11): never closed in bulk. */
  shared: number;
}

export const noSkips = (): SkipCounts => ({
  host: 0,
  pinned: 0,
  audible: 0,
  journal: 0,
  unrecoverable: 0,
  private: 0,
  shared: 0,
});

export interface ClosePlan {
  /** The tabs to close, in browser order. */
  candidates: Tab[];
  skipped: SkipCounts;
  /** The site the plan is about, for the site actions. */
  site?: string;
}

export interface PlanContext {
  /** The tab whose site or position the action is relative to. */
  host: Tab;
  /** Tabs that are never closed: where the palette runs. */
  protectedIds: ReadonlySet<number>;
  /** Tab ids with a pending close-journal row in this browser session. */
  journalTabIds: ReadonlySet<number>;
  /**
   * The ids of the normal windows (snapshots record only those). A matching tab in any other
   * window (popup, app) cannot be in a snapshot, so it is never closed. Absent: every window counts.
   */
  normalWindowIds?: ReadonlySet<number>;
  /** The ids of the shared tab groups. A tab in one is skipped and counted, never closed. */
  sharedGroupIds?: ReadonlySet<number>;
  /** Whether a URL is on a private site. Such a tab is skipped and counted, never closed. */
  isPrivate: (url: string) => boolean;
}

/** Whether `tab` is closed by `action` relative to `host`, before the never-close rules. */
function matches(action: CloseAction, tab: Tab, host: Tab, site: string): boolean {
  switch (action) {
    case 'close-site':
    case 'close-site-all':
      return siteKey(tabUrl(tab)) === site;
    case 'close-right':
      return tab.index > host.index;
    case 'close-others':
      return tab.id !== host.id;
    case 'close-listed':
      return true;
  }
}

export function planClose(action: CloseAction, tabs: readonly Tab[], ctx: PlanContext): ClosePlan {
  const { host } = ctx;
  const site = siteKey(tabUrl(host));
  const skipped = noSkips();
  const candidates: Tab[] = [];
  const ordered = [...tabs].sort((a, b) => a.windowId - b.windowId || a.index - b.index);
  for (const tab of ordered) {
    // Private windows are never touched: nothing of them may reach the snapshot or the undo record.
    if (tab.incognito === true) continue;
    const anyWindow = action === 'close-site-all' || action === 'close-listed';
    if (!anyWindow && tab.windowId !== host.windowId) continue;
    if (!matches(action, tab, host, site)) continue;
    if (ctx.normalWindowIds && !ctx.normalWindowIds.has(tab.windowId)) skipped.unrecoverable += 1;
    else if (ctx.protectedIds.has(tab.id)) skipped.host += 1;
    else if (tab.pinned) skipped.pinned += 1;
    else if (ctx.sharedGroupIds && inShared(tab, ctx.sharedGroupIds)) skipped.shared += 1;
    else if (ctx.isPrivate(tabUrl(tab))) skipped.private += 1;
    else if (tab.audible === true) skipped.audible += 1;
    else if (ctx.journalTabIds.has(tab.id)) skipped.journal += 1;
    else if (!isRecoverableUrl(tabUrl(tab))) skipped.unrecoverable += 1;
    else candidates.push(tab);
  }
  return { candidates, skipped, ...(action.startsWith('close-site') ? { site } : {}) };
}

const inShared = (t: Pick<Tab, 'groupId'>, shared: ReadonlySet<number>): boolean => {
  const g = groupOf(t);
  return g !== undefined && shared.has(g);
};

export const groupOf = (t: Pick<Tab, 'groupId'>): number | undefined =>
  t.groupId !== undefined && t.groupId !== TAB_GROUP_ID_NONE ? t.groupId : undefined;

/**
 * "3 pinned, 1 playing sound" style text for a toast, or '' when nothing was skipped. The tab the
 * palette runs in is not mentioned: of course it stays.
 */
/** "left 2 tabs open that can't be reopened", or '' when there are none. */
export function describeUnrecoverable(s: Pick<SkipCounts, 'unrecoverable'>): string {
  const n = s.unrecoverable;
  return n > 0 ? `left ${n} ${n === 1 ? 'tab' : 'tabs'} open that can't be reopened` : '';
}

export function describeSkips(s: SkipCounts): string {
  const parts: string[] = [];
  if (s.pinned) parts.push(`${s.pinned} pinned`);
  if (s.audible) parts.push(`${s.audible} playing sound`);
  if (s.journal) parts.push(`${s.journal} mid-close`);
  if (s.private) parts.push(`${s.private} private`);
  if (s.shared) parts.push(`${s.shared} in shared groups`);
  return parts.join(', ');
}
