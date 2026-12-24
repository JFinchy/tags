import { expect, test } from '@playwright/test';
import {
  type Harness,
  type LaunchedExtension,
  launchExtension,
  openHarness,
} from './support/extension-fixture';
import { TAGGED_EXTENSION } from './support/tagged-fixtures';

/**
 * M5-1 in real Chromium: a OneTab export goes in from Settings > Data, becomes real bookmarks,
 * a second run adds nothing, and Undo takes it back. The addresses are never opened.
 */
let launched: LaunchedExtension;
let harness: Harness;

test.beforeAll(async () => {
  launched = await launchExtension(TAGGED_EXTENSION);
  try {
    harness = await openHarness(launched.context, launched.extensionId);
  } catch (error) {
    await launched.close();
    throw error;
  }
});
test.afterAll(async () => {
  await launched?.close();
});

const bookmarked = (url: string) =>
  harness.page.evaluate(async (u) => (await chrome.bookmarks.search({ url: u })).length, url);

test('paste, preview, import, import again, undo', async () => {
  const links = Array.from({ length: 250 }, (_, i) => `https://import.test/${i} | Page ${i}`);
  const text = [...links, 'javascript:alert(1) | no', '<b>bold</b> | no'].join('\r\n');

  const page = await launched.context.newPage();
  await page.goto(`chrome-extension://${launched.extensionId}/tagged.html#settings`);
  const section = page.getByTestId('importers-section');
  await section.getByLabel('Paste an export').fill(text);
  await section.getByRole('button', { name: 'Preview' }).click();
  await expect(section.getByTestId('importers-preview')).toContainText('250 new');
  await section.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(section.getByTestId('importers-job')).toContainText('250 of 250: 250 new');
  expect(await bookmarked('https://import.test/249')).toBe(1);

  const again = await harness.request('importers.start', { text, mapping: 'tag' });
  expect(again).toMatchObject({ ok: false, error: 'nothing' });
  expect(await bookmarked('https://import.test/0')).toBe(1);

  await section.getByRole('button', { name: 'Undo this import' }).click();
  await expect(section.getByTestId('importers-note')).toContainText('250 pages removed');
  expect(await bookmarked('https://import.test/0')).toBe(0);
  await page.close();
});

test('the file chooser is reached and opened from the keyboard', async () => {
  const page = await launched.context.newPage();
  // Listening before the page loads: Playwright turns this on in the background, and on a slow
  // machine an Enter pressed straight after is missed.
  const chooser = page.waitForEvent('filechooser');
  await page.goto(`chrome-extension://${launched.extensionId}/tagged.html#settings`);
  const section = page.getByTestId('importers-section');
  await section.getByLabel('Paste an export').focus();
  await page.keyboard.press('Tab');
  const input = section.getByLabel('Choose a file…');
  await expect(input).toBeFocused();
  // The input itself is visually hidden: its label carries the ring.
  const ring = await input.evaluate(
    (i) => getComputedStyle(i.parentElement as Element).outlineStyle
  );
  expect(ring).toBe('solid');
  await page.keyboard.press('Enter');
  await (await chooser).setFiles({
    name: 'export.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('https://keyboard.test/ | K'),
  });
  await expect(section.getByRole('button', { name: 'Remove export.txt' })).toBeVisible();
  await page.close();
});
