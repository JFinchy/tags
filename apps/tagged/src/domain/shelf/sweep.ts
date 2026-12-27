import type { RecogniseOptions } from '@tag-manager/url';
import { type ChromeApi, TAB_GROUP_ID_NONE, type Tab } from '../../platform/chrome-api';
import { type LockManager, STASH_LOCK } from '../../platform/locks';
import { getOrCreateSessionId } from '../../platform/session';
import { type ClosedTab, describeClosed } from '../bulk/close';
import type { TaggedDb } from '../db';
import { partnerOf, splitIdOf } from '../layouts/panes';
import type { MruTracker } from '../mru';
import { readEffectiveShelfSettings } from '../performance/shelf-scale';
import { readShelfSettings, type ShelfSettings, workCollapseOptions } from '../settings';
import type { SiteLookup } from '../sites/registry';
import { ensureSafetySnapshot } from '../snapshots/store';
import { ensureShelfFolder } from '../stash/folder';
import { ASKING_REASON } from '../stash/remove';
import { type FolderState, loadFolderState, type StashMode, stashOne } from '../stash/stash';
import { readProtection } from '../suspend';
import {
  type GraceReason,
  readLastSweep,
  saveActivity,
  wakeGraceReason,
  writeLastSweep,
} from './activity';
import { type ShelfContext, shelfDecision } from './decide';
import {
  type EvaluatedTab,
  type Evaluation,
  evaluateTabs,
  isTaggedUrl,
  siteContext,
} from './evaluate';
import { groupShelfLogId, shelveGroup } from './group-shelf';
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

/** What one entry of the undo list closed: a tab, or a whole group. */
export interface ShelvedTabs {
  /** The entry's id. */
  id: string;
  tabs: ClosedTab[];
  title?: string;
  /** The tabs went as one group. */
  group?: true;
}

export interface ShelfDeps {
  /** Told of each tab or group as it closes, for History. */
  onShelved?: (closed: ShelvedTabs) => void;
  api: ChromeApi;
  db: TaggedDb;
  mru: Pick<MruTracker, 'activations' | 'flush'> & Partial<Pick<MruTracker, 'kept'>>;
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
      /** For Undo: what this sweep closed, by name (a group is one). */
      undoIds: string[];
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

/** The Shelf close mode (reason `shelf`: journal, bookmark in Shelf, undo-log entry). Also used by the memory action. */
export function shelfMode(
  api: ChromeApi,
  db: TaggedDb,
  now: () => number,
  groups: ShelfSettings['groups'],
  /** Gets the log id of each tab closed, and where the tab was. */
  logged: (id: string, closed: ShelvedTabs) => void = () => undefined
): StashMode {
  // Read before the tab closes: its group may go with it.
  const places = new Map<number, ClosedTab>();
  return {
    reason: 'shelf',
    guards: () => ({
      allowPinned: false,
      requireInactive: true,
      requireSilent: true,
      // A lone tab is closed here only while it is UNGROUPED, except in `tab` mode, where a grouped
      // tab goes like any other (its group is checked for being shared first). In `unit` mode a
      // tab that was grouped since the decision waits for a group decision (`shelveGroup`).
      ...(groups === 'tab' ? {} : { requireUngrouped: true }),
    }),
    // `tab` mode: the tab's group may have become shared since the decision.
    canClose: async (tab) => {
      places.set(tab.id, await describeClosed(api, tab, tab.index));
      return groups !== 'tab' || notShared(api, tab);
    },
    ensureFolder: ensureShelfFolder,
    onClosed: async ({ row, bookmarkId, tab }) => {
      const id = shelfLogId(row.key, row.createdAt);
      await recordShelfLog(db, {
        id,
        sessionId: row.sessionId,
        url: row.url,
        title: row.title,
        bookmarkId,
        windowId: tab.windowId,
        index: tab.index,
        shelvedAt: now(),
      });
      logged(id, { id, tabs: [places.get(tab.id) ?? (await describeClosed(api, tab, tab.index))] });
    },
  };
}

/** The sweep's decision for one tab, from the browser and the database as they are now. */
async function decideAgain(
  deps: ShelfDeps,
  evaluation: Evaluation,
  settings: ShelfSettings,
  fresh: Tab,
  collapse: RecogniseOptions | undefined
) {
  const { api, db, now } = deps;
  return shelfDecision(
    fresh,
    {
      tagged: await isTaggedUrl(db, fresh.url, collapse),
      hasPendingClose: false,
      // Read again: a call may have started since the sweep began.
      busy: (await readProtection(api, now))(fresh) !== undefined,
      kept: (await deps.mru.kept?.())?.has(fresh.id) === true,
      lastActivated: (await deps.mru.activations()).get(fresh.id),
      firstSeen: evaluation.activity.firstSeen.get(fresh.id),
      ...siteContext(deps.sites, fresh.url),
      ...(await groupContext(api, fresh, settings.groups)),
    },
    settings,
    now()
  );
}

async function allStillDue(
  deps: ShelfDeps,
  evaluation: Evaluation,
  settings: ShelfSettings,
  tabs: readonly EvaluatedTab[]
): Promise<boolean> {
  const collapse = await workCollapseOptions(deps.api);
  for (const t of tabs) {
    const fresh = await deps.api.tabs.get(t.tab.id).catch(() => undefined);
    if (!fresh) return false;
    if ((await decideAgain(deps, evaluation, settings, fresh, collapse)).action !== 'shelve') {
      return false;
    }
  }
  return true;
}

async function sweepLocked(deps: ShelfDeps): Promise<ShelfSweepResult> {
  const { api, db, now } = deps;
  const { settings } = await readEffectiveShelfSettings(api);
  if (!settings.enabled) return { status: 'disabled' };

  const sessionId = await getOrCreateSessionId(api);
  const at = now();
  // One read per sweep, passed to every tagged lookup below (review R2: not per tab).
  const collapse = await workCollapseOptions(api);
  const evaluation = await evaluateTabs(
    api,
    db,
    deps.mru,
    sessionId,
    settings,
    at,
    deps.sites,
    collapse
  );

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
  const { batch, units } = takeBatch(due, SHELF_BATCH_LIMIT);

  const result = {
    status: 'ok' as const,
    shelved: 0,
    undoIds: [] as string[],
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

  const mode = shelfMode(api, db, now, settings.groups, (id, closed) => {
    result.undoIds.push(id);
    deps.onShelved?.(closed);
  });

  let folder: Promise<FolderState> | undefined;
  const getSession = async () => sessionId;
  const getFolder = () => {
    folder ??= loadFolderState(api, db, ensureShelfFolder);
    return folder;
  };

  sweep: for (const unit of units) {
    if (unit.groupId !== undefined) {
      const r = await shelveGroup(
        {
          api,
          db,
          now,
          sessionId,
          mru: deps.mru,
          firstSeen: evaluation.activity.firstSeen,
          sites: deps.sites,
          settings,
        },
        unit.groupId
      );
      if (r.status === 'shelved') {
        result.shelved += r.closed;
        const id = groupShelfLogId(r.groupStashId);
        result.undoIds.push(id);
        if (deps.onShelved) await tellGroup(deps, id, r.groupStashId);
      } else if (r.status === 'left-open') result.leftOpen += unit.tabs.length;
      else {
        result.failed += unit.tabs.length;
        result.failures.push({ url: unit.tabs[0]?.tab.url ?? '', reason: r.error });
        if (r.fatal) {
          result.stopped = r.error;
          break;
        }
      }
      continue;
    }
    // A split goes whole: both panes are looked at again before either is closed.
    if (unit.tabs.length > 1 && !(await allStillDue(deps, evaluation, settings, unit.tabs))) {
      result.leftOpen += unit.tabs.length;
      continue;
    }
    for (const candidate of unit.tabs) {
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
      const current = (await readEffectiveShelfSettings(api)).settings;
      if (!current.enabled) {
        result.stopped = 'Shelf was turned off';
        break sweep;
      }
      if (
        current.untaggedIdleMs !== settings.untaggedIdleMs ||
        current.taggedIdleMs !== settings.taggedIdleMs ||
        current.groups !== settings.groups
      ) {
        result.stopped = 'Shelf settings changed';
        break sweep;
      }
      const again = await decideAgain(deps, evaluation, current, fresh, collapse);
      if (again.action !== 'shelve' || fresh.url === undefined) {
        result.leftOpen += 1;
        continue;
      }

      const outcome = await stashOne(api, db, fresh, fresh.url, now, getSession, getFolder, mode);
      if (outcome.kind === 'stashed') result.shelved += 1;
      else if (outcome.kind === 'alreadyClosed') continue;
      else if (outcome.asking || outcome.error === 'navigated') result.leftOpen += 1;
      else {
        result.failed += 1;
        result.failures.push({ url: fresh.url, reason: outcome.error });
        if (outcome.fatal) {
          result.stopped = outcome.error;
          break sweep;
        }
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

async function tellGroup(deps: ShelfDeps, id: string, stashId: string): Promise<void> {
  const row = await deps.db.stashedGroups.get(stashId).catch(() => undefined);
  const shelf = row?.shelf;
  if (!row || !shelf) return;
  const group = { title: row.title, color: row.color, collapsed: false };
  deps.onShelved?.({
    id,
    group: true,
    ...(row.title ? { title: row.title } : {}),
    tabs: shelf.tabs.map(({ url, title, index }) => ({
      url,
      title,
      index,
      windowId: shelf.windowId,
      group,
    })),
  });
}

/** One thing the sweep shelves: a lone tab, or every tab of one group together. */
interface Unit {
  groupId?: number;
  tabs: EvaluatedTab[];
}

/**
 * The due tabs, oldest first, grouped into units, cut at the batch cap. The cap counts TABS, and
 * a group is never split across sweeps: it goes whole or waits whole (a group bigger than the cap
 * still goes, alone, rather than waiting forever).
 */
export function takeBatch(
  due: readonly EvaluatedTab[],
  limit: number
): { batch: EvaluatedTab[]; units: Unit[] } {
  const units: Unit[] = [];
  const byGroup = new Map<number, Unit>();
  const bySplit = new Map<number, Unit>();
  for (const t of due) {
    const gid = t.unit?.groupId;
    if (gid === undefined) {
      const split = splitIdOf(t.tab);
      const pair = split === undefined ? undefined : bySplit.get(split);
      if (pair) pair.tabs.push(t);
      else {
        const unit = { tabs: [t] };
        units.push(unit);
        if (split !== undefined) bySplit.set(split, unit);
      }
      continue;
    }
    let u = byGroup.get(gid);
    if (!u) {
      u = { groupId: gid, tabs: [] };
      byGroup.set(gid, u);
      units.push(u);
    }
    u.tabs.push(t);
  }
  const taken: Unit[] = [];
  let count = 0;
  for (const u of units) {
    if (count > 0 && count + u.tabs.length > limit) break;
    taken.push(u);
    count += u.tabs.length;
    if (count >= limit) break;
  }
  return { batch: taken.flatMap((u) => u.tabs), units: taken };
}

/** False when the tab's group is shared, or cannot be read: a bulk path fails toward leaving tabs alone. */
async function notShared(api: ChromeApi, tab: Tab): Promise<boolean> {
  const fresh = await api.tabs.get(tab.id);
  if (fresh.groupId === undefined || fresh.groupId === TAB_GROUP_ID_NONE) return true;
  return (await api.tabGroups.get(fresh.groupId)).shared !== true;
}

/** What the group of `tab` means for its Shelf decision, read from the live browser. */
async function groupContext(
  api: ChromeApi,
  tab: Tab,
  mode: ShelfSettings['groups']
): Promise<Pick<ShelfContext, 'groupPolicy' | 'sharedGroup'>> {
  if (tab.groupId === undefined || tab.groupId === TAB_GROUP_ID_NONE || mode === 'never') return {};
  // `unit` groups never reach here (they go through `shelveGroup`); `tab` mode may.
  const group = await api.tabGroups.get(tab.groupId).catch(() => undefined);
  // A group the browser will not describe is treated as shared: toward leaving it alone.
  return { groupPolicy: 'tab', sharedGroup: group === undefined || group.shared === true };
}

export type ShelveOneResult =
  /** `undoIds`: two when both sides of a split view went. */
  | { status: 'shelved'; title: string; undoIds: string[] }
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
export function shelveOneTab(
  deps: ShelfDeps,
  tabId: number,
  /** Asked again under the lock: a tab that has moved on since the click is left alone. */
  accepts?: (url: string) => boolean,
  /** The click named this tab and no other: a split partner stays open (Chrome ends the split). */
  partnerStays?: boolean
): Promise<ShelveOneResult> {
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
      if (accepts && !accepts(tab.pendingUrl || tab.url || '')) {
        return { status: 'kept', reason: 'the tab changed.' };
      }
      const sessionId = await getOrCreateSessionId(api);
      const collapse = await workCollapseOptions(api);
      const pending = (await db.pendingClose.toArray()).some(
        (r) => r.key === `${sessionId}|${tab.id}`
      );
      // Far in the future, so idle time never decides: any 'keep' left is an exemption.
      const verdict = shelfDecision(
        tab,
        {
          tagged: await isTaggedUrl(db, tab.url, collapse),
          hasPendingClose: pending,
          lastActivated: 1,
          firstSeen: 1,
          // Only the private flag: the user chose "shelve now", so a rule's idle time is moot.
          private: siteContext(deps.sites, tab.url).private,
          // A group shelves as a unit (or not at all): "now" on one grouped tab is only for `tab` mode.
          ...(settings.groups === 'tab' ? await groupContext(api, tab, 'tab') : {}),
        },
        { ...settings, untaggedIdleMs: 1, taggedIdleMs: 1 },
        1e15
      );
      if (verdict.action !== 'shelve' || tab.url === undefined) {
        return { status: 'kept', reason: EXEMPT_TEXT[verdict.reason] ?? verdict.reason };
      }
      // A split goes whole (§7.15): the other pane must be free to go too, the active-tab rule aside.
      const partner = partnerStays
        ? undefined
        : partnerOf(await api.tabs.query({ windowId: tab.windowId }), tab);
      if (partner) {
        // "Never shelve" on either pane keeps both, even the one that was clicked.
        if (siteContext(deps.sites, tab.url).shelfOverride === 'never') {
          return { status: 'kept', reason: EXEMPT_TEXT.never as string };
        }
        const other = shelfDecision(
          { ...partner, active: false },
          {
            tagged: await isTaggedUrl(db, partner.url, collapse),
            hasPendingClose: false,
            lastActivated: 1,
            firstSeen: 1,
            ...siteContext(deps.sites, partner.url),
            ...(settings.groups === 'tab' ? await groupContext(api, partner, 'tab') : {}),
          },
          { ...settings, untaggedIdleMs: 1, taggedIdleMs: 1 },
          1e15
        );
        if (other.action !== 'shelve') {
          return {
            status: 'kept',
            reason: `the other pane of its split cannot be shelved: ${EXEMPT_TEXT[other.reason] ?? other.reason}`,
          };
        }
      }
      const undoIds: string[] = [];
      const shelve = (t: Tab) =>
        stashOne(
          api,
          db,
          t,
          t.url as string,
          now,
          async () => sessionId,
          () => loadFolderState(api, db, ensureShelfFolder),
          shelfMode(api, db, now, settings.groups === 'tab' ? 'tab' : 'never', (id, closed) => {
            undoIds.push(id);
            deps.onShelved?.(closed);
          })
        );
      const outcome = await shelve(tab);
      // A pane that stays (it is on screen, or changed) is simply an ordinary tab again.
      if (outcome.kind === 'stashed' && partner) await shelve(partner);
      if (outcome.kind === 'stashed')
        return { status: 'shelved', title: tab.title || tab.url, undoIds };
      if (outcome.kind === 'alreadyClosed') return { status: 'not-found' };
      if (outcome.asking) return { status: 'kept', reason: `${ASKING_REASON}.` };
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
  shared: 'it is in a shared tab group.',
  loading: 'it is still loading.',
  'unsupported-url': 'only http(s) pages can be shelved.',
  'pending-close': 'it is already being closed.',
  incognito: 'it is in a private window.',
  private: 'its site is marked private.',
  never: 'its site is set to never shelve.',
};
