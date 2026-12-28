import { listCommands, parseOpenWorkspaceId } from '../domain/commands/catalog';
import type { TaggedDb } from '../domain/db';
import {
  asideCount,
  awayCount,
  bringBack,
  type PutAwayDeps,
  planPutAway,
  putAway,
} from '../domain/presenting/put-away';
import { buildTabList, type TabListDeps } from '../domain/tabs/list';
import { tagCovers } from '../domain/tags/match';
import {
  createVisibilityFilter,
  type PresentingState,
  readPresentingState,
  writePresentingState,
} from '../domain/visibility/filter';
import { listWorkspaces } from '../domain/workspaces';
import type { ChromeApi } from '../platform/chrome-api';
import { ACCESS } from './access';
import type { MessageMap, MessageOp } from './messages';

/**
 * WHAT MAY BE SEEN WHILE PRESENTING (tags-70ck): the one table, for every place Tagged opens.
 * `held`: refused until presenting stops. `filtered`: `CLEAN` below takes out what is hidden.
 * `plain`: names no page, tag, workspace, site or note. A new message needs a row to type-check,
 * and a row that is not `held` is walked by the leak test in `presenting.test.ts`.
 *
 * A message that changes something is `plain` when it acts only on what the person picked from a
 * list, because the lists show nothing hidden.
 */
export type Shown = 'plain' | 'filtered' | 'held';

type FilteredOp = keyof typeof CLEAN;

/** Messages that are not in `CLEAN` and yet may be answered. Everything else is held. */
const PLAIN = [
  'presenting.get',
  'presenting.set',
  'popover.close',
  'full.open',
  // How Tagged looks and works.
  'settings.get',
  'settings.set',
  'groups.settings.get',
  'groups.settings.set',
  'duplicates.get',
  'duplicates.set',
  'performance.set',
  'shelf.settings.set',
  'shelf.keep',
  'shelf.groupsNotice.dismiss',
  'performance.status',
  'performance.lowPower',
  'meaning.status',
  'layouts.state',
  'snooze.presets',
  'data.notice.dismiss',
  // Names only a crash or tabs put back while presenting (`messages.news.ts`).
  'news.get',
  'news.do',
  'news.later',
  // On what was picked from a list.
  'results.open',
  'stash.tabs',
  'tabs.suspend',
  'tabs.close',
  'tabs.group',
  'tabs.moveToWindow',
  'tabs.reorder',
  'tabs.pin',
  'tabs.smallWindow',
  'tabs.mute',
  'tabs.updateMeta',
  'tabs.toggleTag',
  'tabs.bulkUndo',
  'tags.tagPage',
  'tags.setColor',
  'sites.markPrivate',
  'snooze.create',
  'reading.add',
  'reading.open',
  'reading.status',
  'reading.keep',
  'reading.remove',
  'reading.undo',
  'layouts.openBeside',
  'commands.run',
  'workspaces.open',
  'workspaces.switch',
  'workspaces.leave',
  'history.undo',
  'history.redo',
  'learned.tagCorrection',
  'ai.cancel',
] as const satisfies readonly MessageOp[];

export const shownWhilePresenting = (op: MessageOp): Shown =>
  Object.hasOwn(CLEAN, op)
    ? 'filtered'
    : (PLAIN as readonly string[]).includes(op)
      ? 'plain'
      : 'held';

interface Deps {
  api: ChromeApi;
  db: TaggedDb;
  isPrivate: (url: string) => boolean;
}

/** What is hidden right now, for the names that lists carry beside their pages. */
interface Hidden {
  tag(name: string): boolean;
  workspace(id: string): boolean;
  /** Pages with this tag or one inside it that may be seen. */
  count(name: string): number;
  /** When presenting began. */
  since: number;
  /** Whether an open tab may be seen. Only for the messages in `ASKS_TABS`. */
  shows(tabId: number): boolean;
}

async function hiddenNow(
  deps: Deps,
  state: PresentingState,
  tabs: ReadonlySet<number>
): Promise<Hidden> {
  const [workspaces, tags] = await Promise.all([listWorkspaces(deps.db), deps.db.tags.toArray()]);
  const filter = createVisibilityFilter({
    isPrivate: deps.isPrivate,
    presenting: state,
    workspaces,
  });
  const isShown = (id: string) =>
    state.mode === 'only' ? id === state.keepId : !state.hideIds.includes(id);
  const nameOf = new Map(tags.map((t) => [t.id, t.name]));
  const counts = new Map<string, number>();
  await deps.db.pages.each((page) => {
    const names = page.tagIds.flatMap((id) => nameOf.get(id) ?? []);
    if (!names.length || !filter.isPageVisible({ url: page.url, tagNames: names })) return;
    const seen = new Set(names);
    for (const n of names) {
      const parts = n.split('/');
      for (let i = 1; i < parts.length; i += 1) seen.add(parts.slice(0, i).join('/'));
    }
    for (const n of seen) counts.set(n, (counts.get(n) ?? 0) + 1);
  });
  // Both ways: a shown `work/api` needs its parent `work` in the tree.
  const asks = (list: readonly string[], name: string) =>
    list.some((term) => tagCovers(term, name) || tagCovers(name, term));
  const shown = workspaces.filter((w) => isShown(w.id));
  const away = workspaces.filter((w) => !isShown(w.id));
  return {
    shows: (tabId) => tabs.has(tabId),
    since: state.since ?? Number.POSITIVE_INFINITY,
    workspace: (id) => !isShown(id),
    count: (name) => counts.get(name) ?? 0,
    tag: (name) => {
      if (shown.some((w) => asks(w.include, name))) return false;
      // Stricter than the prototype: a tag of a hidden workspace is hidden on a shown page too.
      if (away.some((w) => asks(w.include, name))) return true;
      return state.mode === 'only' && !counts.has(name);
    },
  };
}

const tagsOnly = <T extends { name: string }>(rows: T[], h: Hidden) =>
  rows.filter((r) => !h.tag(r.name));
const colorsOnly = <T>(colors: Record<string, T>, h: Hidden) =>
  Object.fromEntries(Object.entries(colors).filter(([name]) => !h.tag(name)));

type Result<K extends MessageOp> = MessageMap[K]['result'];

function cleanResults(rows: Result<'palette.query'>['results'], h: Hidden) {
  return rows.map((row) => {
    if (row.kind === 'workspace') {
      const tags = row.workspace.tags.filter((t) => !h.tag(t));
      return { ...row, workspace: { ...row.workspace, tags } };
    }
    const tagNames = row.tagNames.filter((t) => !h.tag(t));
    const page = row.page && { ...row.page, note: undefined };
    if (row.kind === 'archive') return { ...row, tagNames, page };
    // The page a tab was opened from may be hidden.
    return { ...row, tagNames, page, tab: { ...row.tab, openedFrom: undefined } };
  });
}

/**
 * Commands that read the same with nothing open. The others name a website, a group, a pull
 * request, a device: a new one that does is left out without anybody thinking of it.
 */
const NAMELESS = new Set(
  [false, true]
    .flatMap((split) =>
      listCommands(
        { stashedGroups: [], workspaces: [], hostTab: { children: 0, home: true, split } },
        ''
      )
    )
    .map((c) => `${c.id}|${c.title}|${c.subtitle ?? ''}`)
);

/** The pages themselves are filtered where they are read (`visibility/filter.ts`); this is the rest. */
const CLEAN = {
  'tabs.list': (r: Result<'tabs.list'>, h: Hidden) => {
    const row = (item: (typeof r.open)[number]) => {
      const { workspaceName, note: _, ...rest } = item;
      const ids = item.workspaceIds.filter((id) => !h.workspace(id));
      return {
        ...rest,
        tags: item.tags.filter((t) => !h.tag(t)),
        workspaceIds: ids,
        ...(workspaceName && ids[0] === item.workspaceIds[0] ? { workspaceName } : {}),
      };
    };
    return {
      ...r,
      ...(r.front ? { front: row(r.front) } : {}),
      ...(r.offeredTags ? { offeredTags: r.offeredTags.filter((t) => !h.tag(t)) } : {}),
      open: r.open.map(row),
      saved: r.saved.map(row),
      tagColors: colorsOnly(r.tagColors, h),
      // The keys stay on their tags, so a hidden one leaves a gap.
      tagSlots: tagsOnly(r.tagSlots, h).map((s) => ({ ...s, count: h.count(s.name) })),
    };
  },
  // Counts go too: they would say how many are hidden.
  'performance.get': ({ view }: Result<'performance.get'>, h: Hidden) => {
    const seen = <T extends { tabId: number }>(rows: T[]) => rows.filter((t) => h.shows(t.tabId));
    return {
      view: {
        ...view,
        flagged: seen(view.flagged),
        idleOverDay: seen(view.idleOverDay),
        audio: seen(view.audio),
        overBudget: [],
        duplicates: 0,
        kept: {},
      },
    };
  },
  // What was closed is not an open tab: whether it was hidden is not known.
  'shelf.state': (r: Result<'shelf.state'>, h: Hidden) => ({
    ...r,
    upcoming: r.upcoming
      .filter((t) => h.shows(t.tabId))
      .map(({ group: _, ...t }) => ({ ...t, tagNames: t.tagNames.filter((n) => !h.tag(n)) })),
    kept: r.kept.filter((t) => h.shows(t.tabId)),
    recent: [],
  }),
  'tabs.peek': (r: Result<'tabs.peek'>, h: Hidden) => ({ ...r, tags: tagsOnly(r.tags, h) }),
  // Undo with the key: only what was done since, and not in words, which name pages.
  'history.list': (r: Result<'history.list'>, h: Hidden) => ({
    entries: r.entries
      .filter((e) => e.at >= h.since)
      .map((e) => ({ ...e, label: 'your last change', parts: [] })),
  }),
  'palette.query': (r: Result<'palette.query'>, h: Hidden) => ({
    ...r,
    ...(r.popoverContext?.target
      ? {
          popoverContext: {
            ...r.popoverContext,
            target: {
              ...r.popoverContext.target,
              tagNames: r.popoverContext.target.tagNames.filter((t) => !h.tag(t)),
            },
          },
        }
      : {}),
    results: cleanResults(r.results, h),
    tagColors: colorsOnly(r.tagColors, h),
  }),
  'meaning.query': (r: Result<'meaning.query'>, h: Hidden) => ({
    ...r,
    results: cleanResults(r.results, h),
  }),
  'tags.tree': (r: Result<'tags.tree'>, h: Hidden) => ({
    rows: tagsOnly(r.rows, h).map(({ about: _, ...row }) => ({ ...row, count: h.count(row.name) })),
    ...(r.finishing ? { finishing: r.finishing } : {}),
  }),
  'tags.suggest': (r: Result<'tags.suggest'>, h: Hidden) =>
    tagsOnly(r, h).map((t) => ({ ...t, count: h.count(t.name) })),
  'tags.suggestForPage': (r: Result<'tags.suggestForPage'>, h: Hidden) => tagsOnly(r, h),
  'tags.defaultsForPage': (r: Result<'tags.defaultsForPage'>, _h: Hidden) => r,
  'workspaces.list': (r: Result<'workspaces.list'>, h: Hidden) => ({
    renames: [],
    tagColors: colorsOnly(r.tagColors, h),
    workspaces: r.workspaces
      .filter((w) => !h.workspace(w.id))
      .map(({ note: _, steps: __, ...w }) => ({
        ...w,
        include: w.include.filter((t) => !h.tag(t)),
        exclude: w.exclude.filter((t) => !h.tag(t)),
        preview: { ...w.preview, bumped: [], conflicts: [], emptyExcludes: [] },
      })),
  }),
  'workspaces.active': (r: Result<'workspaces.active'>, h: Hidden) =>
    r.active && h.workspace(r.active.id) ? {} : r,
  'commands.list': (r: Result<'commands.list'>, h: Hidden) => ({
    commands: r.commands.filter((c) => {
      const space = parseOpenWorkspaceId(c.id);
      return space ? !h.workspace(space) : NAMELESS.has(`${c.id}|${c.title}|${c.subtitle ?? ''}`);
    }),
  }),
};

const ASKS_TABS: ReadonlySet<MessageOp> = new Set(['performance.get', 'shelf.state']);

/** Takes what is hidden out of an answer. */
export async function cleanAnswer(
  deps: Deps & TabListDeps,
  state: PresentingState,
  op: MessageOp,
  value: unknown
): Promise<unknown> {
  if (!Object.hasOwn(CLEAN, op)) return value;
  const clean = CLEAN[op as FilteredOp] as (v: unknown, h: Hidden) => unknown;
  const tabs = ASKS_TABS.has(op) ? (await inView(deps, state)).ids : new Set<number>();
  return clean(value, await hiddenNow(deps, state, tabs));
}

/** The address bar asks without a message: its answers lose the names of hidden tags here. */
export async function cleanSearch<T extends object>(deps: Deps, results: T[]): Promise<T[]> {
  const state = await readPresentingState(deps.api);
  if (!state.on) return results;
  const h = await hiddenNow(deps, state, new Set());
  return results.map((r) =>
    'tagNames' in r && Array.isArray(r.tagNames)
      ? { ...r, tagNames: r.tagNames.filter((name: string) => !h.tag(name)) }
      : r
  );
}

/** For the test: every message, whether or not it has a rule here. */
export const ALL_OPS = Object.keys(ACCESS) as MessageOp[];

type Choice = {
  on: true;
  mode: 'only' | 'except';
  keepId?: string;
  hideIds?: string[];
  /** Hidden tabs leave Chrome's strip until it stops. */
  away?: boolean;
};

export interface PresentingPreview {
  pages: number;
  open: number;
  /** If hidden tabs are put away: how many go, how many of them only to a minimized window, and how many stay. */
  away: { go: number; aside: number; stay: number };
}

/** What a start or a stop did with the tabs, said once to the person who pressed. */
export interface PresentingDone extends PresentingState {
  /** Tabs that are back. */
  back?: number;
  /** Tabs that did not go, or are not back, though they should. */
  refused?: number;
}

export interface PresentingMessages {
  'presenting.get': { args: Record<string, never>; result: PresentingState };
  /** How many pages a choice would hide, before it is made. */
  'presenting.preview': { args: Choice; result: PresentingPreview };
  'presenting.set': {
    args: { on: false } | Choice;
    result: PresentingDone;
  };
}

/** Nothing when the choice would hide nothing, or everything, without a word. */
function chosen(a: Record<string, unknown>, ids: ReadonlySet<string>): PresentingState | object {
  const { on, mode, keepId, hideIds = [], away } = a;
  if (on !== true || !Array.isArray(hideIds) || !hideIds.every((id) => ids.has(id))) return {};
  if (away !== undefined && typeof away !== 'boolean') return {};
  const rest = { on, mode, hideIds, ...(away === undefined ? {} : { away }) };
  if (mode === 'except') return { ...rest, keepId: null };
  return mode === 'only' && ids.has(keepId as string) ? { ...rest, keepId } : {};
}

/** The open tabs that a choice leaves in view. */
const inView = async (deps: TabListDeps, presenting: PresentingState) => {
  const list = await buildTabList({ ...deps, presenting });
  return { list, ids: new Set(list.open.flatMap((t) => (t.tabId === undefined ? [] : [t.tabId]))) };
};

export function createPresentingHandlers<D extends PutAwayDeps & TabListDeps>(bad: () => Error) {
  return {
    async 'presenting.get'(_raw: unknown, deps: D): Promise<PresentingState> {
      return readPresentingState(deps.api);
    },
    async 'presenting.preview'(raw: unknown, deps: D): Promise<PresentingPreview> {
      const ids = new Set((await listWorkspaces(deps.db)).map((w) => w.id));
      const next = chosen((raw ?? {}) as Record<string, unknown>, ids);
      if (!('hideIds' in next)) throw bad();
      const count = async (on: boolean) => {
        const presenting = { ...(next as PresentingState), on };
        const { list, ids: shown } = await inView(deps, presenting);
        return { open: list.totalOpen, pages: list.totalOpen + list.totalSaved, shown };
      };
      const [all, seen] = await Promise.all([count(false), count(true)]);
      const plan = await planPutAway(deps, seen.shown);
      return {
        pages: all.pages - seen.pages,
        open: all.open - seen.open,
        away: { go: awayCount(plan), aside: asideCount(plan), stay: plan.stay },
      };
    },
    async 'presenting.set'(raw: unknown, deps: D): Promise<PresentingDone> {
      const a = (raw ?? {}) as Record<string, unknown>;
      const before = await readPresentingState(deps.api);
      // What was chosen stays, so that the key starts it again the same way.
      const next =
        a.on === false
          ? { ...before, on: false, since: undefined }
          : {
              ...chosen(a, new Set((await listWorkspaces(deps.db)).map((w) => w.id))),
              since: deps.now(),
            };
      if (!('hideIds' in next)) throw bad();
      // First: from here on Tagged hides, whatever happens to the tabs.
      await writePresentingState(deps.api, next as PresentingState);
      const state = await readPresentingState(deps.api);
      if (!state.on) {
        const { back, failed } = await bringBack(deps);
        return { ...state, back, refused: failed };
      }
      if (!state.away) return state;
      const { ids } = await inView(deps, state);
      const { refused } = await putAway(deps, ids, state.since).catch((e) => {
        console.error('[tagged] could not put the hidden tabs away', e);
        return { refused: -1 };
      });
      return { ...state, refused };
    },
  };
}
