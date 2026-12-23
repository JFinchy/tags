import type { ChromeApi, Tab } from '../../platform/chrome-api';
import { isDiscarded, type PickReason } from './memory-policy';

/**
 * The "flagged" marker (memory action `flag`, the default, §7.12): which open tabs Tagged suggests
 * suspending or shelving because memory is low or a window is over its budget. Nothing about the tab
 * strip changes: the flag only shows in the palette (`is:flagged`, a glyph on the row) and in the
 * Performance view and popup.
 *
 * Stored in `storage.session` (tab ids mean nothing after a browser restart). A flag counts only
 * while its tab still exists and is still loaded: a tab that was suspended meanwhile has been
 * dealt with, so it reads as unflagged without any bookkeeping.
 *
 * `dismissed` holds tabs the person said "leave these alone" about: they are not flagged again
 * until every trigger has cleared (then the list is dropped).
 */

export const FLAGGED_KEY = 'tagged.flagged';

export interface FlagState {
  /** Tab id to why it is flagged. */
  flags: Record<string, PickReason[]>;
  dismissed: number[];
}

export const EMPTY_FLAGS: FlagState = { flags: {}, dismissed: [] };

const isId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);

export function parseFlagState(raw: unknown): FlagState {
  if (typeof raw !== 'object' || raw === null) return { flags: {}, dismissed: [] };
  const r = raw as Record<string, unknown>;
  const flags: FlagState['flags'] = {};
  if (typeof r.flags === 'object' && r.flags !== null && !Array.isArray(r.flags)) {
    for (const [k, v] of Object.entries(r.flags)) {
      if (!isId(Number(k)) || !Array.isArray(v)) continue;
      const reasons = (v as unknown[]).filter(
        (x): x is PickReason => x === 'memory' || x === 'budget'
      );
      if (reasons.length > 0) flags[k] = [...new Set(reasons)];
    }
  }
  return { flags, dismissed: Array.isArray(r.dismissed) ? r.dismissed.filter(isId) : [] };
}

export async function readFlagState(api: ChromeApi): Promise<FlagState> {
  try {
    return parseFlagState((await api.storage.session.get(FLAGGED_KEY))[FLAGGED_KEY]);
  } catch {
    return { flags: {}, dismissed: [] };
  }
}

export async function writeFlagState(api: ChromeApi, state: FlagState): Promise<void> {
  try {
    if (Object.keys(state.flags).length === 0 && state.dismissed.length === 0) {
      await api.storage.session.remove(FLAGGED_KEY);
    } else await api.storage.session.set({ [FLAGGED_KEY]: state });
  } catch {
    // Session storage unavailable: the flag is cosmetic, so it is simply not shown.
  }
}

/** The ids of open, loaded tabs that are flagged right now. */
export async function flaggedTabIds(
  api: ChromeApi,
  tabs: readonly Pick<Tab, 'id' | 'discarded' | 'status'>[]
): Promise<Set<number>> {
  const { flags } = await readFlagState(api);
  const out = new Set<number>();
  for (const t of tabs) {
    if (Object.hasOwn(flags, String(t.id)) && !isDiscarded(t as Tab)) out.add(t.id);
  }
  return out;
}

/** A discard swapped a tab id: the flag follows the tab. */
export async function moveFlag(api: ChromeApi, oldId: number, newId: number): Promise<void> {
  const state = await readFlagState(api);
  const reasons = state.flags[String(oldId)];
  const dismissed = state.dismissed.includes(oldId);
  if (!reasons && !dismissed) return;
  if (reasons) {
    delete state.flags[String(oldId)];
    state.flags[String(newId)] = reasons;
  }
  if (dismissed) state.dismissed = state.dismissed.map((id) => (id === oldId ? newId : id));
  await writeFlagState(api, state);
}

/** Forgets a closed tab. */
export async function forgetFlag(api: ChromeApi, tabId: number): Promise<void> {
  const state = await readFlagState(api);
  const had = Object.hasOwn(state.flags, String(tabId));
  if (!had && !state.dismissed.includes(tabId)) return;
  delete state.flags[String(tabId)];
  state.dismissed = state.dismissed.filter((id) => id !== tabId);
  await writeFlagState(api, state);
}
