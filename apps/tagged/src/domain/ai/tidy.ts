/**
 * "Tidy my tabs": propose groups for the loose tabs of one window, then, only when the person says
 * so, make them tab groups or stash them. Both can be undone.
 *
 * Only ungrouped, unpinned web tabs are looked at, so a group (shared or not) is never touched.
 * Never a private site or a private window. Grouping by meaning uses the built-in embeddings;
 * with those off, tabs are grouped by site. A model only proposes names.
 */
import type { ChromeApi, Tab } from '../../platform/chrome-api';
import { type LockManager, STASH_LOCK } from '../../platform/locks';
import { getOrCreateSessionId } from '../../platform/session';
import { type ClosedTab, UNDO_META_KEY, type UndoRecord } from '../bulk/close';
import type { TagColor, TaggedDb } from '../db';
import { type ArrangeDeps, applyGroupPlan, summariseGrouping } from '../groups/arrange';
import { isGrouped } from '../groups/shared';
import type { MeaningService } from '../search/service';
import { dot } from '../search/text';
import type { SiteLookup } from '../sites/registry';
import { loadFolderState, STASH_MODE, stashOne } from '../stash/stash';
import { MAX_TAG_NAME_LENGTH, normaliseTagName, tagPage } from '../tags';
import { ancestorNames } from '../tags/match';
import { colorForName, fold } from '../tags/names';
import { siteOf } from '../tags/site';
import { isHttpUrl, normalisedKey } from '../url-key';
import type { AiProblem } from './local';
import { publicPage } from './privacy';
import { type AiSource, firstAnswer } from './provider';
import type { AiService } from './service';
import { groupNameTask, MAX_GROUP_NAME, type PublicPage } from './tasks';
import { TIDY_UNDO_KEY, type TidyMade, type TidyPageMade } from './tidy-undo';

export interface TidyDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  sites: Pick<SiteLookup, 'ready' | 'isPrivateUrl' | 'resolve'>;
  ai?: Pick<AiService, 'chain' | 'cancellable'>;
  meaning?: Pick<MeaningService, 'vectors'>;
  /** A learned rule's group name for this page, when there is one (M4-3b). */
  ruleFor?: (page: { url: string; title: string }) => Promise<string | undefined>;
  defaultTagsFor?: (url: string, title?: string) => Promise<readonly string[]>;
}

export interface TidyTab {
  tabId: number;
  title: string;
  url: string;
}

export interface TidyGroup {
  name: string;
  /** Where this name came from: a learned rule, the model, or neither. */
  source: 'rule' | 'model' | 'none';
  color: TagColor;
  tabs: TidyTab[];
}

export type TidyPlan =
  | { status: 'nothing'; reason: 'private-window' | 'no-groups' }
  | {
      status: 'ok';
      windowId: number;
      method: 'meaning' | 'site';
      namedBy?: AiSource;
      namedModel?: string;
      problem?: AiProblem;
      groups: TidyGroup[];
      /** Loose tabs that fit no group. */
      left: number;
    };

export type TidyMode = 'group' | 'stash';

export interface TidyResult {
  summary: string;
  /** `group` undoes with `tidy.undo`, `stash` with `tabs.bulkUndo`. */
  undo?: { kind: TidyMode; id: string };
}

export const SIMILAR = 0.45;
export const MAX_TIDY_TABS = 300;

const isLoose = (t: Tab): boolean =>
  !t.pinned && !isGrouped(t) && t.incognito !== true && isHttpUrl(t.url);

/** Average-linkage clustering of unit vectors: merges the closest pair while it is close enough. */
export function cluster(vectors: readonly ArrayLike<number>[], min = SIMILAR): number[][] {
  const groups: (number[] | undefined)[] = vectors.map((_, i) => [i]);
  const sim = vectors.map((a) => vectors.map((b) => dot(a, b)));
  for (;;) {
    let best = min;
    let pair: [number, number] | undefined;
    for (let i = 0; i < groups.length; i += 1) {
      if (!groups[i]) continue;
      for (let j = i + 1; j < groups.length; j += 1) {
        const s = sim[i]?.[j] as number;
        if (groups[j] && s >= best) {
          best = s;
          pair = [i, j];
        }
      }
    }
    if (!pair) return groups.filter((g): g is number[] => g !== undefined);
    const [i, j] = pair;
    const a = groups[i] as number[];
    const b = groups[j] as number[];
    for (let k = 0; k < groups.length; k += 1) {
      const s =
        ((sim[i]?.[k] as number) * a.length + (sim[j]?.[k] as number) * b.length) /
        (a.length + b.length);
      (sim[i] as number[])[k] = s;
      (sim[k] as number[])[i] = s;
    }
    groups[i] = [...a, ...b].sort((x, y) => x - y);
    groups[j] = undefined;
  }
}

const STOP = new Set(
  'the and for with from how what your you are new home page com www html docs about'.split(' ')
);

/** A name without a model: a tag most of them carry, else a shared title word, else the site. */
function plainName(tabs: readonly TidyTab[], tags: readonly (readonly string[])[]): string {
  const half = Math.ceil(tabs.length / 2);
  const most = (lists: readonly (readonly string[])[]): string | undefined => {
    const count = new Map<string, number>();
    for (const list of lists) {
      for (const word of new Set(list)) count.set(word, (count.get(word) ?? 0) + 1);
    }
    return [...count]
      .filter(([, n]) => n >= Math.max(2, half))
      .sort(
        (a, b) =>
          b[1] - a[1] || b[0].split('/').length - a[0].split('/').length || a[0].localeCompare(b[0])
      )[0]?.[0];
  };
  const word = most(
    tabs.map((t) =>
      fold(t.title)
        .split(/[^\p{L}\p{N}]+/u)
        .filter((w) => w.length > 2 && !STOP.has(w))
    )
  );
  // A tag most of them sit under counts (`#work` covers `work/a` and `work/b`); deepest wins a tie.
  const covering = tags.map((list) => list.flatMap((n) => [...ancestorNames(n), n]));
  const name = most(covering) ?? word ?? siteOf(tabs[0]?.url) ?? 'Tabs';
  return name.slice(0, MAX_GROUP_NAME);
}

async function tagsOf(db: TaggedDb, url: string): Promise<string[]> {
  const page = await db.pages.get(normalisedKey(url));
  const tags = await db.tags.bulkGet(page?.tagIds ?? []);
  return tags.flatMap((t) => (t ? [t.name] : []));
}

/**
 * One group per name, so a rule and a cluster called the same do not become two. The first wins the
 * spelling and the source (rules come first). Then only groups of two or more are offered.
 */
function byName(found: Omit<TidyGroup, 'color'>[]): TidyGroup[] {
  const out = new Map<string, TidyGroup>();
  for (const g of found) {
    const same = out.get(fold(g.name));
    if (same) same.tabs = [...same.tabs, ...g.tabs];
    else out.set(fold(g.name), { ...g, color: colorForName(g.name) });
  }
  return [...out.values()].filter((g) => g.tabs.length > 1);
}

export async function planTidy(
  deps: TidyDeps,
  windowId: number,
  requestId?: string
): Promise<TidyPlan> {
  await deps.sites.ready();
  const win = await deps.api.windows.get(windowId);
  if (win.incognito === true) return { status: 'nothing', reason: 'private-window' };
  const loose = (await deps.api.tabs.query({ windowId }))
    .filter((t) => isLoose(t) && !deps.sites.isPrivateUrl(t.url as string))
    .slice(0, MAX_TIDY_TABS)
    .map((t) => ({ tabId: t.id, url: t.url as string, title: t.title || (t.url as string) }));

  // Learned rules first; the rest are clustered.
  const ruled = new Map<string, TidyTab[]>();
  const rest: TidyTab[] = [];
  for (const tab of loose) {
    const rule = (await deps.ruleFor?.(tab))?.trim().slice(0, MAX_GROUP_NAME);
    if (!rule) rest.push(tab);
    else ruled.set(rule, [...(ruled.get(rule) ?? []), tab]);
  }
  const tags = await Promise.all(rest.map((t) => tagsOf(deps.db, t.url)));
  const vectors =
    rest.length < 2
      ? undefined
      : await deps.meaning?.vectors(
          rest.map((t, i) => ({ title: t.title, url: t.url, tagNames: tags[i] ?? [] }))
        );
  let sets: number[][];
  if (vectors) sets = cluster(vectors);
  else {
    const sites = new Map<string, number[]>();
    rest.forEach((t, i) => {
      const site = siteOf(t.url) ?? '';
      sites.set(site, [...(sites.get(site) ?? []), i]);
    });
    sets = [...sites.values()];
  }
  sets = sets.filter((s) => s.length > 1);
  const clusters = sets.map((s) => s.map((i) => rest[i] as TidyTab));
  const names = clusters.map((c, n) => {
    // By site, the site is the name: it says why they are together.
    if (!vectors) return (siteOf(c[0]?.url) ?? 'Tabs').slice(0, MAX_GROUP_NAME);
    return plainName(
      c,
      (sets[n] as number[]).map((i) => tags[i] ?? [])
    );
  });

  const modelNamed = new Set<number>();
  let namedBy: AiSource | undefined;
  let namedModel: string | undefined;
  let problem: AiProblem | undefined;
  const list = clusters.length > 0 ? ((await deps.ai?.chain('prompt')) ?? []) : [];
  if (list.length > 0 && deps.ai) {
    const shown = clusters.map((c) =>
      c.map((t) => publicPage(t.title, t.url)).filter((p): p is PublicPage => p !== undefined)
    );
    const task = groupNameTask(shown);
    const answer = await deps.ai.cancellable(requestId, (signal) =>
      firstAnswer(list, (p) => p.complete(task, signal), signal)
    );
    answer.value?.forEach((name, i) => {
      names[i] = name;
      modelNamed.add(i);
    });
    namedBy = answer.source;
    namedModel = answer.model;
    problem = answer.problem;
  }

  const groups = byName([
    ...[...ruled].map(([name, tabs]) => ({ name, source: 'rule' as const, tabs })),
    ...clusters.map((tabs, i) => ({
      name: names[i] as string,
      source: modelNamed.has(i) ? ('model' as const) : ('none' as const),
      tabs,
    })),
  ]);
  if (groups.length === 0) return { status: 'nothing', reason: 'no-groups' };
  return {
    status: 'ok',
    windowId,
    method: vectors ? 'meaning' : 'site',
    ...(namedBy ? { namedBy } : {}),
    ...(namedModel ? { namedModel } : {}),
    ...(problem ? { problem } : {}),
    groups,
    left: loose.length - groups.reduce((n, g) => n + g.tabs.length, 0),
  };
}

export interface TidyChoice {
  name: string;
  tabs: { tabId: number; url: string }[];
}

/** The tab, if it is still the loose, public tab that was previewed. */
async function still(deps: TidyDeps, windowId: number, chosen: { tabId: number; url: string }) {
  const tab = await deps.api.tabs.get(chosen.tabId).catch(() => undefined);
  if (!tab || tab.windowId !== windowId || !isLoose(tab)) return undefined;
  if (deps.sites.isPrivateUrl(tab.url as string)) return undefined;
  return normalisedKey(tab.url as string) === normalisedKey(chosen.url) ? tab : undefined;
}

const tabCount = (n: number) => `${n} ${n === 1 ? 'tab' : 'tabs'}`;

/** Only from the person's click on the preview. Everything is checked again here. */
export function applyTidy(
  deps: TidyDeps,
  windowId: number,
  mode: TidyMode,
  choices: readonly TidyChoice[]
): Promise<TidyResult> {
  return deps.locks.request(STASH_LOCK, async () => {
    await deps.sites.ready();
    const win = await deps.api.windows.get(windowId);
    if (win.incognito === true) return { summary: 'Tidy is not available in private windows.' };
    const groups: { name: string; tabs: Tab[] }[] = [];
    let changed = 0;
    let unnamed = 0;
    for (const choice of choices) {
      const tabs: Tab[] = [];
      for (const chosen of choice.tabs) {
        const tab = await still(deps, windowId, chosen);
        if (tab) tabs.push(tab);
        else changed += 1;
      }
      const name = choice.name.trim().slice(0, MAX_GROUP_NAME);
      if (!name) unnamed += tabs.length;
      else if (tabs.length > 0) groups.push({ name, tabs });
    }
    const result =
      mode === 'group'
        ? await asGroups(deps, windowId, groups)
        : await asStashes(deps, windowId, groups);
    if (changed > 0) result.summary += ` · ${tabCount(changed)} changed (left alone)`;
    if (unnamed > 0) result.summary += ` · ${unnamed} in a group with no name (left alone)`;
    return result;
  });
}

async function asGroups(
  deps: TidyDeps,
  windowId: number,
  groups: { name: string; tabs: Tab[] }[]
): Promise<TidyResult> {
  // Always new groups: an existing group is never added to.
  const plan = groups
    .filter((g) => g.tabs.length > 1)
    .map((g) => ({ title: g.name, color: colorForName(g.name), tabIds: g.tabs.map((t) => t.id) }));
  const lone = groups.filter((g) => g.tabs.length === 1).length;
  const alone = lone > 0 ? ` · ${lone} alone in its group (not grouped)` : '';
  if (plan.length === 0) return { summary: `Nothing was grouped${alone}` };
  const all = await deps.api.tabs.query({ windowId });
  const planned = plan.reduce((n, g) => n + g.tabIds.length, 0);
  const result = await applyGroupPlan(deps as ArrangeDeps, windowId, all, plan, planned);
  return {
    summary: `${summariseGrouping(result, 'tag')}${alone}`,
    ...(result.status === 'grouped' ? { undo: { kind: 'group', id: result.undoId } } : {}),
  };
}

/**
 * The ordinary stash pipeline (journal, bookmark, verify, close), tab by tab. The bulk-close Undo
 * slot is written before the first tab closes, so "Undo" reopens exactly what closed.
 */
async function asStashes(
  deps: TidyDeps,
  windowId: number,
  groups: { name: string; tabs: Tab[] }[]
): Promise<TidyResult> {
  const { api, db, now } = deps;
  const all = groups.flatMap((g) => g.tabs);
  const planned = all.filter((t) => t.audible !== true);
  const playing = all.length - planned.length;
  const sound = playing > 0 ? ` · ${playing} playing sound (left open)` : '';
  if (planned.length === 0) return { summary: `Nothing was stashed${sound}` };
  const sessionId = await getOrCreateSessionId(api);
  const id = `${now()}-tidy-${planned.length}`;
  const entry = (t: Tab): ClosedTab => ({
    url: t.url as string,
    title: t.title ?? '',
    windowId,
    index: t.index,
  });
  const record = (tabs: Tab[]): UndoRecord => ({
    id,
    closedAt: now(),
    sessionId,
    tabs: tabs.map(entry),
  });
  const previous = await db.meta.get(UNDO_META_KEY);
  await db.meta.put({ key: UNDO_META_KEY, value: record(planned) });

  const closed: Tab[] = [];
  let failed = 0;
  let asking = 0;
  let stopped = false;
  const made: TidyMade = { id, sessionId, at: now(), pages: [], tags: [], groups: [] };
  const hadTags = new Set(await db.tags.toCollection().primaryKeys());
  let folder: ReturnType<typeof loadFolderState> | undefined;
  const mode = {
    ...STASH_MODE,
    guards: () => ({ allowPinned: false, requireSilent: true, requireUngrouped: true }),
    canClose: async (t: Tab) =>
      (await still(deps, windowId, { tabId: t.id, url: t.url as string })) !== undefined,
  };
  for (const group of groups) {
    const tagName = normaliseTagName(group.name).slice(0, MAX_TAG_NAME_LENGTH);
    const pageKeys = new Set<string>();
    const entries: TidyPageMade[] = [];
    for (const tab of group.tabs) {
      if (!planned.includes(tab)) continue;
      const before = await db.pages.get(normalisedKey(tab.url as string));
      const outcome = await stashOne(
        api,
        db,
        tab,
        tab.url as string,
        now,
        async () => sessionId,
        () => {
          folder ??= loadFolderState(api, db);
          return folder;
        },
        mode
      );
      if (outcome.kind !== 'stashed') {
        failed += 1;
        if (outcome.kind === 'failed' && outcome.asking) asking += 1;
        if (outcome.kind === 'failed' && outcome.fatal) {
          stopped = true;
          break;
        }
        continue;
      }
      closed.push(tab);
      pageKeys.add(outcome.page.key);
      const extra = (await deps.defaultTagsFor?.(outcome.page.url, outcome.page.title)) ?? [];
      const names = [tagName, ...extra].filter(Boolean);
      const node = outcome.reused
        ? undefined
        : await api.bookmarks.get(outcome.page.bookmarkId).catch(() => undefined);
      // The page is bookmarked: a tagging failure must not stop the rest.
      if (names.length > 0) {
        await tagPage(db, outcome.page, names, { now }).catch((e) =>
          console.error('[tagged] tidy: could not tag', e)
        );
      }
      const after = await db.pages.get(outcome.page.key);
      // A second tab on the same page adds to the first one's entry.
      const first = [...made.pages, ...entries].find((p) => p.key === outcome.page.key);
      if (first && after) first.after = after;
      else if (after) {
        const bookmark = node && {
          id: node.id,
          title: node.title,
          url: node.url as string,
          parentId: node.parentId,
        };
        entries.push({
          key: after.key,
          ...(before ? { before } : {}),
          after,
          ...(bookmark ? { bookmark } : {}),
        });
      }
    }
    if (pageKeys.size > 0) {
      const record = {
        id: crypto.randomUUID(),
        title: group.name,
        color: colorForName(group.name),
        pageKeys: [...pageKeys],
        stashedAt: now(),
      };
      await db.stashedGroups.put(record);
      made.groups.push(record);
    }
    made.pages.push(...entries);
    made.tags = (await db.tags.toArray()).filter((t) => !hadTags.has(t.id));
    await db.meta.put({ key: TIDY_UNDO_KEY, value: made });
    if (stopped) break;
  }
  const halted = stopped
    ? ` · stopped because Tagged could not save a bookmark, ${tabCount(planned.length - closed.length)} left open`
    : '';
  if (closed.length === 0) {
    if (previous) await db.meta.put(previous);
    else await db.meta.delete(UNDO_META_KEY);
    return { summary: `Nothing was stashed${halted}${sound}` };
  }
  await db.meta.put({ key: UNDO_META_KEY, value: record(closed) });
  const why = asking ? ` (${asking} asking before closing)` : '';
  const left = !stopped && failed ? ` · ${failed} left open${why}` : '';
  const summary = `Stashed ${tabCount(closed.length)}${left}${halted}${sound}`;
  return { summary, undo: { kind: 'stash', id } };
}
