/** The layout commands, shared by the palette and the keyboard commands. */

import type { Tab } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import { mergeWindows } from './merge';
import { LAYOUT_LOCK, type SplitDeps, swapPanes } from './split';
import { type Layout, tileWindows } from './tile';
import { saveLayoutUndo, undoLayout } from './undo';

export const LAYOUT_COMMAND_IDS = [
  'swap-panes',
  'tile-halves',
  'tile-main-side',
  'tile-quarters',
  'tile-left',
  'tile-right',
  'merge-windows',
  'undo-layout',
] as const;
export type LayoutCommandId = (typeof LAYOUT_COMMAND_IDS)[number];

export const isLayoutCommand = (id: string): id is LayoutCommandId =>
  (LAYOUT_COMMAND_IDS as readonly string[]).includes(id);

/** The `chrome.commands` names (no default keys) and what each runs. */
export const LAYOUT_SHORTCUTS: Readonly<Record<string, LayoutCommandId>> = {
  'swap-panes': 'swap-panes',
  'tile-halves': 'tile-halves',
  'tile-left': 'tile-left',
  'tile-right': 'tile-right',
};

export interface LayoutDeps extends SplitDeps {
  locks: LockManager;
  /** Recently used tab ids, newest first, to pick which windows to tile with. */
  mru?: { order(): Promise<number[]> };
}

async function recentWindows(deps: LayoutDeps): Promise<number[]> {
  const order = (await deps.mru?.order()) ?? [];
  const byId = new Map((await deps.api.tabs.query({})).map((t) => [t.id, t.windowId]));
  return [...new Set(order.flatMap((id) => byId.get(id) ?? []))];
}

/** Runs a layout command for the window of `tab` and says what happened. */
export async function runLayoutCommand(
  id: LayoutCommandId,
  deps: LayoutDeps,
  tab: Pick<Tab, 'id' | 'windowId'>
): Promise<string> {
  if (id === 'swap-panes') return (await swapPanes(deps, tab.id)).summary;
  return deps.locks.request(LAYOUT_LOCK, async () => {
    if (id === 'undo-layout') return undoLayout(deps.api);
    if (id === 'merge-windows') {
      const r = await mergeWindows(deps.api, tab.windowId);
      if (r.undo) await saveLayoutUndo(deps.api, { merge: r.undo });
      return r.summary;
    }
    const layout = id.slice('tile-'.length) as Layout;
    const r = await tileWindows(deps.api, tab.windowId, layout, await recentWindows(deps));
    if (r.undo) await saveLayoutUndo(deps.api, { places: r.undo });
    return r.summary;
  });
}
