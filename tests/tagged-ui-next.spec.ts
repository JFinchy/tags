import type { Frame, Page } from '@playwright/test';
import { expect, type Harness } from './support/extension-fixture';
import { type LocalSite, startLocalSite } from './support/local-site';
import { mount, mountFrame } from './support/popover-mount';
import { test } from './support/tagged-fixtures';

/**
 * The `ui.next` switch in real Chrome: off, no file of the new interface is asked for in the
 * in-page dialog, the toolbar popup or the full page; on, each shows it and can go back. The popup
 * page is opened in a tab, since Playwright cannot reach Chrome's toolbar popup.
 */

let site: LocalSite;
test.beforeAll(async () => {
  site = await startLocalSite();
});
test.afterAll(async () => {
  await site.close();
});

const setSwitch = (harness: Harness, value: unknown) =>
  harness.page.evaluate((v) => chrome.storage.local.set({ 'ui.next': v }), value);
const readSwitch = (harness: Harness) =>
  harness.page.evaluate(async () => (await chrome.storage.local.get('ui.next'))['ui.next']);

/** Every script and stylesheet of the new interface this document has asked for. */
const newFiles = (where: Page | Frame) =>
  where.evaluate(() =>
    [
      ...performance.getEntriesByType('resource').map((e) => e.name),
      ...[...document.querySelectorAll('link')].map((l) => l.href),
    ].filter((url) => url.includes('/popover/next-'))
  );

const search = (where: Page | Frame) => where.getByRole('textbox', { name: 'Search tabs' });
const openSettingsAndBack = async (where: Page | Frame) => {
  await where.getByRole('button', { name: 'Settings', exact: true }).click();
  await where.getByRole('button', { name: 'Use the old interface' }).click();
};

async function openExtensionPage(harness: Harness, extensionId: string, file: string) {
  const page = await harness.page.context().newPage();
  await page.goto(`chrome-extension://${extensionId}/${file}`);
  return page;
}

for (const file of ['tagged.html', 'popup.html']) {
  test(`${file}: switch off loads nothing new; on shows it, with a way back`, async ({
    harness,
    extensionId,
  }) => {
    const off = await openExtensionPage(harness, extensionId, file);
    await expect(off.getByRole('combobox')).toBeVisible();
    expect(await newFiles(off)).toEqual([]);
    await off.close();

    await setSwitch(harness, true);
    const on = await openExtensionPage(harness, extensionId, file);
    await expect(search(on)).toBeVisible();
    // The new sort dropdown is a native <select> (implicit combobox role); assert the old palette
    // search input is gone.
    await expect(on.locator('input[role="combobox"]')).toHaveCount(0);
    // Its own stylesheet arrived too.
    await expect(on.locator('.tagged-next')).toHaveCSS('font-family', /Instrument Sans/);
    expect((await newFiles(on)).length).toBeGreaterThan(0);

    await openSettingsAndBack(on);
    await expect(on.getByRole('combobox')).toBeVisible();
    expect(await readSwitch(harness)).toBe(false);
  });
}

test('in-page dialog, switch off: the old palette, and nothing new is loaded', async ({
  context,
  harness,
}) => {
  const page = await context.newPage();
  await page.goto(`${site.origin}/switch-off`);
  const frame = await mount(harness, page, `${site.origin}/switch-off`);
  expect(await newFiles(frame)).toEqual([]);
});

test('in-page dialog, switch on: loads under a website, Escape asks to close it', async ({
  context,
  harness,
}) => {
  await setSwitch(harness, true);
  const page = await context.newPage();
  await page.goto(`${site.origin}/switch-on`);
  const frame = await mountFrame(harness, page, `${site.origin}/switch-on`);
  await expect(search(frame)).toBeVisible();
  await expect(frame.locator('.tagged-next')).toHaveCSS('font-family', /Instrument Sans/);
  await expect(search(frame)).toBeFocused();
  // Removing the frame needs the activeTab grant a shortcut gives, which a test cannot: what is
  // checked is that the dialog asks the worker to close it, and says so when Chrome declines.
  await frame.evaluate(() => {
    const w = window as unknown as { asked: unknown[] };
    w.asked = [];
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = ((...args: unknown[]) => {
      const m = args[0] as { op?: string };
      if (m.op === 'popover.close') w.asked.push(m);
      return (send as (...a: unknown[]) => Promise<unknown>)(...args);
    }) as typeof chrome.runtime.sendMessage;
  });
  await page.keyboard.press('Escape');
  await expect
    .poll(() => frame.evaluate(() => (window as unknown as { asked: unknown[] }).asked.length))
    .toBe(1);
  await expect(frame.getByRole('alert')).toHaveText('Could not close. Press Esc again to retry.');
  const asked = () =>
    frame.evaluate(() => (window as unknown as { asked: unknown[] }).asked.length);
  // Outside the box: asks to close, and takes the focus off the button. Escape still works.
  await page.mouse.click(5, 5);
  await expect.poll(asked).toBe(2);
  await expect(search(frame)).not.toBeFocused();
  await page.keyboard.press('Escape');
  await expect.poll(asked).toBe(3);
});

test('in-page dialog, switch on: the way back shows the old palette with the keyboard', async ({
  context,
  harness,
}) => {
  await setSwitch(harness, true);
  const page = await context.newPage();
  await page.goto(`${site.origin}/switch-back`);
  const frame = await mountFrame(harness, page, `${site.origin}/switch-back`);
  await openSettingsAndBack(frame);
  await expect(frame.getByRole('combobox')).toHaveAttribute('aria-busy', 'false');
  await expect(frame.getByRole('combobox')).toBeFocused();
  expect(await readSwitch(harness)).toBe(false);
});

test('in-page dialog: no settings screen kept from websites can be loaded, and the popup loads them', async ({
  context,
  harness,
  extensionId,
}) => {
  await setSwitch(harness, true);
  const page = await context.newPage();
  await page.goto(`${site.origin}/settings`);
  const frame = await mountFrame(harness, page, `${site.origin}/settings`);
  const open = async (where: Page | Frame, name: RegExp) => {
    await where.getByRole('button', { name: 'Settings', exact: true }).click();
    await where.getByRole('button', { name }).click();
  };
  await open(frame, /^Colors/);
  await expect(frame.getByRole('button', { name: 'Dracula' })).toBeVisible();
  await frame.getByRole('button', { name: 'Tabs', exact: true }).click();
  await open(frame, /^AI/);
  await expect(frame.getByRole('button', { name: 'Open the full page' })).toBeVisible();
  const outside = await frame.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .map((e) => new URL(e.name).pathname)
      .filter((path) => path.startsWith('/chunks/'))
  );
  expect(outside).toEqual([]);

  const popup = await openExtensionPage(harness, extensionId, 'popup.html');
  await open(popup, /^AI/);
  // Only the loaded screen has this title. The worker answers the real toolbar popup alone, never
  // popup.html in a tab, so what the screen holds is checked by hand.
  await expect(popup.getByRole('heading', { name: 'Set up AI' })).toBeVisible();
});
