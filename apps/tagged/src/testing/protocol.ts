import type { CommandResult } from '../background/commands';
import type { OmniboxOutcome } from '../background/omnibox';
import type { PendingClose, ShelfLogEntry, Snooze } from '../domain/db';
import type { CollapsedRun } from '../domain/groups';
import type { FlagState } from '../domain/performance/flags';
import type { BatteryReading, LowPowerState } from '../domain/performance/low-power';
import type { CheckResult, CheckSource } from '../domain/performance/runtime';
import type { ShelfSettings } from '../domain/settings';
import type { ShelfSweepResult } from '../domain/shelf';
import type { WakeResult } from '../domain/snooze';
import type { ReplayResult } from '../domain/stash';
import type { OmniboxDisposition, OmniboxSuggestResult } from '../platform/chrome-api';

/**
 * The wire format between the e2e harness page and the service worker. Types only plus one
 * constant: nothing here is reachable from the production build, because the only importers are
 * the harness page and the worker's e2e-only hooks (both compiled out outside `--mode e2e`).
 */

export const TEST_MESSAGE_TYPE = 'tagged-test';

/**
 * A distinctive literal that both test-hook entry points reference at runtime (the worker's
 * `status` reply and `window.__taggedTest.sentinel`), so it survives minification in an e2e build.
 * tests/build-artefacts.test.ts asserts it is in the e2e output (the guard isn't vacuous) and in no
 * production file (the hooks really are gone), however the other strings get renamed.
 */
export const TEST_HOOKS_SENTINEL = 'tagged-e2e-hooks-7f3c';

/** A journal row to plant. Omitted fields get defaults; see `seed` in worker-hooks.ts. */
export interface SeedJournalRow {
  tabId: number;
  url: string;
  title?: string;
  /** Defaults to the current session id. Pass any other string for an old-session row. */
  sessionId?: string;
  /** Defaults to `bookmarked` when `bookmark` is set, else `pending`. */
  status?: PendingClose['status'];
  /** Index into `SeedFixture.bookmarks`: the row records that bookmark's id. */
  bookmark?: number;
  /** The row records this existing bookmark id (instead of `bookmark`). */
  bookmarkId?: string;
  /** The row's `createdAt` is `now() - ageMs`. Default 0. */
  ageMs?: number;
}

export interface SeedFixture {
  /** Bookmarks created in the Tagged folder (which is created if missing), in order. */
  bookmarks?: Array<{ title: string; url: string }>;
  journal?: SeedJournalRow[];
}

export interface SeedResult {
  bookmarkIds: string[];
  rowKeys: string[];
}

export interface DumpResult {
  sessionId: string;
  journal: PendingClose[];
  /** Id of the Tagged folder the database points at, if it still exists. */
  folderId?: string;
  /** The Tagged folder's children, in order. */
  bookmarks: Array<{ id: string; title: string; url?: string }>;
}

export interface WorkerStatus {
  /** A new random value every time the worker script starts: proves a restart happened. */
  bootId: string;
  /** Read inside the worker, so it proves the listener was registered in THIS life. */
  hasCommandListener: boolean;
  hasMessageListener: boolean;
  now: number;
  sentinel: string;
}

/** What the e2e tests need to see of Shelf's stored state. */
export interface ShelfStateDump {
  settings: ShelfSettings;
  settingsOk: boolean;
  /** Tab id to the last activation time Tagged recorded. */
  activations: Array<[tabId: number, at: number]>;
  /** The stored first-seen copy keyed by URL (storage.local), with its session id. */
  seen?: { sessionId: string; entries: Record<string, number> };
  sessionId: string;
  log: ShelfLogEntry[];
  /** The `shelf-sweep` alarm, if scheduled. */
  alarm?: { scheduledTime: number; periodInMinutes?: number };
  /** The Shelf folder's children, if the folder exists. */
  shelfBookmarks: Array<{ id: string; title: string; url?: string }>;
  shelfFolderId?: string;
}

export interface TestOps {
  runCommand: { args: { name: string }; result: CommandResult };
  seed: { args: { fixture: SeedFixture }; result: SeedResult };
  dump: { args: Record<string, never>; result: DumpResult };
  setNow: { args: { ms: number }; result: { now: number } };
  replay: { args: Record<string, never>; result: ReplayResult };
  status: { args: Record<string, never>; result: WorkerStatus };
  runShelfSweep: { args: Record<string, never>; result: ShelfSweepResult };
  shelfState: { args: Record<string, never>; result: ShelfStateDump };
  /** What the omnibox would suggest for `text`: the worker's own handler, no address bar needed. */
  omniboxQuery: { args: { text: string }; result: OmniboxSuggestResult[] };
  /** Enter in the omnibox with `text` (a suggestion's `content`, or typed text) and a disposition. */
  omniboxEnter: {
    args: { text: string; disposition: OmniboxDisposition };
    result: OmniboxOutcome;
  };
  /** The next write of a snapshot row fails once (as a full disk would), so a bulk close must refuse. */
  failNextSnapshotWrite: { args: Record<string, never>; result: { armed: true } };
  /** The collapsed-groups alarm's handler, run now (its recompute decides what is due). */
  runCollapsedGroups: { args: Record<string, never>; result: CollapsedRun };
  /** The snooze alarm's handler, run now: wakes what is due at the harness clock. */
  runSnoozeWake: { args: Record<string, never>; result: WakeResult };
  /** Sleeping and woken snoozes, and the `snooze` alarm. */
  snoozeState: {
    args: Record<string, never>;
    result: { rows: Snooze[]; alarm?: { scheduledTime: number }; badge: number };
  };
  /** Records that a sweep ran a minute ago, as an alarm firing every interval would have. */
  shelfKeepAlive: { args: Record<string, never>; result: { at: number } };
  /** What `system.memory.getInfo` reports from now on (`null`: the real reading). */
  perfMemory: {
    args: { info: { capacity: number; availableCapacity: number } | null };
    result: { set: boolean };
  };
  /** Advances the fake cumulative CPU counters, as time passing at that load would. */
  perfAdvanceCpu: { args: { busyMs: number; idleMs: number }; result: { advanced: true } };
  /** Runs one performance check now (the alarm handlers' own function). */
  perfCheck: { args: { source: CheckSource }; result: CheckResult };
  perfState: { args: Record<string, never>; result: PerformanceStateDump };
  /** What the offscreen page would have reported. */
  perfBattery: {
    args: { supported: boolean; level?: number; charging?: boolean };
    result: { recorded: true };
  };
}

/** What the e2e tests see of the performance runtime's stored state. */
export interface PerformanceStateDump {
  lowPower: LowPowerState;
  flags: FlagState;
  /** Tab ids Tagged muted. */
  mutedByUs: number[];
  battery?: BatteryReading;
  alarms: { memoryCheck?: number; cpuWatch?: number };
  offscreen: boolean;
  offscreenReasons: string[];
  transitions: number;
}

export type TestOpName = keyof TestOps;

export type TestRequest = {
  [K in TestOpName]: { type: typeof TEST_MESSAGE_TYPE; op: K } & TestOps[K]['args'];
}[TestOpName];

export type TestResponse = { ok: true; value: unknown } | { ok: false; error: string };
