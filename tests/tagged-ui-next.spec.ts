import type { Frame, Page } from '@playwright/test';
import { expect, type Harness } from './support/extension-fixture';
import { type LocalSite, startLocalSite } from './support/local-site';
import { mount, mountFrame } from './support/popover-mount';
import { test } from './support/tagged-fixtures';

/**
 * The `ui.next` switch in real Chrome: off (this fixture stores that), no file of the new interface is asked for in the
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

test('the layout buttons have their looks before any other screen was opened', async ({
  harness,
  extensionId,
}) => {
  await setSwitch(harness, true);
  const page = await openExtensionPage(harness, extensionId, 'tagged.html');
  const pressed = page.locator('.seg button[aria-pressed="true"]').first();
  await expect(pressed).toHaveCSS('height', '24px');
  await expect(page.locator('.seg').first()).toHaveCSS('padding', '2px');
});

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

test('a saved page shows the icon Chrome kept, in the full page and inside a website', async ({
  context,
  extensionId,
  harness,
}) => {
  await setSwitch(harness, true);
  const url = `${site.origin}/kept-icon`;
  const page = await context.newPage();
  await page.goto(url);
  const app = await openExtensionPage(harness, extensionId, 'tagged.html');
  // The icon reaches Chrome's store a moment after the page.
  const drawn = (where: Page | Frame) =>
    where
      .locator('[data-part="row"]', { hasText: 'Page /kept-icon' })
      .locator('[data-part="row-icon"]');
  await expect(drawn(app).locator('img')).toHaveAttribute('src', `${site.origin}/favicon.ico`);
  await app.evaluate(async (at) => {
    const tab = (await chrome.tabs.query({})).find((t) => t.url === at);
    await chrome.runtime.sendMessage({
      type: 'tagged',
      op: 'stash.tabs',
      args: { tabIds: [tab?.id] },
    });
  }, url);
  await expect.poll(() => context.pages().some((p) => p.url() === url)).toBe(false);

  const host = await context.newPage();
  await host.goto(`${site.origin}/host-page`);
  const frame = await mountFrame(harness, host, `${site.origin}/host-page`);
  await app.reload();
  for (const where of [app, frame]) {
    await search(where).fill('kept-icon');
    const icon = drawn(where);
    await expect(icon).toHaveClass(/fav (plain|white|dark)/);
    await expect(icon.locator('img')).toHaveAttribute('src', /\/_favicon\/\?pageUrl=/);
    expect(
      await icon.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)
    ).toBeGreaterThan(0);
  }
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

test('in-page dialog: the open list of a list box is Chrome’s own, which no click guard refuses', async ({
  context,
  harness,
}) => {
  await setSwitch(harness, true);
  const page = await context.newPage();
  await page.goto(`${site.origin}/list-box`);
  const frame = await mountFrame(harness, page, `${site.origin}/list-box`);
  await frame.getByRole('button', { name: 'Settings', exact: true }).click();
  await frame.getByRole('button', { name: /^Duplicates, groups and snooze/ }).click();
  const box = frame.getByLabel('If a page is already open');
  await expect(box).toHaveValue('flag');
  // Drawn in the page it would lie over the dialog: each choice then counts as a covered click, and
  // Escape would leave the screen along with the list.
  const drawn = await box.evaluate((e) => [
    getComputedStyle(e).appearance,
    getComputedStyle(e, '::picker(select)').appearance,
  ]);
  expect(drawn[0]).toBe('base-select');
  expect(drawn[1]).not.toBe('base-select');
  await box.selectOption('close-old');
  await expect(frame.getByText('Saved.')).toBeVisible();
  await expect(box).toHaveValue('close-old');
});
