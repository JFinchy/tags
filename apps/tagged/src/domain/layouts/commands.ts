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

/** What a layout command did: `ok` is false when it was refused or failed. */
export interface LayoutOutcome {
  ok: boolean;
  summary: string;
}

const outcome = (r: { status: string; summary: string }): LayoutOutcome => ({
  ok: r.status !== 'refused' && r.status !== 'failed',
  summary: r.summary,
});

/** Runs a layout command for the window of `tab` and says what happened. */
export async function runLayout(
  id: LayoutCommandId,
  deps: LayoutDeps,
  tab: Pick<Tab, 'id' | 'windowId'>
): Promise<LayoutOutcome> {
  if (id === 'swap-panes') return outcome(await swapPanes(deps, tab.id));
  return deps.locks.request(LAYOUT_LOCK, async () => {
    // No shortcut undoes, so nothing reads `ok` here.
    if (id === 'undo-layout') return { ok: true, summary: await undoLayout(deps.api) };
    if (id === 'merge-windows') {
      const r = await mergeWindows(deps.api, tab.windowId);
      if (r.undo) await saveLayoutUndo(deps.api, { merge: r.undo });
      return outcome(r);
    }
    const layout = id.slice('tile-'.length) as Layout;
    const r = await tileWindows(deps.api, tab.windowId, layout, await recentWindows(deps));
    if (r.undo) await saveLayoutUndo(deps.api, { places: r.undo });
    return outcome(r);
  });
}

export async function runLayoutCommand(
  id: LayoutCommandId,
  deps: LayoutDeps,
  tab: Pick<Tab, 'id' | 'windowId'>
): Promise<string> {
  return (await runLayout(id, deps, tab)).summary;
}
