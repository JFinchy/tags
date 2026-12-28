import { existsSync } from 'node:fs';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { THEMES } from '../../apps/tagged/src/ui/next/themes/catalog';
import { CONTROLS, contrast, cutOff, focused, PLACES, type Place, unnamed } from './accessibility';
import { NOW, VIEWPORTS } from './driver';
import { createExtensionDriver, PARITY_HTML } from './extension-driver';
import type { Size } from './scenario';

/**
 * The finished screens of the new interface with the keyboard only, in every theme, in a narrow
 * window and for a screen reader (`tags-9oao`). Tabs, Tags and Workspaces are not in it yet.
 */
test.skip(!existsSync(PARITY_HTML), 'requires build:e2e parity.html');

const driver = createExtensionDriver();
/** The same two “Back” as in the prototype: the arrow leaves setup, the other goes a step back. */
const SAME_NAME = /^setup .*: same name: Back$/;

async function start(browser: Browser, size: Size) {
  const context = await browser.newContext({
    viewport: VIEWPORTS[size],
    reducedMotion: 'reduce',
    locale: 'en-US',
    timezoneId: 'UTC',
  });
  const page = await context.newPage();
  await page.clock.setFixedTime(NOW);
  return page;
}
async function open(page: Page, size: Size, place: Pick<Place, 'given' | 'go'>) {
  await page.setViewportSize(VIEWPORTS[size]);
  await driver.open(page, { size, theme: 'dark', release: 1, given: place.given });
  await page.locator('[data-part="row"]').first().waitFor();
  await place.go(page);
  await page.waitForTimeout(350);
}
const placeNamed = (name: string) => PLACES.find((p) => p.name === name) as Place;
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true }).first();
/** Focus and Enter, as with the keyboard, then what has the keyboard. */
async function press(page: Page, name: string | RegExp) {
  await button(page, name).focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  return page.evaluate(focused);
}

/** Tab once around: every control gets the keyboard, in order, visibly. */
async function walk(page: Page, part: string): Promise<string[]> {
  const names = await page.evaluate(
    ([controls, inside]) => {
      const all = [...document.querySelectorAll<HTMLInputElement>(controls)].filter(
        (e) =>
          e.closest(inside) &&
          e.checkVisibility() &&
          !e.matches(':disabled') &&
          !(e.type === 'radio' && !e.checked)
      );
      all.forEach((e, i) => {
        e.dataset.stop = String(i);
      });
      all[0]?.focus();
      return all.map((e) => e.outerHTML.slice(0, 120));
    },
    [CONTROLS, part] as const
  );
  const found: string[] = [];
  const order: number[] = [];
  for (let i = 0; i < names.length; i++) {
    if (i) await page.keyboard.press('Tab');
    else {
      // From the keyboard, so that the first one shows it too.
      await page.keyboard.press('Tab');
      await page.keyboard.press('Shift+Tab');
    }
    const at = await page.evaluate(focused);
    if (at?.stop === undefined) break;
    order.push(Number(at.stop));
    if (!at.ring) found.push(`focus does not show: ${names[Number(at.stop)]}`);
    if (at.covered) found.push(`focus is covered: ${names[Number(at.stop)]}`);
  }
  names.forEach((n, i) => {
    if (!order.includes(i)) found.push(`Tab does not reach: ${n}`);
  });
  if (order.some((n, i) => i > 0 && n < (order[i - 1] as number))) found.push(`order: ${order}`);
  return found;
}

/** Other systems draw the browser's own “Choose File, No file chosen” wider than a Mac does. */
test('a file picker with wider letters still fits a narrow window', async ({ browser }) => {
  const page = await start(browser, 'page');
  for (const name of ['data', 'setup import']) {
    await open(page, 'page', placeNamed(name));
    await page.addStyleTag({ content: 'input[type="file"] { letter-spacing: 3px !important }' });
    await page.setViewportSize({ width: 320, height: 640 });
    await page.waitForTimeout(60);
    expect(await page.locator('input[type="file"]').count(), name).toBeGreaterThan(0);
    expect(await page.evaluate(cutOff, [CONTROLS, '.tagged-next'] as const), name).toEqual([]);
  }
});

const screens = (size: Size) => PLACES.filter((p) => p.sizes.includes(size));
const half = Math.ceil(screens('page').length / 2);
for (const [what, size, places] of [
  ['page, first half', 'page', screens('page').slice(0, half)],
  ['page, second half', 'page', screens('page').slice(half)],
  ['dialog', 'dialog', screens('dialog')],
] as const) {
  test(`every finished screen, ${what}`, async ({ browser }) => {
    test.setTimeout(180_000);
    const page = await start(browser, size);
    // Colors loads each theme's stylesheet when it is reached.
    await open(page, size, placeNamed('colors'));
    for (const theme of await page.locator('[data-part="theme"]').all()) await theme.focus();
    await page.waitForLoadState('networkidle');
    const sheets = () =>
      page.evaluate(() =>
        [...document.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]')].map((l) => l.href)
      );
    const themes = await sheets();

    const found: string[] = [];
    for (const place of places) {
      const part = place.part ?? '.tagged-next';
      const tell = (what: string) => found.push(`${place.name}: ${what}`);
      await open(page, size, place);
      for (const x of await page.evaluate(unnamed, part)) tell(x);
      for (const x of await walk(page, part)) tell(x);

      // The dialog has the colors of the page: only what the page does not have is new.
      const again = size === 'dialog' && place.sizes.includes('page');
      const has = await sheets();
      for (const url of themes.filter((x) => !has.includes(x))) await page.addStyleTag({ url });
      for (const { id, scheme } of again ? [] : Object.values(THEMES)) {
        await page.evaluate(
          ([themeId, theme]) => {
            const app = document.querySelector('.tagged-next') as HTMLElement;
            Object.assign(app.dataset, { themeId, theme });
          },
          [id, scheme] as const
        );
        for (const t of await page.evaluate(contrast, part))
          if (t.ratio < t.need) tell(`${id}: ${t.ratio} for “${t.text}” (${t.color} on ${t.on})`);
      }
      // The narrowest a page has to work in, and a laptop at 200%.
      for (const [width, height] of [
        [320, 640],
        [640, 450],
      ] as const) {
        await page.setViewportSize({ width, height });
        await page.waitForTimeout(60);
        for (const x of new Set(await page.evaluate(cutOff, [CONTROLS, part] as const)))
          tell(`${width} px: ${x}`);
      }
    }
    expect(found.filter((x) => !SAME_NAME.test(x))).toEqual([]);
  });
}

test('the keyboard is on something after every step', async ({ browser }) => {
  test.setTimeout(60_000);
  const page = await start(browser, 'dialog');
  // A screen that is only in the full page, and out again.
  await open(page, 'dialog', placeNamed('full page only'));
  expect(await page.evaluate(focused)).toMatchObject({ name: 'AI' });
  for (const _ of ['settings', 'tabs']) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    expect(await page.evaluate(focused)).toBeTruthy();
  }
  // A row that goes, then Undo in the message, which goes too.
  await open(page, 'dialog', placeNamed('idle'));
  const closing = page.getByRole('button', { name: /^Save and close(?! now)/ });
  const rows = await closing.count();
  await closing.first().focus();
  await page.keyboard.press('Enter');
  await expect(closing).toHaveCount(rows - 1);
  await expect.poll(() => page.evaluate(focused)).toBeTruthy();
  await button(page, 'Undo').focus();
  await page.keyboard.press('Enter');
  // The tab is open again, and just used: no longer one to close.
  await expect(button(page, 'Undo')).toHaveCount(0);
  await expect.poll(() => page.evaluate(focused)).toBeTruthy();
  // A form that closes.
  await open(page, 'dialog', placeNamed('path form'));
  expect(await press(page, 'Cancel')).toBeTruthy();
});

test('without colors and without motion', async ({ browser }) => {
  const page = await start(browser, 'page');
  await open(page, 'page', placeNamed('rules'));
  const slow = await page.evaluate(
    () =>
      [...document.querySelectorAll('.tagged-next, .tagged-next *')].filter((e) => {
        const s = getComputedStyle(e);
        return [s.transitionDuration, s.animationDuration].some((d) =>
          d.split(',').some((x) => Number.parseFloat(x) > 0.01)
        );
      }).length
  );
  expect(slow).toBe(0);

  // High contrast drops shadows and backgrounds: edges and what is chosen need a line.
  await page.emulateMedia({ forcedColors: 'active' });
  const lines = (selector: string) =>
    page
      .locator(selector)
      .filter({ visible: true })
      .evaluateAll((all) => [
        ...new Set(
          all.map((e) => {
            const s = getComputedStyle(e);
            return s.borderTopStyle === 'none' ? 0 : Number.parseFloat(s.borderTopWidth);
          })
        ),
      ]);
  expect(await lines('.cb, .sw-toggle')).toEqual([1]);
  expect(await lines('[data-part="segment"][aria-pressed="true"]')).toEqual([3]);
  const others = await lines('[data-part="segment"][aria-pressed="false"]');
  expect(others.every((w) => w < 3)).toBe(true);
});

test('the checks see mistakes', async ({ browser }) => {
  const page = await start(browser, 'page');
  await open(page, 'page', placeNamed('path form'));
  await page.addStyleTag({
    content: `.tagged-next ::placeholder { opacity: 0.5 !important }
      .tagged-next input { outline: 0 !important; box-shadow: none !important }
      .tagged-next .field:focus-within { box-shadow: none !important }
      .tagged-next .on-screen { width: 900px }`,
  });
  await page.evaluate(() => {
    const body = document.querySelector('.tagged-next .full-body') as HTMLElement;
    body.insertAdjacentHTML(
      'beforeend',
      '<button></button><p style="opacity:.4">Faded words</p><div aria-live="polite"><p role="alert">x</p></div>'
    );
  });
  const names = await page.evaluate(unnamed, '.tagged-next');
  expect(names.map((x) => x.split(':')[0])).toEqual(
    expect.arrayContaining(['no name', 'said twice'])
  );
  const pale = (await page.evaluate(contrast, '.tagged-next')).filter((t) => t.ratio < t.need);
  expect(pale.map((t) => t.text)).toContain('Faded words');
  expect(pale.some((t) => t.text.startsWith('placeholder'))).toBe(true);
  expect((await walk(page, '.tagged-next')).join()).toContain('focus does not show');
  await page.setViewportSize({ width: 320, height: 640 });
  const cut = await page.evaluate(cutOff, [CONTROLS, '.tagged-next'] as const);
  expect(cut.join()).toContain('body scrolls sideways');
});
