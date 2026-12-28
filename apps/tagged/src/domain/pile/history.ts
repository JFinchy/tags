import { getOrCreateSessionId } from '../../platform/session';
import { syncTitlesForPages } from '../bookmarks';
import { DATA_LOCK } from '../data/import';
import type { HistoryAdapterDeps } from '../history/adapters/tabs-adapters';
import type { HistoryAdapter, PartOutcome } from '../history/store';
import { workCollapseOptions } from '../settings';
import { removeTab } from '../stash/remove';
import { isHttpUrl, normalisedKey } from '../url-key';
import { type PileSaved, savePile, takeBackPile } from './pile';

/** One page this change opens. `tabId` is written once it is open. */
export interface PileTab {
  url: string;
  title: string;
  sessionId: string;
  tabId?: number;
}
export type PilePart = { saved: PileSaved } | PileTab;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** Undo of a pasted pile: closes the tabs it opened and takes back what it saved. */
export function createPileAdapter(deps: HistoryAdapterDeps): HistoryAdapter {
  const showing = async (p: PileTab) => {
    const key = normalisedKey(p.url);
    const same = (t: { url?: string; pendingUrl?: string }) => {
      const url = t.url || t.pendingUrl;
      return isHttpUrl(url) && normalisedKey(url) === key;
    };
    const { tabId } = p;
    if (tabId !== undefined) {
      const live = await deps.api.tabs.get(tabId).catch(() => undefined);
      return live && same(live) ? live : undefined;
    }
    // The worker stopped before it could write down the tab. No tab had this page before.
    return (await deps.api.tabs.query({})).find((t) => !t.incognito && !t.active && same(t));
  };
  return {
    locks: [DATA_LOCK],
    async undoPart(part): Promise<PartOutcome> {
      if (!isObj(part.payload)) return { status: 'failed', note: 'Malformed history entry.' };
      const p = part.payload as unknown as PilePart;
      if ('saved' in p) {
        const { kept } = await takeBackPile(deps, p.saved);
        const keys = p.saved.tagged.map((t) => t.key);
        await syncTitlesForPages(deps, keys).catch(() => undefined);
        return kept > 0
          ? { status: 'skipped', note: `Kept ${kept} that you used or changed since.` }
          : { status: 'ok' };
      }
      if (p.sessionId !== (await getOrCreateSessionId(deps.api))) {
        return { status: 'skipped', note: 'Chrome restarted: the pages it opened stay open.' };
      }
      const tab = await showing(p);
      if (!tab) return { status: 'skipped', note: 'A page was closed or changed since.' };
      return (await removeTab(deps.api, tab.id)) === 'closed'
        ? { status: 'ok' }
        : { status: 'failed', note: 'A tab could not be closed yet.' };
    },
    async redoPart(part, _db, _now, isPrivate): Promise<PartOutcome> {
      if (!isObj(part.payload)) return { status: 'failed', note: 'Malformed history entry.' };
      const p = part.payload as unknown as PilePart;
      if ('saved' in p) {
        const work = await workCollapseOptions(deps.api);
        const saved = await savePile(deps, p.saved.input, work, async () => undefined);
        await syncTitlesForPages(
          deps,
          saved.tagged.map((t) => t.key)
        ).catch(() => undefined);
        return { status: 'ok', payload: { saved } };
      }
      if (isPrivate?.(p.url) || deps.isPrivate(p.url)) {
        return { status: 'skipped', note: 'Left alone: site is private.' };
      }
      const { tabId: _, ...rest } = p;
      const sessionId = await getOrCreateSessionId(deps.api);
      if (await showing(rest)) return { status: 'skipped', note: 'That page is open already.' };
      const tab = await deps.api.tabs.create({ url: p.url, active: false });
      return { status: 'ok', payload: { ...rest, sessionId, tabId: tab.id } };
    },
  };
}
