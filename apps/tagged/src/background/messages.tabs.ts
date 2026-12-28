import {
  buildTabList,
  TAB_LIST_FILTERS,
  TAB_LIST_SORTS,
  type TabListDeps,
  type TabListFilter,
  type TabListSort,
  type TabsListArgs,
  type TabsListResult,
} from '../domain/tabs/list';

export interface TabsMessages {
  'tabs.list': {
    args: TabsListArgs;
    result: TabsListResult;
  };
}

const ALLOWED_KEYS = new Set([
  'filter',
  'sort',
  'query',
  'chips',
  'tag',
  'excludeTags',
  'workspaceId',
  'includeSaved',
  'inWorkspace',
  'onlyWorkspace',
  'savedOffset',
  'savedLimit',
]);

export function createTabsHandlers<Ctx>(guards: {
  bad: () => Error;
  requirePage: (ctx: Ctx | undefined) => void;
}) {
  const { bad, requirePage } = guards;
  return {
    async 'tabs.list'(raw: unknown, deps: TabListDeps, ctx?: Ctx): Promise<TabsListResult> {
      requirePage(ctx);
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw bad();
      const obj = raw as Record<string, unknown>;
      for (const k of Object.keys(obj)) {
        if (!ALLOWED_KEYS.has(k)) throw bad();
      }
      const args: TabsListArgs = {};
      if (obj.filter !== undefined) {
        if (!(TAB_LIST_FILTERS as readonly unknown[]).includes(obj.filter)) throw bad();
        args.filter = obj.filter as TabListFilter;
      }
      if (obj.sort !== undefined) {
        if (!(TAB_LIST_SORTS as readonly unknown[]).includes(obj.sort)) throw bad();
        args.sort = obj.sort as TabListSort;
      }
      if (obj.query !== undefined) {
        if (typeof obj.query !== 'string' || obj.query.length > 10_000) throw bad();
        args.query = obj.query;
      }
      if (obj.chips !== undefined) {
        if (
          !Array.isArray(obj.chips) ||
          obj.chips.length > 20 ||
          !obj.chips.every((c) => typeof c === 'string' && c.length <= 200)
        ) {
          throw bad();
        }
        args.chips = obj.chips as string[];
      }
      if (obj.tag !== undefined) {
        if (typeof obj.tag !== 'string' || obj.tag.length > 200) throw bad();
        args.tag = obj.tag;
      }
      if (obj.excludeTags !== undefined) {
        if (
          !Array.isArray(obj.excludeTags) ||
          obj.excludeTags.length > 40 ||
          !obj.excludeTags.every((t) => typeof t === 'string' && t.length <= 200)
        ) {
          throw bad();
        }
        args.excludeTags = obj.excludeTags as string[];
      }
      if (obj.workspaceId !== undefined) {
        if (typeof obj.workspaceId !== 'string' || obj.workspaceId.length > 100) throw bad();
        args.workspaceId = obj.workspaceId;
      }
      if (obj.includeSaved !== undefined) {
        if (typeof obj.includeSaved !== 'boolean') throw bad();
        args.includeSaved = obj.includeSaved;
      }
      if (obj.inWorkspace !== undefined) {
        if (typeof obj.inWorkspace !== 'string' || obj.inWorkspace.length > 100) throw bad();
        args.inWorkspace = obj.inWorkspace;
      }
      if (obj.onlyWorkspace !== undefined) {
        if (typeof obj.onlyWorkspace !== 'boolean') throw bad();
        args.onlyWorkspace = obj.onlyWorkspace;
      }
      if (obj.savedOffset !== undefined) {
        if (
          typeof obj.savedOffset !== 'number' ||
          !Number.isInteger(obj.savedOffset) ||
          obj.savedOffset < 0
        ) {
          throw bad();
        }
        args.savedOffset = obj.savedOffset;
      }
      if (obj.savedLimit !== undefined) {
        if (
          typeof obj.savedLimit !== 'number' ||
          !Number.isInteger(obj.savedLimit) ||
          obj.savedLimit < 1 ||
          obj.savedLimit > 500
        ) {
          throw bad();
        }
        args.savedLimit = obj.savedLimit;
      }
      return buildTabList(deps, args);
    },
  };
}
