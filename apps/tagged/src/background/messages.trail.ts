/** Why a page is open (`tags-te99`). Held while presenting: it names pages that may be hidden. */
import { focusTab } from '../domain/mru';
import { buildTrail, type Trail, type TrailDeps, trailUrl } from '../domain/trail/trail';
import { isHttpUrl, normalisedKey } from '../domain/url-key';
import type { Tab } from '../platform/chrome-api';
import { openArchivePage } from './open';

export interface TrailMessages {
  /** Without `url`: the page Tagged was opened over. `null`: not a page that may be shown. */
  'trail.get': { args: { url?: string; tabId?: number }; result: Trail | null };
  /** Opens a page of a trail, or goes to it. */
  'trail.open': { args: { key: string }; result: { tabId: number } };
}

type Deps = TrailDeps & { sites: { ready(): Promise<void> } };

export function createTrailHandlers<D extends Deps, C>(wire: {
  bad: () => Error;
  gone: () => Error;
  /** The page Tagged was opened over. */
  front: (deps: D, ctx?: C) => Promise<Tab | undefined>;
}) {
  const object = (raw: unknown): Record<string, unknown> => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw wire.bad();
    return raw as Record<string, unknown>;
  };
  const text = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= 8192;
  return {
    async 'trail.get'(raw: unknown, deps: D, ctx?: C): Promise<Trail | null> {
      const { url, tabId } = object(raw);
      if (url !== undefined && !text(url)) throw wire.bad();
      if (tabId !== undefined && !Number.isInteger(tabId)) throw wire.bad();
      await deps.sites.ready();
      if (url === undefined) {
        const tab = await wire.front(deps, ctx);
        return tab
          ? buildTrail(deps, { url: tab.url || tab.pendingUrl || '', tabId: tab.id })
          : null;
      }
      return buildTrail(deps, { url, ...(tabId === undefined ? {} : { tabId: tabId as number }) });
    },
    async 'trail.open'(raw: unknown, deps: D): Promise<{ tabId: number }> {
      const { key } = object(raw);
      if (!text(key)) throw wire.bad();
      await deps.sites.ready();
      const saved = await openArchivePage(deps, key);
      if ('tabId' in saved) return { tabId: saved.tabId };
      const url = await trailUrl(deps, key);
      if (!url) throw wire.gone();
      const open = (await deps.api.tabs.query({})).find((t) => {
        const at = t.url || t.pendingUrl || '';
        return isHttpUrl(at) && normalisedKey(at) === key;
      });
      if (open) await focusTab(deps.api, open.id);
      return { tabId: (open ?? (await deps.api.tabs.create({ url, active: true }))).id };
    },
  };
}
