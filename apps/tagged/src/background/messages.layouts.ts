import type { TaggedDb } from '../domain/db';
import { canSplit, splitIdOf } from '../domain/layouts/panes';
import {
  type BesideTarget,
  type LayoutResult,
  openBeside,
  replacePane,
} from '../domain/layouts/split';
import { type ChromeApi, TAB_GROUP_ID_NONE, type Tab } from '../platform/chrome-api';
import type { LockManager } from '../platform/locks';
import { getOrCreateSessionId } from '../platform/session';
import { recordHistorySafe } from './history-wire';
import { openArchivePage } from './open';

/** The `layouts.*` runtime messages: putting a palette result beside the current tab (§7.15). */
export interface LayoutMessages {
  'layouts.state': {
    args: Record<string, never>;
    /** `canReplace`: the current tab is in a split the browser lets us change. */
    result: {
      canSplit: boolean;
      canReplace: boolean;
      currentTabId?: number;
      /** The window of the current tab: rows there say "This window". */
      currentWindowId?: number;
    };
  };
  'layouts.openBeside': {
    /** An open tab (`tabId`) or a saved page (`key`). `replace`: put it in the other pane. */
    args: { tabId?: number; key?: string; replace?: boolean };
    result: { done: boolean; summary: string };
  };
}

interface LayoutHandlerDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  isPrivate: (url: string) => boolean;
}

export function createLayoutHandlers<Ctx, D extends LayoutHandlerDeps>(options: {
  current: (deps: D, ctx?: Ctx) => Promise<Tab | undefined>;
  badRequest: () => Error;
}) {
  return {
    async 'layouts.state'(_raw: unknown, deps: D, ctx?: Ctx) {
      const tab = await options.current(deps, ctx);
      const can = canSplit(deps.api);
      return {
        canSplit: can,
        canReplace: !!tab && can && splitIdOf(tab) !== undefined,
        ...(tab ? { currentTabId: tab.id, currentWindowId: tab.windowId } : {}),
      };
    },
    async 'layouts.openBeside'(raw: unknown, deps: D, ctx?: Ctx) {
      const args = (raw ?? {}) as { tabId?: unknown; key?: unknown; replace?: unknown };
      const byTab = Number.isSafeInteger(args.tabId) && args.key === undefined;
      const byKey =
        typeof args.key === 'string' && args.key.length <= 8192 && args.tabId === undefined;
      if ((!byTab && !byKey) || (args.replace !== undefined && typeof args.replace !== 'boolean')) {
        throw options.badRequest();
      }
      const current = await options.current(deps, ctx);
      if (!current) return { done: false, summary: 'No tab to open it beside.' };
      const run = args.replace === true ? replacePane : openBeside;
      const beside = (target: BesideTarget) => run(deps, current.id, target);
      const reply = (r: LayoutResult) => ({
        done: r.status === 'done' || r.status === 'windows',
        summary: r.summary,
      });
      const besideTab = async (tabId: number) => {
        const was = await deps.api.tabs.get(tabId);
        const res = await beside({ tabId: was.id });
        if ((res.status === 'done' || res.status === 'windows') && res.tabId !== undefined) {
          const sessionId = await getOrCreateSessionId(deps.api);
          await recordHistorySafe(deps.db, {
            kind: 'layouts.change',
            // No titles: one may belong to a private site, now or later.
            label:
              args.replace === true ? 'Replaced the other pane' : 'Opened a tab beside another',
            place: 'dialog',
            at: deps.now(),
            parts: [
              {
                id: 'ly-0',
                payload: {
                  sessionId,
                  kind: 'split',
                  splitViewId: splitIdOf(await deps.api.tabs.get(was.id)),
                  moved: {
                    tabId: was.id,
                    windowId: was.windowId,
                    index: was.index,
                    grouped: (was.groupId ?? TAB_GROUP_ID_NONE) !== TAB_GROUP_ID_NONE,
                  },
                },
              },
            ],
          });
        }
        return reply(res);
      };
      if (byTab) return besideTab(args.tabId as number);

      // A saved page: the URL comes from our own records, as when it is opened any other way.
      const outcome: { r?: LayoutResult } = {};
      const page = await deps.db.pages.get(args.key as string);
      const title = page?.title;
      const opened = await openArchivePage(
        { api: deps.api, db: deps.db, now: deps.now, isPrivate: deps.isPrivate },
        args.key as string,
        {
          active: false,
          create: async (url) => {
            const r = await beside({ url, ...(title ? { title } : {}) });
            outcome.r = r;
            if (r.tabId === undefined) throw new NotOpened();
            return deps.api.tabs.get(r.tabId);
          },
        }
      ).catch((e) => {
        if (e instanceof NotOpened) return undefined;
        throw e;
      });
      if (outcome.r) {
        const { tabId } = outcome.r;
        if (tabId !== undefined && page && !deps.isPrivate(page.url)) {
          await recordHistorySafe(deps.db, {
            kind: 'layouts.change',
            label: 'Opened a saved page beside a tab',
            place: 'dialog',
            at: deps.now(),
            urls: [page.url],
            isPrivate: deps.isPrivate,
            parts: [
              {
                id: 'ly-0',
                payload: {
                  sessionId: await getOrCreateSessionId(deps.api),
                  kind: 'opened',
                  opened: { tabId, url: page.url },
                },
              },
            ],
          });
        }
        return reply(outcome.r);
      }
      if (opened?.status === 'jumped') return besideTab(opened.tabId);
      return { done: false, summary: 'That page could not be opened.' };
    },
  };
}

class NotOpened extends Error {}
