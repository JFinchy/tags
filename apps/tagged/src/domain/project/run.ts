/**
 * The steps that are going right now (`tags-bazv`): one row, so there is one run at a time and it is
 * still there after a restart. Tagged opens the pages and keeps the place. It cannot tell whether a
 * deploy worked, and never says so.
 */
import { type ChromeApi, TAB_GROUP_ID_NONE, type Tab } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import { getOrCreateSessionId } from '../../platform/session';
import type { TaggedDb } from '../db';
import { inSharedGroup, sharedGroupIdsOrUnknown } from '../groups/shared';
import type { ProjectPart } from '../history/adapters/project-adapters';
import {
  beginHistoryStep,
  finishHistoryStep,
  type NewHistoryInput,
  recordHistoryInTx,
} from '../history/store';
import { focusTab } from '../mru';
import { workCollapseOptions } from '../settings';
import { isHttpUrl, pageIdentityKeys } from '../url-key';
import { WORKSPACE_LOCK } from '../workspaces/links';
import {
  ACTIVE_WORKSPACE_KEY,
  type ActiveWorkspaceState,
  readActiveWorkspace,
} from '../workspaces/switch';
import type { Workspace } from '../workspaces/types';
import { MAX_STEP_TEXT, MAX_STEPS, type WorkspaceStep } from './steps';

export const RUN_KEY = 'workspaces.run';

export interface Run {
  workspaceId: string;
  /** When it started. Also tells one run from another. */
  at: number;
  /** Ids of the steps that are done. */
  done: string[];
  /** The tabs it opened or took, which mean something only in this session of Chrome. */
  sessionId?: string;
  tabs: { url: string; tabId: number }[];
}

export interface RunDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  sites: { ready(): Promise<void> };
  isPrivate: (url: string) => boolean;
  place: NewHistoryInput['place'];
}

/** `step`: the History entry, for Undo. `ok: false` changed nothing, and `summary` says why. */
export interface RunAnswer {
  ok: boolean;
  summary: string;
  step?: string;
}

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const no = (summary: string): RunAnswer => ({ ok: false, summary });
const GONE = 'That workspace is no longer there.';
const OVER = 'These steps are not going any more.';
const KIND = 'workspaces.change';

const isRun = (v: unknown): v is Run => {
  const r = v as Run | null | undefined;
  return (
    typeof r?.workspaceId === 'string' &&
    typeof r.at === 'number' &&
    Array.isArray(r.done) &&
    Array.isArray(r.tabs)
  );
};

export async function storedRun(db: TaggedDb): Promise<Run | undefined> {
  const value = (await db.meta.get(RUN_KEY))?.value;
  return isRun(value) ? value : undefined;
}

export interface Running {
  run: Run;
  workspace: Workspace;
  steps: WorkspaceStep[];
  /** How many of `steps` are done, and the first one that is not. */
  done: number;
  next: WorkspaceStep | undefined;
}

const stepsOf = (workspace: Workspace, isPrivate: (url: string) => boolean) =>
  (workspace.steps ?? []).filter((s) => !isPrivate(s.url));

/** The run that is going, if its workspace is still there and has steps. */
export async function readRunning(
  db: TaggedDb,
  isPrivate: (url: string) => boolean
): Promise<Running | undefined> {
  const run = await storedRun(db);
  const workspace = run && (await db.workspaces.get(run.workspaceId));
  if (!workspace) return undefined;
  const steps = stepsOf(workspace, isPrivate);
  if (steps.length === 0) return undefined;
  const left = steps.filter((s) => !run.done.includes(s.id));
  return { run, workspace, steps, done: steps.length - left.length, next: left[0] };
}

const urlOf = (tab: Tab) => tab.pendingUrl || tab.url || '';

/** Which open tab shows a page. Tabs of private windows and sites are not looked at. */
async function openPages(deps: Pick<RunDeps, 'api' | 'isPrivate'>) {
  const [all, collapse] = await Promise.all([
    deps.api.tabs.query({}),
    workCollapseOptions(deps.api),
  ]);
  const tabs = all.filter((t) => {
    const url = urlOf(t);
    return t.incognito !== true && isHttpUrl(url) && !deps.isPrivate(url);
  });
  const keysOf = (url: string) => pageIdentityKeys(url, collapse);
  const known = tabs.map((tab) => ({ tab, keys: keysOf(urlOf(tab)) }));
  const showing = (url: string) => {
    const keys = keysOf(url);
    return known.filter((k) => k.keys.some((key) => keys.includes(key))).map((k) => k.tab);
  };
  return { tabs, showing, keysOf };
}

/** The tab a step is about: the one the run opened, even if it went to another page, or its page. */
function tabOf(
  { tabs, showing }: Pick<Awaited<ReturnType<typeof openPages>>, 'tabs' | 'showing'>,
  run: Run | undefined,
  sessionId: string,
  url: string
): Tab | undefined {
  const ids =
    run?.sessionId === sessionId ? run.tabs.filter((t) => t.url === url).map((t) => t.tabId) : [];
  return tabs.find((t) => ids.includes(t.id)) ?? showing(url)[0];
}

/**
 * The ids of the open tabs that belong to the steps that are going: those the run opened or took,
 * and any other tab with a page of a step, which is how they are found again after a restart.
 * Empty when nothing is going. End of day (`tags-lf75`) leaves these alone.
 */
export async function runningStepTabIds(
  deps: Pick<RunDeps, 'api' | 'db' | 'sites' | 'isPrivate'>
): Promise<Set<number>> {
  await deps.sites.ready();
  const running = await readRunning(deps.db, deps.isPrivate);
  if (!running) return new Set();
  const { run, steps } = running;
  const { tabs, showing } = await openPages(deps);
  const taken =
    run.sessionId === (await getOrCreateSessionId(deps.api)) ? run.tabs.map((t) => t.tabId) : [];
  return new Set([
    ...tabs.filter((t) => taken.includes(t.id)).map((t) => t.id),
    ...steps.flatMap((s) => showing(s.url).map((t) => t.id)),
  ]);
}

/** Which of the steps have their page open. */
export async function openSteps(
  deps: Pick<RunDeps, 'api' | 'isPrivate'>,
  steps: readonly WorkspaceStep[],
  run: Run | undefined
): Promise<Set<string>> {
  const [pages, sessionId] = await Promise.all([openPages(deps), getOrCreateSessionId(deps.api)]);
  return new Set(steps.filter((s) => tabOf(pages, run, sessionId, s.url)).map((s) => s.id));
}

/** Goes to a step's page, or opens it again when it was closed. */
export function openStep(deps: RunDeps, workspaceId: string, stepId: string): Promise<RunAnswer> {
  return deps.locks.request(WORKSPACE_LOCK, async () => {
    await deps.sites.ready();
    const running = await readRunning(deps.db, deps.isPrivate);
    const step = running?.steps.find((s) => s.id === stepId);
    if (!running || !step || running.workspace.id !== workspaceId) return no(OVER);
    const { run } = running;
    const [pages, sessionId] = await Promise.all([openPages(deps), getOrCreateSessionId(deps.api)]);
    const tab = tabOf(pages, run, sessionId, step.url);
    if (tab) {
      await focusTab(deps.api, tab.id);
      return { ok: true, summary: `Went to “${step.title}”` };
    }
    // Back in the window with the others, if that is still there.
    const others = await runningStepTabIds(deps);
    const windowId = pages.tabs.find((t) => others.has(t.id))?.windowId;
    const made = await deps.api.tabs.create({
      url: step.url,
      active: true,
      ...(windowId === undefined ? {} : { windowId }),
    });
    await focusTab(deps.api, made.id).catch(() => undefined);
    await keepTabs(deps.db, run.at, sessionId, [{ url: step.url, tabId: made.id }]);
    return { ok: true, summary: `Opened “${step.title}”` };
  });
}

/** Adds tabs to the run. Those of an earlier session mean nothing any more. */
async function keepTabs(db: TaggedDb, at: number, sessionId: string, more: Run['tabs']) {
  await db.transaction('rw', db.meta, async () => {
    const run = await storedRun(db);
    if (run?.at !== at) return;
    const urls = more.map((t) => t.url);
    const old = run.sessionId === sessionId ? run.tabs.filter((t) => !urls.includes(t.url)) : [];
    await db.meta.put({ key: RUN_KEY, value: { ...run, sessionId, tabs: [...old, ...more] } });
  });
}

/** Opens the pages of the steps in a window of their own, with nothing ticked. */
export function startRun(deps: RunDeps, workspaceId: string): Promise<RunAnswer> {
  const { api, db, now, isPrivate, place } = deps;
  return deps.locks.request(WORKSPACE_LOCK, async () => {
    await deps.sites.ready();
    const workspace = await db.workspaces.get(workspaceId);
    if (!workspace) return no(GONE);
    const going = await readRunning(db, isPrivate);
    if (going) return no(`“${going.workspace.name}” is still going. Finish that one first.`);
    const steps = stepsOf(workspace, isPrivate);
    if (steps.length === 0) return no('Write at least one step.');

    const [{ showing, keysOf }, shared, sessionId, before] = await Promise.all([
      openPages(deps),
      sharedGroupIdsOrUnknown(api),
      getOrCreateSessionId(api),
      readActiveWorkspace(api),
    ]);
    // A tab that must stay where it is: the step points to it there.
    const stays = (t: Tab) =>
      Boolean(t.pinned || t.audible) ||
      (shared
        ? inSharedGroup(t, shared)
        : t.groupId !== undefined && t.groupId !== TAB_GROUP_ID_NONE);
    const seen = new Set<string>();
    const pages = steps.flatMap((s) => {
      const keys = keysOf(s.url);
      if (keys.some((k) => seen.has(k))) return [];
      for (const k of keys) seen.add(k);
      const open = showing(s.url);
      const tab = open.find((t) => !stays(t)) ?? open[0];
      return [
        { url: s.url, title: s.title, tab, how: tab ? (stays(tab) ? 'stay' : 'move') : 'open' },
      ];
    });

    const run: Run = { workspaceId, at: now(), done: [], sessionId, tabs: [] };
    const { id, name, color, emoji } = workspace;
    const active: ActiveWorkspaceState = { id, name, color, ...(emoji ? { emoji } : {}) };
    const parts: { id: string; payload: ProjectPart }[] = [
      { id: 'run', payload: { do: 'run', before: null, after: run } },
      {
        id: 'state',
        payload: { do: 'tab', action: 'state', ...(before ? { before } : {}), after: active },
      },
      ...pages.flatMap(({ url, title, tab, how }, i) => {
        if (how === 'stay') return [];
        const payload: ProjectPart =
          how === 'move' && tab
            ? {
                do: 'tab',
                action: 'move',
                tabId: tab.id,
                url: urlOf(tab),
                fromWindowId: tab.windowId,
                fromIndex: tab.index,
                sessionId,
              }
            : { do: 'tab', action: 'open', url, title, sessionId };
        return [{ id: `tab-${i}`, payload }];
      }),
    ];
    const row = await beginHistoryStep(db, {
      kind: KIND,
      label: `Started “${name}”`,
      place,
      at: run.at,
      urls: pages.map((p) => p.url),
      isPrivate,
      parts,
    });
    // Before any tab: if Chrome stops halfway, the steps are there and find their pages.
    await db.meta.put({ key: RUN_KEY, value: run });

    let windowId: number | undefined;
    const taken: Run['tabs'] = [];
    const did: string[] = [];
    const patches: Record<string, Record<string, unknown>> = {};
    for (const [i, { url, tab, how }] of pages.entries()) {
      try {
        let tabId = tab?.id;
        if (how !== 'stay') {
          if (windowId === undefined) {
            const made = await api.windows.create(
              how === 'move' && tabId !== undefined
                ? { tabId, focused: true }
                : { url, focused: true }
            );
            windowId = made.id;
            tabId ??= (await api.tabs.query({ windowId }))[0]?.id;
          } else if (how === 'move' && tabId !== undefined) {
            await api.tabs.move(tabId, { windowId, index: -1 });
          } else {
            tabId = (await api.tabs.create({ windowId, url, active: false })).id;
          }
          did.push(`tab-${i}`);
          patches[`tab-${i}`] = {
            tabId,
            ...(how === 'move' ? { toWindowId: windowId } : { windowId }),
          };
        }
        if (tabId !== undefined) taken.push({ url, tabId });
      } catch {
        // One page that cannot be opened must not stop the others. Its step can open it later.
      }
    }
    if (taken.length === 0) {
      await db.meta.delete(RUN_KEY);
      if (row) await finishHistoryStep(db, row.id, [], undefined, deps.locks);
      return no('Could not open the pages, so nothing was started.');
    }
    await keepTabs(db, run.at, sessionId, taken);
    const here = { ...active, ...(windowId === undefined ? {} : { windowId }) };
    await api.storage.session.set({ [ACTIVE_WORKSPACE_KEY]: here });
    patches.state = { after: here };
    patches.run = { after: { ...run, tabs: taken } };
    await focusTab(api, (taken[0] as Run['tabs'][number]).tabId).catch(() => undefined);
    const step =
      row &&
      (await finishHistoryStep(
        db,
        row.id,
        ['run', 'state', ...did],
        undefined,
        deps.locks,
        patches
      ));
    const lost = pages.length - taken.length;
    return {
      ok: true,
      summary: `Started “${name}”${windowId === undefined ? '' : ' in its own window'}: ${count(taken.length, 'page')}${lost ? `. Could not open ${lost}` : ''}`,
      ...(step ? { step: step.id } : {}),
    };
  });
}

type Change = { parts: ProjectPart[]; label: string; urls: string[]; summary?: string };

/** One change to the database with its History entry: both, or neither. */
function change(
  deps: RunDeps,
  work: (at: number) => Promise<Change | RunAnswer>
): Promise<RunAnswer> {
  const { db, locks, isPrivate, place } = deps;
  return locks.request(WORKSPACE_LOCK, async () => {
    await deps.sites.ready();
    return db.transaction('rw', db.workspaces, db.meta, db.history, async () => {
      const at = deps.now();
      const done = await work(at);
      if ('ok' in done) return done;
      const { label, urls, summary = label } = done;
      const parts = done.parts.map((payload, i) => ({ id: `p-${i}`, payload }));
      const row = await recordHistoryInTx(db, {
        kind: KIND,
        label,
        place,
        at,
        urls,
        isPrivate,
        parts,
      });
      return { ok: true, summary, ...(row ? { step: row.id } : {}) };
    });
  });
}

export function tickStep(
  deps: RunDeps,
  workspaceId: string,
  stepId: string,
  on: boolean
): Promise<RunAnswer> {
  const { db } = deps;
  return change(deps, async () => {
    const running = await readRunning(db, deps.isPrivate);
    const step = running?.steps.find((s) => s.id === stepId);
    if (!running || !step || running.workspace.id !== workspaceId) return no(OVER);
    const { run, steps } = running;
    if (run.done.includes(stepId) === on) return { ok: true, summary: '' };
    const done = on ? [...run.done, stepId] : run.done.filter((d) => d !== stepId);
    await db.meta.put({ key: RUN_KEY, value: { ...run, done } });
    const all = steps.every((s) => done.includes(s.id));
    return {
      // With its page, so that the entry goes when that site turns private.
      parts: [{ do: 'tick', at: run.at, step: stepId, on, url: step.url }],
      label: `${on ? 'Done' : 'Not done'}: ${step.text}`,
      urls: [step.url],
      ...(all ? { summary: 'Every step is done. Finish when you are ready.' } : {}),
    };
  });
}

export function endRun(deps: RunDeps, workspaceId: string): Promise<RunAnswer> {
  const { db } = deps;
  return change(deps, async (at) => {
    const running = await readRunning(db, deps.isPrivate);
    if (!running || running.workspace.id !== workspaceId) return no(OVER);
    const { run, workspace, steps, done } = running;
    const lastRun = { at, done, total: steps.length };
    await db.meta.delete(RUN_KEY);
    await db.workspaces.update(workspaceId, { lastRun });
    return {
      parts: [
        {
          do: 'fields',
          id: workspaceId,
          before: { lastRun: workspace.lastRun ?? null },
          after: { lastRun },
        },
        { do: 'run', before: run, after: null },
      ],
      label: `${done === steps.length ? 'Finished' : 'Stopped'} “${workspace.name}”: ${done} of ${count(steps.length, 'step')}`,
      urls: steps.map((s) => s.url),
    };
  });
}

/** Rows as typed: in order, the empty ones left out. A page is one of `pages`, or has a step now. */
export function saveSteps(
  deps: RunDeps,
  workspaceId: string,
  rows: ReadonlyArray<{ id?: string; url: string; text: string }>,
  pages: ReadonlyArray<{ url: string; title: string }>
): Promise<RunAnswer> {
  const { db } = deps;
  return change(deps, async (at) => {
    const workspace = await db.workspaces.get(workspaceId);
    if (!workspace) return no(GONE);
    const old = workspace.steps ?? [];
    const used = new Set<string>();
    const steps: WorkspaceStep[] = [];
    for (const row of rows) {
      const text = row.text.trim();
      const page = [...pages, ...old].find((p) => p.url === row.url);
      if (!text || !page || deps.isPrivate(row.url)) continue;
      if (text.length > MAX_STEP_TEXT) {
        return no(`A step can be ${MAX_STEP_TEXT} letters long. Shorten “${text.slice(0, 30)}…”.`);
      }
      const known = old.find((s) => s.id === row.id && !used.has(s.id));
      const id = known?.id ?? globalThis.crypto.randomUUID();
      used.add(id);
      steps.push({ id, url: page.url, title: page.title, text });
    }
    if (steps.length === 0) return no('Write at least one step.');
    if (steps.length > MAX_STEPS) return no(`There can be ${MAX_STEPS} steps at most.`);
    // Other steps than those that were going: their ticks would be about something else.
    const run = await storedRun(db);
    const ended = run?.workspaceId === workspaceId ? run : undefined;
    if (ended) await db.meta.delete(RUN_KEY);
    await db.workspaces.update(workspaceId, { steps, updatedAt: at });
    return {
      parts: [
        {
          do: 'fields',
          id: workspaceId,
          before: { steps: workspace.steps ?? null },
          after: { steps },
        },
        ...(ended ? [{ do: 'run' as const, before: ended, after: null }] : []),
      ],
      label: `Saved the steps of “${workspace.name}”`,
      summary: 'Saved the steps',
      urls: steps.map((s) => s.url),
    };
  });
}

/** A site that turned private takes its steps along, and the ticks and tabs of a run on them. */
export async function purgePrivateSteps(
  db: TaggedDb,
  isPrivate: (url: string) => boolean
): Promise<void> {
  await db.transaction('rw', db.workspaces, db.meta, async () => {
    const run = await storedRun(db);
    for (const w of await db.workspaces.toArray()) {
      if (!w.steps?.some((s) => isPrivate(s.url))) continue;
      const { steps: _, ...rest } = w;
      const steps = stepsOf(w, isPrivate);
      await db.workspaces.put(steps.length > 0 ? { ...rest, steps } : rest);
      if (run?.workspaceId !== w.id) continue;
      if (steps.length === 0) await db.meta.delete(RUN_KEY);
      else {
        const done = run.done.filter((id) => steps.some((s) => s.id === id));
        const tabs = run.tabs.filter((t) => !isPrivate(t.url));
        await db.meta.put({ key: RUN_KEY, value: { ...run, done, tabs } });
      }
    }
  });
}
