import type { ChromeApi, TabGroup } from '../../platform/chrome-api';
import { getOrCreateSessionId } from '../../platform/session';
import {
  type CollapsedSuspend,
  MINUTE_MS,
  readGroupSettings,
  subscribeGroupSettings,
} from '../settings';
import type { SiteLookup } from '../sites/registry';
import { keptByRule, type SuspendResult, type SuspendSkipReason, suspendTabs } from '../suspend';
import { isHttpUrl } from '../url-key';

/**
 * Suspend collapsed groups (§7.11; off / 10 min / 1 h, default off).
 *
 * `tabGroups.onUpdated` with `collapsed: true` records WHEN the group was collapsed in
 * `storage.session` (ids and times only mean something inside this browser session, which is how
 * long that storage lives) and schedules the one-shot alarm `collapsed-groups` for the earliest
 * due time. Expanding the group clears its entry.
 *
 * The alarm handler never counts firings (§7.16 rule 2): it recomputes from what is true now.
 * For every group that is STILL collapsed and whose `collapsedAt + delay` has passed it discards
 * the tabs, through the same `suspendTabs` as the manual command (which leaves the active tab,
 * audible tabs and non-web pages alone). It also skips:
 *  - shared groups ("searched only", §7.11), and
 *  - tabs on a `keep-loaded` site (§7.12), the person's explicit "never unload this".
 * Nobody picked these tabs one by one, so the guards in `suspend/protect.ts` apply: a meeting tab
 * or a PDF stays loaded; a tab that is only busy for now is tried again after another delay.
 *
 * Private-site tabs ARE suspended: unloading a tab stores nothing and loses nothing Tagged keeps,
 * so the private-site rule (never save, search or snapshot) has nothing to protect here.
 *
 * Group ids change across restarts, so a group that is collapsed when the worker starts without an
 * entry for THIS session gets `collapsedAt = now`; an id from another session is never acted on.
 */

export const COLLAPSED_ALARM = 'collapsed-groups';
export const COLLAPSED_KEY = 'tagged.groups.collapsed';

export const COLLAPSED_DELAY_MS: Record<Exclude<CollapsedSuspend, 'off'>, number> = {
  '10m': 10 * MINUTE_MS,
  '1h': 60 * MINUTE_MS,
};

interface Entry {
  at: number;
  /**
   * Unique per recorded collapse (the counter lives in `Stored.seq`). The alarm only ever
   * finishes the generation it started with: a collapse recorded while it is acting is a new
   * clock, not this one.
   */
  gen: number;
  /** The group's tabs were suspended: do not do it again unless it is collapsed anew. */
  done?: true;
}
interface Stored {
  v: 1;
  sessionId: string;
  /** Monotonic: the next generation to hand out. */
  seq: number;
  groups: Record<string, Entry>;
}

export interface CollapsedDeps {
  api: ChromeApi;
  sites: Pick<SiteLookup, 'ready' | 'resolve'>;
  now: () => number;
  /** Chrome gives a discarded tab a new id: Shelf's first-seen time moves with it. */
  onReplaced?: (oldId: number, newId: number) => Promise<void> | void;
}

export interface CollapsedRun {
  /** The groups whose tabs were suspended this time. */
  groups: number;
  suspended: number;
  skipped: number;
  /** When the next group falls due, if any. */
  nextAt?: number;
}

/** Skips that end by themselves (a meeting tab frees up once long unused). A PDF does not. */
const PASSING: ReadonlySet<SuspendSkipReason> = new Set([
  'audible',
  'recent-sound',
  'call-site',
  'chat',
  'changed',
  'loading',
]);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

async function read(api: ChromeApi, sessionId: string): Promise<Stored> {
  try {
    const raw = (await api.storage.session.get(COLLAPSED_KEY))[COLLAPSED_KEY];
    if (isRecord(raw) && raw.v === 1 && raw.sessionId === sessionId && isRecord(raw.groups)) {
      const groups: Record<string, Entry> = {};
      for (const [id, e] of Object.entries(raw.groups)) {
        if (isRecord(e) && typeof e.at === 'number' && Number.isFinite(e.at)) {
          groups[id] = {
            at: e.at,
            gen: typeof e.gen === 'number' && Number.isFinite(e.gen) ? e.gen : 0,
            ...(e.done === true ? { done: true as const } : {}),
          };
        }
      }
      const seq = typeof raw.seq === 'number' && Number.isFinite(raw.seq) ? raw.seq : 0;
      return { v: 1, sessionId, seq, groups };
    }
  } catch {
    // Unreadable: start empty (collapsed groups then count from now, the safe direction).
  }
  return { v: 1, sessionId, seq: 0, groups: {} };
}

const write = (api: ChromeApi, stored: Stored) =>
  api.storage.session.set({ [COLLAPSED_KEY]: stored }).catch(() => undefined);

export interface CollapsedKeeper {
  /** The browser reported a group's new state. */
  onGroupUpdated(group: TabGroup): Promise<void>;
  /** Recompute everything from the live state; discard what is due; schedule the alarm. Never rejects. */
  run(): Promise<CollapsedRun>;
  stop(): void;
}

export function createCollapsedKeeper(deps: CollapsedDeps): CollapsedKeeper {
  const { api, now } = deps;
  let chain: Promise<unknown> = Promise.resolve();
  // One at a time: two runs interleaving would each read the same entries and lose a write.
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = chain.then(fn, fn);
    chain = next.catch(() => undefined);
    return next;
  };

  // Entry writes are their own chain so a collapse/expand can be recorded while a discard is
  // mid-flight (that is exactly what the generation check has to see).
  let entryChain: Promise<unknown> = Promise.resolve();
  const withEntries = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = entryChain.then(fn, fn);
    entryChain = next.catch(() => undefined);
    return next;
  };

  /** Records the state the event itself reports. A rename while collapsed keeps the clock. */
  async function noteGroupEvent(group: TabGroup): Promise<void> {
    if (typeof group?.id !== 'number') return;
    await withEntries(async () => {
      const sessionId = await getOrCreateSessionId(api);
      const stored = await read(api, sessionId);
      const id = String(group.id);
      if (group.collapsed === false) {
        // The expand is in the EVENT, not in a later query: by the time anyone queries, the
        // person may have collapsed it again. Drop the entry so that collapse is its own clock.
        if (stored.groups[id] === undefined) return;
        delete stored.groups[id];
      } else if (group.collapsed === true && stored.groups[id] === undefined) {
        stored.seq += 1;
        stored.groups[id] = { at: now(), gen: stored.seq };
      } else {
        return; // colour/title/... while collapsed: keep the entry as it is
      }
      await write(api, stored);
    });
  }

  /**
   * Writes `next`, keeping any newer generation a note recorded while this run was acting (a
   * collapse that started after we decided is not ours to finish).
   */
  async function commitEntries(
    sessionId: string,
    next: Record<string, Entry>,
    started: Record<string, number>
  ): Promise<void> {
    await withEntries(async () => {
      const cur = await read(api, sessionId);
      const merged: Record<string, Entry> = {};
      let seq = cur.seq;
      for (const [id, e] of Object.entries(next)) {
        const live = cur.groups[id];
        merged[id] = live !== undefined && live.gen > e.gen ? live : e;
      }
      for (const [id, e] of Object.entries(cur.groups)) {
        if (merged[id] === undefined && e.gen > (started[id] ?? -1)) merged[id] = e;
      }
      for (const e of Object.values(merged)) seq = Math.max(seq, e.gen);
      await write(api, { v: 1, sessionId, seq, groups: merged });
    });
  }

  async function reconcile(suspendDue: boolean): Promise<CollapsedRun> {
    const out: CollapsedRun = { groups: 0, suspended: 0, skipped: 0 };
    const { settings } = await readGroupSettings(api);
    if (settings.suspendCollapsed === 'off') {
      await api.alarms.clear(COLLAPSED_ALARM).catch(() => false);
      return out;
    }
    const delay = COLLAPSED_DELAY_MS[settings.suspendCollapsed];
    const sessionId = await getOrCreateSessionId(api);
    const stored = await read(api, sessionId);
    const collapsed = await api.tabGroups.query({ collapsed: true });
    const t = now();

    // What is collapsed NOW decides everything: entries of groups that expanded or went away are
    // dropped, and a collapsed group nobody recorded gets a new generation counting from now.
    const next: Record<string, Entry> = {};
    // Every generation we saw up front, so the commit can tell "a note re-created this" from
    // "this entry is simply gone".
    const started: Record<string, number> = {};
    for (const [id, e] of Object.entries(stored.groups)) started[id] = e.gen;
    let seq = stored.seq;
    for (const g of collapsed) {
      const id = String(g.id);
      const prev = stored.groups[id];
      if (prev) next[id] = prev;
      else {
        seq += 1;
        next[id] = { at: t, gen: seq };
      }
    }

    if (suspendDue) {
      await deps.sites.ready();
      for (const g of collapsed) {
        const id = String(g.id);
        const entry = next[id] as Entry;
        if (entry.done || entry.at + delay > t) continue;
        const r = await suspendGroup(g, entry.gen, sessionId);
        if (r === 'gone') {
          // Expanded or gone between the query and the act: an empty result is NOT "done".
          // Drop the entry so a re-collapse starts a fresh clock and generation.
          delete next[id];
          continue;
        }
        if (r === 'shared') continue; // left alone, not marked (it may stop being shared)
        if (r === 'stale') {
          // A newer generation was recorded mid-act: that collapse has its own clock.
          delete next[id];
          continue;
        }
        out.groups += 1;
        out.suspended += r.suspended.length;
        out.skipped += r.skipped.length;
        // A tab that is busy for now is tried again a full delay later.
        if (r.skipped.some((s) => PASSING.has(s.reason))) entry.at = t;
        else entry.done = true;
      }
    }

    await commitEntries(sessionId, next, started);
    const pending = Object.values(next)
      .filter((e) => !e.done)
      .map((e) => e.at + delay);
    if (pending.length === 0) {
      await api.alarms.clear(COLLAPSED_ALARM).catch(() => false);
    } else {
      out.nextAt = Math.min(...pending);
      await api.alarms.create(COLLAPSED_ALARM, { when: Math.max(out.nextAt, t + 1_000) });
    }
    return out;
  }

  /** Why a group was or was not suspended. */
  type ActResult = 'gone' | 'shared' | 'stale' | SuspendResult;

  async function suspendGroup(group: TabGroup, gen: number, sessionId: string): Promise<ActResult> {
    // Re-read the group right before acting: it may have been shared or expanded meanwhile.
    const live = await api.tabGroups.get(group.id).catch(() => undefined);
    if (!live || !live.collapsed) return 'gone';
    if (live.shared === true) return 'shared';
    // And the collapse must still be the one we started with: a new generation recorded while
    // we were reading is a different clock, not this one.
    const stored = await read(api, sessionId);
    if (stored.groups[String(group.id)]?.gen !== gen) return 'stale';
    // Suspending keeps nothing, so a private group is suspended like any other.
    const tabs = await api.tabs.query({
      windowId: live.windowId,
      groupId: live.id,
      includePrivate: true,
    });
    const ids = tabs
      .filter((t) => {
        const url = t.url || t.pendingUrl;
        // Not a web page: suspendTabs would skip it; a keep-loaded site is the person's choice.
        return isHttpUrl(url) && !keptByRule(deps.sites, t);
      })
      .map((t) => t.id);
    return suspendTabs(api, ids, {
      automatic: true,
      now,
      sites: deps.sites,
      hold: (t) => keptByRule(deps.sites, t),
      ...(deps.onReplaced ? { onReplaced: deps.onReplaced } : {}),
    });
  }

  const guard = async (suspendDue: boolean): Promise<CollapsedRun> => {
    try {
      return await reconcile(suspendDue);
    } catch (e) {
      console.error('[tagged] collapsed groups failed', e);
      return { groups: 0, suspended: 0, skipped: 0 };
    }
  };

  return {
    onGroupUpdated: async (group: TabGroup) => {
      // The event payload says WHAT changed (an expand must be seen even if a later query already
      // shows the group collapsed again). Record it before queueing the recompute, so a discard
      // that is mid-flight sees the generation change and backs off.
      const noted = noteGroupEvent(group);
      await serial(async () => {
        await noted.catch(() => undefined);
        await guard(false);
      });
    },
    run: () => serial(() => guard(true)),
    stop() {},
  };
}

/**
 * Wires the keeper into the worker. Call it synchronously at the top level (§7.16 rule 4): the
 * listeners exist before the first await, so the event that woke the worker is not missed.
 */
export function registerCollapsedGroups(
  deps: CollapsedDeps,
  report: (message: string) => void = () => undefined
): { keeper: CollapsedKeeper; ready: Promise<void>; stop(): void } {
  const keeper = createCollapsedKeeper(deps);
  const offGroup = deps.api.tabGroups.onUpdated((group) => {
    void keeper.onGroupUpdated(group);
  });
  const offAlarm = deps.api.alarms.onAlarm((alarm) => {
    if (alarm.name !== COLLAPSED_ALARM) return;
    void keeper.run().then((r) => {
      if (r.suspended > 0) report(`Suspended ${r.suspended} tabs in ${r.groups} collapsed groups`);
    });
  });
  const offSettings = subscribeGroupSettings(deps.api, () => void keeper.run());
  // At every worker start: rebuild from the groups collapsed right now, and catch up on anything
  // that fell due while the worker slept (the alarm may have fired into a dead worker).
  const ready = keeper.run().then(() => undefined);
  return {
    keeper,
    ready,
    stop() {
      offGroup();
      offAlarm();
      offSettings();
    },
  };
}
