import path from 'node:path';
import { createExtensionTest, type ExtensionConfig } from './extension-fixture';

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
};

export const taggedWorkerReady = TAGGED_EXTENSION.workerReady;

export const test = createExtensionTest(TAGGED_EXTENSION);
