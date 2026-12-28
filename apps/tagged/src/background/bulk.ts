import {
  type BulkCloseResult,
  type BulkDeps,
  bulkClose,
  type CloseAction,
  describeSkips,
  describeUnrecoverable,
  moveSiteToNewWindow,
  readUndo,
  sortWindowBySite,
  undoBulkClose,
} from '../domain/bulk';
import type { StaticCommandId } from '../domain/commands';
import { withCopiesLeft } from '../domain/history/adapters/tabs-adapters';
import { RESTORE_LOCK } from '../domain/snapshots';
import type { Tab } from '../platform/chrome-api';
import { STASH_LOCK } from '../platform/locks';
import { getOrCreateSessionId } from '../platform/session';
import { describeAsking } from './commands';
import { recordHistorySafe } from './history-wire';

/** The worker side of the bulk tab commands (§3.8): turns a palette command into a result. */

export interface BulkCommandReply {
  summary: string;
  /** A confirmation to show (above 10 tabs); answer it by running the command again with `token`. */
  confirm?: { token: string; prompt: string };
  /** Set after a close: Undo restores exactly those tabs. */
  undo?: { id: string };
}

export const BULK_CLOSE_COMMANDS: Partial<Record<StaticCommandId, CloseAction>> = {
  'close-site': 'close-site',
  'close-site-all': 'close-site-all',
  'close-right': 'close-right',
  'close-others': 'close-others',
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function summariseBulkClose(r: BulkCloseResult): BulkCommandReply {
  switch (r.status) {
    case 'refused':
      return { summary: r.error };
    case 'nothing': {
      const skips = describeSkips(r.skipped);
      const stuck = describeUnrecoverable(r.skipped);
      const why = [skips ? `left open: ${skips}` : '', stuck].filter(Boolean).join(' · ');
      return { summary: why ? `No tabs to close (${why}).` : 'No tabs to close.' };
    }
    case 'confirm': {
      const prompt = `Close ${plural(r.count, 'tab')}? Enter to confirm`;
      return { summary: prompt, confirm: { token: r.token, prompt } };
    }
    case 'closed': {
      const parts = [`Closed ${plural(r.closed, 'tab')}`];
      const skips = describeSkips(r.skipped);
      if (skips) parts.push(`left open: ${skips}`);
      const stuck = describeUnrecoverable(r.skipped);
      if (stuck) parts.push(stuck);
      if (r.changed) parts.push(`${r.changed} changed (left open)`);
      if (r.failed) parts.push(`${r.failed} could not be closed`);
      if (r.asking) parts.push(describeAsking(r.asking));
      return {
        summary: parts.join(' · '),
        ...(r.closed > 0 ? { undo: { id: r.undoId } } : {}),
      };
    }
  }
}

export async function runBulkClose(
  deps: BulkDeps,
  action: CloseAction,
  host: Tab,
  protectedIds: ReadonlySet<number>,
  confirm: string | undefined
): Promise<BulkCommandReply> {
  const result = await bulkClose(deps, {
    action,
    host,
    protectedIds,
    ...(confirm === undefined ? {} : { confirm }),
  });
  await recordBulkClose(deps, result);
  return summariseBulkClose(result);
}

export async function recordBulkClose(deps: BulkDeps, result: BulkCloseResult): Promise<void> {
  if (result.status === 'closed' && result.closed > 0) {
    const undo = await readUndo(deps.db).catch(() => undefined);
    if (undo && undo.id === result.undoId) {
      const tabs = await withCopiesLeft(deps.api, undo.tabs, result.askingUrls);
      await recordHistorySafe(deps.db, {
        id: result.undoId,
        kind: 'bulk.close',
        label: `Closed ${plural(result.closed, 'tab')}`,
        place: 'dialog',
        at: undo.closedAt,
        urls: undo.tabs.map((t) => t.url),
        isPrivate: deps.isPrivate,
        parts: tabs.map((t, i) => ({
          id: `t-${i}`,
          payload: { ...t, ...(undo.sessionId ? { sessionId: undo.sessionId } : {}) },
        })),
      });
    }
  }
}

export async function runSort(deps: BulkDeps, windowId: number): Promise<BulkCommandReply> {
  const before = await deps.api.tabs.query({ windowId }).catch(() => [] as Tab[]);
  const r = await deps.locks.request(STASH_LOCK, () => sortWindowBySite(deps.api, windowId));
  if (r.status === 'failed') return { summary: `Could not sort: ${r.error}` };
  if (r.status === 'interrupted') {
    return { summary: 'Sort interrupted: the window changed while sorting. Run it again.' };
  }
  if (r.status === 'already-sorted') return { summary: 'Already sorted by site.' };
  const after = await deps.api.tabs.query({ windowId }).catch(() => [] as Tab[]);
  const afterById = new Map(after.map((t) => [t.id, t]));
  const moves = before.flatMap((t) => {
    const next = afterById.get(t.id);
    if (!next || next.index === t.index || !t.url || deps.isPrivate(t.url)) return [];
    return [
      {
        tabId: t.id,
        url: t.url,
        fromWindowId: t.windowId,
        fromIndex: t.index,
        toWindowId: next.windowId,
        toIndex: next.index,
      },
    ];
  });
  if (moves.length > 0) {
    const sessionId = await getOrCreateSessionId(deps.api);
    await recordHistorySafe(deps.db, {
      kind: 'tabs.arrange',
      label: `Sorted ${plural(r.tabs, 'tab')} by site`,
      place: 'dialog',
      at: deps.now(),
      urls: moves.map((m) => m.url),
      isPrivate: deps.isPrivate,
      parts: [{ id: 'sort-0', payload: { op: 'sort', sessionId, windowId, moves } }],
    });
  }
  return { summary: `Sorted ${plural(r.tabs, 'tab')} by site` };
}

export async function runMoveSite(deps: BulkDeps, host: Tab): Promise<BulkCommandReply> {
  const before = await deps.api.tabs.query({ windowId: host.windowId }).catch(() => [] as Tab[]);
  const r = await moveSiteToNewWindow(deps.api, deps.locks, host);
  if (r.status === 'failed') return { summary: `Could not move the tabs: ${r.error}` };
  if (r.status === 'nothing') {
    return {
      summary:
        r.reason === 'whole-window'
          ? 'Every tab in this window is from that site already.'
          : 'No tabs from that site to move.',
    };
  }
  const afterAll = await deps.api.tabs.query({}).catch(() => [] as Tab[]);
  const afterById = new Map(afterAll.map((t) => [t.id, t]));
  const moves = before.flatMap((t) => {
    const next = afterById.get(t.id);
    if (!next || next.windowId === t.windowId || !t.url || deps.isPrivate(t.url)) return [];
    return [
      {
        tabId: t.id,
        url: t.url,
        fromWindowId: t.windowId,
        fromIndex: t.index,
        toWindowId: next.windowId,
        toIndex: next.index,
      },
    ];
  });
  if (moves.length > 0) {
    const sessionId = await getOrCreateSessionId(deps.api);
    await recordHistorySafe(deps.db, {
      kind: 'tabs.arrange',
      label: `Moved ${plural(r.moved, 'tab')} to a new window`,
      place: 'dialog',
      at: deps.now(),
      urls: moves.map((m) => m.url),
      isPrivate: deps.isPrivate,
      parts: [
        { id: 'move-0', payload: { op: 'move-site', sessionId, windowId: host.windowId, moves } },
      ],
    });
  }
  return { summary: `Moved ${plural(r.moved, 'tab')} to a new window` };
}

export async function runBulkUndo(
  deps: BulkDeps,
  id: string
): Promise<{ summary: string; restored: number; failed: number }> {
  // Lock order everywhere: stash, then restore (a restore never takes the stash lock), so an Undo
  // and a snapshot restore cannot both open the same tabs.
  const r = await deps.locks.request(STASH_LOCK, () =>
    deps.locks.request(RESTORE_LOCK, () => undoBulkClose(deps.api, deps.db, id, deps.now()))
  );
  if (r.status === 'expired') {
    return {
      summary:
        'Undo is no longer available (it lasts one hour, and ends when the browser restarts). The tabs are in Snapshots.',
      restored: 0,
      failed: 0,
    };
  }
  const parts = [`Restored ${plural(r.restored, 'tab')}`];
  if (r.alreadyOpen) parts.push(`${r.alreadyOpen} already open`);
  if (r.failed)
    parts.push(`${r.failed} could not be reopened (run "Undo last bulk close" to retry)`);
  return { summary: parts.join(' · '), restored: r.restored, failed: r.failed };
}

/**
 * The palette command: Undo the last bulk close from the persisted record, so it still works after
 * the worker restarted and the toast (with its Undo id) is gone.
 */
export async function runBulkUndoLast(
  deps: BulkDeps
): Promise<{ summary: string; restored: number }> {
  const record = await readUndo(deps.db);
  if (!record) {
    return { summary: 'Nothing to undo: no bulk close to bring back.', restored: 0 };
  }
  return runBulkUndo(deps, record.id);
}
