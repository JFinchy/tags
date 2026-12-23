import { browser } from 'wxt/browser';
import type { BackgroundDeps } from '../background/commands';
import { handleCommand } from '../background/commands';
import type { OmniboxHandlers } from '../background/omnibox';
import type { PendingClose } from '../domain/db';
import { readShelfSettings } from '../domain/settings';
import { runShelfSweep, SHELF_ALARM, writeLastSweep } from '../domain/shelf';
import { SEEN_LOCAL_KEY } from '../domain/shelf/activity';
import { ensureTaggedFolder, replayJournal } from '../domain/stash';
import { getStoredShelfFolderId, getStoredTaggedFolderId } from '../domain/stash/folder';
import { normalisedKey } from '../domain/url-key';
import { STASH_LOCK } from '../platform/locks';
import { getOrCreateSessionId } from '../platform/session';
import {
  type DumpResult,
  type SeedFixture,
  type SeedResult,
  type ShelfStateDump,
  TEST_HOOKS_SENTINEL,
  TEST_MESSAGE_TYPE,
  type TestOpName,
  type TestOps,
  type TestRequest,
  type TestResponse,
  type WorkerStatus,
} from './protocol';

/**
 * Worker-side e2e hooks. Reached only from `entrypoints/background.ts` behind
 * `import.meta.env.MODE === 'e2e'`, so none of this exists in a production build.
 *
 * The worker accepts a test message only from the harness page of this very extension:
 * `sender.id` is our own id AND `sender.url` is `<our origin>/harness.html`. A web page or
 * another extension can't produce either.
 */

/** New on every worker start. */
const BOOT_ID = globalThis.crypto.randomUUID();

/**
 * A clock the harness can move. `setNow(ms)` sets an offset, so time keeps flowing from `ms`. It
 * changes only what `now()` returns from then on; rows already written keep their timestamps.
 * It lives in worker memory: a worker restart resets it to real time.
 */
export function createTestClock() {
  let offset = 0;
  return {
    now: () => Date.now() + offset,
    set(ms: number) {
      offset = ms - Date.now();
      return Date.now() + offset;
    },
  };
}
export type TestClock = ReturnType<typeof createTestClock>;

export function isHarnessSender(sender: { id?: string; url?: string }): boolean {
  if (sender.id !== browser.runtime.id || sender.url === undefined) return false;
  try {
    const url = new URL(sender.url);
    return (
      url.origin === new URL(browser.runtime.getURL('/')).origin && url.pathname === '/harness.html'
    );
  } catch {
    return false;
  }
}

type Handlers = {
  [K in TestOpName]: (args: TestOps[K]['args']) => Promise<TestOps[K]['result']>;
};

export function registerTestHooks(
  deps: BackgroundDeps,
  clock: TestClock,
  extras: { omnibox: OmniboxHandlers }
): void {
  const { api, db, locks } = deps;

  async function seed(fixture: SeedFixture): Promise<SeedResult> {
    return locks.request(STASH_LOCK, async () => {
      const bookmarkIds: string[] = [];
      if (fixture.bookmarks?.length) {
        const folderId = await ensureTaggedFolder(api, db);
        for (const b of fixture.bookmarks) {
          bookmarkIds.push((await api.bookmarks.create({ parentId: folderId, ...b })).id);
        }
      }
      const sessionId = await getOrCreateSessionId(api);
      const rowKeys: string[] = [];
      for (const r of fixture.journal ?? []) {
        const rowSession = r.sessionId ?? sessionId;
        const bookmarkId =
          r.bookmarkId ?? (r.bookmark === undefined ? undefined : bookmarkIds[r.bookmark]);
        if (r.bookmark !== undefined && bookmarkId === undefined) {
          throw new Error(`journal row refers to bookmark #${r.bookmark}, which was not seeded`);
        }
        const at = deps.now() - (r.ageMs ?? 0);
        const row: PendingClose = {
          key: `${rowSession}|${r.tabId}`,
          sessionId: rowSession,
          tabId: r.tabId,
          normalisedUrl: normalisedKey(r.url),
          url: r.url,
          title: r.title ?? r.url,
          reason: 'stash',
          status: r.status ?? (bookmarkId === undefined ? 'pending' : 'bookmarked'),
          bookmarkId,
          createdAt: at,
          updatedAt: at,
        };
        await db.pendingClose.put(row);
        rowKeys.push(row.key);
      }
      return { bookmarkIds, rowKeys };
    });
  }

  async function dump(): Promise<DumpResult> {
    const sessionId = await getOrCreateSessionId(api);
    const journal = await db.pendingClose.toArray();
    const storedId = await getStoredTaggedFolderId(db);
    let folderId: string | undefined;
    let bookmarks: DumpResult['bookmarks'] = [];
    if (storedId !== undefined) {
      try {
        const children = await api.bookmarks.getChildren(storedId);
        folderId = storedId;
        bookmarks = children.map((n) => ({ id: n.id, title: n.title, url: n.url }));
      } catch {
        // The folder is gone (the user deleted it); report it as absent.
      }
    }
    return { sessionId, journal, folderId, bookmarks };
  }

  async function shelfState(): Promise<ShelfStateDump> {
    const { settings, ok } = await readShelfSettings(api);
    const activations = [...(await deps.mru.activations()).entries()];
    const seen = (await api.storage.local.get(SEEN_LOCAL_KEY))[SEEN_LOCAL_KEY] as
      | ShelfStateDump['seen']
      | undefined;
    const alarm = await api.alarms.get(SHELF_ALARM);
    const shelfFolderId = await getStoredShelfFolderId(db);
    let shelfBookmarks: ShelfStateDump['shelfBookmarks'] = [];
    if (shelfFolderId !== undefined) {
      try {
        shelfBookmarks = (await api.bookmarks.getChildren(shelfFolderId)).map((n) => ({
          id: n.id,
          title: n.title,
          url: n.url,
        }));
      } catch {
        // The folder is gone.
      }
    }
    return {
      settings,
      settingsOk: ok,
      activations,
      seen,
      sessionId: await getOrCreateSessionId(api),
      log: await db.shelfLog.orderBy('shelvedAt').reverse().toArray(),
      alarm: alarm
        ? { scheduledTime: alarm.scheduledTime, periodInMinutes: alarm.periodInMinutes }
        : undefined,
      shelfBookmarks,
      shelfFolderId,
    };
  }

  const handlers: Handlers = {
    runCommand: ({ name }) => handleCommand(name, deps),
    seed: ({ fixture }) => seed(fixture),
    dump,
    setNow: async ({ ms }) => ({ now: clock.set(ms) }),
    replay: () => replayJournal(api, db, { now: deps.now, locks }),
    runShelfSweep: () =>
      runShelfSweep({ api, db, mru: deps.mru, locks, now: deps.now, sites: deps.sites }),
    shelfState,
    // The same functions the omnibox listeners call (Playwright cannot type into the address bar).
    omniboxQuery: ({ text }) => extras.omnibox.query(text),
    omniboxEnter: ({ text, disposition }) => extras.omnibox.onInputEntered(text, disposition),
    failNextSnapshotWrite: async () => {
      const original = db.snapshots.put;
      db.snapshots.put = (() => {
        db.snapshots.put = original; // one-shot
        return Promise.reject(new Error('Injected snapshot write failure'));
      }) as unknown as typeof db.snapshots.put;
      return { armed: true };
    },
    shelfKeepAlive: async () => {
      const at = deps.now() - 60_000;
      await writeLastSweep(api, { at });
      return { at };
    },
    status: async (): Promise<WorkerStatus> => ({
      bootId: BOOT_ID,
      hasCommandListener: browser.commands.onCommand.hasListeners(),
      hasMessageListener: browser.runtime.onMessage.hasListeners(),
      now: deps.now(),
      sentinel: TEST_HOOKS_SENTINEL,
    }),
  };

  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const request = message as Partial<TestRequest> | undefined;
    if (request?.type !== TEST_MESSAGE_TYPE) return false;
    if (!isHarnessSender(sender)) {
      // Not the harness page: refuse, and say nothing about what the hooks are.
      sendResponse({ ok: false, error: 'rejected' } satisfies TestResponse);
      return false;
    }
    const handler = handlers[request.op as TestOpName] as
      | ((args: unknown) => Promise<unknown>)
      | undefined;
    if (!handler) {
      sendResponse({ ok: false, error: `unknown op ${String(request.op)}` } satisfies TestResponse);
      return false;
    }
    handler(request)
      .then((value) => sendResponse({ ok: true, value } satisfies TestResponse))
      .catch((e: unknown) =>
        sendResponse({
          ok: false,
          error: e instanceof Error ? e.message : String(e),
        } satisfies TestResponse)
      );
    return true;
  });
}
