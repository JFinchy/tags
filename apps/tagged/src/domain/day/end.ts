import { type ChromeApi, TAB_GROUP_ID_NONE, type Tab } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import { getOrCreateSessionId } from '../../platform/session';
import { type ClosedTab, describeClosed } from '../bulk/close';
import type { TaggedDb } from '../db';
import { inSharedGroup, sharedGroupIdsOrUnknown } from '../groups/shared';
import { withCopiesLeft } from '../history/adapters/tabs-adapters';
import { beginHistoryStep, finishHistoryStep } from '../history/store';
import type { MruTracker } from '../mru';
import type { SiteLookup } from '../sites/registry';
import { takeSnapshot } from '../snapshots/store';
import { ASKING_REASON } from '../stash/remove';
import { type StashOptions, type StashResult, stashTabs } from '../stash/stash';
import { isLikelyCall, readProtection } from '../suspend/protect';
import { isHttpUrl, normalisedKey } from '../url-key';
import { WORKSPACE_LOCK } from '../workspaces/links';
import { clearActiveWorkspace, readActiveWorkspace } from '../workspaces/switch';
import { type DayLeft, type LeftTab, readLeft, writeLeft } from './left';
import { type UnfinishedRun, unfinishedRunTabs } from './runs';

/**
 * End of day (`tags-lf75`): keep a note, save and close the tabs, leave the workspace. One step in
 * History, written with the offer for the next morning BEFORE the first tab closes, so that a
 * Chrome that quits halfway loses neither the Undo nor the offer. Each tab closes the way a stash
 * does: its bookmark is made and checked first, and a page that cannot be saved stays open.
 */
export interface DayDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  mru: Pick<MruTracker, 'kept'>;
  sites: Pick<SiteLookup, 'ready' | 'isPrivateUrl'>;
  isPrivate: (url: string) => boolean;
  defaultTagsFor?: StashOptions['defaultTagsFor'];
  extensionOrigin?: string;
}

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

export interface WrapUpPlan {
  /** To save and close, in the order of the tab strip. */
  close: Tab[];
  /** Why the others stay, as a sentence. Empty when none does. */
  stays: string;
  runs: UnfinishedRun[];
}

const EMPTY_PAGE = /^(chrome:\/\/(newtab|new-tab-page)\/?|about:blank)$/;

/** What End of day would close now. Private pages are only counted: they are not named. */
export async function planWrapUp(deps: DayDeps): Promise<WrapUpPlan> {
  await deps.sites.ready();
  const [all, windows, kept, shared, protection] = await Promise.all([
    deps.api.tabs.query({}),
    deps.api.windows.getAll(),
    deps.mru.kept(),
    sharedGroupIdsOrUnknown(deps.api),
    readProtection(deps.api, deps.now),
  ]);
  const normal = new Set(
    windows
      .filter((w) => w.incognito !== true && (w.type ?? 'normal') === 'normal')
      .map((w) => w.id)
  );
  const tabs = all
    .filter((t) => normal.has(t.windowId) && t.incognito !== true)
    .sort((a, b) => a.windowId - b.windowId || a.index - b.index);
  const runs = await unfinishedRunTabs(deps);
  const running = new Set(runs.flatMap((r) => r.tabIds));
  const why = (t: Tab): string | undefined => {
    if (t.pinned) return 'pinned';
    if (t.audible) return 'playing sound';
    if (running.has(t.id)) return 'run';
    if (isLikelyCall(protection(t))) return 'maybe in a call';
    if (kept.has(t.id)) return 'kept open by you';
    const grouped = t.groupId !== undefined && t.groupId !== TAB_GROUP_ID_NONE;
    if (shared === undefined ? grouped : inSharedGroup(t, shared)) return 'in a shared group';
    const url = t.url || t.pendingUrl;
    if (!isHttpUrl(url) || deps.isPrivate(url)) return 'not a page Tagged saves';
    if (!t.url) return 'still loading';
    return undefined;
  };
  const close: Tab[] = [];
  const reasons = new Set<string>();
  let stay = 0;
  for (const t of tabs) {
    const url = t.url || t.pendingUrl || '';
    const reason = why(t);
    if (reason === undefined) close.push(t);
    // Tagged itself and an empty tab are nothing to speak of.
    else if (t.pinned || !(EMPTY_PAGE.test(url) || isOwn(deps, url))) {
      stay += 1;
      reasons.add(reason);
    }
  }
  return { close, stays: sentence(stay, reasons, runs), runs };
}

const isOwn = ({ extensionOrigin }: DayDeps, url: string) =>
  extensionOrigin !== undefined && url.startsWith(`${extensionOrigin}/`);

function sentence(n: number, reasons: Set<string>, runs: readonly UnfinishedRun[]): string {
  if (n === 0) return '';
  const inRun = reasons.delete('run');
  const said = [...reasons];
  if (inRun) {
    const part = `part of ${runs.map((r) => r.name).join(' and ')}, which is not finished`;
    said.push(said.length > 0 ? `or ${part}` : part);
  }
  return `${count(n, 'tab')} ${n === 1 ? 'stays' : 'stay'}: ${said.join(', ')}.`;
}

export interface WrapUpInput {
  /** The id of the step in History. */
  id: string;
  note: string;
  close: boolean;
  place: 'dialog' | 'popup' | 'page';
  /** The tab the person is on, or that Tagged sits in: the one to come back to. */
  hostTabId?: number | undefined;
  /**
   * Somewhere to go when the host tab closes, and Tagged's dialog with it. Called once everything
   * is written down. If it fails, the host tab stays open.
   */
  land?: (() => Promise<unknown>) | undefined;
}

export interface WrapUpResult {
  summary: string;
  /** Absent when there was nothing to undo. */
  step?: string;
  closed: number;
}

export function wrapUp(deps: DayDeps, input: WrapUpInput): Promise<WrapUpResult> {
  // The lock a switch of workspace takes: both close tabs and set the active one.
  return deps.locks.request(WORKSPACE_LOCK, () => wrapUpLocked(deps, input));
}

async function wrapUpLocked(deps: DayDeps, input: WrapUpInput): Promise<WrapUpResult> {
  const { api, db, now, isPrivate } = deps;
  const { id, note } = input;
  const plan = await planWrapUp(deps);
  let close = input.close ? plan.close : [];
  const [before, active, sessionId] = await Promise.all([
    readLeft(db),
    readActiveWorkspace(api),
    getOrCreateSessionId(api),
  ]);
  const leave = active && !plan.runs.some((r) => r.workspaceId === active.id) ? active : undefined;
  if (close.length > 0) {
    // A second net, as for a switch of workspace; the bookmarks are the first.
    await takeSnapshot(deps, 'manual').catch(() => undefined);
  }
  const closing: LeftTab[] = [];
  for (const tab of close) {
    const current = tab.id === input.hostTabId ? { current: true as const } : {};
    closing.push({ ...(await describeClosed(api, tab, tab.index)), ...current });
  }
  const at = now();
  const left: DayLeft = { at, note, sessionId, tabs: closing };
  const parts = [
    ...closing.map(({ current: _, ...tab }, i) => ({
      id: `t-${i}`,
      payload: {
        ...tab,
        title: tab.title || tab.url,
        action: 'closed',
        key: normalisedKey(tab.url),
        createdPage: false,
        sessionId,
      },
    })),
    ...(leave ? [{ id: 'space', payload: { action: 'space', before: leave, sessionId } }] : []),
    { id: 'left', payload: { action: 'left', ...(before ? { before } : {}), after: left } },
  ];
  const something = close.length > 0 || note !== '' || leave !== undefined || before !== undefined;
  await db.transaction('rw', db.history, db.meta, async () => {
    if (something) {
      const row = await beginHistoryStep(db, {
        id,
        kind: 'day.change',
        label: 'End of day',
        place: input.place,
        at,
        urls: [...closing, ...(before?.tabs ?? [])].map((t) => t.url),
        isPrivate,
        parts,
      });
      // Without a way back nothing closes.
      if (!row) throw new Error('End of day could not be written to History');
    }
    await writeLeft(db, left);
  });
  if (leave) await clearActiveWorkspace(api);

  if (input.land && close.some((t) => t.id === input.hostTabId)) {
    try {
      await input.land();
    } catch {
      close = close.filter((t) => t.id !== input.hostTabId);
    }
  }
  const result = close.length > 0 ? await save(deps, close) : undefined;
  const { patches, done } = await whatClosed(api, closing, result);
  const label = said(note, done.length, close.length - (result?.alreadyClosed ?? 0));

  const after = { ...left, tabs: closing.filter((_, i) => done.includes(i)) };
  await db.transaction('rw', db.meta, async () => {
    // A site can have turned private, or a Reset can have run, while the tabs closed.
    const mine = await readLeft(db);
    if (mine?.at === at) {
      after.tabs = after.tabs.filter((t) => !isPrivate(t.url));
      await writeLeft(db, after);
    }
  });
  if (something) {
    await finishHistoryStep(
      db,
      id,
      [...done.map((i) => `t-${i}`), ...(leave ? ['space'] : []), 'left'],
      label,
      deps.locks,
      { ...patches, left: { after } }
    );
  }
  return { summary: `${label}.`, closed: done.length, ...(something ? { step: id } : {}) };
}

const save = ({ api, db, now, locks, isPrivate, defaultTagsFor }: DayDeps, tabs: Tab[]) =>
  stashTabs(api, db, tabs, {
    now,
    locks,
    isPrivate,
    ...(defaultTagsFor ? { defaultTagsFor } : {}),
    // Asked again of every tab right before it closes: it takes a while with many.
    skipPinned: true,
    requireSilent: true,
  });

/** Which of the tabs did close, and what Undo needs to know about each. */
async function whatClosed(
  api: ChromeApi,
  closing: readonly ClosedTab[],
  result: StashResult | undefined
) {
  const pages = [...(result?.stashedPages ?? [])];
  const found = closing.flatMap((tab, i) => {
    const at = pages.findIndex((p) => p.key === normalisedKey(tab.url));
    if (at < 0) return [];
    const [page] = pages.splice(at, 1);
    return [{ i, url: tab.url, bookmarkId: page?.reused ? undefined : page?.bookmarkId }];
  });
  const asking = (result?.failures ?? []).filter((f) => f.reason === ASKING_REASON);
  const copies = await withCopiesLeft(
    api,
    found,
    asking.map((f) => f.url)
  );
  const patches = Object.fromEntries(
    copies.map(({ i, bookmarkId, left }) => [
      `t-${i}`,
      { ...(bookmarkId ? { bookmarkId } : {}), ...(left ? { left } : {}) },
    ])
  );
  return { done: found.map((f) => f.i), patches };
}

function said(note: string, closed: number, wanted: number): string {
  const open = Math.max(0, wanted - closed);
  const parts = [
    ...(closed > 0 ? [`${count(closed, 'tab')} saved and closed`] : []),
    ...(open > 0
      ? [`${count(open, 'tab')} could not be, and ${open === 1 ? 'stays' : 'stay'}`]
      : []),
  ];
  const head = `Wrapped up${parts.length > 0 ? `: ${parts.join(', ')}` : ''}`;
  return note ? `${head}, note kept` : head;
}
