import { existsSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { createExtensionDriver, PARITY_HTML } from './extension-driver';
import type { Size, Theme } from './scenario';

const SIZES: Size[] = ['dialog', 'page', 'narrow'];
const THEMES: Theme[] = ['dark', 'light'];

test.describe('extension parity loop (tags-65lg)', () => {
  test.skip(!existsSync(PARITY_HTML), 'requires build:e2e parity.html');

  test('renders stub consistently at dialog, page, and narrow in dark and light themes', async ({
    page,
  }) => {
    const clean = createExtensionDriver({ query: { stub: '1' } });
    for (const size of SIZES) {
      for (const theme of THEMES) {
        await clean.open(page, { size, theme, release: 1 });
        const title = await page.locator('[data-part="stub-title"]').textContent();
        const padding = await page
          .locator('[data-part="stub-root"]')
          .evaluate((el) => getComputedStyle(el).paddingTop);
        expect(title).toBe('Fix login redirect loop');
        expect(padding).toBe('16px');
        expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
        expect(await page.evaluate(() => document.documentElement.dataset.paritySize)).toBe(size);
      }
    }
  });

  test('detects a planted 2px and copy mistake between reference and candidate', async ({
    page,
  }) => {
    const ref = createExtensionDriver({ query: { stub: '1' } });
    const bad = createExtensionDriver({ query: { stub: '1', planted: '1' } });

    await ref.open(page, { size: 'dialog', theme: 'dark', release: 1 });
    const refTitle = await page.locator('[data-part="stub-title"]').textContent();
    const refPad = await page
      .locator('[data-part="stub-root"]')
      .evaluate((el) => getComputedStyle(el).paddingTop);

    await bad.open(page, { size: 'dialog', theme: 'dark', release: 1 });
    const badTitle = await page.locator('[data-part="stub-title"]').textContent();
    const badPad = await page
      .locator('[data-part="stub-root"]')
      .evaluate((el) => getComputedStyle(el).paddingTop);

    expect(badTitle).not.toBe(refTitle);
    expect(badPad).not.toBe(refPad);
  });
});
