import {
  findDuplicateTab,
  isHttpUrl,
  strategyForMatchMode,
  type UrlMatchStrategy,
  workObjectMatchKey,
} from '@tag-manager/url';
import type { ChromeApi, Tab, TabChangeInfo } from '../../platform/chrome-api';
import { type LockManager, STASH_LOCK } from '../../platform/locks';
import { getOrCreateSessionId } from '../../platform/session';
import type { TaggedDb } from '../db';
import { inSharedGroup, sharedGroupIdsOrUnknown } from '../groups/shared';
import { activeSplitPanes, splitIdOf } from '../layouts/panes';
import { focusTab } from '../mru';
import { readDuplicateSettings, workCollapseOptions } from '../settings';
import type { SiteLookup } from '../sites/registry';
import { ensureSafetySnapshot } from '../snapshots/store';
import { removeTab } from '../stash/remove';
import { isLikelyCall, readProtection } from '../suspend';
import { normalisedKey } from '../url-key';
import { clearDuplicateFlags, flagDuplicate } from './flags';
import { NO_TWINS_FRESH_MS, pausedByNoTwins, readNoTwinsState } from './no-twins';
import type { OpenMarkers } from './opened';

/**
 * Duplicate-tab handling (reset proposal §7.10, §7.9 Duplicates row). The decision logic is the
 * one No Twins runs (`findDuplicateTab` in `@tag-manager/url`); what differs is the default (flag
 * only) and what Tagged does about it.
 *
 * WHEN: on `tabs.onCreated` for a tab that already has an http(s) URL (Chrome's "Duplicate tab"),
 * and on `tabs.onUpdated` when `changeInfo.url` is set: the URL COMMIT. The commit is the first
 * moment the final URL is known (redirects are done), it comes well before `status: complete`
 * (the user may already be reading, or a slow page may take many seconds), and it is also what an
 * in-page navigation (pushState) produces. The listeners are registered at the top level and do
 * nothing but queue work; the work runs one tab at a time.
 *
 * SKIPPED: not http(s), pinned tabs, incognito, private sites (a private page is never touched or
 * even looked at beyond this check), tabs Tagged is opening itself (restore, Undo, reopen), and
 * everything while No Twins is installed and handling duplicates.
 *
 * ACTIONS (resolved per URL: global setting, overridden field by field by site rules):
 *  - `flag` (default): the two tabs are flagged (the palette shows "dup", `is:dup` finds them).
 *  - `jump`: activate the existing tab and focus its window, then close the NEW tab, but only if
 *    it is still on that URL, not pinned, not audible, and was created less than 5 s ago. A tab
 *    opened in the BACKGROUND is only flagged (closing it would steal nothing, but it is not "the
 *    page the user just asked for"; the user did not look at it yet). A tab that merely navigated
 *    (not new) is flagged too.
 *  - `close-old`: keep the new tab, close the OLD one unless it is pinned, audible, the active tab
 *    of its window, or has a pending close-journal row. A safety snapshot (the one a bulk close
 *    takes) comes first and must hold the old tab's URL, or nothing closes.
 *  - `allow`: nothing.
 */

export const NEW_TAB_WINDOW_MS = 5000;
/** After a browser start, `jump` and `close-old` only flag for this long (and until No Twins answered). */
export const STARTUP_GRACE_MS = 10_000;
/** The longest an unanswered No Twins ping keeps the startup grace going. */
const STARTUP_GRACE_MAX_MS = 60_000;
const STARTUP_SEEN_KEY = 'tagged.dup.sessionSeen';

/** A hash that is a client-side route (`#/users/3`, `#!/x`): two such URLs are different pages. */
export const isRoutedHash = (hash: string): boolean => /^#[/!]/.test(hash);

function hashOf(url: string | undefined): string {
  try {
    return url === undefined ? '' : new URL(url).hash;
  } catch {
    return '';
  }
}

/**
 * Whether two URLs the match mode would call the same page are really different hash-routed
 * pages (§7.16 rule 7). Only consulted for actions that close a tab.
 */
export function routedHashDiffers(a: string, b: string): boolean {
  const ha = hashOf(a);
  const hb = hashOf(b);
  return ha !== hb && (isRoutedHash(ha) || isRoutedHash(hb));
}
export const DUPLICATE_CLOSED_KEY = 'tagged.dup.closed';

export interface DuplicateClosedRecord {
  /** The page asked "Leave site?": the tab was still open when this was written. */
  asking?: boolean;
  id: string;
  url: string;
  title: string;
  windowId: number;
  index: number;
  closedAt: number;
  snapshotId: string;
}

export interface DuplicateEngineDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  sites: SiteLookup;
  markers: OpenMarkers;
  extensionOrigin?: string;
  report?: (message: string) => void;
  /**
   * Treat the first worker of a browser session (empty `storage.session`) as a browser start: for
   * 10 s, and until No Twins has answered, `jump` and `close-old` only flag, and tabs created in
   * that window are never closed as the older duplicate. Off by default (tests, the e2e build).
   */
  detectBrowserStart?: boolean;
}

export interface DuplicateEngine {
  handleCreated(tab: Tab): void;
  handleUpdated(tabId: number, change: TabChangeInfo, tab: Tab): void;
  handleRemoved(tabId: number): void;
  /** `runtime.onStartup` fired: the startup grace begins now. */
  noteBrowserStart(): void;
  /** Resolves when everything queued so far has been handled (tests). */
  idle(): Promise<void>;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function createDuplicateEngine(deps: DuplicateEngineDeps): DuplicateEngine {
  const { api, db, now } = deps;
  const born = new Map<number, number>();
  // Startup grace (§7.10): session restore opens tabs that look like duplicates, and No Twins may
  // not have answered yet. Tabs created inside the window are never closed as the older twin.
  let startedAt: number | undefined;
  const startupBorn = new Set<number>();
  const beginStartup = () => {
    startedAt = now();
  };
  const starting: Promise<void> = deps.detectBrowserStart
    ? api.storage.session
        .get(STARTUP_SEEN_KEY)
        .then(async (got) => {
          if (got[STARTUP_SEEN_KEY] === undefined) {
            beginStartup();
            await api.storage.session.set({ [STARTUP_SEEN_KEY]: now() });
          }
        })
        .catch(() => undefined)
    : Promise.resolve();

  async function inStartupGrace(): Promise<boolean> {
    await starting;
    if (startedAt === undefined) return false;
    const age = now() - startedAt;
    if (age < STARTUP_GRACE_MS) return true;
    if (age >= STARTUP_GRACE_MAX_MS) return false;
    return (await readNoTwinsState(api)) === undefined; // No Twins has not answered yet
  }
  let chain: Promise<unknown> = Promise.resolve();

  const enqueue = (fn: () => Promise<void>) => {
    chain = chain
      .then(fn, fn)
      .catch((e) => console.error('[tagged] duplicates failed', message(e)));
  };

  const isNew = (tabId: number) => {
    const at = born.get(tabId);
    return at !== undefined && now() - at < NEW_TAB_WINDOW_MS;
  };

  async function paused(): Promise<boolean> {
    const state = await readNoTwinsState(api);
    return (
      state !== undefined && now() - state.at < NO_TWINS_FRESH_MS * 6 && pausedByNoTwins(state)
    );
  }

  /** Whether the tab is one this engine may look at: web page, not pinned/incognito/private. */
  const eligible = (tab: Tab): tab is Tab & { url: string } =>
    isHttpUrl(tab.url) &&
    !tab.pinned &&
    tab.incognito !== true &&
    !deps.sites.isPrivateUrl(tab.url);

  /** A pane of the split on screen in its window (§7.15). */
  const onScreen = async (tab: Tab) => (await activeSplitPanes(api, tab.windowId)).includes(tab.id);

  async function closeNewForJump(tab: Tab & { url: string }, existing: Tab): Promise<void> {
    const shared = await sharedGroupIdsOrUnknown(api, tab.windowId);
    if (
      shared === undefined ||
      inSharedGroup(tab, shared) ||
      // An active pane of a split is on screen with its partner, and stays (§7.15).
      splitIdOf(tab) !== undefined ||
      !(tab.active && isNew(tab.id) && tab.audible !== true)
    ) {
      await flagDuplicate(api, tab.id, existing.id); // background or old tab: never closed
      return;
    }
    try {
      await focusTab(api, existing.id);
    } catch {
      return; // the existing tab vanished: nothing to jump to, nothing to close
    }
    // Re-read: the user (or the page) may have done anything while we were focusing.
    const again = await api.tabs.get(tab.id).catch(() => undefined);
    if (!again) return;
    const sameUrl = again.url !== undefined && normalisedKey(again.url) === normalisedKey(tab.url);
    if (!sameUrl || again.pinned || again.audible === true || !isNew(tab.id)) {
      await flagDuplicate(api, tab.id, existing.id);
      return;
    }
    if (splitIdOf(again) !== undefined) {
      await flagDuplicate(api, tab.id, existing.id);
      return;
    }
    // Not closed (its page asked before, or the note could not be written): flag it.
    const outcome = await removeTab(api, tab.id).catch(() => 'asking' as const);
    if (outcome !== 'closed') await flagDuplicate(api, tab.id, existing.id);
  }

  async function closeOldForNew(tab: Tab & { url: string }, old: Tab): Promise<void> {
    const sessionId = await getOrCreateSessionId(api);
    const journal = await db.pendingClose.get(`${sessionId}|${old.id}`);
    const shared = await sharedGroupIdsOrUnknown(api, old.windowId);
    if (
      old.pinned ||
      old.audible === true ||
      old.active ||
      (await onScreen(old)) ||
      journal ||
      startupBorn.has(old.id) ||
      shared === undefined ||
      inSharedGroup(old, shared)
    ) {
      await flagDuplicate(api, tab.id, old.id); // not ours to close: flag instead
      return;
    }
    await deps.locks.request(STASH_LOCK, async () => {
      const safety = await ensureSafetySnapshot(
        {
          api,
          db,
          locks: deps.locks,
          now,
          isPrivate: (u) => deps.sites.isPrivateUrl(u),
          ready: () => deps.sites.ready(),
          ...(deps.extensionOrigin === undefined ? {} : { extensionOrigin: deps.extensionOrigin }),
        },
        'before-bulk-close'
      );
      const snap = safety.ok ? await db.snapshots.get(safety.snapshotId) : undefined;
      const held = snap?.windows.some((w) => w.tabs.some((t) => t.url === old.url));
      if (!safety.ok || !snap || !held) {
        await flagDuplicate(api, tab.id, old.id); // no safety net, so no close
        return;
      }
      // Re-read the old tab right before closing: it may have been pinned, played sound, or used.
      const again = await api.tabs.get(old.id).catch(() => undefined);
      if (!again) return;
      const sameUrl =
        again.url !== undefined &&
        old.url !== undefined &&
        normalisedKey(again.url) === normalisedKey(old.url);
      const sharedAgain = await sharedGroupIdsOrUnknown(api, again.windowId);
      if (
        !sameUrl ||
        again.pinned ||
        again.audible === true ||
        again.active ||
        // A silent call looks idle: the older copy is flagged, not closed.
        isLikelyCall((await readProtection(api, now))(again)) ||
        (await onScreen(again)) ||
        sharedAgain === undefined ||
        inSharedGroup(again, sharedAgain)
      ) {
        await flagDuplicate(api, tab.id, old.id);
        return;
      }
      const closed = await removeTab(api, old.id).catch(() => 'failed' as const);
      if (closed !== 'closed') await flagDuplicate(api, tab.id, old.id);
      if (closed !== 'closed' && closed !== 'asking') return;
      const record: DuplicateClosedRecord = {
        id: `${now()}-${old.id}`,
        url: old.url ?? '',
        title: old.title ?? '',
        windowId: old.windowId,
        index: old.index,
        closedAt: now(),
        snapshotId: safety.snapshotId,
        // Written all the same: the person may pick Leave, and nothing here would hear of it.
        ...(closed === 'asking' ? { asking: true } : {}),
      };
      // The Undo toast in an open Tagged page listens for this; the snapshot is the net otherwise.
      await api.storage.session.set({ [DUPLICATE_CLOSED_KEY]: record }).catch(() => undefined);
      if (closed === 'asking') return;
      deps.report?.(`Closed an older duplicate tab: ${record.title || record.url}`);
    });
  }

  async function evaluate(tabId: number, fromUrlChange: boolean): Promise<void> {
    await deps.sites.ready();
    if (fromUrlChange) await clearDuplicateFlags(api, tabId);
    if (await paused()) return;
    const tab = await api.tabs.get(tabId).catch(() => undefined);
    if (!tab || !eligible(tab)) return;
    if (await deps.markers.consume(tab.id, tab.url)) return; // Tagged opened it itself
    const settings = (await readDuplicateSettings(api)).settings;
    const resolved = deps.sites.resolve(tab.url, { duplicates: settings }).fields;
    if (resolved.duplicateAction === 'allow') return;

    let action = resolved.duplicateAction;
    const closes = action === 'jump' || action === 'close-old';
    if (closes && (await inStartupGrace())) action = 'flag';
    // "One PR = one page" (§7.17): with the Developer toggle on (§7.9, default), work-object
    // URLs compare by their provider-aware match key, so `/pull/482` and `/pull/482/files` are
    // one page — unless a provider is switched off (§7.9), which leaves its sub-pages distinct
    // exactly like its chips and auto-tags. The Shelf reads and the archive-reopen jump resolve
    // the same options from `workCollapseOptions`, so the surfaces can never split apart. The
    // match mode still decides everything else.
    const collapseOptions = await workCollapseOptions(deps.api);
    const strategy: UrlMatchStrategy = {
      ...strategyForMatchMode(resolved.duplicateMatch),
      workObjectKey:
        collapseOptions === undefined
          ? undefined
          : (url) => workObjectMatchKey(url, collapseOptions),
    };
    const candidates = (await api.tabs.query({})).filter(
      (t) =>
        t.incognito !== true &&
        t.id !== tab.id &&
        !deps.sites.isPrivateUrl(t.url ?? '') &&
        // A fragment that is a route (`#/x`) makes a different page: never close over it. The
        // collapse key drops the hash on purpose, so the guard runs whenever either the match
        // mode ignores the hash or the collapse key is on (§7.16 rule 7, exact mode included).
        !(
          closes &&
          (strategy.ignoreHash || strategy.workObjectKey !== undefined) &&
          routedHashDiffers(tab.url, t.url ?? '')
        )
    );
    const existing = findDuplicateTab({ id: tab.id, url: tab.url }, candidates, strategy);
    if (!existing) return;

    switch (action) {
      case 'flag':
        await flagDuplicate(api, tab.id, existing.id);
        return;
      case 'jump':
        await closeNewForJump(tab, existing);
        return;
      case 'close-old':
        await closeOldForNew(tab, existing);
        return;
    }
  }

  return {
    handleCreated(tab) {
      born.set(tab.id, now());
      enqueue(async () => {
        if (await inStartupGrace()) startupBorn.add(tab.id);
        if (startupBorn.size > 1000)
          startupBorn.delete(startupBorn.values().next().value as number);
      });
      if (born.size > 500) born.delete(born.keys().next().value as number);
      if (isHttpUrl(tab.url)) enqueue(() => evaluate(tab.id, false));
    },
    handleUpdated(tabId, change) {
      if (change.url === undefined) return;
      enqueue(() => evaluate(tabId, true));
    },
    noteBrowserStart: beginStartup,
    handleRemoved(tabId) {
      born.delete(tabId);
      startupBorn.delete(tabId);
      enqueue(() => clearDuplicateFlags(api, tabId));
    },
    idle: () => chain.then(() => undefined),
  };
}

/** Subscribes the engine. Call synchronously at the top level of the worker. */
export function registerDuplicates(deps: DuplicateEngineDeps): {
  engine: DuplicateEngine;
  stop(): void;
} {
  const engine = createDuplicateEngine(deps);
  const offs = [
    deps.api.tabs.onCreated((tab) => engine.handleCreated(tab)),
    deps.api.tabs.onUpdated((id, change, tab) => engine.handleUpdated(id, change, tab)),
    deps.api.tabs.onRemoved((id) => engine.handleRemoved(id)),
  ];
  return {
    engine,
    stop() {
      for (const off of offs) off();
    },
  };
}

/** The Undo record of an automatically closed duplicate. */
export async function purgePrivateClosedDuplicate(
  api: ChromeApi,
  isPrivate: (url: string) => boolean
) {
  const record = (await api.storage.session.get(DUPLICATE_CLOSED_KEY))[DUPLICATE_CLOSED_KEY] as
    | DuplicateClosedRecord
    | undefined;
  if (record && isPrivate(record.url)) await api.storage.session.remove(DUPLICATE_CLOSED_KEY);
}
