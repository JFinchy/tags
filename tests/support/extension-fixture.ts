import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  type BrowserContext,
  test as base,
  chromium,
  expect,
  type Page,
  type Worker,
} from '@playwright/test';
import type { TaggedTestApi } from '../../apps/tagged/entrypoints/harness/main';

/**
 * The shared real-Chrome fixture (reset proposal §7.8, L4): one launcher for every extension,
 * parameterised by the built extension's path.
 *
 * - Headless by default (Chromium's new headless mode supports MV3 extensions); `HEADED=1` to watch.
 * - `channel: 'chromium'` picks the full Chromium build: the default headless shell can't load
 *   extensions, and Google-branded Chrome ignores `--load-extension`.
 * - The service worker is resolved by polling until its listeners exist (the `serviceworker`
 *   event fires when the worker is created, before its top-level script has registered them).
 * - Each test gets a throwaway profile. Set the `userDataDir` option (or call `launchExtension`
 *   yourself) to reuse one profile across launches, e.g. to test surviving a browser restart.
 * - `harness` (Tagged only) drives the extension through its e2e `harness.html` page. App actions
 *   go through it, never through `worker.evaluate`.
 */

export interface ExtensionConfig {
  /** Absolute path of the built extension directory. */
  extensionPath: string;
  /** True once the worker has registered everything a test needs. */
  workerReady?: (worker: Worker) => Promise<boolean>;
  /** Runs once in a fresh profile, before the test gets the browser. */
  prepare?: (context: BrowserContext, worker: Worker) => Promise<void>;
}

export interface LaunchedExtension {
  context: BrowserContext;
  worker: Worker;
  extensionId: string;
  close(): Promise<void>;
}

const defaultWorkerReady = (worker: Worker) =>
  worker.evaluate(() => chrome.runtime.onMessage.hasListeners());

/**
 * Launches Chromium with the extension loaded. `userDataDir: ''` is a throwaway profile.
 *
 * Pass `relaunch: true` when the profile has been used before. Chrome then restores the
 * extension's worker registration, and Playwright (1.57) hands back a stale Worker handle whose
 * `evaluate` never settles (the same limitation as after `stopServiceWorker`). Nothing waits on
 * that handle: the extension id comes from its URL, and readiness is for the caller to check
 * through the harness page, e.g. `waitForWorker(harness)`.
 */
export async function launchExtension(
  config: ExtensionConfig,
  userDataDir = '',
  options: {
    relaunch?: boolean;
    audio?: boolean;
    noViewportEmulation?: boolean;
    /** Further Chromium switches. */
    args?: string[];
  } = {}
): Promise<LaunchedExtension> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await launchOnce(config, userDataDir, options);
    } catch (error) {
      // Only the lost connection, and only with a profile nothing has used: any other failure
      // (listeners that never register, a crash) is the extension's and must fail the test.
      if (!(error instanceof SilentWorker) || userDataDir !== '' || attempt === MAX_LAUNCHES) {
        throw error;
      }
      const description = `launch ${attempt}/${MAX_LAUNCHES}: ${error.message}`;
      console.warn(`[launchExtension] ${description}`);
      try {
        base.info().annotations.push({ type: 'launch-retry', description });
      } catch {
        // Not inside a running test or hook: the warning above is enough.
      }
    }
  }
}

const MAX_LAUNCHES = 3;
const SILENT_MS = 10_000;

/**
 * About one launch in fifty (Playwright 1.57, Chrome 143) hands over a worker that runs, but whose
 * `evaluate` never settles. A process sample showed the worker running its own code and idle.
 */
class SilentWorker extends Error {}

async function answered(ask: Promise<boolean>): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const silence = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new SilentWorker('the service worker handle never answered')),
      SILENT_MS
    );
  });
  try {
    return await Promise.race([ask.catch(() => false), silence]);
  } finally {
    clearTimeout(timer);
  }
}

async function launchOnce(
  config: ExtensionConfig,
  userDataDir: string,
  options: NonNullable<Parameters<typeof launchExtension>[2]>
): Promise<LaunchedExtension> {
  // Names this browser's process, should it have to be stopped from outside.
  const mark = `--tagged-launch=${randomUUID()}`;
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    headless: !process.env.HEADED,
    // Playwright's default 1280x720 viewport override (`Emulation.setDeviceMetricsOverride`) makes
    // Chrome 143 crash (SIGSEGV) when `tabs.discard` swaps the WebContents of an emulated page.
    // A test that really discards a tab turns the emulation off.
    ...(options.noViewportEmulation ? { viewport: null } : {}),
    // Playwright mutes Chromium by default, and a muted tab never reports `audible`. Only a test
    // that needs a real audible tab (Shelf) asks for sound; headless Chromium has no sound device.
    ...(options.audio ? { ignoreDefaultArgs: ['--mute-audio'] } : {}),
    args: [
      `--disable-extensions-except=${config.extensionPath}`,
      `--load-extension=${config.extensionPath}`,
      '--no-first-run',
      '--no-default-browser-check',
      mark,
      ...(options.args ?? []),
    ],
  });
  try {
    const worker = options.relaunch
      ? await existingWorker(context)
      : await resolveWorker(context, config.workerReady ?? defaultWorkerReady);
    if (!options.relaunch) await config.prepare?.(context, worker);
    return {
      context,
      worker,
      extensionId: new URL(worker.url()).host,
      close: () => context.close(),
    };
  } catch (error) {
    // A browser that no longer answers does not close either.
    if (error instanceof SilentWorker) spawnSync('pkill', ['-KILL', '-f', '--', mark]);
    else await context.close();
    throw error;
  }
}

async function existingWorker(context: BrowserContext): Promise<Worker> {
  return context.serviceWorkers()[0] ?? context.waitForEvent('serviceworker');
}

async function resolveWorker(
  context: BrowserContext,
  ready: (worker: Worker) => Promise<boolean>
): Promise<Worker> {
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker');
  const found = worker;
  await answered(ready(found));
  await expect
    .poll(() => ready(found).catch(() => false), {
      message: 'the service worker never registered its listeners',
      timeout: 30_000,
    })
    .toBe(true);
  return found;
}

/** A directory for a profile that outlives one launch. The caller removes it with `remove()`. */
export function makeProfileDir(): { dir: string; remove(): void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-profile-'));
  return { dir, remove: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

/** A handle on an open `harness.html` page: typed calls into `window.__taggedTest`. */
export interface Harness {
  page: Page;
  runCommand: TaggedTestApi['runCommand'];
  seed: TaggedTestApi['seed'];
  dump: TaggedTestApi['dump'];
  setNow: TaggedTestApi['setNow'];
  replay: TaggedTestApi['replay'];
  status: TaggedTestApi['status'];
  runShelfSweep: TaggedTestApi['runShelfSweep'];
  shelfState: TaggedTestApi['shelfState'];
  shelfKeepAlive: TaggedTestApi['shelfKeepAlive'];
  runCollapsedGroups: TaggedTestApi['runCollapsedGroups'];
  runSnoozeWake: TaggedTestApi['runSnoozeWake'];
  snoozeState: TaggedTestApi['snoozeState'];
  failNextSnapshotWrite: TaggedTestApi['failNextSnapshotWrite'];
  perfMemory: TaggedTestApi['perfMemory'];
  perfAdvanceCpu: TaggedTestApi['perfAdvanceCpu'];
  perfCheck: TaggedTestApi['perfCheck'];
  perfState: TaggedTestApi['perfState'];
  perfBattery: TaggedTestApi['perfBattery'];
  omniboxQuery: TaggedTestApi['omniboxQuery'];
  omniboxEnter: TaggedTestApi['omniboxEnter'];
  request: TaggedTestApi['request'];
  runContractCase: TaggedTestApi['runContractCase'];
  contractCaseNames: TaggedTestApi['contractCaseNames'];
  events: TaggedTestApi['events'];
  manifestPermissions: TaggedTestApi['manifestPermissions'];
}

/**
 * Opens `harness.html` (present only in an e2e build) and waits until its hooks exist, then until
 * the worker answers through it with its listeners registered. Every wait is a condition with a
 * bound and an error that says which step failed. Loading an extension page can race the
 * extension's startup, so a failed load is retried (a fresh page each time), never slept on.
 */
export async function openHarness(context: BrowserContext, extensionId: string): Promise<Harness> {
  const url = `chrome-extension://${extensionId}/harness.html`;
  const attempts = 3;
  let page: Page | undefined;
  for (let attempt = 1; ; attempt += 1) {
    page = await context.newPage();
    try {
      await page.goto(url, { timeout: 10_000 });
      await page.waitForFunction(() => '__taggedTest' in window, undefined, { timeout: 5_000 });
      break;
    } catch (error) {
      await page.close().catch(() => undefined);
      // Make a retry visible: in the log, and as an annotation in the HTML report.
      const description = `attempt ${attempt}/${attempts}: ${String(error)}`;
      console.warn(`[openHarness] harness.html did not load, ${description}`);
      try {
        base.info().annotations.push({ type: 'harness-retry', description });
      } catch {
        // Not inside a running test or hook: the warning above is enough.
      }
      if (attempt === attempts) {
        throw new Error(
          `harness.html did not load with window.__taggedTest after ${attempts} attempts: ${String(error)}`
        );
      }
    }
  }
  const harnessPage = page;
  const call =
    <K extends keyof TaggedTestApi>(method: K) =>
    (...args: Parameters<TaggedTestApi[K]>) =>
      harnessPage.evaluate(
        ([m, a]) =>
          (window.__taggedTest[m as keyof TaggedTestApi] as (...x: unknown[]) => unknown)(...a),
        [method, args] as [string, unknown[]]
      ) as ReturnType<TaggedTestApi[K]>;
  const harness: Harness = {
    page: harnessPage,
    runCommand: call('runCommand'),
    seed: call('seed'),
    dump: call('dump'),
    setNow: call('setNow'),
    replay: call('replay'),
    status: call('status'),
    runShelfSweep: call('runShelfSweep'),
    shelfState: call('shelfState'),
    shelfKeepAlive: call('shelfKeepAlive'),
    runCollapsedGroups: call('runCollapsedGroups'),
    runSnoozeWake: call('runSnoozeWake'),
    snoozeState: call('snoozeState'),
    failNextSnapshotWrite: call('failNextSnapshotWrite'),
    perfMemory: call('perfMemory'),
    perfAdvanceCpu: call('perfAdvanceCpu'),
    perfCheck: call('perfCheck'),
    perfState: call('perfState'),
    perfBattery: call('perfBattery'),
    omniboxQuery: call('omniboxQuery'),
    omniboxEnter: call('omniboxEnter'),
    request: call('request'),
    runContractCase: call('runContractCase'),
    contractCaseNames: call('contractCaseNames'),
    events: call('events'),
    manifestPermissions: call('manifestPermissions'),
  };
  await waitForWorker(harness);
  return harness;
}

/** Polls until the worker answers through the harness with both listeners registered. */
export async function waitForWorker(harness: Harness): Promise<void> {
  await expect
    .poll(
      () =>
        harness
          .status()
          .then((s) => s.hasCommandListener && s.hasMessageListener)
          .catch(() => false),
      { message: 'the worker never reported its listeners through the harness' }
    )
    .toBe(true);
}

/**
 * Stops the extension's service worker with CDP `ServiceWorker.stopWorker`, sent from an
 * extension page's session. Playwright (1.57) neither fires `close` for the stopped worker nor
 * hands out the restarted one, so tests keep driving through the harness page, whose next
 * message wakes a fresh worker. Resolves once Chrome reports the worker stopped.
 */
export async function stopServiceWorker(context: BrowserContext, page: Page): Promise<void> {
  const cdp = await context.newCDPSession(page);
  try {
    type Version = { versionId: string; scriptURL: string; runningStatus: string };
    const versions = new Map<string, Version>();
    cdp.on('ServiceWorker.workerVersionUpdated', (e: { versions: Version[] }) => {
      for (const v of e.versions) versions.set(v.versionId, v);
    });
    await cdp.send('ServiceWorker.enable');
    const host = new URL(page.url()).host;
    const isOurs = (v: Version) =>
      v.scriptURL.includes(`//${host}/`) && v.scriptURL.endsWith('/background.js');
    await expect
      .poll(() => [...versions.values()].some((v) => isOurs(v) && v.runningStatus === 'running'), {
        message: 'CDP never reported the running extension worker',
      })
      .toBe(true);
    const running = [...versions.values()].find((v) => isOurs(v) && v.runningStatus === 'running');
    await cdp.send('ServiceWorker.stopWorker', { versionId: (running as Version).versionId });
    await expect
      .poll(() => versions.get((running as Version).versionId)?.runningStatus, {
        message: 'the worker did not stop',
      })
      .toBe('stopped');
  } finally {
    await cdp.detach().catch(() => undefined);
  }
}

type ExtensionFixtures = {
  /** Where this test's profile lives. `''` (the default) is a throwaway profile. */
  userDataDir: string;
  context: BrowserContext;
  extensionId: string;
  background: Worker;
  harness: Harness;
};

/** Builds a Playwright `test` bound to one extension. */
export function createExtensionTest(config: ExtensionConfig) {
  return base.extend<ExtensionFixtures & { launched: LaunchedExtension }>({
    userDataDir: ['', { option: true }],

    launched: async ({ userDataDir }, use) => {
      const launched = await launchExtension(config, userDataDir);
      await use(launched);
      await launched.close();
    },
    context: async ({ launched }, use) => use(launched.context),
    background: async ({ launched }, use) => use(launched.worker),
    extensionId: async ({ launched }, use) => use(launched.extensionId),
    harness: async ({ context, extensionId }, use) => use(await openHarness(context, extensionId)),
  });
}

export { expect };
