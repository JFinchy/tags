import { type ChromeApi, TAB_GROUP_ID_NONE, type Tab } from '../../platform/chrome-api';
import type { Snapshot, SnapshotGroup, SnapshotReason, SnapshotTab, SnapshotWindow } from '../db';
import { splitIdOf } from '../layouts/panes';
import { urlVerdict } from './restore';

/**
 * Capturing the open tabs (M2-3). Only normal, non-incognito windows are recorded: a private
 * window's URLs must never reach IndexedDB. Left out of every window: Tagged's own pages, tabs with
 * no URL yet, and any URL over 8 KB. Everything else is kept, `chrome://` pages included (restore
 * skips them, and the list still shows what was open). No favicon is stored: it can be a large
 * `data:` URL.
 */

export const MAX_SNAPSHOT_URL = 8192;
const MAX_TITLE = 500;

export interface CaptureOptions {
  /** `chrome-extension://<id>`: pages of Tagged itself are not part of a snapshot. */
  extensionOrigin?: string;
  /**
   * A tab on a private site (§7.16 rule 5) is left out: its URL never reaches IndexedDB. Required,
   * so no caller can capture without deciding.
   */
  isPrivate: (url: string) => boolean;
}

const isOwnPage = (url: string, origin: string | undefined) =>
  origin !== undefined && (url === origin || url.startsWith(`${origin}/`));

function tabUrl(tab: Tab): string {
  // A tab that is still loading has no committed URL yet; its target is what the user asked for.
  return tab.url ? tab.url : (tab.pendingUrl ?? '');
}

function captureWindow(
  win: { id: number; focused: boolean; state?: string },
  tabs: Tab[],
  groups: Map<number, SnapshotGroup>,
  options: CaptureOptions
): SnapshotWindow | undefined {
  const kept: SnapshotTab[] = [];
  const usedGroups = new Map<number, SnapshotGroup>();
  for (const tab of [...tabs].sort((a, b) => a.index - b.index)) {
    const url = tabUrl(tab);
    if (tab.incognito === true || url === '' || url.length > MAX_SNAPSHOT_URL) continue;
    if (isOwnPage(url, options.extensionOrigin)) continue;
    if (options.isPrivate(url)) continue;
    const entry: SnapshotTab = {
      url,
      title: (tab.title ?? '').slice(0, MAX_TITLE),
      pinned: tab.pinned,
      index: tab.index,
      active: tab.active,
    };
    const gid = tab.groupId;
    const group = gid !== undefined && gid !== TAB_GROUP_ID_NONE ? groups.get(gid) : undefined;
    const split = splitIdOf(tab);
    if (split !== undefined) entry.split = split;
    if (group && !tab.pinned) {
      entry.groupId = group.id;
      usedGroups.set(group.id, group);
    }
    kept.push(entry);
  }
  // A pane whose partner was left out (private, too long) is an ordinary tab.
  for (const t of kept) {
    if (t.split !== undefined && kept.filter((k) => k.split === t.split).length < 2) {
      delete t.split;
    }
  }
  if (kept.length === 0) return undefined;
  return {
    windowId: win.id,
    focused: win.focused,
    state: win.state ?? 'normal',
    tabs: kept,
    groups: [...usedGroups.values()],
  };
}

/** The open state right now. `windows` is empty when nothing is worth recording. */
export async function captureWindows(
  api: ChromeApi,
  options: CaptureOptions
): Promise<SnapshotWindow[]> {
  const all = await api.windows.getAll();
  const out: SnapshotWindow[] = [];
  for (const win of all) {
    if (win.type !== undefined && win.type !== 'normal') continue;
    if (win.incognito === true) continue;
    const [tabs, groups] = await Promise.all([
      api.tabs.query({ windowId: win.id }),
      api.tabGroups.query({ windowId: win.id }),
    ]);
    const byId = new Map<number, SnapshotGroup>(
      groups.map((g) => [
        g.id,
        { id: g.id, title: g.title ?? '', color: g.color, collapsed: g.collapsed },
      ])
    );
    const captured = captureWindow(win, tabs, byId, options);
    if (captured) out.push(captured);
  }
  return out;
}

/** cyrb53: a fast 53-bit string hash. Not cryptographic; it only has to tell two states apart. */
export function cyrb53(str: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/**
 * A stable hash of what is open: each window's ordered URLs with pinned state and group
 * membership (and a group's title and colour), windows in an order that does not depend on the
 * browser's window ids. Active tab, focus, collapsed state, titles and ids do not count: they
 * change without the set of open pages changing.
 */
export function hashWindows(windows: readonly SnapshotWindow[]): string {
  const signatures = windows.map((w) => {
    const order: number[] = [];
    const tabs = w.tabs.map((t) => {
      let slot = '-';
      if (t.groupId !== undefined) {
        let at = order.indexOf(t.groupId);
        if (at < 0) {
          order.push(t.groupId);
          at = order.length - 1;
        }
        slot = String(at);
      }
      // Only marked when there is one, so snapshots taken before splits keep their hash.
      return `${t.pinned ? 'P' : 'u'}${slot}\t${t.url}${t.split === undefined ? '' : '\t|'}`;
    });
    const groups = order.map((id) => {
      const g = w.groups.find((x) => x.id === id);
      return `${g?.title ?? ''}\u0000${g?.color ?? ''}`;
    });
    return `${tabs.join('\n')}\u0002${groups.join('\u0003')}`;
  });
  signatures.sort();
  const tabCount = windows.reduce((n, w) => n + w.tabs.length, 0);
  return cyrb53(`${tabCount}\u0001${signatures.join('\u0001')}`);
}

/** The UTF-8 size of a string, without allocating the encoded copy. */
export function utf8Length(str: string): number {
  let n = 0;
  for (let i = 0; i < str.length; i += 1) {
    const c = str.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      n += 4; // a surrogate pair is one 4-byte code point
      i += 1;
    } else n += 3;
  }
  return n;
}

/** What the rows cost in IndexedDB, estimated as the UTF-8 size of their JSON. */
export const estimateBytes = (windows: readonly SnapshotWindow[]): number =>
  utf8Length(JSON.stringify(windows));

/** Tabs a restore can open from these windows. */
export const countRestorable = (windows: readonly SnapshotWindow[]): number =>
  windows.reduce((n, w) => n + w.tabs.filter((t) => urlVerdict(t.url) === 'ok').length, 0);

export const countTabs = (windows: readonly SnapshotWindow[]): number =>
  windows.reduce((n, w) => n + w.tabs.length, 0);

let counter = 0;

/** Captures the open tabs as a snapshot value (not stored). `tabCount` is 0 when nothing qualifies. */
export async function captureSnapshot(
  api: ChromeApi,
  now: number,
  reason: SnapshotReason,
  options: CaptureOptions
): Promise<Snapshot> {
  const windows = await captureWindows(api, options);
  counter += 1;
  return {
    id: `${now}-${counter.toString(36)}-${globalThis.crypto.randomUUID().slice(0, 8)}`,
    takenAt: now,
    reason,
    windows,
    tabCount: countTabs(windows),
    hash: hashWindows(windows),
    bytes: estimateBytes(windows),
    // Assigned when the row is stored (`takeSnapshot`).
    seq: 0,
    restorable: countRestorable(windows),
  };
}
