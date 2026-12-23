import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createExtensionTest, expect } from './support/extension-fixture';
import { type LocalSite, startLocalSite } from './support/local-site';
import { TAGGED_EXTENSION, TAGGED_EXTENSION_PATH } from './support/tagged-fixtures';

// A copy of the e2e build that may inject into the local site without a click: the only way to run
// a function in a page's content-script context from a test.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tagged-injected-'));
const test = createExtensionTest({ ...TAGGED_EXTENSION, extensionPath: dir });
let site: LocalSite;

test.beforeAll(async () => {
  fs.cpSync(TAGGED_EXTENSION_PATH, dir, { recursive: true });
  const file = path.join(dir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  manifest.host_permissions = ['http://127.0.0.1/*'];
  fs.writeFileSync(file, JSON.stringify(manifest));
  site = await startLocalSite();
});
test.afterAll(async () => {
  await site.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a function injected into a page cannot read storage.local, where the tokens are', async ({
  context,
  harness,
}) => {
  const page = await context.newPage();
  await page.goto(`${site.origin}/injected`);
  await harness.page.evaluate(() => chrome.storage.local.set({ 'e2e.secret': 'not-for-pages' }));
  const inject = () =>
    harness.page.evaluate(async (url) => {
      const [tab] = await chrome.tabs.query({ url });
      const [done] = await chrome.scripting.executeScript({
        target: { tabId: tab?.id as number },
        func: async () => {
          try {
            return JSON.stringify(await chrome.storage.local.get('e2e.secret'));
          } catch (error) {
            return String(error);
          }
        },
      });
      return done?.result;
    }, `${site.origin}/*`);
  await expect.poll(inject).toMatch(/not allowed/i);
  expect(await inject()).not.toContain('not-for-pages');
});
