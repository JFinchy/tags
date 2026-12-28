import type { TagColor, TaggedDb } from '../domain/db';
import { readRunning } from '../domain/project/run';
import type { SiteLookup } from '../domain/sites/registry';
import type { tagPage } from '../domain/tags';
import { effectiveColors, tagCovers } from '../domain/tags/match';
import { fold } from '../domain/tags/names';
import {
  collectPages,
  conflictingTags,
  deleteWorkspace,
  type Elsewhere,
  findByName,
  groupOfWorkspace,
  InvalidWorkspaceError,
  linkGroup,
  listWorkspaces,
  type MatchResult,
  matchWorkspace,
  type OpenWorkspaceResult,
  ownGroups,
  pendingRenames,
  placeOf,
  pushToGroups,
  type RenameOffer,
  readLinks,
  resolveRename,
  saveWorkspace,
  syncLinks,
  validateWorkspaceInput,
  type Workspace,
  type WorkspaceInput,
  type WorkspacePage,
} from '../domain/workspaces';
import { noteLeaving } from '../domain/workspaces/left';
import { WORKSPACE_LOCK } from '../domain/workspaces/links';
import {
  type ActiveWorkspaceState,
  clearActiveWorkspace,
  readActiveWorkspace,
  type SwitchWorkspaceResult,
  switchWorkspace,
} from '../domain/workspaces/switch';
import type { ChromeApi } from '../platform/chrome-api';
import type { LockManager } from '../platform/locks';
import type { Place } from './access';
import { openRecorded } from './closed-steps';
import { recordHistorySafe } from './history-wire';

/** The `workspaces.*` runtime messages. Editing is full-tab only; opening is for the palette too. */
export interface PreviewPage {
  title: string;
  url: string;
  open: boolean;
}

export interface WorkspacePreview {
  matched: PreviewPage[];
  bumped: Array<PreviewPage & { because: string[] }>;
  /** Tags in both lists. */
  conflicts: string[];
  /** Excluded names that no tag has, so they keep nothing out. */
  emptyExcludes: string[];
  /** There are more matches than the rows here. */
  truncated: boolean;
}

export interface WorkspaceView extends Omit<Workspace, 'steps' | 'lastRun'> {
  /** It has steps: how many, and how many are done of the run that is going. */
  steps?: { total: number; done?: number };
  preview: WorkspacePreview;
  /** It has a tab group right now. */
  grouped: boolean;
  elsewhere: Elsewhere[];
  /** Unlinked groups with this name, for "Link to workspace". */
  linkable: number[];
}

export interface WorkspaceMessages {
  'workspaces.list': {
    args: Record<string, never>;
    result: {
      workspaces: WorkspaceView[];
      renames: RenameOffer[];
      tagColors: Record<string, TagColor>;
    };
  };
  'workspaces.preview': {
    args: { include: string[]; exclude: string[] };
    result: WorkspacePreview;
  };
  'workspaces.save': { args: { id?: string } & WorkspaceInput; result: { id: string } };
  'workspaces.delete': {
    args: { id: string };
    result: { deleted: boolean; groupIds: number[]; historyId?: string };
  };
  'workspaces.open': {
    args: { id: string; where?: 'group' | 'window'; confirm?: string; add?: boolean };
    result: OpenWorkspaceResult;
  };
  'workspaces.link': { args: { id: string; groupId: number }; result: { linked: boolean } };
  'workspaces.renameResolve': {
    args: { groupId: number; action: 'rename' | 'unlink' };
    result: { resolved: true };
  };
  'workspaces.switch': {
    args: { id: string; acknowledge?: boolean };
    result: SwitchWorkspaceResult;
  };
  'workspaces.active': {
    args: Record<string, never>;
    result: { active?: ActiveWorkspaceState };
  };
  'workspaces.leave': {
    args: Record<string, never>;
    result: { active: undefined };
  };
}

export type TagDeps = Parameters<typeof tagPage>[3];

export type WorkspaceHandlerDeps = TagDeps & {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  sites: SiteLookup;
};

const PREVIEW_LIMIT = 200;

const row = (p: WorkspacePage): PreviewPage => ({
  title: p.title,
  url: p.url,
  open: p.tab !== undefined,
});

function previewOf(
  def: Pick<WorkspaceInput, 'include' | 'exclude'>,
  m: MatchResult<WorkspacePage>,
  tags: ReadonlyArray<{ name: string }>
): WorkspacePreview {
  return {
    matched: m.matched.slice(0, PREVIEW_LIMIT).map(row),
    bumped: m.bumped.slice(0, PREVIEW_LIMIT).map((b) => ({ ...row(b.item), because: b.because })),
    conflicts: conflictingTags(def),
    emptyExcludes: def.exclude.filter((term) => !tags.some((t) => tagCovers(term, t.name))),
    truncated: m.matched.length > PREVIEW_LIMIT,
  };
}

const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 100;

export function createWorkspaceHandlers<C extends { senderTabId?: number; place?: Place }>(guards: {
  bad: () => Error;
  requireFullTab: (ctx: C | undefined) => void;
  /** The window the request came from. */
  windowOf: (deps: WorkspaceHandlerDeps, ctx: C | undefined) => Promise<number | undefined>;
}) {
  const { bad, requireFullTab, windowOf } = guards;
  const object = (raw: unknown): Record<string, unknown> => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw bad();
    return raw as Record<string, unknown>;
  };
  const invalid = (e: unknown): never => {
    throw e instanceof InvalidWorkspaceError ? bad() : e;
  };
  return {
    async 'workspaces.list'(_raw: unknown, deps: WorkspaceHandlerDeps, ctx?: C) {
      requireFullTab(ctx);
      const renames = await pendingRenames(deps);
      const [all, pages, tags, windowId] = await Promise.all([
        listWorkspaces(deps.db),
        collectPages(deps.api, deps.db, deps.sites),
        deps.db.tags.toArray(),
        windowOf(deps, ctx),
      ]);
      const [groups, links] = await Promise.all([ownGroups(deps.api), readLinks(deps.api)]);
      const workspaces: WorkspaceView[] = [];
      const isPrivate = (url: string) => deps.sites.isPrivateUrl(url);
      const running = await readRunning(deps.db, isPrivate);
      for (const { steps, lastRun: _, ...w } of all) {
        const total = steps?.filter((s) => !isPrivate(s.url)).length ?? 0;
        const done = running?.workspace.id === w.id ? { done: running.done } : {};
        const m = matchWorkspace(w, pages);
        const group = await groupOfWorkspace(deps, w);
        workspaces.push({
          ...w,
          ...(total > 0 ? { steps: { total, ...done } } : {}),
          preview: previewOf(w, m, tags),
          grouped: group !== undefined,
          linkable: group
            ? []
            : groups
                .filter((g) => !links[g.id] && fold((g.title ?? '').trim()) === w.key)
                .map((g) => g.id),
          elsewhere: await placeOf(
            deps,
            m.matched.filter((p) => p.tab && p.tab.groupId !== group?.id),
            windowId
          ),
        });
      }
      return {
        workspaces,
        renames,
        tagColors: effectiveColors(tags),
      };
    },
    async 'workspaces.preview'(raw: unknown, deps: WorkspaceHandlerDeps, ctx?: C) {
      requireFullTab(ctx);
      const args = object(raw);
      let def: WorkspaceInput;
      try {
        def = validateWorkspaceInput({ ...args, name: 'preview', color: 'grey' });
      } catch (e) {
        return invalid(e);
      }
      const pages = await collectPages(deps.api, deps.db, deps.sites);
      return previewOf(def, matchWorkspace(def, pages), await deps.db.tags.toArray());
    },
    async 'workspaces.save'(raw: unknown, deps: WorkspaceHandlerDeps, ctx?: C) {
      requireFullTab(ctx);
      const args = object(raw);
      if (args.id !== undefined && !isId(args.id)) throw bad();
      let saved: Workspace;
      const before = args.id === undefined ? undefined : await deps.db.workspaces.get(args.id);
      try {
        const input = validateWorkspaceInput(args);
        const taken = await findByName(deps.db, input.name);
        if (taken && taken.id !== args.id) throw bad();
        saved = await saveWorkspace(deps.db, input, deps.now(), args.id as string | undefined);
      } catch (e) {
        return invalid(e);
      }
      if (before) await pushToGroups(deps, before, saved);
      await syncLinks(deps);
      return { id: saved.id };
    },
    async 'workspaces.delete'(raw: unknown, deps: WorkspaceHandlerDeps, ctx?: C) {
      requireFullTab(ctx);
      const { id } = object(raw);
      if (!isId(id)) throw bad();
      const before = await deps.db.workspaces.get(id);
      const res = await deleteWorkspace(deps, id);
      if (res.deleted && before) {
        const history = await recordHistorySafe(deps.db, {
          kind: 'workspaces.delete',
          label: `Deleted workspace "${before.name}"`,
          place: ctx?.place ?? 'page',
          at: deps.now(),
          parts: [{ id: 'ws-0', payload: { workspace: before } }],
        });
        return history ? { ...res, historyId: history.id } : res;
      }
      return res;
    },
    async 'workspaces.open'(raw: unknown, deps: WorkspaceHandlerDeps, ctx?: C) {
      const { id, where, confirm, add } = object(raw);
      if (!isId(id)) throw bad();
      if (where !== undefined && where !== 'group' && where !== 'window') throw bad();
      if (confirm !== undefined && !isId(confirm)) throw bad();
      if (add !== undefined && typeof add !== 'boolean') throw bad();
      return openRecorded(deps, ctx?.place, id, {
        windowId: await windowOf(deps, ctx),
        where,
        confirm: confirm as string | undefined,
        add: add as boolean | undefined,
      });
    },
    async 'workspaces.link'(raw: unknown, deps: WorkspaceHandlerDeps, ctx?: C) {
      requireFullTab(ctx);
      const { id, groupId } = object(raw);
      if (!isId(id) || !Number.isSafeInteger(groupId)) throw bad();
      return { linked: await linkGroup(deps, id, groupId as number) };
    },
    async 'workspaces.renameResolve'(raw: unknown, deps: WorkspaceHandlerDeps, ctx?: C) {
      requireFullTab(ctx);
      const { groupId, action } = object(raw);
      if (!Number.isSafeInteger(groupId) || (action !== 'rename' && action !== 'unlink')) {
        throw bad();
      }
      try {
        await resolveRename(deps, groupId as number, action);
      } catch (e) {
        return invalid(e);
      }
      return { resolved: true as const };
    },
    async 'workspaces.switch'(raw: unknown, deps: WorkspaceHandlerDeps, ctx?: C) {
      const { id, acknowledge } = object(raw);
      if (!isId(id)) throw bad();
      if (acknowledge !== undefined && typeof acknowledge !== 'boolean') throw bad();
      return switchWorkspace(
        {
          api: deps.api,
          db: deps.db,
          locks: deps.locks,
          now: deps.now,
          sites: deps.sites,
          isPrivate: (u) => deps.sites.isPrivateUrl(u),
        },
        id,
        {
          windowId: await windowOf(deps, ctx),
          acknowledge: acknowledge === true,
          place: ctx?.place ?? 'page',
        }
      );
    },
    async 'workspaces.active'(_raw: unknown, deps: WorkspaceHandlerDeps) {
      const active = await readActiveWorkspace(deps.api);
      return active ? { active } : {};
    },
    async 'workspaces.leave'(_raw: unknown, deps: WorkspaceHandlerDeps, ctx?: C) {
      const windowId = await windowOf(deps, ctx).catch(() => undefined);
      await deps.locks.request(WORKSPACE_LOCK, async () => {
        const active = await readActiveWorkspace(deps.api);
        await clearActiveWorkspace(deps.api);
        if (active) await noteLeaving(deps, active.id, active.windowId ?? windowId);
      });
      return { active: undefined };
    },
  };
}
