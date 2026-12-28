import { browser } from 'wxt/browser';
import { handleCommand } from '@/src/background/commands';
import { registerLiveSignal } from '@/src/background/live-signal';
import { createDescriber } from '@/src/background/meaning';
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
import { clearShortcutResult } from '@/src/background/shortcut-result';
import { observeMruReady } from '@/src/background/startup';
import type { BuiltinGlobals } from '@/src/domain/ai/builtin';
import { createAiService } from '@/src/domain/ai/service';
import { registerBeen } from '@/src/domain/been/been';
import { createBookmarkSync, subscribeBookmarkSync } from '@/src/domain/bookmarks';
import { registerCrashRecovery } from '@/src/domain/context/crash';
import { registerGroupWatch } from '@/src/domain/context/group-watch';
import { createMoveMarkers } from '@/src/domain/context/own-moves';
import { TaggedDb } from '@/src/domain/db';
import { registerAutoUsers } from '@/src/domain/dev/auto-user';
import { createOpenMarkers, refreshNoTwins, registerDuplicates } from '@/src/domain/duplicates';
import { createGithubService } from '@/src/domain/github/service';
import { registerCollapsedGroups } from '@/src/domain/groups';
import { registerBesideRule } from '@/src/domain/layouts/beside-rule';
import { registerLayoutUndo } from '@/src/domain/layouts/undo';
import { createMruTracker } from '@/src/domain/mru';
import { registerOpenings } from '@/src/domain/openings/store';
import {
  BATTERY_MESSAGE_TYPE,
  type BatteryReport,
  createOffscreenManager,
  createPerformanceRuntime,
  isOffscreenSender,
  parseBatteryMessage,
  readBattery,
} from '@/src/domain/performance';
import { registerPutAway } from '@/src/domain/presenting/put-away';
import { createCapture, setBeforeClose } from '@/src/domain/search/capture';
import { createFakeHost } from '@/src/domain/search/fake-host';
import { MODEL_MESSAGE_TYPE, type ModelStatus, OFFSCREEN_TARGET } from '@/src/domain/search/model';
import { createOffscreenHost } from '@/src/domain/search/offscreen-host';
import { createMeaningService, type MeaningService } from '@/src/domain/search/service';
import { grandfatherShelfGroups } from '@/src/domain/settings';
import { moveFirstSeen } from '@/src/domain/shelf';
import { createSiteRegistry, registerMemory, registerPrivatePurge } from '@/src/domain/sites';
import { registerRouting } from '@/src/domain/sites/routing';
import { registerSnapshots, scheduleStartupSnapshot } from '@/src/domain/snapshots';
import { recoverPendingSnoozes, registerSnooze } from '@/src/domain/snooze';
import { registerHeldCloses, replayJournal } from '@/src/domain/stash';
import { registerActivity } from '@/src/domain/suspend';
import { startTagChanges } from '@/src/domain/tags/finish';
import { registerTicketLearning } from '@/src/domain/work/learn';
import { registerWorkspaceGroups, scheduleRelink } from '@/src/domain/workspaces';
import { createRealChromeApi } from '@/src/platform/chrome-api.real';
import { createLockManager, STASH_LOCK } from '@/src/platform/locks';
import { trustStorageOnly } from '@/src/platform/storage-access';
import {
  createSystemOverrides,
  createTestClock,
  registerTestHooks,
} from '@/src/testing/worker-hooks';
import { forgetCloseNotes } from '../src/domain/stash/remove';

export default defineBackground(() => {
  // Tokens and keys are not for scripts injected into pages.
  void trustStorageOnly(browser.storage.local);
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
  // Tab-group changes Tagged makes itself are marked, so they never read as the person's.
  const moves = createMoveMarkers({ now });
  const api = moves.wrap(markers.wrap(realApi));
  // The MRU tracker and popover capability cleanup subscribe synchronously at top level.
  // The site rules (§7.10): one cached registry, shared by every path that must respect them.
  // `subscribe()` listens to `storage.onChanged` (another device's rules) from the first tick.
  const sites = createSiteRegistry({ api, db, locks, now });
  sites.subscribe();
  void sites.ready();
  const mru = createMruTracker(api, { now, sites });
  observeMruReady(mru);
  registerMemory({ api, sites });
  // Test users that apply by themselves (`tags-sr2t`).
  registerAutoUsers({ api, db, locks, now, sites });
  // What each tab did lately, so automatic suspending leaves busy tabs loaded.
  registerActivity({ api, now });
  // Per-page opening times and opener URL/key (tags-doek).
  registerOpenings({ api, db, sites, now });
  registerBeen({ api, db, sites, now }, (listener) =>
    browser.runtime.onStartup.addListener(listener)
  );
  void clearShortcutResult(api);
  // Closes held behind "Leave site?" are finished when the tab does go.
  const heldRules = {
    isPrivate: (url: string) => sites.isPrivateUrl(url),
    ready: () => sites.ready(),
  };
  registerHeldCloses({ api, db, locks, now, ...heldRules });
  // Tabs that are out of the way while presenting (`tags-70ck`).
  registerPutAway({ api, db, locks, now, sites, isPrivate: (url) => sites.isPrivateUrl(url) });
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
  // Site rules that open a link beside the tab it came from (§7.15). Subscribed synchronously.
  registerLayoutUndo(api);
  const beside = registerBesideRule({ api, locks, sites });
  // "Open in" site rules (§7.11): new tabs only, and only those "open beside" did not take.
  const routing = registerRouting({
    api,
    db,
    locks,
    now,
    sites,
    markers,
    isOwnMove: moves.isOwn,
    besideTook: beside.took,
    detectBrowserStart: import.meta.env.MODE !== 'e2e',
  });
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
  // The one offscreen document, shared by the battery check and the search model (§7.16 rule 9).
  const offscreen = createOffscreenManager(api, (reason) => {
    if (reason !== 'BATTERY_STATUS') return;
    browser.runtime
      .sendMessage({ target: OFFSCREEN_TARGET, op: 'battery-report' })
      .catch(() => undefined);
  });
  const performanceDeps = {
    api: systemOverrides ? systemOverrides.wrap(api) : api,
    db,
    mru,
    locks,
    now,
    sites,
    extensionOrigin: deps.extensionOrigin,
    onReplaced: (oldId: number, newId: number) =>
      locks.request(STASH_LOCK, () => moveFirstSeen(api, oldId, newId)),
  };
  const performance = createPerformanceRuntime(performanceDeps, { offscreen });
  performance.register();
  void performance.start();

  // Meaning search (M4). An e2e build swaps the model for a fake: tests never download it.
  let meaning: MeaningService | undefined;
  meaning = createMeaningService({
    api,
    db,
    locks,
    now,
    sites,
    host:
      import.meta.env.MODE === 'e2e'
        ? createFakeHost(() => meaning)
        : createOffscreenHost(offscreen, (m) => browser.runtime.sendMessage(m)),
    isLowPower: () => performance.isLowPower(),
    describe: createDescriber(sites, now),
  });
  void meaning.register();
  setBeforeClose(db, createCapture({ api, db, now, isPrivate: (u) => sites.isPrivateUrl(u) }));
  // On-device help (M4-3a): a local model server, Chrome's built-in AI, or neither.
  const ai = createAiService({
    api,
    db,
    sites,
    now,
    fetch: (url, init) => fetch(url, init),
    builtin: globalThis as unknown as BuiltinGlobals,
    meaning,
  });
  // Model download progress comes from our offscreen page only.
  browser.runtime.onMessage.addListener((message, sender) => {
    const { type, ...status } = (message ?? {}) as { type?: unknown } & ModelStatus;
    if (type !== MODEL_MESSAGE_TYPE) return false;
    const policy = { extensionId: browser.runtime.id, origin: deps.extensionOrigin ?? '' };
    if (isOffscreenSender(sender, policy)) {
      meaning?.onModelStatus(status).catch((e) => console.error('[tagged] model status failed', e));
    }
    return false;
  });

  // The offscreen page reports the battery. Only OUR offscreen page may (its own sender policy,
  // separate from the page API's), and only the documented shape is accepted.
  // An e2e build never takes the host's real values, like its memory and CPU: a laptop running low
  // would otherwise turn low power on under any test. It records that a report got through, as a
  // full battery on the charger, and only when no test has injected a reading.
  const recordPageReport = (report: BatteryReport) =>
    import.meta.env.MODE !== 'e2e'
      ? performance.recordBattery(report)
      : readBattery(deps.api).then((injected) =>
          injected
            ? undefined
            : performance.recordBattery({ supported: true, level: 1, charging: true })
        );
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
      recordPageReport(report).catch((e) => console.error('[tagged] battery report failed', e));
    }
    return false;
  });

  // Listeners are registered synchronously at the top level, before any await (§7.16 rule 4),
  // so the event that woke the worker is not missed.
  browser.commands.onCommand.addListener((command) => {
    handleCommand(command, deps).catch((e) => console.error('[tagged] command failed', command, e));
  });

  // Shelf: the alarm and settings listeners are registered here, synchronously; the alarm itself
  // is re-created idempotently once settings are read. Opens the setup on a fresh install.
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
    forgetCloseNotes(api).catch((e) =>
      console.error('[tagged] could not clear the close notes', e)
    );
    duplicates.engine.noteBrowserStart();
    routing.noteBrowserStart();
    performance.browserStarted().catch((e) => console.error('[tagged] start restore failed', e));
    scheduleStartupSnapshot(api).catch((e) =>
      console.error('[tagged] could not schedule the startup snapshot', e)
    );
    scheduleRelink(api).catch((e) =>
      console.error('[tagged] could not schedule the workspace relink', e)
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

  // Workspaces (M4-1): tab-group renames become offers; links are rebuilt by title.
  registerWorkspaceGroups({ api, db, locks, now });
  // Developer integrations (§7.9): ticket prefixes are learned from the tickets you open.
  registerTicketLearning({ api, locks, sites });

  // M4-3b: hand moves between groups (learned rules, tag on drag) and the crash banner.
  registerGroupWatch({ api, db, sites, now, isOwnMove: moves.isOwn });
  registerCrashRecovery({ api, db, sites, locks, now }, (listener) =>
    browser.runtime.onStartup.addListener(listener)
  );

  registerPopoverCleanup(api);
  // Coalesced change signal for open UI surfaces (tags-qgz7).
  registerLiveSignal({
    api,
    broadcast: (signal) => {
      browser.runtime.sendMessage(signal).catch(() => undefined);
    },
  });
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
  // Connected GitHub (§7.17 Tier 1): read-only; its alarm listener is registered here.
  const github = createGithubService({
    api,
    db,
    locks,
    now,
    sites,
    fetch: (url, init) => fetch(url, init),
    onItems: () => void snooze.check(),
  });
  void github.register().ready;
  const router = createMessageRouter(
    {
      api,
      db,
      mru,
      locks,
      now,
      sites,
      performance,
      meaning,
      ai,
      github,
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
  replayJournal(api, db, { now, locks, ...heldRules })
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

  // A tag change cut off by a crash is finished; the nested-tags note is decided once.
  void startTagChanges({ api, db, locks, sites, now });
});
