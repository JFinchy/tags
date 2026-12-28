import fs from 'node:fs';
import path from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import {
  type Harness,
  type LaunchedExtension,
  launchExtension,
  makeProfileDir,
  openHarness,
} from './support/extension-fixture';
import { TAGGED_AS_INSTALLED, TAGGED_EXTENSION_PATH } from './support/tagged-fixtures';

/**
 * The new interface as the default (`tags-wzf1`), in real Chrome: what a new install gets, and
 * what a person gets whose Tagged updates from a version before it.
 */
const search = (page: Page) => page.getByRole('textbox', { name: 'Search tabs' });
const full = async (run: LaunchedExtension, hash = '') => {
  const page = await run.context.newPage();
  await page.goto(`chrome-extension://${run.extensionId}/tagged.html${hash}`);
  return page;
};
const openKey = (harness: Harness) =>
  harness.page.evaluate(
    async () => (await chrome.commands.getAll()).find((c) => c.name === 'open-palette')?.shortcut
  );
const stored = (harness: Harness, key: string) =>
  harness.page.evaluate(async (k) => (await chrome.storage.local.get(k))[k], key);

/** Tagged as it was before this change, in a directory of its own, and the update to today's. */
async function launchBefore() {
  const copy = makeProfileDir();
  const extensionPath = path.join(copy.dir, 'ext');
  fs.cpSync(TAGGED_EXTENSION_PATH, extensionPath, { recursive: true });
  const file = path.join(extensionPath, 'manifest.json');
  const now = fs.readFileSync(file, 'utf8');
  const before = JSON.parse(now);
  before.version = '0.0.0.1';
  delete before.commands['open-palette'].suggested_key;
  fs.writeFileSync(file, JSON.stringify(before));
  const run = await launchExtension({ ...TAGGED_AS_INSTALLED, extensionPath });
  const harness = await openHarness(run.context, run.extensionId);
  await expect.poll(() => stored(harness, 'ui.moved')).toBe(false);
  // The version before did not store this.
  await harness.page.evaluate(() => chrome.storage.local.remove('ui.moved'));
  return {
    run,
    harness,
    /** What the reload button at chrome://extensions does. Closes every page of the extension. */
    async update(): Promise<Harness> {
      fs.writeFileSync(file, now);
      const page = await extensionsPage(run);
      await page.evaluate((id) => {
        const w = window as unknown as { reloaded?: boolean; chrome: DevChrome };
        w.chrome.developerPrivate.reload(id, { failQuietly: true }, () => {
          w.reloaded = true;
        });
      }, run.extensionId);
      await page.waitForFunction(() => (window as unknown as { reloaded?: boolean }).reloaded);
      await page.close();
      const next = await openHarness(run.context, run.extensionId);
      const version = () => next.page.evaluate(() => chrome.runtime.getManifest().version);
      expect(await version()).toBe(JSON.parse(now).version);
      return next;
    },
    async close() {
      await run.close();
      copy.remove();
    },
  };
}
interface DevChrome {
  developerPrivate: {
    reload(id: string, options: object, done: () => void): void;
    updateProfileConfiguration(change: object): void;
    updateExtensionCommand(change: object): Promise<void>;
  };
}
async function extensionsPage(run: LaunchedExtension) {
  const page = await run.context.newPage();
  await page.goto('chrome://extensions');
  await page.evaluate(() =>
    (window as unknown as { chrome: DevChrome }).chrome.developerPrivate.updateProfileConfiguration(
      { inDeveloperMode: true }
    )
  );
  return page;
}

test('a new install opens the new interface, has its key, and is told nothing about the old one', async () => {
  const run = await launchExtension(TAGGED_AS_INSTALLED);
  try {
    const harness = await openHarness(run.context, run.extensionId);
    const setup = () => run.context.pages().find((p) => p.url().includes('/tagged.html'));
    await expect.poll(() => setup() !== undefined).toBe(true);
    const page = setup() as Page;
    await expect(page.locator('.tagged-next')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible();
    expect(await openKey(harness)).toMatch(/^(⌥T|Alt\+T)$/);
    await expect.poll(() => stored(harness, 'ui.moved')).toBe(false);
  } finally {
    await run.close();
  }
});

test('an update while Tagged is open: the new interface, once what moved, and nothing is lost', async () => {
  test.setTimeout(60_000);
  const before = await launchBefore();
  const { run } = before;
  try {
    expect(await openKey(before.harness)).toBe('');
    await before.harness.request('tags.tagPage', {
      url: 'https://kept.test/page',
      title: 'Kept page',
      tags: ['kept'],
    });
    await full(run);
    const harness = await before.update();
    const kept = async () =>
      (await harness.request('tabs.list', { query: 'kept', sort: 'order' })).saved.map(
        (t) => t.title
      );

    await expect.poll(() => stored(harness, 'ui.moved')).toBe(true);
    // Nobody chose a key, so an existing install gets the suggested one too.
    expect(await openKey(harness)).toMatch(/^(⌥T|Alt\+T)$/);
    const page = await full(run);
    const note = page.locator('[data-part="offer"]');
    await expect(note).toContainText('Tagged has a new interface');
    await note.getByRole('button', { name: 'OK' }).click();
    await expect(note).toHaveCount(0);
    expect(await kept()).toEqual(['Kept page']);

    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: 'Use the old interface' }).click();
    await expect(page.getByRole('combobox')).toBeVisible();
    // The choice holds for pages opened later.
    const old = await full(run, '#settings');
    await old.getByRole('button', { name: 'Use the new interface' }).click();
    await expect(old.locator('.tagged-next')).toBeVisible();
    expect(await kept()).toEqual(['Kept page']);

    const last = await full(run);
    await expect(search(last)).toBeVisible();
    await expect(last.locator('[data-part="offer"]')).toHaveCount(0);
  } finally {
    await before.close();
  }
});

test('an update keeps the key a person chose', async () => {
  test.setTimeout(60_000);
  const before = await launchBefore();
  try {
    const page = await extensionsPage(before.run);
    await page.evaluate(
      (extensionId) =>
        (window as unknown as { chrome: DevChrome }).chrome.developerPrivate.updateExtensionCommand(
          {
            extensionId,
            commandName: 'open-palette',
            keybinding: 'Alt+Shift+K',
          }
        ),
      before.run.extensionId
    );
    const chosen = await openKey(before.harness);
    expect(chosen).toMatch(/K$/);
    expect(await openKey(await before.update())).toBe(chosen);
  } finally {
    await before.close();
  }
});
