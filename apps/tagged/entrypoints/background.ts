import { browser } from 'wxt/browser';
import { handleCommand } from '@/src/background/commands';
import {
  createMessageRouter,
  DEFAULT_ALLOWED_PAGES,
  handlePopoverConnect,
  originOf,
  type SenderPolicy,
} from '@/src/background/messages';
import { createOmniboxHandlers, setOmniboxDefaultSuggestion } from '@/src/background/omnibox';
import { registerPopoverCleanup } from '@/src/background/popover';
import { handleInstalled, registerShelf } from '@/src/background/shelf';
import { observeMruReady } from '@/src/background/startup';
import { createBookmarkSync, subscribeBookmarkSync } from '@/src/domain/bookmarks';
import { TaggedDb } from '@/src/domain/db';
import { createOpenMarkers, refreshNoTwins, registerDuplicates } from '@/src/domain/duplicates';
import { registerCollapsedGroups } from '@/src/domain/groups';
import { createMruTracker } from '@/src/domain/mru';
import {
  BATTERY_MESSAGE_TYPE,
  createPerformanceRuntime,
  isOffscreenSender,
  parseBatteryMessage,
} from '@/src/domain/performance';
import { grandfatherShelfGroups } from '@/src/domain/settings';
import { moveFirstSeen } from '@/src/domain/shelf';
import { createSiteRegistry, registerMemory, registerPrivatePurge } from '@/src/domain/sites';
import { registerSnapshots, scheduleStartupSnapshot } from '@/src/domain/snapshots';
import { recoverPendingSnoozes, registerSnooze } from '@/src/domain/snooze';
import { replayJournal } from '@/src/domain/stash';
import { createRealChromeApi } from '@/src/platform/chrome-api.real';
import { createLockManager, STASH_LOCK } from '@/src/platform/locks';
import {
  createSystemOverrides,
  createTestClock,
  registerTestHooks,
} from '@/src/testing/worker-hooks';

export default defineBackground(() => {
  const realApi = createRealChromeApi();
  const db = new TaggedDb();
  const locks = createLockManager();
  // The injected clock. Only an e2e build can move it (`import.meta.env.MODE` is replaced at
  // build time, so the whole branch, and the test-hooks module, disappear from production).
  const testClock = import.meta.env.MODE === 'e2e' ? createTestClock() : undefined;
  const now = testClock ? testClock.now : Date.now;
  // Every page Tagged opens itself (restore, Undo, reopen) goes through `api`, which marks it so
  // the duplicate engine leaves it alone (§7.10).
  const markers = createOpenMarkers({ api: realApi, now });
  const api = markers.wrap(realApi);
  // The MRU tracker and popover capability cleanup subscribe synchronously at top level.
  // The site rules (§7.10): one cached registry, shared by every path that must respect them.
  // `subscribe()` listens to `storage.onChanged` (another device's rules) from the first tick.
  const sites = createSiteRegistry({ api, db, locks, now });
  sites.subscribe();
  void sites.ready();
  const mru = createMruTracker(api, { now, sites });
  observeMruReady(mru);
  registerMemory({ api, sites });
  registerPrivatePurge({ api, sites, mru, db, locks });
  // Snooze (§7.13) and collapsed-group suspend (§7.11): listeners are registered here,
  // synchronously. Both recompute from stored state at every worker start.
  // Existing Shelf users keep M2's behaviour for tab groups (§7.11); the parse rule already
  // applies it everywhere, this records it once so the Shelf view can show its notice.
  void grandfatherShelfGroups(api);
  const snooze = registerSnooze({ api, db, locks, now, sites }, (m) =>
    console.info(`[tagged] ${m}`)
  );
  void snooze.ready;
  const collapsed = registerCollapsedGroups(
    {
      api,
      sites,
      now,
      onReplaced: (oldId, newId) =>
        locks.request(STASH_LOCK, () => moveFirstSeen(api, oldId, newId)),
    },
    (m) => console.info(`[tagged] ${m}`)
  );
  void collapsed.ready;
  // Duplicate handling (§7.10): listeners subscribe here, synchronously. Asking No Twins whether
  // it is handling duplicates is fire-and-forget (it never holds up startup).
  const duplicates = registerDuplicates({
    api,
    db,
    locks,
    now,
    sites,
    markers,
    extensionOrigin: originOf(browser.runtime.getURL('/')),
    report: (m: string) => console.info(`[tagged] ${m}`),
    // The first worker of a browser session treats session restore as startup (not in e2e builds,
    // where a fresh profile would otherwise sit in the grace window).
    detectBrowserStart: import.meta.env.MODE !== 'e2e',
  });
  void refreshNoTwins(api, now);
  const deps = {
    api,
    db,
    mru,
    locks,
    now,
    sites,
    extensionOrigin: originOf(browser.runtime.getURL('/')),
    runtimeUrl: (path: string) => browser.runtime.getURL(path as `/popover.html${string}`),
    report: (m: string) => console.info(`[tagged] ${m}`),
  };

  // Memory, CPU and low power (§7.12, §7.14): alarms, tab events and the offscreen battery
  // document. Subscribed here, synchronously; `start()` then brings alarms and state in line. An
  // e2e build may override what `system.memory` and `system.cpu` report (compiled out otherwise).
  const systemOverrides = import.meta.env.MODE === 'e2e' ? createSystemOverrides() : undefined;
  const performance = createPerformanceRuntime({
    api: systemOverrides ? systemOverrides.wrap(api) : api,
    db,
    mru,
    locks,
    now,
    sites,
    extensionOrigin: deps.extensionOrigin,
    onReplaced: (oldId, newId) => locks.request(STASH_LOCK, () => moveFirstSeen(api, oldId, newId)),
  });
  performance.register();
  void performance.start();

  // The offscreen page reports the battery. Only OUR offscreen page may (its own sender policy,
  // separate from the page API's), and only the documented shape is accepted.
  browser.runtime.onMessage.addListener((message, sender) => {
    if ((message as { type?: unknown } | null)?.type !== BATTERY_MESSAGE_TYPE) return false;
    const report = parseBatteryMessage(message);
    if (
      report &&
      isOffscreenSender(sender, {
        extensionId: browser.runtime.id,
        origin: deps.extensionOrigin ?? '',
      })
    ) {
      performance
        .recordBattery(report)
        .catch((e) => console.error('[tagged] battery report failed', e));
    }
    return false;
  });

  // Listeners are registered synchronously at the top level, before any await (§7.16 rule 4),
  // so the event that woke the worker is not missed.
  browser.commands.onCommand.addListener((command) => {
    handleCommand(command, deps).catch((e) => console.error('[tagged] command failed', command, e));
  });

  // Shelf: the alarm and settings listeners are registered here, synchronously; the alarm itself
  // is re-created idempotently once settings are read. Opens the welcome page on a fresh install.
  const shelf = registerShelf(
    { api, db, mru, locks, now, extensionOrigin: deps.extensionOrigin, sites },
    deps.report
  );
  void shelf.ready;

  // Snapshots (M2-3): the 30-minute alarm listener is registered here, synchronously, and the
  // alarm re-created idempotently. A browser start schedules a one-shot snapshot a couple of
  // minutes out, after the session has restored; the worker waking for the alarm does the rest.
  const snapshots = registerSnapshots(
    {
      api,
      db,
      locks,
      now,
      extensionOrigin: deps.extensionOrigin,
      isPrivate: (url) => sites.isPrivateUrl(url),
      ready: () => sites.ready(),
    },
    deps.report,
    { isLowPower: () => performance.isLowPower() }
  );
  void snapshots.ready;
  browser.runtime.onStartup.addListener(() => {
    duplicates.engine.noteBrowserStart();
    scheduleStartupSnapshot(api).catch((e) =>
      console.error('[tagged] could not schedule the startup snapshot', e)
    );
  });
  browser.runtime.onInstalled.addListener((details) => {
    handleInstalled(api, details, deps.runtimeUrl).catch((e) =>
      console.error('[tagged] install handler failed', e)
    );
  });

  // Bookmark observers (§7.1, §7.16 rule 6): subscribed synchronously, like every other listener.
  // They keep the index in step with the tree and repair a deleted Tagged folder.
  const bookmarkSync = createBookmarkSync({
    api,
    db,
    locks,
    now,
    sites,
    report: deps.report,
    isLowPower: () => performance.isLowPower(),
  });
  subscribeBookmarkSync(api, bookmarkSync);
  bookmarkSync.checkFolders().catch((e) => console.error('[tagged] folder check failed', e));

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
  const router = createMessageRouter(
    {
      api,
      db,
      mru,
      locks,
      now,
      sites,
      performance,
      appVersion: browser.runtime.getManifest().version,
    },
    senderPolicy
  );
  void router.warm(); // never rejects

  // The omnibox keyword `t`: the four listeners are registered here, synchronously, with the rest.
  // The default suggestion is set now too (Chrome forgets it with the worker). The handlers are
  // plain functions of the router's search, so the e2e harness can call the same ones.
  const omnibox = createOmniboxHandlers({
    api,
    db,
    now,
    isPrivate: (url) => sites.isPrivateUrl(url),
    ready: () => sites.ready(),
    search: (input) => router.search(input),
    runtimeUrl: deps.runtimeUrl,
    report: deps.report,
  });
  setOmniboxDefaultSuggestion(api);
  api.omnibox.onInputStarted(() => omnibox.onInputStarted());
  api.omnibox.onInputChanged((text, suggest) => {
    omnibox
      .onInputChanged(text, suggest)
      .catch((e) => console.error('[tagged] omnibox input failed', e));
  });
  api.omnibox.onInputEntered((text, disposition) => {
    omnibox
      .onInputEntered(text, disposition)
      .catch((e) => console.error('[tagged] omnibox enter failed', e));
  });
  api.omnibox.onInputCancelled(() => omnibox.onInputCancelled());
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

  if (testClock && systemOverrides) {
    registerTestHooks(deps, testClock, { omnibox, performance, systemOverrides });
  }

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
    .catch((e) => console.error('[tagged] journal replay failed', e))
    // A snooze a dead worker left `pending` becomes a real one (or is dropped) once the journal
    // has been replayed: replay may have just finished closing its tabs.
    .then(() => recoverPendingSnoozes({ api, db, locks, now }))
    .catch((e) => console.error('[tagged] snooze recovery failed', e));
});
