import { expect, test } from '@playwright/test';
import { readSelection, showText } from '../apps/tagged/src/domain/quotes/selection';
import {
  type Harness,
  type LaunchedExtension,
  launchExtension,
  openHarness,
} from './support/extension-fixture';
import { type LocalSite, startLocalSite } from './support/local-site';
import { TAGGED_EXTENSION } from './support/tagged-fixtures';

/** What only a real Chrome shows of quotes (`tags-6hbg`): selections in fields, and the jump. */
const SENTENCE = 'A redirect address must match exactly, including the slash at the end.';
const HTML = `<!doctype html><title>Long page</title>
  <p id="top">The top.</p><div style="height:4000px"></div>
  <p id="it">Before it. <b>${SENTENCE.slice(0, 20)}</b>${SENTENCE.slice(20)} After it.</p>
  <div style="height:4000px"></div>
  <input id="pw" type="password" value="hunter2 secret">
  <textarea id="area">my own draft</textarea>
  <div id="edit" contenteditable="true">my own post</div>`;

let launched: LaunchedExtension;
let harness: Harness;
let site: LocalSite;

test.beforeAll(async () => {
  site = await startLocalSite();
  launched = await launchExtension(TAGGED_EXTENSION, '', { noViewportEmulation: true });
  harness = await openHarness(launched.context, launched.extensionId);
  await launched.context.route('**/long-page*', (route) =>
    route.fulfill({ contentType: 'text/html', body: HTML })
  );
});
test.afterAll(async () => {
  await launched?.close();
  await site?.close();
});

test('a selection on the page is read; one in a password, a field or a draft never is', async () => {
  const page = await launched.context.newPage();
  await page.goto(`${site.origin}/long-page`);
  const read = () => page.evaluate(readSelection, 4000);
  expect(await read()).toBeNull();
  await page.locator('#it').selectText();
  expect((await read())?.text).toBe(`Before it. ${SENTENCE} After it.`);
  for (const field of ['#pw', '#area', '#edit']) {
    await page.locator(field).click();
    await page.keyboard.press('ControlOrMeta+a');
    expect(await read(), field).toBeNull();
  }
  // Everything at once goes over the draft too.
  await page.locator('#top').click();
  await page.keyboard.press('ControlOrMeta+a');
  expect(await read()).toBeNull();
  await page.close();
});

test('Go to it opens the page at the sentence, or at the top when it is gone', async () => {
  const url = `${site.origin}/long-page`;
  const page = await launched.context.newPage();
  await page.goto(url);
  await page.bringToFront();
  await harness.request('quotes.save', { url, text: SENTENCE });
  await harness.request('quotes.save', { url, text: 'Words this page does not have.' });
  await page.close();

  await harness.page.evaluate(() => chrome.storage.local.set({ 'ui.next': true }));
  const full = await launched.context.newPage();
  for (const [n, part] of [
    [0, '#it'],
    [1, '#top'],
  ] as const) {
    await full.goto(`chrome-extension://${launched.extensionId}/tagged.html`);
    await full.bringToFront();
    await full
      .locator('[data-part="row"]')
      .filter({ hasText: '2 quotes' })
      .click({ button: 'right' });
    await full.getByRole('menuitem', { name: /Peek/ }).click();
    const opened = launched.context.waitForEvent('page');
    await full.getByRole('button', { name: 'Go to it' }).nth(n).click();
    const tab = await opened;
    await expect(tab.locator(part)).toBeInViewport();
    await tab.close();
  }
});

test('on a page that is open already, the sentence is found and shown', async () => {
  const page = await launched.context.newPage();
  await page.goto(`${site.origin}/long-page`);
  expect(await page.evaluate(showText, SENTENCE)).toBe(true);
  await expect(page.locator('#it')).toBeInViewport();
  expect(await page.evaluate(showText, 'Words this page does not have.')).toBe(false);
});
