import path from 'node:path';
import { createExtensionTest, type ExtensionConfig, expect } from './extension-fixture';

/** The e2e build (`pnpm --filter @tag-manager/tagged build:e2e`), never the production output. */
export const TAGGED_EXTENSION_PATH = path.join(
  __dirname,
  '../../apps/tagged/.output/chrome-mv3-e2e'
);

export const TAGGED_EXTENSION: ExtensionConfig = {
  extensionPath: TAGGED_EXTENSION_PATH,
  // Both entry points of the worker must be registered before a test acts: the message listener
  // (the harness talks through it) and the command listener (what Chrome shortcuts reach).
  workerReady: (worker) =>
    worker.evaluate(
      () => chrome.runtime.onMessage.hasListeners() && chrome.commands.onCommand.hasListeners()
    ),
  // These specs were written for the old interface and guard it until it goes (`tags-36s6`).
  prepare: async (context, worker) => {
    await worker.evaluate(() => chrome.storage.local.set({ 'ui.next': false }));
    // The setup opened with the install, maybe before that: Tagged would use that tab again.
    const setup = () => context.pages().find((p) => p.url().includes('/tagged.html'));
    await expect.poll(() => setup() !== undefined, { message: 'no setup tab' }).toBe(true);
    const page = setup();
    await page?.goto('about:blank');
    await page?.goto(`chrome-extension://${new URL(worker.url()).host}/tagged.html#setup`);
  },
};

/** As a person gets it: nothing chosen yet. */
export const TAGGED_AS_INSTALLED: ExtensionConfig = { ...TAGGED_EXTENSION, prepare: undefined };

export const taggedWorkerReady = TAGGED_EXTENSION.workerReady;

export const test = createExtensionTest(TAGGED_EXTENSION);
