import type { CommandResult } from '../background/commands';
import type { PendingClose } from '../domain/db';
import type { ReplayResult } from '../domain/stash';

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

export interface TestOps {
  runCommand: { args: { name: string }; result: CommandResult };
  seed: { args: { fixture: SeedFixture }; result: SeedResult };
  dump: { args: Record<string, never>; result: DumpResult };
  setNow: { args: { ms: number }; result: { now: number } };
  replay: { args: Record<string, never>; result: ReplayResult };
  status: { args: Record<string, never>; result: WorkerStatus };
}

export type TestOpName = keyof TestOps;

export type TestRequest = {
  [K in TestOpName]: { type: typeof TEST_MESSAGE_TYPE; op: K } & TestOps[K]['args'];
}[TestOpName];

export type TestResponse = { ok: true; value: unknown } | { ok: false; error: string };
