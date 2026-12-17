import { browser } from 'wxt/browser';
import { handleCommand } from '@/src/background/commands';
import {
  createMessageRouter,
  DEFAULT_ALLOWED_PAGES,
  handlePopoverConnect,
  originOf,
  type SenderPolicy,
} from '@/src/background/messages';
import { registerPopoverCleanup } from '@/src/background/popover';
import { handleInstalled, registerShelf } from '@/src/background/shelf';
import { observeMruReady } from '@/src/background/startup';
import { TaggedDb } from '@/src/domain/db';
import { createMruTracker } from '@/src/domain/mru';
import { replayJournal } from '@/src/domain/stash';
import { createRealChromeApi } from '@/src/platform/chrome-api.real';
import { createLockManager } from '@/src/platform/locks';
import { createTestClock, registerTestHooks } from '@/src/testing/worker-hooks';

export default defineBackground(() => {
  const api = createRealChromeApi();
  const db = new TaggedDb();
  const locks = createLockManager();
  // The injected clock. Only an e2e build can move it (`import.meta.env.MODE` is replaced at
  // build time, so the whole branch, and the test-hooks module, disappear from production).
  const testClock = import.meta.env.MODE === 'e2e' ? createTestClock() : undefined;
  const now = testClock ? testClock.now : Date.now;
  // The MRU tracker and popover capability cleanup subscribe synchronously at top level.
  const mru = createMruTracker(api, { now });
  observeMruReady(mru);
  const deps = {
    api,
    db,
    mru,
    locks,
    now,
    runtimeUrl: (path: string) => browser.runtime.getURL(path as `/popover.html${string}`),
    report: (m: string) => console.info(`[tagged] ${m}`),
  };

  // Listeners are registered synchronously at the top level, before any await (§7.16 rule 4),
  // so the event that woke the worker is not missed.
  browser.commands.onCommand.addListener((command) => {
    handleCommand(command, deps).catch((e) => console.error('[tagged] command failed', command, e));
  });

  // Shelf: the alarm and settings listeners are registered here, synchronously; the alarm itself
  // is re-created idempotently once settings are read. Opens the welcome page on a fresh install.
  const shelf = registerShelf({ api, db, mru, locks, now }, deps.report);
  void shelf.ready;
  browser.runtime.onInstalled.addListener((details) => {
    handleInstalled(api, details, deps.runtimeUrl).catch((e) =>
      console.error('[tagged] install handler failed', e)
    );
  });

  registerPopoverCleanup(api);
  const senderPolicy: SenderPolicy = {
    extensionId: browser.runtime.id,
    origin: originOf(browser.runtime.getURL('/')) ?? '',
    // The e2e harness page may call the same API the real pages do (compiled out of production).
    allowedPages:
      import.meta.env.MODE === 'e2e'
        ? [...DEFAULT_ALLOWED_PAGES, '/harness.html']
        : DEFAULT_ALLOWED_PAGES,
    shelfPages:
      import.meta.env.MODE === 'e2e' ? ['/tagged.html', '/harness.html'] : ['/tagged.html'],
  };
  const router = createMessageRouter({ api, db, mru, locks, now }, senderPolicy);
  void router.warm(); // never rejects
  browser.runtime.onConnect.addListener((port) => {
    void handlePopoverConnect(port, api, senderPolicy).catch((e) =>
      console.error('[tagged] popover port failed', e)
    );
  });
  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const reply = router.handle(message, sender);
    if (!reply) return false;
    reply.then(sendResponse);
    return true;
  });

  if (testClock) registerTestHooks(deps, testClock);

  // Finish what a previous worker life left half-done.
  replayJournal(api, db, { now, locks })
    .then((r) => {
      if (
        r.completed +
          r.retried +
          r.completedUnproven +
          r.adopted +
          r.stillFailing +
          r.needsAttention.length >
        0
      ) {
        console.info('[tagged] journal replay', r);
      }
    })
    .catch((e) => console.error('[tagged] journal replay failed', e));
});
