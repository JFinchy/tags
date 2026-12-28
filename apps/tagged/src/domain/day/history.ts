import { getOrCreateSessionId } from '../../platform/session';
import {
  closable,
  createStashSaveAdapter,
  type HistoryAdapterDeps,
  reopenAll,
} from '../history/adapters/tabs-adapters';
import type { HistoryAdapter, PartOutcome } from '../history/store';
import type { HistoryPart } from '../history/types';
import { removeTab } from '../stash/remove';
import { normalisedKey } from '../url-key';
import {
  ACTIVE_WORKSPACE_KEY,
  type ActiveWorkspaceState,
  clearActiveWorkspace,
  readActiveWorkspace,
} from '../workspaces/switch';
import { parseLeft, swapLeft } from './left';

type Payload = Record<string, unknown> & { action?: unknown };
const payloadOf = (part: HistoryPart): Payload =>
  typeof part.payload === 'object' && part.payload !== null ? (part.payload as Payload) : {};
const OK: PartOutcome = { status: 'ok' };
const BAD: PartOutcome = { status: 'failed', note: 'Malformed History entry.' };

/**
 * End of day and the answers of the next morning, one step each. Its parts:
 *  - `closed`: a tab that was saved and closed, undone as any other that was;
 *  - `opened`: a tab that was brought back;
 *  - `space`: the workspace that was left;
 *  - `left`: the note and the offer, as they were and as they are.
 */
export function createDayAdapter(deps: HistoryAdapterDeps): HistoryAdapter {
  const saved = createStashSaveAdapter(deps);

  /** Closes it again, unless the person has pinned it, plays it or went elsewhere in it. */
  const close = async (p: Payload): Promise<PartOutcome> => {
    if (typeof p.url !== 'string') return BAD;
    const key = normalisedKey(p.url);
    const own =
      p.sessionId === (await getOrCreateSessionId(deps.api)) && typeof p.tabId === 'number'
        ? await deps.api.tabs.get(p.tabId).catch(() => undefined)
        : undefined;
    const still = own && normalisedKey(own.url || own.pendingUrl || '') === key;
    if (own && (!still || own.pinned || own.audible)) return OK;
    const tab = own ?? (await closable(deps, { url: p.url }));
    if (!tab) return OK;
    return (await removeTab(deps.api, tab.id)) === 'closed'
      ? OK
      : { status: 'skipped', note: 'A tab is asking before it closes.' };
  };

  const undoOne = async (p: Payload): Promise<PartOutcome> => {
    if (p.action === 'opened') return close(p);
    if (p.action === 'space') {
      // After a restart no workspace is active, and its window is gone.
      const same = p.sessionId === (await getOrCreateSessionId(deps.api));
      if (same && !(await readActiveWorkspace(deps.api))) {
        const before = p.before as ActiveWorkspaceState;
        await deps.api.storage.session.set({ [ACTIVE_WORKSPACE_KEY]: before });
      }
      return OK;
    }
    if (p.action === 'left') {
      // Answered or replaced since: that is newer, and stays.
      await swapLeft(deps.db, parseLeft(p.after)?.at, parseLeft(p.before));
      return OK;
    }
    return BAD;
  };

  const undoTogether: HistoryAdapter['undoTogether'] = async (parts, db, now, isPrivate) => {
    const closed = parts.filter((p) => payloadOf(p).action === 'closed');
    const back = (await saved.undoTogether?.(closed, db, now, isPrivate)) ?? [];
    const out: PartOutcome[] = [];
    for (const part of parts) {
      const at = closed.indexOf(part);
      out.push(at >= 0 ? (back[at] ?? BAD) : await undoOne(payloadOf(part)));
    }
    return out;
  };

  return {
    locks: saved.locks ?? [],
    undoTogether,
    undoPart: async (part, db, now, isPrivate) =>
      (await undoTogether([part], db, now, isPrivate))[0] ?? BAD,
    async redoPart(part, db, now, isPrivate) {
      const p = payloadOf(part);
      if (p.action === 'closed') return saved.redoPart(part, db, now, isPrivate);
      if (p.action === 'opened') {
        if (typeof p.url !== 'string') return BAD;
        return (await reopenAll(deps, [p as never], isPrivate))[0] ?? BAD;
      }
      if (p.action === 'space') {
        await clearActiveWorkspace(deps.api);
        return OK;
      }
      if (p.action === 'left') {
        await swapLeft(deps.db, parseLeft(p.before)?.at, parseLeft(p.after));
        return OK;
      }
      return BAD;
    },
  };
}
