/**
 * The `ai.*` and `tidy.*` runtime messages (M4-3a). Settings and Tidy are full-tab only; tag
 * suggestions and summaries are also for the tag editor in the popup and popover. No reply ever
 * carries the API key.
 */

import type { AiProblem } from '../domain/ai/local';
import { parseLocalUrl } from '../domain/ai/loopback';
import type { AiService, AiStatus, SummaryState, TagSuggestions } from '../domain/ai/service';
import { type AiServer, AiSettingsError, type AiSettingsPatch } from '../domain/ai/settings';
import {
  applyTidy,
  applyTidyWindows,
  type GroupableWindows,
  groupableWindows,
  MAX_TIDY_TABS,
  planTidy,
  planTidyWindows,
  type TidyChoice,
  type TidyDeps,
  type TidyMode,
  type TidyPlan,
  type TidyResult,
  type TidyWindowChoice,
} from '../domain/ai/tidy';
import { TIDY_UNDO_KEY, type TidyMade } from '../domain/ai/tidy-undo';
import { UNDO_META_KEY, type UndoRecord } from '../domain/bulk/close';
import { learnedRuleFor } from '../domain/context/learned';
import {
  GROUP_UNDO_META_KEY,
  type GroupUndoRecord,
  type GroupUndoResult,
  undoGrouping,
} from '../domain/groups/arrange';
import { getOrCreateSessionId } from '../platform/session';
import { markHistoryUndoneById, recordHistorySafe } from './history-wire';

export interface AiMessages {
  'ai.status': { args: Record<string, never>; result: AiStatus | null };
  /** `error` names the refused field (`address`, `key`, `model`); nothing is stored then. */
  'ai.set': { args: AiSettingsPatch; result: { status: AiStatus | null; error?: string } };
  'ai.models': {
    args: Record<string, never>;
    /** `hidden` counts models left out because they run on someone else's computer. */
    result: { models: string[]; hidden: number; problem?: AiProblem };
  };
  'ai.suggestTags': {
    args: { url: string; title: string; kind: 'similar' | 'model'; requestId?: string };
    result: TagSuggestions;
  };
  'ai.summary': { args: { url: string }; result: SummaryState };
  'ai.summarise': { args: { url: string; requestId?: string }; result: SummaryState };
  'ai.cancel': { args: { requestId: string }; result: { cancelled: true } };
  'tidy.plan': { args: { requestId?: string }; result: TidyPlan };
  'tidy.apply': {
    args: { windowId: number; mode: TidyMode; groups: TidyChoice[] };
    result: TidyResult;
  };
  'tidy.undo': { args: { id: string }; result: { summary: string } };
  /** Every ordinary window, each grouped on its own, under one Undo. */
  'tidy.planAll': {
    args: { requestId?: string };
    result: { plans: Extract<TidyPlan, { status: 'ok' }>[] };
  };
  /** Which ordinary windows have loose tabs to group, for the setup's choice. */
  'tidy.windows': { args: Record<string, never>; result: GroupableWindows };
  'tidy.applyAll': { args: { windows: TidyWindowChoice[] }; result: TidyResult };
}

export interface AiHandlerHelpers<C, D> {
  bad: () => Error;
  requireFullTab: (ctx?: C) => void;
  windowOf: (deps: D, ctx?: C) => Promise<number | undefined>;
  /** The surface that asked sits in a private window, or `url` is only open in one. */
  fromPrivate: (deps: D, ctx: C | undefined, url: string) => Promise<boolean>;
}

type Deps = TidyDeps & { ai?: AiService; meaning?: TidyDeps['meaning'] };
type Args = Record<string, unknown>;

const SERVERS: AiServer[] = ['off', 'ollama', 'lmstudio', 'custom'];
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;

function undoSummary(r: GroupUndoResult): string {
  return r.status === 'expired'
    ? 'Nothing left to undo.'
    : `Ungrouped ${r.ungrouped} ${r.ungrouped === 1 ? 'tab' : 'tabs'}`;
}

/** A Tidy that made groups, in one window or in all of them. */
async function recordGrouped(
  deps: { api: Deps['api']; db: Deps['db']; now: () => number },
  id: string
): Promise<void> {
  const groupUndo = (await deps.db.meta.get(GROUP_UNDO_META_KEY))?.value as
    | GroupUndoRecord
    | undefined;
  if (groupUndo?.id !== id) return;
  const sessionId = await getOrCreateSessionId(deps.api);
  await recordHistorySafe(deps.db, {
    id,
    kind: 'tidy.apply',
    label: 'Tidied tabs',
    place: 'popup',
    at: deps.now(),
    parts: [{ id: 'td-0', payload: { mode: 'group', sessionId, groupUndo } }],
  });
}

export function createAiHandlers<C, D extends Deps>(helpers: AiHandlerHelpers<C, D>) {
  const { bad } = helpers;

  function object(raw: unknown, keys: string[]): Args {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw bad();
    if (Object.keys(raw).some((k) => !keys.includes(k))) throw bad();
    return raw as Args;
  }
  const text = (v: unknown, max: number): string => {
    if (!isText(v, max)) throw bad();
    return v;
  };
  const requestId = (v: unknown): string | undefined =>
    v === undefined ? undefined : text(v, 100);

  function choices(raw: unknown): TidyChoice[] {
    if (!Array.isArray(raw) || raw.length > MAX_TIDY_TABS) throw bad();
    const seen = new Set<number>();
    return raw.map((g) => {
      const group = object(g, ['name', 'tabs']);
      if (!Array.isArray(group.tabs) || group.tabs.length > MAX_TIDY_TABS) throw bad();
      return {
        name: text(group.name, 200),
        tabs: group.tabs.map((t) => {
          const tab = object(t, ['tabId', 'url']);
          const tabId = tab.tabId;
          if (!Number.isSafeInteger(tabId) || seen.has(tabId as number)) throw bad();
          seen.add(tabId as number);
          return { tabId: tabId as number, url: text(tab.url, 100_000) };
        }),
      };
    });
  }

  const withRules = (deps: D) => {
    const ruleFor: TidyDeps['ruleFor'] = async ({ url }) =>
      (await learnedRuleFor(deps.db, url, (u) => deps.sites.isPrivateUrl(u))).group;
    return { ...deps, ruleFor };
  };

  return {
    async 'ai.status'(raw: unknown, deps: D, ctx?: C) {
      helpers.requireFullTab(ctx);
      object(raw, []);
      return (await deps.ai?.status()) ?? null;
    },

    async 'ai.set'(raw: unknown, deps: D, ctx?: C) {
      helpers.requireFullTab(ctx);
      const args = object(raw, ['server', 'url', 'model', 'apiKey']);
      if (args.server !== undefined && !SERVERS.includes(args.server as AiServer)) throw bad();
      for (const key of ['url', 'model', 'apiKey']) {
        if (args[key] !== undefined) text(args[key], 1000);
      }
      if (typeof args.url === 'string' && !parseLocalUrl(args.url)) {
        return { status: (await deps.ai?.status()) ?? null, error: 'address' };
      }
      let error: string | undefined;
      try {
        await deps.ai?.set(args as AiSettingsPatch);
      } catch (e) {
        if (!(e instanceof AiSettingsError)) throw e;
        error = e.message;
      }
      return { status: (await deps.ai?.status()) ?? null, ...(error ? { error } : {}) };
    },

    async 'ai.models'(raw: unknown, deps: D, ctx?: C) {
      helpers.requireFullTab(ctx);
      object(raw, []);
      return (await deps.ai?.models()) ?? { models: [], hidden: 0 };
    },

    async 'ai.suggestTags'(raw: unknown, deps: D, ctx?: C) {
      const args = object(raw, ['url', 'title', 'kind', 'requestId']);
      if (args.kind !== 'similar' && args.kind !== 'model') throw bad();
      const url = text(args.url, 8192);
      const title = text(args.title, 2000);
      if (await helpers.fromPrivate(deps, ctx, url)) return { tags: [] };
      return (
        (await deps.ai?.suggestTags(url, title, args.kind, requestId(args.requestId))) ?? {
          tags: [],
        }
      );
    },

    async 'ai.summary'(raw: unknown, deps: D, ctx?: C) {
      const url = text(object(raw, ['url']).url, 8192);
      if (await helpers.fromPrivate(deps, ctx, url)) return { available: false };
      return (await deps.ai?.summary(url)) ?? { available: false };
    },

    async 'ai.summarise'(raw: unknown, deps: D, ctx?: C) {
      const args = object(raw, ['url', 'requestId']);
      const url = text(args.url, 8192);
      if (await helpers.fromPrivate(deps, ctx, url)) return { available: false };
      return (await deps.ai?.summarise(url, requestId(args.requestId))) ?? { available: false };
    },

    async 'ai.cancel'(raw: unknown, deps: D) {
      deps.ai?.cancel(text(object(raw, ['requestId']).requestId, 100));
      return { cancelled: true as const };
    },

    async 'tidy.plan'(raw: unknown, deps: D, ctx?: C) {
      helpers.requireFullTab(ctx);
      const args = object(raw, ['requestId']);
      const windowId = await helpers.windowOf(deps, ctx);
      if (windowId === undefined) return { status: 'nothing' as const, reason: 'no-groups' };
      return planTidy(withRules(deps), windowId, requestId(args.requestId));
    },

    async 'tidy.apply'(raw: unknown, deps: D, ctx?: C) {
      helpers.requireFullTab(ctx);
      const args = object(raw, ['windowId', 'mode', 'groups']);
      if (!Number.isSafeInteger(args.windowId)) throw bad();
      if (args.mode !== 'group' && args.mode !== 'stash') throw bad();
      const result = await applyTidy(
        deps,
        args.windowId as number,
        args.mode,
        choices(args.groups)
      );
      if ('undo' in result && result.undo) {
        if (args.mode === 'group') await recordGrouped(deps, result.undo.id);
        else {
          const sessionId = await getOrCreateSessionId(deps.api);
          const bulkUndo = (await deps.db.meta.get(UNDO_META_KEY))?.value as UndoRecord | undefined;
          const tidyMade = (await deps.db.meta.get(TIDY_UNDO_KEY))?.value as TidyMade | undefined;
          if (bulkUndo || tidyMade) {
            await recordHistorySafe(deps.db, {
              id: result.undo.id,
              kind: 'tidy.apply',
              label: 'Tidied tabs',
              place: 'popup',
              at: deps.now(),
              parts: [
                {
                  id: 'td-0',
                  payload: {
                    mode: 'stash',
                    sessionId,
                    ...(bulkUndo ? { closedTabs: bulkUndo.tabs } : {}),
                    ...(tidyMade ? { tidyMade } : {}),
                  },
                },
              ],
            });
          }
        }
      }
      return result;
    },

    async 'tidy.planAll'(raw: unknown, deps: D, ctx?: C) {
      helpers.requireFullTab(ctx);
      const args = object(raw, ['requestId']);
      return {
        plans: await planTidyWindows(withRules(deps), requestId(args.requestId)),
      };
    },

    async 'tidy.windows'(raw: unknown, deps: D, ctx?: C) {
      helpers.requireFullTab(ctx);
      object(raw, []);
      return groupableWindows(deps, await helpers.windowOf(deps, ctx));
    },

    async 'tidy.applyAll'(raw: unknown, deps: D, ctx?: C) {
      helpers.requireFullTab(ctx);
      const list = object(raw, ['windows']).windows;
      if (!Array.isArray(list) || list.length > 100) throw bad();
      const windows = list.map((w) => {
        const { windowId, groups } = object(w, ['windowId', 'groups']);
        if (!Number.isSafeInteger(windowId)) throw bad();
        return { windowId: windowId as number, groups: choices(groups) };
      });
      const result = await applyTidyWindows(deps, windows);
      if (result.undo) await recordGrouped(deps, result.undo.id).catch(() => undefined);
      return result;
    },

    async 'tidy.undo'(raw: unknown, deps: D, ctx?: C) {
      helpers.requireFullTab(ctx);
      const id = text(object(raw, ['id']).id, 100);
      const r = await undoGrouping(deps, id);
      // Too late here can still be in time for History, so the step stays as it is.
      if (r.status === 'undone') await markHistoryUndoneById(deps.db, deps.locks, id, deps.now());
      return { summary: undoSummary(r) };
    },
  };
}
