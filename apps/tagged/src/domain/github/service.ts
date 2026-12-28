import type { RecogniseOptions } from '@tag-manager/url';
import type { ChromeApi } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import type { TaggedDb } from '../db';
import { isLowPowerOn } from '../performance/low-power';
import type { SiteLookup } from '../sites/registry';
import { workOptions } from '../work/options';
import {
  clampWait,
  GITHUB_ORIGIN,
  type GithubFetch,
  githubQuery,
  MIN_WAIT_MS,
  type Problem,
  type Reply,
  TOKEN_SHAPE,
} from './client';
import { buildBatch, canWait, MAX_BATCH, parseItems, parseQueue, VIEWER_QUERY } from './query';
import { lookupRef } from './ref';
import { readGithubSettings } from './settings';
import {
  endGithubSession,
  forgetGithub,
  GITHUB_ALARM,
  GITHUB_LOCK,
  GITHUB_STATE_KEY,
  GITHUB_TOKEN_KEY,
  type GithubState,
  githubSession,
  readState,
  readToken,
  releaseGithubHost,
  writeState,
} from './store';
import type { GithubItem, ItemRef } from './types';

export const SWEEP_MINUTES = 30;
/** At most one batch in this long, however often the worker wakes or the alarm fires. */
export const MIN_BATCH_GAP_MS = 25 * 60_000;
/** On demand: one item this often, and any item at most this often. */
export const ITEM_GAP_MS = 60_000;
export const TOUCH_GAP_MS = 10_000;
const REFRESH_LOCK = 'tagged-github-refresh';

export interface GithubDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  sites: Pick<SiteLookup, 'ready' | 'isPrivateUrl'>;
  fetch: GithubFetch;
  /** GitHub answered, and the cache is new. */
  onItems?: () => void;
}

export type Outcome = 'sent' | 'off' | 'low-power' | 'too-soon' | 'blocked' | 'failed';

export interface GithubStatus {
  connected: boolean;
  /** Developer features, the GitHub switch or a private-site rule keep it quiet. */
  off: boolean;
  login?: string;
  problem?: Problem;
  lastOkAt?: number;
  blockedUntil?: number;
}

const WRONG: Partial<Record<Problem, string>> = {
  auth: 'GitHub rejected the token. Check that it is complete and has not expired.',
  sso: 'Authorise the token for your organisation’s single sign-on, then try again.',
  denied: 'GitHub refused the token.',
  rate: 'GitHub is limiting requests. Try again later.',
  offline: 'Could not reach GitHub.',
  server: 'GitHub did not answer. Try again later.',
};

/** Moves the queue flags to what the search returned (nothing, when the queue is off). */
function applyQueue(
  rows: Map<string, GithubItem>,
  old: ReadonlyMap<string, GithubItem>,
  { items, complete }: ReturnType<typeof parseQueue>
) {
  const fresh = new Set(rows.keys());
  const listed = new Set(items.map((q) => q.key));
  for (const r of [...old.values(), ...rows.values()]) {
    if (!r.queue || listed.has(r.key)) continue;
    const row = rows.get(r.key) ?? r;
    // Absent from an incomplete answer: kept, but no longer claimed.
    const keep = !complete && canWait(row);
    rows.set(r.key, { ...row, queue: keep, queueUnsure: keep });
  }
  for (const q of items) {
    // A row this query did not read in full takes only what the search said: older checks must
    // not ride along under a new time.
    const row = fresh.has(q.key) ? rows.get(q.key) : undefined;
    if (!row) rows.set(q.key, q);
    else if (canWait(row)) {
      const { title, queuedAt } = q;
      rows.set(q.key, { ...row, queue: true, title, queuedAt, queueUnsure: false });
    } else rows.set(q.key, { ...row, queue: false, queueUnsure: false });
  }
}

export function createGithubService(deps: GithubDeps) {
  const { api, db, locks, now, sites } = deps;
  const isPrivate = (url: string) => sites.isPrivateUrl(url);

  /** What to recognise with, or `undefined` when nothing may be looked up at all. */
  async function options(): Promise<RecogniseOptions | undefined> {
    await sites.ready();
    const work = await workOptions(api);
    if (!work || work.providers?.github === false) return undefined;
    if (isPrivate('https://github.com/') || isPrivate('https://api.github.com/')) return undefined;
    return work;
  }

  const allowed = () => api.permissions.contains({ origins: [GITHUB_ORIGIN] });

  /** Writes the poll state only while the connection it was read under still stands. */
  const writeLive = (session: AbortSignal, state: GithubState) =>
    locks.request(GITHUB_LOCK, async () => {
      if (!session.aborted) await writeState(api, state);
    });

  /** Notes why a request failed and when the next may be sent. */
  function failed(state: GithubState, reply: Extract<Reply, { ok: false }>): GithubState {
    const failures = (state.failures ?? 0) + 1;
    const wait =
      reply.waitMs ??
      (reply.problem === 'sso' ? 60 * 60_000 : clampWait(MIN_WAIT_MS * 2 ** (failures - 1)));
    return { ...state, problem: reply.problem, failures, blockedUntil: now() + wait };
  }

  /** `undefined` while it is all right to send. A clock set back cannot stretch a wait for ever. */
  async function held(state: GithubState, session: AbortSignal): Promise<boolean> {
    if (state.problem === 'auth') return true;
    if (state.blockedUntil === undefined) return false;
    const left = state.blockedUntil - now();
    if (left > clampWait(left)) {
      state.blockedUntil = now() + clampWait(left);
      await writeLive(session, state);
    }
    return left > 0;
  }

  /** Open tabs (never private windows), then saved pages, that may be looked up. */
  async function candidates(work: RecogniseOptions) {
    const tabs = await api.tabs.query({});
    const open = new Map<string, ItemRef>();
    for (const tab of tabs) {
      if (tab.incognito === true) continue;
      const ref = lookupRef(tab.pendingUrl || tab.url || '', work, isPrivate);
      if (ref) open.set(ref.key, ref);
    }
    const saved = new Map<string, ItemRef>();
    for (const page of await db.pages.orderBy('updatedAt').reverse().toArray()) {
      const ref = lookupRef(page.url, work, isPrivate);
      if (ref && !open.has(ref.key)) saved.set(ref.key, ref);
    }
    return { open, saved };
  }

  /** Pull requests a snooze waits for: a page is closed until GitHub answers about them. */
  async function waited(work: RecogniseOptions) {
    const refs = new Map<string, ItemRef>();
    for (const { until } of await db.snoozes.where('status').equals('sleeping').toArray()) {
      const ref = until?.kind === 'pr' ? lookupRef(until.url, work, isPrivate) : undefined;
      if (ref) refs.set(ref.key, ref);
    }
    return refs;
  }

  /**
   * Sends one query for `refs` and stores the answer. The token is read again right before
   * sending, and nothing is stored if the connection ended while GitHub was answering.
   */
  async function ask(
    token: string,
    refs: readonly ItemRef[],
    work: RecogniseOptions,
    batch?: { queue: boolean; keep: ReadonlySet<string> }
  ): Promise<Outcome> {
    const { query, variables } = buildBatch(refs, batch?.queue === true);
    const session = githubSession();
    // No await between this check and the request.
    if ((await readToken(api)) !== token || session.aborted) return 'off';
    const reply = await githubQuery(deps, token, query, variables, session);
    return locks.request(GITHUB_LOCK, async (): Promise<Outcome> => {
      if (session.aborted || (await readToken(api)) !== token) return 'off';
      const state = await readState(api);
      if (!reply.ok) {
        await writeState(api, failed(state, reply));
        // What was asked for is not current, even once some later request gets through.
        const asked = await db.githubItems.bulkGet(refs.map((r) => r.key));
        await db.githubItems.bulkPut(asked.flatMap((r) => (r ? [{ ...r, failed: true }] : [])));
        return 'failed';
      }
      // A rule added while the request was out wins over its answer.
      if (!(await options())) return 'off';
      const old = new Map((await db.githubItems.toArray()).map((r) => [r.key, r]));
      const context = { now: now(), prefixes: work.prefixes ?? [], isPrivate };
      const rows = new Map(
        parseItems(reply, refs, old, context)
          .filter((r) => !isPrivate(r.url))
          .map((r) => [r.key, r])
      );
      if (batch) {
        applyQueue(
          rows,
          old,
          batch.queue ? parseQueue(reply, context) : { items: [], complete: true }
        );
      }
      await db.githubItems.bulkPut([...rows.values()]);
      if (batch) {
        // Only what is open, saved or waiting on you is kept.
        const gone = (await db.githubItems.toArray()).filter(
          (r) => !batch.keep.has(r.key) && !r.queue
        );
        await db.githubItems.bulkDelete(gone.map((r) => r.key));
      }
      await writeState(api, {
        ...state,
        problem: undefined,
        failures: 0,
        blockedUntil: reply.holdMs === undefined ? undefined : now() + reply.holdMs,
        lastOkAt: now(),
      });
      deps.onItems?.();
      return 'sent';
    });
  }

  /** The one batched query of a sweep. `force` (connecting) ignores only the gap. */
  function sweep(force = false): Promise<Outcome> {
    return locks.request(REFRESH_LOCK, async (): Promise<Outcome> => {
      const session = githubSession();
      const token = await readToken(api);
      const work = token ? await options() : undefined;
      if (!token || !work) return 'off';
      if (await isLowPowerOn(api)) return 'low-power';
      const state = await readState(api);
      if (!(await allowed())) {
        await writeLive(session, { ...state, problem: 'permission' });
        return 'blocked';
      }
      if (await held(state, session)) return 'blocked';
      const last = state.lastBatchAt;
      if (!force && last !== undefined) {
        // The clock went back: count from now instead of sending again.
        if (last > now() + MIN_WAIT_MS) await writeLive(session, { ...state, lastBatchAt: now() });
        if (now() - last < MIN_BATCH_GAP_MS) return 'too-soon';
      }
      await writeLive(session, { ...state, lastBatchAt: now() });
      const { open, saved } = await candidates(work);
      const first = await waited(work);
      const rows = new Map((await db.githubItems.toArray()).map((r) => [r.key, r]));
      const age = (ref: ItemRef) => rows.get(ref.key)?.fetchedAt ?? 0;
      const oldestFirst = (a: ItemRef, b: ItemRef) => age(a) - age(b);
      // A queue row in doubt is read by name, which is how a merged one is found out.
      const doubted = [...rows.values()].flatMap((r) => {
        const ref = r.queue && r.queueUnsure ? lookupRef(r.url, work, isPrivate) : undefined;
        return ref && !open.has(ref.key) && !saved.has(ref.key) ? [ref] : [];
      });
      const all = [
        ...[...first.values()].sort(oldestFirst),
        ...[...open.values()].sort(oldestFirst),
        ...doubted.sort(oldestFirst),
        // A merged saved page will not change again.
        ...[...saved.values()].filter((r) => rows.get(r.key)?.state !== 'merged').sort(oldestFirst),
      ];
      const refs = [...new Map(all.map((r) => [r.key, r])).values()].slice(0, MAX_BATCH);
      const { reviewQueue } = await readGithubSettings(api);
      if (refs.length === 0 && !reviewQueue) return 'off';
      const keep = new Set([...first.keys(), ...open.keys(), ...saved.keys()]);
      return ask(token, refs, work, { queue: reviewQueue, keep });
    });
  }

  /** The pull requests named by `urls`, now: the palette opening on one, or a click. */
  function refresh(urls: readonly string[], onDemand = true): Promise<Outcome> {
    return locks.request(REFRESH_LOCK, async (): Promise<Outcome> => {
      const session = githubSession();
      const token = await readToken(api);
      const work = token ? await options() : undefined;
      if (!token || !work) return 'off';
      const refs = new Map(
        urls.flatMap((url) => {
          const ref = lookupRef(url, work, isPrivate);
          return ref ? [[ref.key, ref] as const] : [];
        })
      );
      if (refs.size === 0) return 'off';
      if (onDemand && (await isLowPowerOn(api))) return 'low-power';
      const state = await readState(api);
      if (!(await allowed()) || (await held(state, session))) return 'blocked';
      if (onDemand) {
        const rows = await db.githubItems.bulkGet([...refs.keys()]);
        // A time in the future (the clock went back) does not count as fresh or as recent.
        const recent = (at: number | undefined, gap: number) =>
          at !== undefined && Math.abs(now() - at) < gap;
        if (recent(state.lastTouchAt, TOUCH_GAP_MS)) return 'too-soon';
        if (rows.every((r) => recent(r?.fetchedAt, ITEM_GAP_MS))) return 'too-soon';
        await writeLive(session, { ...state, lastTouchAt: now() });
      }
      return ask(token, [...refs.values()].slice(0, MAX_BATCH), work);
    });
  }

  async function status(): Promise<GithubStatus> {
    const token = await readToken(api);
    if (!token) return { connected: false, off: false };
    const state = await readState(api);
    return {
      connected: true,
      off: !(await options()),
      login: state.login,
      // Granted again since: the stored note of its loss is out of date.
      problem: !(await allowed())
        ? 'permission'
        : state.problem === 'permission'
          ? undefined
          : state.problem,
      lastOkAt: state.lastOkAt,
      blockedUntil: state.blockedUntil,
    };
  }

  const ensureAlarm = async () => {
    if ((await api.alarms.get(GITHUB_ALARM))?.periodInMinutes === SWEEP_MINUTES) return;
    await api.alarms.create(GITHUB_ALARM, {
      delayInMinutes: SWEEP_MINUTES,
      periodInMinutes: SWEEP_MINUTES,
    });
  };

  /** Checks the token with GitHub, then keeps it. The host was asked for by the click. */
  async function connect(token: string): Promise<{ connected: boolean; message: string }> {
    const refuse = async (message: string) => {
      if (!(await readToken(api))) await releaseGithubHost(deps);
      return { connected: false, message };
    };
    const result = await locks.request(GITHUB_LOCK, async () => {
      if (!TOKEN_SHAPE.test(token)) {
        return refuse('That is not a fine-grained token (it starts with github_pat_).');
      }
      if (!(await options())) {
        return refuse('GitHub is switched off, or github.com is marked private.');
      }
      if (!(await allowed())) return refuse('Access to api.github.com was not allowed.');
      const session = githubSession();
      const reply = await githubQuery(deps, token, VIEWER_QUERY, {}, session);
      if (session.aborted) return refuse('Disconnected while connecting. Nothing was saved.');
      if (!reply.ok) return refuse(WRONG[reply.problem] ?? 'Could not connect.');
      const login = (reply.data.viewer as { login?: unknown } | undefined)?.login;
      if (typeof login !== 'string') return refuse('GitHub did not say whose token that is.');
      // Whatever the old token still has on the way is no longer wanted.
      endGithubSession();
      // Another account's cache is not this one's.
      await db.githubItems.clear();
      await api.storage.local.remove(GITHUB_STATE_KEY);
      await api.storage.local.set({ [GITHUB_TOKEN_KEY]: token });
      // And again: a sweep may have started, on the old token, while this was saved.
      endGithubSession();
      await writeState(api, { login });
      await ensureAlarm();
      return { connected: true, message: `Connected as ${login}.` };
    });
    // Saved by now, so a failed first read does not make this a failed connection.
    if (result.connected)
      await sweep(true).catch(() => console.error('[tagged] GitHub refresh failed'));
    return result;
  }

  /** Subscribes at once, like every listener; the alarm is then re-created if a token is held. */
  function register(): { ready: Promise<void>; stop(): void } {
    const stop = api.alarms.onAlarm((alarm) => {
      if (alarm.name !== GITHUB_ALARM) return;
      sweep().catch(() => console.error('[tagged] GitHub refresh failed'));
    });
    const ready = readToken(api)
      .then((token) => (token ? ensureAlarm() : undefined))
      .catch(() => console.error('[tagged] GitHub alarm failed'));
    return { ready, stop };
  }

  return {
    register,
    connect,
    disconnect: () => forgetGithub(deps),
    sweep,
    refresh,
    status,
    options,
  };
}

export type GithubService = ReturnType<typeof createGithubService>;
export type { GithubItem };
