import { browser } from 'wxt/browser';
import type { MessageMap, MessageOp } from '@/src/background/messages';
import { sendMessage } from '@/src/background/send';
import type { OmniboxDisposition } from '@/src/platform/chrome-api';
import {
  type ContractSites,
  chromeApiContractCases,
  createAssert,
  createContext,
} from '@/src/platform/chrome-api.contract';
import { createRealChromeApi } from '@/src/platform/chrome-api.real';
import {
  TEST_HOOKS_SENTINEL,
  TEST_MESSAGE_TYPE,
  type TestOpName,
  type TestOps,
  type TestRequest,
  type TestResponse,
} from '@/src/testing/protocol';

/**
 * The e2e harness page (only built with `wxt build --mode e2e`). Playwright drives the extension
 * through `window.__taggedTest`: every app action travels as a runtime message to the service
 * worker, which accepts it only from this page. The contract runner is the one thing that runs
 * HERE, because it exercises the real ChromeApi adapter and this page has the extension APIs.
 */

async function call<K extends TestOpName>(
  op: K,
  args: TestOps[K]['args'] = {} as TestOps[K]['args']
): Promise<TestOps[K]['result']> {
  const request = { type: TEST_MESSAGE_TYPE, op, ...args } as TestRequest;
  const response = (await browser.runtime.sendMessage(request)) as TestResponse | undefined;
  if (!response) throw new Error(`no response from the worker for ${op}`);
  if (!response.ok) throw new Error(`${op} failed: ${response.error}`);
  return response.value as TestOps[K]['result'];
}

/**
 * Order evidence from real Chrome: every bookmark creation and tab removal this page observes,
 * stamped with one clock (`performance.now()`), so a test can assert "bookmarked before closed".
 * The listeners are installed when the page loads, before any test action.
 */
interface RecordedEvent {
  ev: 'bookmarks.onCreated' | 'tabs.onRemoved';
  t: number;
  id: string;
  url?: string;
  title?: string;
}
const recorded: RecordedEvent[] = [];
browser.bookmarks.onCreated.addListener((id, node) => {
  recorded.push({
    ev: 'bookmarks.onCreated',
    t: performance.now(),
    id,
    url: node.url,
    title: node.title,
  });
});
browser.tabs.onRemoved.addListener((tabId) => {
  recorded.push({ ev: 'tabs.onRemoved', t: performance.now(), id: String(tabId) });
});

const api = {
  sentinel: TEST_HOOKS_SENTINEL,
  events: (): RecordedEvent[] => [...recorded],
  /** Permissions the installed manifest holds, so specs can skip what the build can't run. */
  manifestPermissions: (): string[] => browser.runtime.getManifest().permissions ?? [],
  runCommand: (name: string) => call('runCommand', { name }),
  seed: (fixture: TestOps['seed']['args']['fixture']) => call('seed', { fixture }),
  dump: () => call('dump'),
  setNow: (ms: number) => call('setNow', { ms }),
  replay: () => call('replay'),
  status: () => call('status'),
  runShelfSweep: () => call('runShelfSweep'),
  shelfState: () => call('shelfState'),
  shelfKeepAlive: () => call('shelfKeepAlive'),
  runCollapsedGroups: () => call('runCollapsedGroups'),
  runSnoozeWake: () => call('runSnoozeWake'),
  snoozeState: () => call('snoozeState'),
  failNextSnapshotWrite: () => call('failNextSnapshotWrite'),
  perfMemory: (info: { capacity: number; availableCapacity: number } | null) =>
    call('perfMemory', { info }),
  perfAdvanceCpu: (busyMs: number, idleMs: number) => call('perfAdvanceCpu', { busyMs, idleMs }),
  perfCheck: (source: TestOps['perfCheck']['args']['source'] = 'manual') =>
    call('perfCheck', { source }),
  perfState: () => call('perfState'),
  perfBattery: (r: TestOps['perfBattery']['args']) => call('perfBattery', r),
  omniboxQuery: (text: string) => call('omniboxQuery', { text }),
  omniboxEnter: (text: string, disposition: OmniboxDisposition = 'currentTab') =>
    call('omniboxEnter', { text, disposition }),
  /** The same runtime-message API the real pages use (palette.query, shelf.*), from this page. */
  request: <K extends MessageOp>(
    op: K,
    args: MessageMap[K]['args']
  ): Promise<MessageMap[K]['result']> =>
    sendMessage((message) => browser.runtime.sendMessage(message), op, args),
  /** Names of the contract cases, for generating one Playwright test per case. */
  contractCaseNames: () => chromeApiContractCases.map((c) => c.name),
  /** Runs one ChromeApi contract case against the REAL adapter. Never throws; reports instead. */
  async runContractCase(
    name: string,
    sites: ContractSites
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    const found = chromeApiContractCases.find((c) => c.name === name);
    if (!found) return { ok: false, error: `no contract case named "${name}"` };
    const { ctx, teardown } = createContext(sites);
    try {
      await found.run(createRealChromeApi(), createAssert(), ctx);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    } finally {
      await teardown();
    }
  },
};

export type TaggedTestApi = typeof api;

declare global {
  interface Window {
    __taggedTest: TaggedTestApi;
  }
}

if (import.meta.env.MODE === 'e2e') window.__taggedTest = api;
