import type { BrowserContext, Frame, Locator, Page } from '@playwright/test';
import { expect, type Harness } from './support/extension-fixture';
import { type LocalSite, startLocalSite } from './support/local-site';
import { mount, popover } from './support/popover-mount';
import { test } from './support/tagged-fixtures';

/** What the palette looks like and where it can be clicked: in the page and in the toolbar popup. */

let site: LocalSite;
test.beforeAll(async () => {
  site = await startLocalSite();
});
test.afterAll(async () => {
  await site.close();
});

/** A second tab to find, then a page to open the palette over. */
async function pages(context: BrowserContext, path: string) {
  const other = await context.newPage();
  await other.goto(`${site.origin}${path}-target`);
  const page = await context.newPage();
  await page.goto(`${site.origin}${path}`);
  await page.bringToFront();
  return page;
}

/**
 * `popup.html` at the toolbar popup's size. Playwright cannot drive the real toolbar popup, and
 * the worker rightly refuses this page in a tab, so its messages go by way of `tagged.html`.
 */
async function popupPage(context: BrowserContext, harness: Harness, height = 600) {
  const relay = await context.newPage();
  await relay.goto(new URL('tagged.html', harness.page.url()).href);
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 400, height });
  await popup.exposeFunction('relayMessage', (message: unknown) =>
    relay.evaluate((m) => chrome.runtime.sendMessage(m), message)
  );
  await popup.addInitScript(() => {
    const { relayMessage } = window as unknown as { relayMessage(m: unknown): Promise<unknown> };
    chrome.runtime.sendMessage = ((m: unknown) =>
      relayMessage(m)) as typeof chrome.runtime.sendMessage;
  });
  await popup.goto(new URL('popup.html', harness.page.url()).href);
  await expect(popup.getByRole('combobox')).toHaveAttribute('aria-busy', 'false');
  return popup;
}

/** The observer behind the click guard needs a frame or two before it vouches for anything. */
const settle = (page: Page) => page.waitForTimeout(500);
const activeUrl = (harness: Harness) =>
  harness.page.evaluate(
    async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.url
  );
/** Narrows the list to the one other tab, so the palette is short. */
async function onlyTarget(app: Frame | Page, path: string) {
  await app.getByRole('combobox').fill(`Page ${path}-target`);
  await expect(app.getByRole('option')).toHaveCount(1);
  await expect(app.getByRole('combobox')).toHaveAttribute('aria-busy', 'false');
}
async function openMenu(app: Frame | Page) {
  await app.getByRole('combobox').press('Control+k');
  const menu = app.getByRole('menu');
  await expect(menu).toBeVisible();
  return menu;
}
/** Where `el` is inside its own window, and that window's size. */
const box = (el: Locator) =>
  el.evaluate((node) => {
    const r = node.getBoundingClientRect();
    return {
      top: r.top,
      bottom: r.bottom,
      left: r.left,
      right: r.right,
      width: window.innerWidth,
      height: window.innerHeight,
      scrolls: node.scrollHeight > node.clientHeight,
    };
  });
/** Whether the middle of `el` really is `el`: nothing clips it or lies over it. */
const onTop = (el: Locator) =>
  el.evaluate((node) => {
    const r = node.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return node.contains(hit);
  });
async function expectInside(menu: Locator) {
  const m = await box(menu);
  expect(m.top).toBeGreaterThanOrEqual(0);
  expect(m.left).toBeGreaterThanOrEqual(0);
  expect(m.bottom).toBeLessThanOrEqual(m.height);
  expect(m.right).toBeLessThanOrEqual(m.width);
  return m;
}

test('in the page, the menu reaches past a short palette and every item can be clicked', async ({
  context,
  harness,
}) => {
  const path = '/menu-past';
  const page = await pages(context, path);
  const frame = await mount(harness, page, `${site.origin}${path}`);
  await onlyTarget(frame, path);
  const menu = await openMenu(frame);
  const m = await expectInside(menu);
  const palette = await box(frame.locator('.tagged-palette'));
  expect(m.bottom).toBeGreaterThan(palette.bottom);
  for (const item of await menu.getByRole('menuitemradio').all()) {
    expect(await onTop(item)).toBe(true);
  }
  await settle(page);
  const last = menu.getByRole('menuitemradio').last();
  expect((await box(last)).bottom).toBeGreaterThan(palette.bottom);
  await last.click();
  await expect(menu).toBeHidden();
  await expect(frame.getByText(/Reading/).first()).toBeVisible();
  // The keyboard is back in the search box, and Escape still works its way out.
  await expect(frame.getByRole('combobox')).toBeFocused();
});

test('in a short window the menu stays inside, scrolls, and follows the keyboard', async ({
  context,
  harness,
}) => {
  const path = '/menu-short';
  const page = await pages(context, path);
  await page.setViewportSize({ width: 800, height: 260 });
  const frame = await mount(harness, page, `${site.origin}${path}`);
  await onlyTarget(frame, path);
  const menu = await openMenu(frame);
  expect((await expectInside(menu)).scrolls).toBe(true);
  const items = menu.getByRole('menuitemradio');
  await frame.getByRole('combobox').press('End');
  expect(await onTop(items.last())).toBe(true);
  await frame.getByRole('combobox').press('Home');
  expect(await onTop(items.first())).toBe(true);
  expect(await menu.evaluate((el) => el.scrollTop)).toBe(0);
  for (let i = 1; i < (await items.count()); i += 1) {
    await frame.getByRole('combobox').press('ArrowDown');
    expect(await onTop(items.nth(i))).toBe(true);
  }
  await frame.getByRole('combobox').press('Escape');
  await expect(menu).toBeHidden();
  await expect(frame.getByRole('combobox')).toBeFocused();
  // The snooze menu is placed the same way.
  await openMenu(frame);
  await menu.getByRole('menuitemradio', { name: 'Snooze…' }).click();
  const snooze = frame.getByRole('menu', { name: /^Snooze/ });
  await expect(snooze).toBeVisible();
  await expectInside(snooze);
  await frame.getByRole('combobox').press('End');
  expect(await onTop(snooze.getByRole('menuitemradio').last())).toBe(true);
});

test('a cover over only the part of the menu outside the palette cannot steer a click', async ({
  context,
  harness,
}) => {
  const path = '/menu-covered';
  const page = await pages(context, path);
  const frame = await mount(harness, page, `${site.origin}${path}`);
  await onlyTarget(frame, path);
  const menu = await openMenu(frame);
  const palette = await box(frame.locator('.tagged-palette'));
  await page.evaluate((from) => {
    const cover = document.createElement('div');
    cover.setAttribute('popover', 'manual');
    cover.style.cssText = `position:fixed;inset:${from}px 0 0 0;width:100%;height:auto;margin:0;border:0;background:#fd0;pointer-events:none`;
    document.documentElement.append(cover);
    cover.showPopover();
  }, palette.bottom + 2);
  await settle(page);
  await menu.getByRole('menuitemradio').last().click();
  await expect(frame.getByText(/Click ignored/)).toBeVisible();
  await expect(menu).toBeVisible();
});

test('the menu fits and scrolls inside the toolbar popup', async ({ context, harness }) => {
  const path = '/menu-popup';
  await pages(context, path);
  for (const height of [600, 280]) {
    const popup = await popupPage(context, harness, height);
    await onlyTarget(popup, path);
    const menu = await openMenu(popup);
    const m = await expectInside(menu);
    expect(m.scrolls).toBe(height < 600);
    await popup.getByRole('combobox').press('End');
    expect(await onTop(menu.getByRole('menuitemradio').last())).toBe(true);
    await popup.close();
  }
});

for (const surface of ['popover', 'popup'] as const) {
  test(`the selection box toggles with a click and never opens (${surface})`, async ({
    context,
    harness,
  }) => {
    const path = `/pick-${surface}`;
    const page = await pages(context, path);
    const app =
      surface === 'popover'
        ? await mount(harness, page, `${site.origin}${path}`)
        : await popupPage(context, harness);
    await onlyTarget(app, path);
    await settle(page);
    const before = await activeUrl(harness);
    const pick = app.getByRole('checkbox', {
      name: `Select Page ${path}-target`,
      includeHidden: true,
    });
    const hit = await box(pick.locator('..'));
    expect(hit.right - hit.left).toBeGreaterThanOrEqual(24);
    expect(hit.bottom - hit.top).toBeGreaterThanOrEqual(24);
    // The corner of the hit area, not the 14px box itself.
    await pick.locator('..').click({ position: { x: 3, y: 3 } });
    await expect(pick).toBeChecked();
    await expect(app.getByText('1 selected')).toBeVisible();
    await expect(app.getByRole('combobox')).toBeFocused();
    await pick.click();
    await expect(pick).not.toBeChecked();
    await expect(app.getByRole('combobox')).toBeFocused();
    expect(await activeUrl(harness)).toBe(before);
  });
}

/** The colour of the window's lower left corner, well clear of the palette. */
async function corner(page: Page, harness: Harness): Promise<number[]> {
  const height = page.viewportSize()?.height ?? 720;
  const shot = await page.screenshot({ clip: { x: 5, y: height - 6, width: 1, height: 1 } });
  return harness.page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
    canvas.drawImage(image, 0, 0);
    return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3);
  }, shot.toString('base64'));
}

const META = ['', 'light', 'dark', 'light dark'];
const CSS_SCHEME = ['', 'light', 'dark', 'light dark'];
/** The 32% dim, and nothing else, over a site painted #33aaff. */
const DIMMED = [51, 170, 255].map((channel) => channel * 0.68);

for (const system of ['light', 'dark'] as const) {
  for (const meta of META) {
    test(`the website shows through the backdrop (meta "${meta}", ${system} system)`, async ({
      context,
      harness,
    }) => {
      const path = `/backdrop-${system}-${meta.replace(' ', '-') || 'none'}`;
      const page = await pages(context, path);
      await page.emulateMedia({ colorScheme: system });
      await page.addStyleTag({ content: 'html { background: #33aaff }' });
      if (meta) {
        await page.evaluate((content) => {
          const tag = document.createElement('meta');
          tag.name = 'color-scheme';
          tag.content = content;
          document.head.append(tag);
        }, meta);
      }
      const frame = await mount(harness, page, `${site.origin}${path}`);
      expect(popover(page)).toBeDefined();
      const seen: string[] = [];
      // The palette stays open while the page's scheme and then its own theme change.
      for (const scheme of CSS_SCHEME) {
        const tag = await page.addStyleTag({
          content: `:root { color-scheme: ${scheme || 'normal'} }`,
        });
        for (const theme of ['tagged-light', 'tagged']) {
          await frame.evaluate((value) => {
            document.documentElement.dataset.theme = value;
          }, theme);
          const got = await corner(page, harness);
          const shows = DIMMED.every((want, i) => Math.abs((got[i] as number) - want) <= 2);
          if (!shows) seen.push(`css "${scheme}", theme ${theme}: ${got.join(',')}`);
          // What is inside still takes the theme's scheme (scrollbars, the date picker).
          expect(
            await frame
              .locator('.tagged-results')
              .evaluate((el) => getComputedStyle(el).colorScheme)
          ).toBe(theme === 'tagged' ? 'dark' : 'light');
        }
        await tag.evaluate((el) => (el as Element).remove());
      }
      expect(seen).toEqual([]);
    });
  }
}

for (const surface of ['popover', 'popup'] as const) {
  test(`ticking a row moves no row, and a double click stays on one (${surface})`, async ({
    context,
    harness,
  }) => {
    const path = `/still-${surface}`;
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
      await (await context.newPage()).goto(`${site.origin}${path}-${n}`);
    }
    const page = await pages(context, path);
    const app =
      surface === 'popover'
        ? await mount(harness, page, `${site.origin}${path}`)
        : await popupPage(context, harness);
    await settle(page);
    const boxes = app.getByRole('checkbox', { includeHidden: true });
    const rows = app.getByRole('option');
    const tops = () => rows.evaluateAll((all) => all.map((el) => el.getBoundingClientRect().top));
    const ticked = () =>
      boxes.evaluateAll((all) =>
        all.flatMap((el, i) => ((el as HTMLInputElement).checked ? [i] : []))
      );
    const list = await box(app.locator('.tagged-results'));
    const before = await tops();
    await boxes.nth(2).locator('..').click();
    expect(await tops()).toEqual(before);
    expect((await box(app.locator('.tagged-results'))).bottom).toBe(list.bottom);
    // A longer selection, with the longest labels, still takes no more room.
    for (const i of [0, 1, 3]) await boxes.nth(i).locator('..').click();
    expect(await ticked()).toEqual([0, 1, 2, 3]);
    expect(await tops()).toEqual(before);
    await app.getByRole('button', { name: 'Clear' }).click();
    expect(await ticked()).toEqual([]);
    // Twice on one box is on and off again: no other row is touched.
    await boxes.nth(2).locator('..').dblclick();
    expect(await ticked()).toEqual([]);
    expect(await tops()).toEqual(before);
    await expect(app.getByRole('combobox')).toBeFocused();
  });
}

for (const width of [320, 250]) {
  test(`the menu stays inside a ${width}px window, and a press on its heading keeps the keyboard`, async ({
    context,
    harness,
  }) => {
    const path = `/menu-narrow-${width}`;
    const page = await pages(context, path);
    await page.setViewportSize({ width, height: 500 });
    const frame = await mount(harness, page, `${site.origin}${path}`);
    await onlyTarget(frame, path);
    const menu = await openMenu(frame);
    await expectInside(menu);
    await settle(page);
    await menu.locator('.tagged-action-title').click();
    await expect(frame.getByRole('combobox')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
  });
}
