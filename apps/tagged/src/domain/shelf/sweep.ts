import type { ChromeApi, Tab } from '../../platform/chrome-api';
import { type LockManager, STASH_LOCK } from '../../platform/locks';
import { getOrCreateSessionId } from '../../platform/session';
import type { TaggedDb } from '../db';
import type { MruTracker } from '../mru';
import { readShelfSettings } from '../settings';
import type { SiteLookup } from '../sites/registry';
import { ensureSafetySnapshot } from '../snapshots/store';
import { ensureShelfFolder } from '../stash/folder';
import { type FolderState, loadFolderState, type StashMode, stashOne } from '../stash/stash';
import {
  type GraceReason,
  readLastSweep,
  saveActivity,
  wakeGraceReason,
  writeLastSweep,
} from './activity';
import { shelfDecision } from './decide';
import { evaluateTabs, isTaggedUrl, siteContext } from './evaluate';
import { pruneShelfLog, recordShelfLog, shelfLogId } from './log';

/**
 * The Shelf sweep (reset proposal §3.8, §7.16 rules 1-3).
 *
 * It recomputes everything from stored timestamps every time (rule 2: it never counts alarm
 * firings), so two sweeps back to back give the same result and a missed alarm costs nothing.
 * It holds the same cross-context lock as a stash, so a sweep never overlaps one. Each tab goes
 * through `stashOne`, the stash pipeline: journal row, bookmark in *Tagged › Shelf*, verify,
 * re-read the tab, close, with `reason: 'shelf'`. There is no second close path.
 *
 * The first sweep of a browser session closes nothing (rule 3): tab ids and `lastAccessed` mean
 * little right after a restart, so that sweep only rebuilds state.
 */

export const SHELF_BATCH_LIMIT = 50;
export const SHELF_ALARM = 'shelf-sweep';

export interface ShelfDeps {
  api: ChromeApi;
  db: TaggedDb;
  mru: Pick<MruTracker, 'activations' | 'flush'>;
  locks: LockManager;
  now: () => number;
  /** `chrome-extension://<id>`: Tagged's own pages are left out of the pre-sweep snapshot. */
  extensionOrigin?: string;
  /** Site rules: private pages are never shelved, and a rule can make a site shelve faster or slower. */
  sites: SiteLookup;
}

export interface ShelfFailure {
  url: string;
  reason: string;
}

export type ShelfSweepResult =
  /** Shelf is off (or its settings could not be read: off is the safe reading). */
  | { status: 'disabled' }
  /** First sweep of a browser session: state rebuilt, nothing closed. */
  | { status: 'grace'; tabsSeen: number; reason: GraceReason }
  | {
      status: 'ok';
      shelved: number;
      /** The tab changed (navigated, activated, pinned, ...) between the decision and the close. */
      leftOpen: number;
      failed: number;
      failures: ShelfFailure[];
      /** Tabs that were due, before the batch cap. */
      due: number;
      /** More were due than the cap allowed; the rest wait for the next sweep. */
      capped: boolean;
      /** The sweep stopped at an error that was not about a single tab. */
      stopped?: string;
    }
  | { status: 'failed'; error: string };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const GRACE_TEXT: Record<'sleep' | 'clock', string> = {
  sleep: 'Shelf paused one sweep after a long sleep. It resumes at the next sweep.',
  clock: 'Shelf paused one sweep because the clock changed. It resumes at the next sweep.',
};

export function summariseSweep(r: ShelfSweepResult): string {
  switch (r.status) {
    case 'disabled':
      return 'Shelf is off. Turn it on in Tagged to shelve idle tabs.';
    case 'grace':
      return r.reason === 'startup'
        ? 'Shelf just started: it will begin shelving on the next sweep.'
        : GRACE_TEXT[r.reason];
    case 'failed':
      return `Shelf failed: ${r.error}`;
    case 'ok': {
      const parts = [`Shelved ${r.shelved}`];
      if (r.leftOpen) parts.push(`${r.leftOpen} changed (left open)`);
      if (r.failed) parts.push(`${r.failed} failed (left open)`);
      if (r.capped) parts.push('more are due');
      if (r.stopped) parts.push(`stopped: ${r.stopped}`);
      return parts.join(' · ');
    }
  }
}

export function runShelfSweep(deps: ShelfDeps): Promise<ShelfSweepResult> {
  return deps.locks.request(STASH_LOCK, () =>
    sweepLocked(deps).catch((e): ShelfSweepResult => ({ status: 'failed', error: message(e) }))
  );
}

function shelfMode(db: TaggedDb, now: () => number): StashMode {
  return {
    reason: 'shelf',
    guards: () => ({
      allowPinned: false,
      requireInactive: true,
      requireSilent: true,
      requireUngrouped: true,
    }),
    ensureFolder: ensureShelfFolder,
    onClosed: async ({ row, bookmarkId, tab }) => {
      await recordShelfLog(db, {
        id: shelfLogId(row.key, row.createdAt),
        sessionId: row.sessionId,
        url: row.url,
        title: row.title,
        bookmarkId,
        windowId: tab.windowId,
        index: tab.index,
        shelvedAt: now(),
      });
    },
  };
}

async function sweepLocked(deps: ShelfDeps): Promise<ShelfSweepResult> {
  const { api, db, now } = deps;
  const { settings } = await readShelfSettings(api);
  if (!settings.enabled) return { status: 'disabled' };

  const sessionId = await getOrCreateSessionId(api);
  const at = now();
  const evaluation = await evaluateTabs(api, db, deps.mru, sessionId, settings, at, deps.sites);

  const lastSweep = await readLastSweep(api);
  const wake = wakeGraceReason(lastSweep, at, settings.sweepIntervalMin);
  const grace: GraceReason | undefined = evaluation.activity.browserStart ? 'startup' : wake;

  const persist = async () => {
    try {
      await writeLastSweep(api, { at, ...(grace ? { grace } : {}) });
      await saveActivity(api, sessionId, evaluation.allTabs, evaluation.activity.firstSeen, (url) =>
        deps.sites.isPrivateUrl(url)
      );
      await deps.mru.flush(); // activations to storage.local, with their URLs
    } catch (e) {
      console.error('[tagged] shelf: could not save activity state', e);
    }
  };

  if (grace) {
    await persist();
    return { status: 'grace', tabsSeen: evaluation.allTabs.length, reason: grace };
  }

  const due = evaluation.tabs
    .filter((t) => t.decision.action === 'shelve')
    .sort((a, b) => (a.decision.shelvesAt ?? 0) - (b.decision.shelvesAt ?? 0));
  const batch = due.slice(0, SHELF_BATCH_LIMIT);

  const result = {
    status: 'ok' as const,
    shelved: 0,
    leftOpen: 0,
    failed: 0,
    failures: [] as ShelfFailure[],
    due: due.length,
    capped: due.length > batch.length,
    stopped: undefined as string | undefined,
  };

  // A snapshot right before a sweep that will close tabs (§3.8). Shelf's own bookmark-first
  // pipeline is the real guarantee for each tab, so a snapshot that cannot be written is logged
  // and the sweep goes on: a failing database must not stop Shelf from working.
  if (batch.length > 0) {
    const safety = await ensureSafetySnapshot(
      {
        api,
        db,
        locks: deps.locks,
        now,
        ...(deps.extensionOrigin === undefined ? {} : { extensionOrigin: deps.extensionOrigin }),
        isPrivate: (url) => deps.sites.isPrivateUrl(url),
      },
      'before-shelf'
    );
    if (!safety.ok) console.error('[tagged] shelf: no snapshot before the sweep', safety.error);
  }

  const mode = shelfMode(db, now);

  let folder: Promise<FolderState> | undefined;
  const getSession = async () => sessionId;
  const getFolder = () => {
    folder ??= loadFolderState(api, db, ensureShelfFolder);
    return folder;
  };

  for (const candidate of batch) {
    // Re-read the tab and decide again, as late as possible: it may have been used, navigated,
    // pinned, grouped or started playing since the evaluation above.
    let fresh: Tab;
    try {
      fresh = await api.tabs.get(candidate.tab.id);
    } catch {
      continue; // closed by the user meanwhile
    }
    // Settings and tags may have changed while the sweep ran (the user turned Shelf off, picked a
    // longer idle time, or tagged this page): read them again for every close.
    const current = (await readShelfSettings(api)).settings;
    if (!current.enabled) {
      result.stopped = 'Shelf was turned off';
      break;
    }
    if (
      current.untaggedIdleMs !== settings.untaggedIdleMs ||
      current.taggedIdleMs !== settings.taggedIdleMs
    ) {
      result.stopped = 'Shelf settings changed';
      break;
    }
    const again = shelfDecision(
      fresh,
      {
        tagged: await isTaggedUrl(db, fresh.url),
        hasPendingClose: false,
        lastActivated: (await deps.mru.activations()).get(fresh.id),
        firstSeen: evaluation.activity.firstSeen.get(fresh.id),
        ...siteContext(deps.sites, fresh.url),
      },
      current,
      now()
    );
    if (again.action !== 'shelve' || fresh.url === undefined) {
      result.leftOpen += 1;
      continue;
    }

    const outcome = await stashOne(api, db, fresh, fresh.url, now, getSession, getFolder, mode);
    if (outcome.kind === 'stashed') result.shelved += 1;
    else if (outcome.kind === 'alreadyClosed') continue;
    else if (outcome.error === 'navigated') result.leftOpen += 1;
    else {
      result.failed += 1;
      result.failures.push({ url: fresh.url, reason: outcome.error });
      if (outcome.fatal) {
        result.stopped = outcome.error;
        break;
      }
    }
  }

  try {
    await pruneShelfLog(db, now());
  } catch (e) {
    console.error('[tagged] shelf: could not prune the undo list', e);
  }
  await persist();
  return result;
}

export type ShelveOneResult =
  | { status: 'shelved'; title: string }
  | { status: 'kept'; reason: string }
  | { status: 'not-found' }
  | { status: 'failed'; error: string };

export function summariseShelveOne(r: ShelveOneResult): string {
  switch (r.status) {
    case 'shelved':
      return `Shelved ${r.title}`;
    case 'kept':
      return `Left open: ${r.reason}`;
    case 'not-found':
      return 'That tab is already closed.';
    case 'failed':
      return `Could not shelve it: ${r.error}`;
  }
}

/**
 * "Shelve now" on one tab: the same pipeline and guards as a sweep (journal, bookmark in
 * Tagged › Shelf, verify, re-read, close, undo entry), under the same lock, but the user has
 * decided the idle time, so only the exemptions apply (pinned, audible, active, grouped, loading,
 * not http(s), a close already pending). Needs Shelf on, so a stale button cannot close a tab.
 */
export function shelveOneTab(deps: ShelfDeps, tabId: number): Promise<ShelveOneResult> {
  return deps.locks.request(STASH_LOCK, async (): Promise<ShelveOneResult> => {
    try {
      const { api, db, now } = deps;
      const { settings } = await readShelfSettings(api);
      if (!settings.enabled) return { status: 'kept', reason: 'Shelf is off.' };
      await deps.sites.ready();
      let tab: Tab;
      try {
        tab = await api.tabs.get(tabId);
      } catch {
        return { status: 'not-found' };
      }
      const sessionId = await getOrCreateSessionId(api);
      const pending = (await db.pendingClose.toArray()).some(
        (r) => r.key === `${sessionId}|${tab.id}`
      );
      // Far in the future, so idle time never decides: any 'keep' left is an exemption.
      const verdict = shelfDecision(
        tab,
        {
          tagged: await isTaggedUrl(db, tab.url),
          hasPendingClose: pending,
          lastActivated: 1,
          firstSeen: 1,
          // Only the private flag: the user chose "shelve now", so a rule's idle time is moot.
          private: siteContext(deps.sites, tab.url).private,
        },
        { ...settings, untaggedIdleMs: 1, taggedIdleMs: 1 },
        1e15
      );
      if (verdict.action !== 'shelve' || tab.url === undefined) {
        return { status: 'kept', reason: EXEMPT_TEXT[verdict.reason] ?? verdict.reason };
      }
      const outcome = await stashOne(
        api,
        db,
        tab,
        tab.url,
        now,
        async () => sessionId,
        () => loadFolderState(api, db, ensureShelfFolder),
        shelfMode(db, now)
      );
      if (outcome.kind === 'stashed') return { status: 'shelved', title: tab.title || tab.url };
      if (outcome.kind === 'alreadyClosed') return { status: 'not-found' };
      if (outcome.error === 'navigated') return { status: 'kept', reason: 'the tab changed.' };
      return { status: 'failed', error: outcome.error };
    } catch (e) {
      return { status: 'failed', error: message(e) };
    }
  });
}

const EXEMPT_TEXT: Record<string, string> = {
  pinned: 'it is pinned.',
  audible: 'it is playing sound.',
  active: 'it is the tab you are on.',
  grouped: 'it is in a tab group.',
  loading: 'it is still loading.',
  'unsupported-url': 'only http(s) pages can be shelved.',
  'pending-close': 'it is already being closed.',
  incognito: 'it is in a private window.',
  private: 'its site is marked private.',
};
