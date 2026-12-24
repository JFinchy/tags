/**
 * Split view actions (§7.15): open beside, replace the other pane, swap sides.
 *
 * The rules every action keeps: no tab is closed; pinned, shared-group and private-window tabs are
 * refused with the reason; and when a step fails, the steps before it are undone, so a split is
 * never left half made. Chrome has no "replace" or "swap" call, so those are unsplit, move, split,
 * and the undo of each puts the old pair back together.
 */

import { type ChromeApi, TAB_GROUP_ID_NONE, type Tab } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import { openBeside as openInTwoWindows } from '../dev/compare';
import { inSharedGroup, sharedGroupIdsOrUnknown } from '../groups/shared';
import { canSplit, partnerOf, splitIdOf } from './panes';
import { halves, tileTwo } from './tile';

export const LAYOUT_LOCK = 'tagged-layout';

export interface SplitDeps {
  api: ChromeApi;
  locks: LockManager;
}

/** What goes beside the current tab: a tab that is open, or a page to open. */
export type BesideTarget = { tabId: number } | { url: string; title?: string };

export interface LayoutResult {
  status: 'done' | 'windows' | 'refused' | 'failed';
  summary: string;
  /** The tab that was put beside the current one. */
  tabId?: number;
}

const refused = (summary: string): LayoutResult => ({ status: 'refused', summary });
const failed = (summary: string): LayoutResult => ({ status: 'failed', summary });
const groupOf = (tab: Tab) => tab.groupId ?? TAB_GROUP_ID_NONE;

/** A page's name in a message, short enough to leave the rest of it readable. */
const named = (title: string | undefined, url: string | undefined) => {
  const name = title || url || 'Untitled tab';
  return name.length > 60 ? `${name.slice(0, 59)}…` : name;
};

/** Why `tab` must not be put in, or taken out of, a split; undefined when it may be. */
export async function splitRefusal(api: ChromeApi, tab: Tab): Promise<string | undefined> {
  if (tab.incognito === true) return 'Private-window tabs are left as they are.';
  if (tab.pinned) return 'Pinned tabs are left as they are. Unpin the tab first.';
  const shared = await sharedGroupIdsOrUnknown(api, tab.windowId);
  if (shared === undefined) return 'Could not check the tab groups, so nothing was moved.';
  if (inSharedGroup(tab, shared)) return 'Tabs in a shared tab group are left as they are.';
  return undefined;
}

/** Puts `mover` right next to `anchor`, on `side`, in the anchor's window and group. */
export async function placeBeside(
  api: ChromeApi,
  anchorId: number,
  moverId: number,
  side: 'left' | 'right'
): Promise<void> {
  const place = async () => {
    const anchor = await api.tabs.get(anchorId);
    const mover = await api.tabs.get(moverId);
    // `tabs.move`'s index is the final one: a mover coming from the left shifts the anchor down.
    const before = mover.windowId === anchor.windowId && mover.index < anchor.index;
    const index =
      side === 'right' ? anchor.index + (before ? 0 : 1) : anchor.index - (before ? 1 : 0);
    await api.tabs.move(moverId, { windowId: anchor.windowId, index });
  };
  await place();
  const anchor = await api.tabs.get(anchorId);
  const moved = await api.tabs.get(moverId);
  if (groupOf(moved) !== groupOf(anchor)) {
    if (groupOf(anchor) === TAB_GROUP_ID_NONE) await api.tabs.ungroup(moverId);
    else await api.tabs.group({ tabIds: moverId, groupId: groupOf(anchor) });
    await place();
  }
}

/** Where a tab is now, and how to put it back. */
export async function remember(api: ChromeApi, tabId: number): Promise<() => Promise<void>> {
  const was = await api.tabs.get(tabId);
  return async () => {
    const now = await api.tabs.get(tabId);
    const alive = await api.windows.get(was.windowId).then(
      () => true,
      () => false
    );
    // It was the only tab of its window, which closed when it left: give it a window again.
    if (!alive) await api.windows.create({ tabId, focused: false });
    else if (now.windowId !== was.windowId || now.index !== was.index) {
      await api.tabs.move(tabId, { windowId: was.windowId, index: was.index });
    }
    const back = await api.tabs.get(tabId);
    if (groupOf(back) !== groupOf(was)) {
      if (groupOf(was) === TAB_GROUP_ID_NONE) await api.tabs.ungroup(tabId);
      else await api.tabs.group({ tabIds: tabId, groupId: groupOf(was) });
    }
    if (was.active) await api.tabs.update(tabId, { active: true });
  };
}

/** `createSplit` wants the pair in strip order. */
async function split(api: ChromeApi, a: number, b: number): Promise<void> {
  const [x, y] = await Promise.all([api.tabs.get(a), api.tabs.get(b)]);
  await api.tabs.createSplit?.(x.index < y.index ? [a, b] : [b, a]);
}

async function show(api: ChromeApi, tabId: number): Promise<void> {
  // Best effort: the split exists whether or not the focus moved.
  try {
    const tab = await api.tabs.update(tabId, { active: true });
    await api.windows.update(tab.windowId, { focused: true });
  } catch {}
}

/** Whether an open tab can be taken as the other pane of a split with `current`. */
async function targetRefusal(
  api: ChromeApi,
  current: Tab,
  target: Tab
): Promise<string | undefined> {
  if (target.id === current.id) return 'That is the tab you are on.';
  const why = await splitRefusal(api, target);
  if (why) return why;
  if (splitIdOf(target) !== undefined) return 'That tab is already in a split view.';
  const group = groupOf(target);
  if (
    group !== TAB_GROUP_ID_NONE &&
    (target.windowId !== current.windowId || group !== groupOf(current))
  ) {
    return 'That tab is in another tab group, so it was not moved out of it.';
  }
  return undefined;
}

/** Without split support: the two pages side by side in two windows (the M3 fallback). */
async function besideInWindows(
  api: ChromeApi,
  current: Tab,
  target: BesideTarget,
  open: Tab | undefined
): Promise<LayoutResult> {
  if (!open) {
    const r = await openInTwoWindows(api, current, (target as { url: string }).url);
    return {
      status: 'windows',
      tabId: r.tabIds[1],
      summary:
        r.mode === 'window'
          ? 'Opened in a new window; Chrome would not place it beside this one.'
          : 'Opened in two windows side by side (this browser has no split view for extensions).',
    };
  }
  // A new window would take it out of its group.
  if (groupOf(open) !== TAB_GROUP_ID_NONE) {
    return refused('That tab is in a tab group, so it was not moved out of it.');
  }
  const source = await api.windows.get(current.windowId);
  const alone = (await api.tabs.query({ windowId: open.windowId })).length === 1;
  const stays = alone && open.windowId !== current.windowId;
  const back = stays ? undefined : await remember(api, open.id);
  const other = stays
    ? open.windowId
    : (await api.windows.create({ tabId: open.id, focused: true })).id;
  if (!(await tileTwo(api, source, other, halves))) {
    if (back && !(await undone(back))) {
      return failed('Chrome would not place the two side by side. Nothing was closed.');
    }
    return failed('Chrome would not place the two side by side, so nothing was moved.');
  }
  return {
    status: 'windows',
    tabId: open.id,
    summary: 'Side by side in two windows (this browser has no split view for extensions).',
  };
}

export function openBeside(
  deps: SplitDeps,
  currentId: number,
  target: BesideTarget,
  /** Split without touching which tab or window has the focus (nobody asked for it just now). */
  { quiet = false }: { quiet?: boolean } = {}
): Promise<LayoutResult> {
  const { api } = deps;
  return deps.locks.request(LAYOUT_LOCK, async (): Promise<LayoutResult> => {
    const current = await api.tabs.get(currentId);
    const why = await splitRefusal(api, current);
    if (why) return refused(why);
    let open: Tab | undefined;
    if ('tabId' in target) {
      open = await api.tabs.get(target.tabId);
      const no = await targetRefusal(api, current, open);
      if (no) return refused(no);
    }
    if (!canSplit(api)) return besideInWindows(api, current, target, open);
    if (splitIdOf(current) !== undefined) {
      return refused('This tab is already in a split view. Use "Replace the other pane".');
    }
    if (!open) {
      try {
        // One call: it either opens the page as the other pane or does nothing.
        const tab = await api.tabs.create({
          url: (target as { url: string }).url,
          windowId: current.windowId,
          index: current.index + 1,
          active: true,
          splitWithTabId: current.id,
        });
        return { status: 'done', tabId: tab.id, summary: 'Opened beside this tab.' };
      } catch {
        return failed('Chrome would not open that page beside this tab.');
      }
    }
    const back = await remember(api, open.id);
    try {
      await placeBeside(api, current.id, open.id, 'right');
      await split(api, current.id, open.id);
    } catch {
      return failed(
        (await undone(back))
          ? 'Chrome would not split those tabs, so the tab was put back.'
          : 'Chrome would not split those tabs, and the tab could not be moved back. Nothing was closed.'
      );
    }
    if (!quiet) await show(api, open.id);
    return { status: 'done', tabId: open.id, summary: 'Opened beside this tab.' };
  });
}

const undone = (step: () => Promise<void>) =>
  step().then(
    () => true,
    () => false
  );

/** The pair `tab` is in, both checked, or the reason there is nothing to act on. */
async function pairOf(api: ChromeApi, tabId: number) {
  if (!canSplit(api)) return refused('This browser does not let extensions change split views.');
  const current = await api.tabs.get(tabId);
  const partner = partnerOf(await api.tabs.query({ windowId: current.windowId }), current);
  if (!partner) return refused('This tab is not in a split view.');
  const why = (await splitRefusal(api, current)) ?? (await splitRefusal(api, partner));
  if (why) return refused(why);
  return { current, partner, splitId: splitIdOf(current) as number };
}

/** Puts `partner` back beside `current` on its old side and splits the two again. */
async function rejoin(api: ChromeApi, current: Tab, partner: Tab): Promise<void> {
  await placeBeside(api, current.id, partner.id, partner.index < current.index ? 'left' : 'right');
  await split(api, current.id, partner.id);
}

export function replacePane(
  deps: SplitDeps,
  currentId: number,
  target: BesideTarget
): Promise<LayoutResult> {
  const { api } = deps;
  return deps.locks.request(LAYOUT_LOCK, async (): Promise<LayoutResult> => {
    const pair = await pairOf(api, currentId);
    if ('status' in pair) return pair;
    const { current, partner, splitId } = pair;
    const side = partner.index < current.index ? 'left' : 'right';
    let open: Tab | undefined;
    if ('tabId' in target) {
      if (target.tabId === partner.id) return refused('That page is already in the other pane.');
      open = await api.tabs.get(target.tabId);
      const no = await targetRefusal(api, current, open);
      if (no) return refused(no);
    }
    const back = open ? await remember(api, open.id) : undefined;
    try {
      await api.tabs.unsplit?.(splitId);
    } catch {
      return failed('Chrome would not change the split, so nothing was moved.');
    }
    try {
      let id: number;
      const put = open
        ? named(open.title, open.url)
        : named((target as { title?: string }).title, (target as { url: string }).url);
      if (open) {
        await placeBeside(api, current.id, open.id, side);
        await split(api, current.id, open.id);
        id = open.id;
      } else {
        const at = (await api.tabs.get(current.id)).index;
        const tab = await api.tabs.create({
          url: (target as { url: string }).url,
          windowId: current.windowId,
          index: side === 'right' ? at + 1 : at,
          active: true,
          splitWithTabId: current.id,
        });
        id = tab.id;
      }
      await show(api, id);
      return {
        status: 'done',
        tabId: id,
        summary: `Put "${put}" in the other pane. "${named(partner.title, partner.url)}" is still open as a tab.`,
      };
    } catch {
      const restored =
        (!back || (await undone(back))) && (await undone(() => rejoin(api, current, partner)));
      return failed(
        restored
          ? 'Chrome would not split those tabs, so the old pair was put back.'
          : 'Chrome would not split those tabs; both old pages are still open as ordinary tabs.'
      );
    }
  });
}

export function swapPanes(deps: SplitDeps, currentId: number): Promise<LayoutResult> {
  const { api } = deps;
  return deps.locks.request(LAYOUT_LOCK, async (): Promise<LayoutResult> => {
    const pair = await pairOf(api, currentId);
    if ('status' in pair) return pair;
    const { current, partner, splitId } = pair;
    const [left, right] = current.index < partner.index ? [current, partner] : [partner, current];
    try {
      await api.tabs.unsplit?.(splitId);
    } catch {
      return failed('Chrome would not change the split, so nothing was moved.');
    }
    try {
      await placeBeside(api, left.id, right.id, 'left');
      await split(api, right.id, left.id);
    } catch {
      return failed(
        (await undone(() => rejoin(api, left, right)))
          ? 'Chrome would not swap the panes, so they are as they were.'
          : 'Chrome would not swap the panes; both pages are still open as ordinary tabs.'
      );
    }
    await show(api, current.id);
    return { status: 'done', summary: 'Swapped the two panes.' };
  });
}
