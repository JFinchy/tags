import type { Tab } from '../../platform/chrome-api';
import { suspendTabs } from '../suspend';
import { gatherCandidates, type PerformanceDeps } from './candidates';
import { readFlagState, writeFlagState } from './flags';
import { canShelve, shelveUntagged } from './memory-actions';

/**
 * The three buttons on the flagged tabs in the Performance view (§7.12):
 *  - Suspend these: `suspendTabs` on every flagged tab that is still loaded;
 *  - Shelve the untagged ones: the existing Shelf close path for the flagged tabs that are untagged
 *    and ungrouped (tagged ones stay flagged, never closed);
 *  - Dismiss: clear the flags and do not flag these tabs again until every trigger has cleared.
 * Each re-reads the tabs first; a flag only names a tab, and the tab may have changed since.
 */

export type FlagAction = 'suspend' | 'shelve-untagged' | 'dismiss';
export const FLAG_ACTIONS: readonly FlagAction[] = ['suspend', 'shelve-untagged', 'dismiss'];

export interface FlagActionResult {
  summary: string;
  suspended: number;
  shelved: number;
  dismissed: number;
}

/** The site's own rules say not to unload it. */
function siteHolds(deps: PerformanceDeps, tab: Tab): boolean {
  return [tab.url, tab.pendingUrl].some(
    (url) =>
      !!url &&
      (deps.sites.isPrivateUrl(url) || deps.sites.resolve(url).fields.memory === 'keep-loaded')
  );
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export async function applyFlagAction(
  deps: PerformanceDeps,
  action: FlagAction
): Promise<FlagActionResult> {
  const { api } = deps;
  const state = await readFlagState(api);
  const flaggedIds = new Set(Object.keys(state.flags).map(Number));
  const result: FlagActionResult = { summary: '', suspended: 0, shelved: 0, dismissed: 0 };
  if (flaggedIds.size === 0) return { ...result, summary: 'Nothing is flagged.' };

  if (action === 'dismiss') {
    await writeFlagState(api, {
      flags: {},
      dismissed: [...new Set([...state.dismissed, ...flaggedIds])],
    });
    return {
      ...result,
      dismissed: flaggedIds.size,
      summary: 'Dismissed. They will not be flagged again for now.',
    };
  }

  if (action === 'suspend') {
    // Pinned, or its site set to Keep loaded or private, since it was flagged: left loaded, as
    // flagging itself would have left it. `suspendTabs` itself re-reads audible and active.
    await deps.sites.ready();
    const held = new Set(
      (await api.tabs.query({}))
        .filter((t) => flaggedIds.has(t.id) && (t.pinned || siteHolds(deps, t)))
        .map((t) => t.id)
    );
    const r = await suspendTabs(
      api,
      [...flaggedIds].filter((id) => !held.has(id)),
      {
        ...(deps.onReplaced ? { onReplaced: deps.onReplaced } : {}),
      }
    );
    result.suspended = r.suspended.length;
    const remaining = { ...state.flags };
    for (const s of r.suspended) delete remaining[String(s.tabId)];
    for (const s of r.skipped) {
      if (s.reason === 'closed' || s.reason === 'already-suspended')
        delete remaining[String(s.tabId)];
    }
    await writeFlagState(api, { flags: remaining, dismissed: state.dismissed });
    const left = r.skipped.length + held.size;
    return {
      ...result,
      summary: `Suspended ${plural(result.suspended, 'tab')}${left > 0 ? ` · skipped ${left}` : ''}`,
    };
  }

  // shelve-untagged
  const gathered = await gatherCandidates(deps, { withTagged: true });
  const picks = gathered.candidates
    .filter((c) => flaggedIds.has(c.tab.id) && canShelve(c))
    .map((c) => ({ tab: c.tab, reasons: state.flags[String(c.tab.id)] ?? [] }));
  const r = await shelveUntagged(deps, picks);
  result.shelved = r.shelved;
  const live = new Set((await api.tabs.query({})).map((t) => t.id));
  const remaining = Object.fromEntries(
    Object.entries(state.flags).filter(([id]) => live.has(Number(id)))
  );
  await writeFlagState(api, { flags: remaining, dismissed: state.dismissed });
  const kept = flaggedIds.size - r.shelved;
  return {
    ...result,
    summary:
      r.shelved === 0 && picks.length === 0
        ? 'No flagged tab can be shelved: tagged and grouped tabs are never closed this way.'
        : `Shelved ${plural(r.shelved, 'tab')}${kept > 0 ? ` · ${kept} left open` : ''}`,
  };
}
