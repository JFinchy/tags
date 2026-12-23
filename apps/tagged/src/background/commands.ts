import type { TaggedDb } from '../domain/db';
import { LAYOUT_SHORTCUTS, runLayoutCommand } from '../domain/layouts/commands';
import { withPartners } from '../domain/layouts/pairs';
import { focusTab, type MruTracker } from '../domain/mru';
import type { SiteLookup } from '../domain/sites/registry';
import { siteStashOptions } from '../domain/sites/stash-options';
import { type StashResult, stashTabs } from '../domain/stash';
import { type ChromeApi, PRIVATE_WINDOW_MESSAGE } from '../platform/chrome-api';
import type { LockManager } from '../platform/locks';
import {
  canInjectPopover,
  mintPopoverUrl,
  mountPopoverFrame,
  type PopoverMode,
  revokePopoverCapability,
} from './popover';

export interface BackgroundDeps {
  api: ChromeApi;
  db: TaggedDb;
  mru: MruTracker;
  now: () => number;
  locks: LockManager;
  /** `chrome-extension://<id>`: snapshots leave Tagged's own pages out. */
  extensionOrigin?: string;
  /** browser.runtime.getURL, injected so command tests never need a global Chrome object. */
  runtimeUrl: (path: string) => string;
  /** Site rules: private tabs are left open, default tags are applied to what is stashed. */
  sites: SiteLookup;
  /** Where results go until M1 adds a toast. */
  report?: (message: string) => void;
}

/** Detail clauses appended after `Stashed N` for both `stashTabs` and `stashGroup` summaries. */
export function stashSummaryDetails(r: StashResult): string[] {
  const parts: string[] = [];
  if (r.alreadySaved) parts.push(`${r.alreadySaved} already stashed`);
  if (r.skippedPinned) parts.push(`skipped ${r.skippedPinned} pinned`);
  if (r.skippedShared) {
    parts.push(`skipped ${r.skippedShared} in shared group${r.skippedShared > 1 ? 's' : ''}`);
  }
  if (r.leftPrivate)
    parts.push(`left ${r.leftPrivate} private tab${r.leftPrivate > 1 ? 's' : ''} open`);
  if (r.skippedUnsupported) parts.push(`${r.skippedUnsupported} not stashable`);
  if (r.failed) parts.push(`${r.failed} failed (left open)`);
  return parts;
}

/** "Stashed 11 · left 1 private tab open" style summary (the M1 toast text). */
export function summariseStash(r: StashResult): string {
  // A direct stash of a private tab (nothing else happened): say why nothing was stashed.
  if (r.stashed === 0 && r.leftPrivate > 0 && r.failed === 0) {
    const n = r.leftPrivate;
    return `Not stashed: ${n === 1 ? 'this site is' : `${n} of these sites are`} private, so Tagged left ${n === 1 ? 'the tab' : 'them'} open`;
  }
  return [`Stashed ${r.stashed}`, ...stashSummaryDetails(r)].join(' · ');
}

/** What a command did. Typed so the e2e harness (and later the palette) can tell outcomes apart. */
export type CommandResult =
  | { status: 'stashed'; summary: string; result: StashResult }
  | { status: 'jumped'; tabId: number; windowId: number }
  | { status: 'no-previous-tab' }
  | { status: 'layout'; summary: string }
  | { status: 'no-active-tab' }
  | { status: 'popover-opened'; tabId: number }
  | { status: 'popup-opened'; reason: 'no-active-tab' | 'unsupported-page' | 'injection-failed' }
  | { status: 'failed'; error: string }
  | { status: 'unknown-command'; command: string };

async function openPalette(deps: BackgroundDeps, mode: PopoverMode): Promise<CommandResult> {
  const [tab] = await deps.api.tabs.query({
    active: true,
    lastFocusedWindow: true,
    includePrivate: true,
  });
  const fallback = async (
    reason: 'no-active-tab' | 'unsupported-page' | 'injection-failed'
  ): Promise<CommandResult> => {
    try {
      await deps.api.action.openPopup();
      return { status: 'popup-opened', reason };
    } catch {
      return {
        status: 'failed',
        error: `Could not inject the palette (${reason}) or open the toolbar popup`,
      };
    }
  };
  if (!tab || tab.id === undefined) return fallback('no-active-tab');
  // The popover cannot work without a session grant naming the tab, and a private tab gets none.
  if (tab.incognito) {
    deps.report?.(PRIVATE_WINDOW_MESSAGE);
    return { status: 'failed', error: PRIVATE_WINDOW_MESSAGE };
  }
  if (!canInjectPopover(tab)) return fallback('unsupported-page');
  let minted = false;
  try {
    const src = await mintPopoverUrl(deps.api, tab.id, mode, deps.runtimeUrl, tab.url);
    minted = true;
    await deps.api.scripting.executeScript({
      target: { tabId: tab.id },
      func: mountPopoverFrame,
      args: [src],
    });
    return { status: 'popover-opened', tabId: tab.id };
  } catch {
    if (minted) await revokePopoverCapability(deps.api, tab.id).catch(() => undefined);
    return fallback('injection-failed');
  }
}

/**
 * Activates and focuses the previous MRU tab relative to `currentTabId`.
 * Falls back cleanly if the candidate tab disappears between MRU lookup and activation.
 */
export async function jumpToPreviousTab(
  api: ChromeApi,
  mru: Pick<MruTracker, 'previousTab'>,
  currentTabId: number
): Promise<{ status: 'jumped'; tabId: number; windowId: number } | { status: 'no-previous-tab' }> {
  const tried = new Set<number>();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const prev = await mru.previousTab(currentTabId);
    if (!prev || tried.has(prev.id)) return { status: 'no-previous-tab' };
    tried.add(prev.id);
    try {
      const tab = await focusTab(api, prev.id);
      return { status: 'jumped', tabId: tab.id, windowId: tab.windowId };
    } catch {
      // Tab or window vanished mid-call; retry with the next live MRU candidate.
    }
  }
  return { status: 'no-previous-tab' };
}

/** Handles a `chrome.commands` command. */
export async function handleCommand(command: string, deps: BackgroundDeps): Promise<CommandResult> {
  if (command === 'open-palette' || command === 'tag-tab') {
    return openPalette(deps, command === 'tag-tab' ? 'tag' : 'palette');
  }
  if (command === 'previous-tab') {
    const [current] = await deps.api.tabs.query({
      active: true,
      lastFocusedWindow: true,
      includePrivate: true,
    });
    if (!current) return { status: 'no-active-tab' };
    return jumpToPreviousTab(deps.api, deps.mru, current.id);
  }
  const layout = LAYOUT_SHORTCUTS[command];
  if (layout) {
    const [tab] = await deps.api.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab) return { status: 'no-active-tab' };
    const summary = await runLayoutCommand(layout, deps, tab);
    deps.report?.(summary);
    return { status: 'layout', summary };
  }
  if (command !== 'stash-tab') {
    return { status: 'unknown-command', command };
  }
  const [current] = await deps.api.tabs.query({
    active: true,
    lastFocusedWindow: true,
    includePrivate: true,
  });
  if (!current) return { status: 'no-active-tab' };
  if (current.incognito) {
    deps.report?.(PRIVATE_WINDOW_MESSAGE);
    return { status: 'failed', error: PRIVATE_WINDOW_MESSAGE };
  }
  await deps.sites.ready();
  const result = await stashTabs(deps.api, deps.db, await withPartners(deps.api, [current]), {
    now: deps.now,
    locks: deps.locks,
    ...siteStashOptions(deps.sites, deps.api),
  });
  const summary = summariseStash(result);
  deps.report?.(summary);
  return { status: 'stashed', summary, result };
}
