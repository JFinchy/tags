import type { TaggedDb } from '../domain/db';
import { recordHistoryInTx } from '../domain/history/store';
import {
  endRun,
  openStep,
  type RunAnswer,
  type RunDeps,
  readRunning,
  saveSteps,
  startRun,
  tickStep,
} from '../domain/project/run';
import { type LastRun, MAX_STEPS } from '../domain/project/steps';
import { workCollapseOptions } from '../domain/settings';
import type { SiteLookup } from '../domain/sites/registry';
import { hostOf } from '../domain/tags/site';
import { isHttpUrl, pageIdentityKeys } from '../domain/url-key';
import { collectPages, matchWorkspace } from '../domain/workspaces';
import { WORKSPACE_LOCK } from '../domain/workspaces/links';
import type { ChromeApi } from '../platform/chrome-api';
import type { LockManager } from '../platform/locks';
import type { Place } from './access';

export interface StepView {
  id: string;
  text: string;
  title: string;
  url: string;
  site: string;
  done: boolean;
}

export type StepsAnswer =
  | { status: 'gone' }
  | {
      status: 'ok';
      name: string;
      emoji?: string;
      steps: StepView[];
      /** How many different pages Start opens. */
      opens: number;
      /** The other pages of the workspace, to write a step for. */
      pages: { url: string; title: string; site: string }[];
      /** When the run that is going started. */
      startedAt?: number;
      last?: LastRun;
    };

/** A workspace sorted by kind of page (`tags-ymcc`), and its steps (`tags-bazv`). */
export interface ProjectMessages {
  'project.kinds': {
    args: { id: string; on: boolean };
    result: { summary: string; step?: string };
  };
  'project.steps': { args: { id: string }; result: StepsAnswer };
  'project.saveSteps': {
    args: { id: string; steps: { id?: string; url: string; text: string }[] };
    result: RunAnswer;
  };
  'project.start': { args: { id: string }; result: RunAnswer };
  'project.tick': { args: { id: string; step: string; on: boolean }; result: RunAnswer };
  'project.open': { args: { id: string; step: string }; result: RunAnswer };
  /** Finish, or stop halfway: the ticks are gone, and how far it got is remembered. */
  'project.end': { args: { id: string }; result: RunAnswer };
}

interface ProjectDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  sites: SiteLookup;
  isPrivate: (url: string) => boolean;
}

const MAX_PAGES = 200;
const siteName = (url: string) => (hostOf(url) ?? '').replace(/^www\./, '');
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 100;

export function createProjectHandlers<C extends { place?: Place }, D extends ProjectDeps>(wire: {
  bad: () => Error;
}) {
  const only = (raw: unknown, keys: string): Record<string, unknown> => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw wire.bad();
    if (Object.keys(raw).sort().join() !== keys) throw wire.bad();
    return raw as Record<string, unknown>;
  };

  const idOf = (args: Record<string, unknown>, key = 'id'): string => {
    const id = args[key];
    if (!isId(id)) throw wire.bad();
    return id;
  };
  const runDeps = (deps: D, ctx: C | undefined): RunDeps => ({
    api: deps.api,
    db: deps.db,
    locks: deps.locks,
    now: deps.now,
    sites: deps.sites,
    isPrivate: deps.isPrivate,
    place: ctx?.place ?? 'dialog',
  });
  const pagesOf = async (deps: D, id: string) => {
    const workspace = await deps.db.workspaces.get(id);
    if (!workspace) return undefined;
    const all = await collectPages(deps.api, deps.db, deps.sites);
    return { workspace, matched: matchWorkspace(workspace, all).matched };
  };

  return {
    async 'project.steps'(raw: unknown, deps: D): Promise<StepsAnswer> {
      const id = idOf(only(raw, 'id'));
      const found = await pagesOf(deps, id);
      if (!found) return { status: 'gone' };
      const { workspace, matched } = found;
      const running = await readRunning(deps.db, deps.isPrivate);
      const run = running?.workspace.id === id ? running.run : undefined;
      const steps = (workspace.steps ?? []).filter((s) => !deps.isPrivate(s.url));
      const collapse = await workCollapseOptions(deps.api);
      const taken = new Set<string>();
      let opens = 0;
      for (const { url } of steps) {
        const keys = pageIdentityKeys(url, collapse);
        if (!keys.some((k) => taken.has(k))) opens += 1;
        for (const k of keys) taken.add(k);
      }
      return {
        status: 'ok',
        name: workspace.name,
        ...(workspace.emoji ? { emoji: workspace.emoji } : {}),
        steps: steps.map((s) => ({
          ...s,
          site: siteName(s.url),
          done: run?.done.includes(s.id) ?? false,
        })),
        opens,
        pages: matched
          .filter((p) => !pageIdentityKeys(p.url, collapse).some((k) => taken.has(k)))
          .slice(0, MAX_PAGES)
          .map(({ url, title }) => ({ url, title, site: siteName(url) })),
        ...(run ? { startedAt: run.at } : {}),
        ...(workspace.lastRun ? { last: workspace.lastRun } : {}),
      };
    },

    async 'project.saveSteps'(raw: unknown, deps: D, ctx?: C): Promise<RunAnswer> {
      const args = only(raw, 'id,steps');
      const id = idOf(args);
      if (!Array.isArray(args.steps) || args.steps.length > MAX_PAGES + MAX_STEPS) throw wire.bad();
      const rows = args.steps.map((row: unknown) => {
        const { id: step, url, text } = (row ?? {}) as Record<string, unknown>;
        if (step !== undefined && !isId(step)) throw wire.bad();
        if (typeof url !== 'string' || !isHttpUrl(url) || url.length > 8192) throw wire.bad();
        if (typeof text !== 'string' || text.length > 2000) throw wire.bad();
        return { ...(step === undefined ? {} : { id: step }), url, text };
      });
      const found = await pagesOf(deps, id);
      return saveSteps(runDeps(deps, ctx), id, rows, found?.matched ?? []);
    },

    async 'project.start'(raw: unknown, deps: D, ctx?: C): Promise<RunAnswer> {
      return startRun(runDeps(deps, ctx), idOf(only(raw, 'id')));
    },

    async 'project.tick'(raw: unknown, deps: D, ctx?: C): Promise<RunAnswer> {
      const args = only(raw, 'id,on,step');
      if (typeof args.on !== 'boolean') throw wire.bad();
      return tickStep(runDeps(deps, ctx), idOf(args), idOf(args, 'step'), args.on);
    },

    async 'project.open'(raw: unknown, deps: D, ctx?: C): Promise<RunAnswer> {
      const args = only(raw, 'id,step');
      return openStep(runDeps(deps, ctx), idOf(args), idOf(args, 'step'));
    },

    async 'project.end'(raw: unknown, deps: D, ctx?: C): Promise<RunAnswer> {
      return endRun(runDeps(deps, ctx), idOf(only(raw, 'id')));
    },

    async 'project.kinds'(raw: unknown, deps: D, ctx?: C) {
      const { id, on } = only(raw, 'id,on');
      if (!isId(id) || typeof on !== 'boolean') throw wire.bad();
      const { db, now } = deps;
      return deps.locks.request(WORKSPACE_LOCK, () =>
        db.transaction('rw', db.workspaces, db.history, async () => {
          const old = await db.workspaces.get(id);
          if (!old) return { summary: 'That workspace is no longer there.' };
          const summary = on
            ? 'Sorted into pull requests, decisions, sites and so on'
            : 'Back to one list';
          if ((old.kinds ?? false) === on) return { summary };
          await db.workspaces.update(id, { kinds: on });
          const step = await recordHistoryInTx(db, {
            kind: 'workspaces.change',
            label: `${on ? 'Sorted' : 'Stopped sorting'} “${old.name}” by kind of page`,
            place: ctx?.place ?? 'dialog',
            at: now(),
            parts: [
              {
                id: 'kinds',
                payload: {
                  do: 'fields',
                  id,
                  before: { kinds: old.kinds ?? null },
                  after: { kinds: on },
                },
              },
            ],
          });
          return { summary, ...(step ? { step: step.id } : {}) };
        })
      );
    },
  };
}
