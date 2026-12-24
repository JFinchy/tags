/**
 * Compare environments (§3.8, §7.13, §7.15): same path, two environments, side by side.
 *
 * Feature-detect `tabs.createSplit` (Chrome 155+) with a `typeof` probe — never a version check
 * (§7.16 rule 10). When the browser has it, the two tabs are opened adjacent in one window and
 * split; when it refuses (pinned/group/adjacency mismatch, or the API is absent) the fallback
 * tiles two windows in half the current window's bounds via `windows.update`. Multi-monitor:
 * only the current window's bounds are used (no `system.display`, which is M4b) — halves of the
 * window you are on, which is acceptable for M3 and documented in the bean.
 */

import type { BrowserWindow, ChromeApi, Tab } from '../../platform/chrome-api';
import { inSharedGroup, sharedGroupIdsOrUnknown } from '../groups/shared';
import { splitIdOf } from '../layouts/panes';
import { swapOrigin } from './environments';

export interface CompareResult {
  /** `window`: opened in a new window, but Chrome refused the tile bounds (off screen). */
  mode: 'split' | 'tiled' | 'window';
  /** The source tab first, then the tab opened for the target environment. */
  tabIds: number[];
  /** One id in split mode; source and new window when tiled. */
  windowIds: number[];
}

/** Puts a half-tiled window back. Chrome may refuse the old bounds too: then nothing to do. */
async function restoreWindow(api: ChromeApi, was: BrowserWindow): Promise<void> {
  const { left = 0, top = 0, width = 1280, height = 720 } = was;
  try {
    await api.windows.update(was.id, { state: 'normal', left, top, width, height });
    if (was.state === 'maximized') await api.windows.update(was.id, { state: 'maximized' });
  } catch {
    // Best effort.
  }
}

/**
 * Opens `tab`'s path, query and hash on `targetOrigin` beside the current page.
 * Throws `DevInputError` when the source URL or the target origin is unusable.
 */
export async function compareEnvironments(
  api: ChromeApi,
  opts: { tab: Tab; targetOrigin: string }
): Promise<CompareResult> {
  const { tab } = opts;
  return openBeside(api, tab, swapOrigin(tab.url || tab.pendingUrl || '', opts.targetOrigin));
}

/** Opens `targetUrl` beside `tab`: split view where the browser has it, else two windows. */
export async function openBeside(
  api: ChromeApi,
  tab: Tab,
  targetUrl: string
): Promise<CompareResult> {
  // A new tab next to one in a shared group could land in it, and be shared: use a window.
  const shared = await sharedGroupIdsOrUnknown(api, tab.windowId);
  // A split has no third pane, and a tab put next to one of its panes could break the pair.
  const splittable =
    shared !== undefined && !inSharedGroup(tab, shared) && splitIdOf(tab) === undefined;
  if (splittable && typeof api.tabs.createSplit === 'function') {
    let secondId: number | undefined;
    try {
      const second = await api.tabs.create({
        url: targetUrl,
        windowId: tab.windowId,
        active: true,
      });
      secondId = second.id;
      // Chrome requires the pair to be adjacent (and unsplit, same pinned state and group).
      await api.tabs.move(second.id, { index: tab.index + 1 });
      await api.tabs.createSplit([tab.id, second.id]);
      return { mode: 'split', tabIds: [tab.id, second.id], windowIds: [tab.windowId] };
    } catch {
      // createSplit refused: drop the tab we just made and tile instead, so the command still
      // does what it says (two environments, side by side).
      if (secondId !== undefined) {
        await api.tabs.remove(secondId).catch(() => undefined);
      }
    }
  }

  // Read the source first: it is what a failed tile is restored to, and if it cannot be read
  // nothing is opened.
  const source = await api.windows.get(tab.windowId);
  const width = source.width ?? 1280;
  const height = source.height ?? 720;
  const left = source.left ?? 0;
  const top = source.top ?? 0;
  const half = Math.floor(width / 2);
  const created = await api.windows.create({ url: targetUrl, focused: true });
  let mode: CompareResult['mode'] = 'tiled';
  try {
    await api.windows.update(tab.windowId, {
      state: 'normal',
      left,
      top,
      width: half,
      height,
    });
    await api.windows.update(created.id, {
      state: 'normal',
      left: left + half,
      top,
      width: width - half,
      height,
    });
  } catch {
    // Chrome rejects bounds less than half on screen (a window hanging off an edge). The second
    // window is already open, so say what happened instead of failing the command, and put the
    // source window back.
    mode = 'window';
    await restoreWindow(api, source);
  }
  const opened = await api.tabs.query({ windowId: created.id });
  return {
    mode,
    tabIds: [tab.id, ...opened.map((t) => t.id)],
    windowIds: [tab.windowId, created.id],
  };
}
