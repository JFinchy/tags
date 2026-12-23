import type { BrowserContext, Frame, Page } from '@playwright/test';
import { mountPopoverFrame, removePopoverFrame } from '../apps/tagged/src/background/popover';
import { expect, type Harness } from './support/extension-fixture';
import { type LocalSite, startLocalSite } from './support/local-site';
import { test } from './support/tagged-fixtures';

/** The in-page palette against a page that works against it, and against ordinary page styling. */

let site: LocalSite;
test.beforeAll(async () => {
  site = await startLocalSite();
});
test.afterAll(async () => {
  await site.close();
});

/** A second tab to jump to, then the palette over a fresh page, with a real grant. */
async function openPalette(context: BrowserContext, harness: Harness, path: string) {
  const other = await context.newPage();
  await other.goto(`${site.origin}${path}-target`);
  const page = await context.newPage();
  await page.goto(`${site.origin}${path}`);
  await page.bringToFront();
  const popFrame = await mount(harness, page, `${site.origin}${path}`);
  return { page, popFrame };
}

async function mount(harness: Harness, page: Page, url: string): Promise<Frame> {
  const src = await harness.page.evaluate(async (pageUrl) => {
    const tab = (await chrome.tabs.query({})).find((t) => t.url === pageUrl);
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const token = btoa(String.fromCharCode(...bytes))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replaceAll('=', '');
    const digest = new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
    );
    const hash = [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
    await chrome.storage.session.set({
      [`tagged.popoverCap.v1.${tab?.id}`]: {
        hash,
        mode: 'palette',
        origin: new URL(pageUrl).origin,
      },
    });
    return `${chrome.runtime.getURL('/popover.html')}?capability=${token}&mode=palette`;
  }, url);
  await page.evaluate(mountPopoverFrame, src);
  await expect.poll(() => popover(page) !== undefined).toBe(true);
  const frame = popover(page) as Frame;
  await expect(frame.getByRole('combobox')).toHaveAttribute('aria-busy', 'false');
  return frame;
}

const popover = (page: Page) => page.frames().find((f) => f.url().includes('/popover.html'));
const row = (frame: Frame, path: string) =>
  frame.getByRole('option', { name: new RegExp(`Page ${path}-target`) });
const activeUrl = (harness: Harness) =>
  harness.page.evaluate(
    async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.url
  );
/** The observer needs a frame or two (its delay is 100ms) before it vouches for the palette. */
const settle = (page: Page) => page.waitForTimeout(500);

test('a page that takes the keyboard closes the palette', async ({ context, harness }) => {
  const { page, popFrame } = await openPalette(context, harness, '/steal');
  // Removing the frame needs the activeTab grant a shortcut gives, which a test cannot: what
  // is checked here is that the palette asks to be closed, and for the popup in its place.
  await popFrame.evaluate(() => {
    const w = window as unknown as { asked: unknown[] };
    w.asked = [];
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = ((...args: unknown[]) => {
      const m = args[0] as { op?: string; args?: unknown };
      if (m.op === 'popover.close') w.asked.push(m.args);
      return (send as (...a: unknown[]) => Promise<unknown>)(...args);
    }) as typeof chrome.runtime.sendMessage;
  });
  await page.evaluate(() => {
    const field = document.createElement('input');
    field.id = 'theirs';
    document.body.append(field);
    setInterval(() => field.focus(), 100);
  });
  await expect
    .poll(() => popFrame.evaluate(() => (window as unknown as { asked: unknown[] }).asked.length))
    .toBe(1);
});

const STYLES: Array<[string, string]> = [
  ['plain', ''],
  ['dark', 'html { filter: invert(1) hue-rotate(180deg); background: #000 }'],
  ['transformed', 'html { transform: rotate(1deg) scale(0.9); opacity: 0.95 }'],
];
for (const [name, css] of STYLES) {
  test(`a click works on a ${name} page`, async ({ context, harness }) => {
    const path = `/click-${name}`;
    const other = await context.newPage();
    await other.goto(`${site.origin}${path}-target`);
    const page = await context.newPage();
    await page.goto(`${site.origin}${path}`);
    if (css) await page.addStyleTag({ content: css });
    await page.bringToFront();
    const popFrame = await mount(harness, page, `${site.origin}${path}`);
    await settle(page);
    await row(popFrame, path).click();
    await expect.poll(() => activeUrl(harness)).toBe(`${site.origin}${path}-target`);
  });
}

test('a click works on a page that sets CSS zoom on <html>', async ({ context, harness }) => {
  const path = '/click-css-zoom';
  const other = await context.newPage();
  await other.goto(`${site.origin}${path}-target`);
  const page = await context.newPage();
  await page.goto(`${site.origin}${path}`);
  await page.addStyleTag({ content: 'html { zoom: 1.5 }' });
  await page.bringToFront();
  const popFrame = await mount(harness, page, `${site.origin}${path}`);
  await settle(page);
  // Chrome draws the frame 1.5 times its own size, which Playwright's element click does not
  // allow for: press where the row is really painted.
  const at = await row(popFrame, path).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await page.mouse.click(at.x * 1.5, at.y * 1.5);
  await expect.poll(() => activeUrl(harness)).toBe(`${site.origin}${path}-target`);
});

test('a click works with the browser zoomed', async ({ context, harness }) => {
  const path = '/click-browser-zoom';
  const other = await context.newPage();
  await other.goto(`${site.origin}${path}-target`);
  const page = await context.newPage();
  await page.goto(`${site.origin}${path}`);
  await page.bringToFront();
  await harness.page.evaluate(async (url) => {
    const tab = (await chrome.tabs.query({})).find((t) => t.url === url);
    await chrome.tabs.setZoom(tab?.id as number, 1.5);
  }, `${site.origin}${path}`);
  const popFrame = await mount(harness, page, `${site.origin}${path}`);
  await settle(page);
  await row(popFrame, path).click();
  await expect.poll(() => activeUrl(harness)).toBe(`${site.origin}${path}-target`);
});

test('a cover that lets clicks through cannot steer them; the keyboard still works', async ({
  context,
  harness,
}) => {
  const path = '/covered';
  const { page, popFrame } = await openPalette(context, harness, path);
  await settle(page);
  await page.evaluate(() => {
    const cover = document.createElement('div');
    cover.setAttribute('popover', 'manual');
    cover.textContent = 'You won! Click here';
    cover.style.cssText =
      'position:fixed;inset:0;width:100%;height:100%;margin:0;background:#fd0;pointer-events:none';
    document.documentElement.append(cover);
    cover.showPopover();
  });
  await settle(page);
  await row(popFrame, path).click();
  await expect(popFrame.getByText(/Click ignored/)).toBeVisible();
  expect(await activeUrl(harness)).toBe(`${site.origin}${path}`);

  await popFrame.getByRole('combobox').fill(`Page ${path}-target`);
  await expect(row(popFrame, path)).toBeVisible();
  await page.keyboard.press('Enter');
  await expect.poll(() => activeUrl(harness)).toBe(`${site.origin}${path}-target`);
});

test('closing removes the palette, not a decoy the page planted', async ({ context, harness }) => {
  const { page } = await openPalette(context, harness, '/decoy');
  await page.evaluate(() => {
    const host = document.documentElement.lastElementChild as HTMLElement;
    const decoy = document.createElement('div');
    decoy.id = host.id;
    document.documentElement.prepend(decoy);
  });
  await page.evaluate(removePopoverFrame);
  await expect.poll(() => popover(page) !== undefined).toBe(false);
});
