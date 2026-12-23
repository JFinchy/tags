import type { ChromeApi } from '../../platform/chrome-api';
import { isHttpUrl, normalisedKey } from '../url-key';

/**
 * Tabs Tagged opens itself (a snapshot restore, Undo, reopening a saved page, restoring a stashed
 * group, "open in new tab") must never trigger duplicate handling: a restore deliberately puts
 * back a page that may already be open, and closing it again would undo the restore (§7.10).
 *
 * `wrap(api)` returns a ChromeApi whose `tabs.create`, `tabs.update({ url })` and `windows.create`
 * first record "Tagged is about to open this URL" and afterwards the id of the tab it got. The
 * mark is written BEFORE the call, because the browser's `tabs.onCreated` can fire before the
 * call returns. It lives in memory (the worker that opens the tab is the worker that sees the
 * event) and is mirrored to `storage.session` for a worker that restarted in between. It expires
 * after 15 seconds, so a user who opens the same URL later is treated like anyone else.
 */

export const OPENING_KEY = 'tagged.dup.opening';
export const OPENING_TTL_MS = 15_000;

interface Mark {
  count: number;
  expiresAt: number;
}

export interface OpenMarkers {
  /** A ChromeApi that marks every page Tagged opens. Use it as THE api of the worker. */
  wrap<T extends ChromeApi>(api: T): T;
  /**
   * Whether Tagged opened this tab (by id, or by a URL it announced). Consumes one URL mark, so
   * two restored tabs on one page use up two marks.
   */
  consume(tabId: number, url: string | undefined): Promise<boolean>;
  /** Whether Tagged is opening this tab now, consuming nothing (routing leaves such tabs be). */
  peek(tabId: number, url: string | undefined): boolean;
}

export function createOpenMarkers(deps: { api: ChromeApi; now: () => number }): OpenMarkers {
  const urls = new Map<string, Mark>();
  const tabIds = new Map<number, number>(); // tab id to when the exemption ends

  const prune = () => {
    const at = deps.now();
    for (const [key, mark] of urls) if (mark.expiresAt <= at) urls.delete(key);
    for (const [id, until] of tabIds) if (until <= at) tabIds.delete(id);
    while (tabIds.size > 500) tabIds.delete(tabIds.keys().next().value as number);
  };
  const mirror = () => {
    const out = Object.fromEntries([...urls].map(([k, m]) => [k, m]));
    void (
      urls.size === 0
        ? deps.api.storage.session.remove(OPENING_KEY)
        : deps.api.storage.session.set({ [OPENING_KEY]: out })
    ).catch(() => undefined);
  };
  const mark = (url: string | undefined) => {
    if (!isHttpUrl(url)) return;
    prune();
    const key = normalisedKey(url);
    const at = deps.now();
    const prev = urls.get(key);
    urls.set(key, { count: (prev?.count ?? 0) + 1, expiresAt: at + OPENING_TTL_MS });
    mirror();
  };

  return {
    wrap<T extends ChromeApi>(api: T): T {
      return {
        ...api,
        tabs: {
          ...api.tabs,
          create: async (props) => {
            mark(props.url);
            const tab = await api.tabs.create(props);
            tabIds.set(tab.id, deps.now() + OPENING_TTL_MS);
            return tab;
          },
          update: async (id, props) => {
            if (props.url !== undefined) {
              mark(props.url);
              tabIds.set(id, deps.now() + OPENING_TTL_MS);
            }
            return api.tabs.update(id, props);
          },
        },
        windows: {
          ...api.windows,
          create: async (props) => {
            mark(props?.url);
            return api.windows.create(props);
          },
        },
      };
    },
    peek(tabId, url) {
      prune();
      return tabIds.has(tabId) || (isHttpUrl(url) && urls.has(normalisedKey(url)));
    },
    async consume(tabId, url) {
      prune();
      if (tabIds.has(tabId)) return true;
      if (!isHttpUrl(url)) return false;
      const key = normalisedKey(url);
      let mark = urls.get(key);
      if (!mark) {
        // A worker that restarted since the mark was written: look in the session mirror.
        try {
          const raw = (await deps.api.storage.session.get(OPENING_KEY))[OPENING_KEY] as
            | Record<string, Mark>
            | undefined;
          const found = raw?.[key];
          if (found && found.expiresAt > deps.now()) mark = { ...found };
          if (mark) urls.set(key, mark);
        } catch {
          return false;
        }
      }
      if (!mark || mark.expiresAt <= deps.now()) return false;
      mark.count -= 1;
      if (mark.count <= 0) urls.delete(key);
      mirror();
      return true;
    },
  };
}

export async function purgePrivateOpenings(api: ChromeApi, isPrivate: (url: string) => boolean) {
  const raw = (await api.storage.session.get(OPENING_KEY))[OPENING_KEY];
  if (!raw || typeof raw !== 'object') return;
  const kept = Object.entries(raw).filter(([key]) => !isPrivate(key));
  if (kept.length === Object.keys(raw).length) return;
  if (kept.length === 0) await api.storage.session.remove(OPENING_KEY);
  else await api.storage.session.set({ [OPENING_KEY]: Object.fromEntries(kept) });
}
