/** "You saved this page before" (`tags-cxzb`). Held while presenting: it has the person's note. */
import type { BeenDeps } from '../domain/been/been';
import { beenHere } from '../domain/been/been';
import { hasDot, setDot } from '../domain/been/dot';
import type { Tab } from '../platform/chrome-api';

export interface BeenMessages {
  /** About the page Tagged was opened over, while its button has the dot. */
  'been.get': {
    args: Record<string, never>;
    result: { tabId: number; url: string; savedAt: number; now: number; note?: string } | null;
  };
  'been.hide': { args: { tabId: number }; result: { done: true } };
}

export function createBeenHandlers<D extends BeenDeps, C>(wire: {
  bad: () => Error;
  front: (deps: D, ctx?: C) => Promise<Tab | undefined>;
}) {
  return {
    async 'been.get'(_raw: unknown, deps: D, ctx?: C) {
      const tab = await wire.front(deps, ctx);
      if (!tab || !(await hasDot(deps.api, tab.id))) return null;
      const page = await beenHere(deps, tab);
      if (!page) {
        // Removed since, or its site is private now.
        await setDot(deps.api, tab.id, false);
        return null;
      }
      return {
        tabId: tab.id,
        url: tab.url || tab.pendingUrl || '',
        savedAt: page.createdAt,
        now: deps.now(),
        ...(page.note ? { note: page.note } : {}),
      };
    },
    async 'been.hide'(raw: unknown, deps: D) {
      const id = (raw as { tabId?: unknown } | null)?.tabId;
      if (!Number.isInteger(id)) throw wire.bad();
      await setDot(deps.api, id as number, false).catch(() => undefined);
      return { done: true as const };
    },
  };
}
