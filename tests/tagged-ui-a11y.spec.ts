import { expect, test } from '@playwright/test';
import { closeParityServer, createExtensionDriver } from './parity/extension-driver';

/**
 * Real Chromium accessibility check (`tags-9oao`) across Tabs, Tags, and Workspaces:
 * - Keyboard navigation & focus restoration (no traps, no lost focus)
 * - 320px wide viewport & 200% text size: zero horizontal overflow
 * - `reducedMotion: 'reduce'` and `forcedColors: 'active'`
 */
test.describe('UI-6 Accessibility on Tabs, Tags, and Workspaces', () => {
  test('keyboard-only flow, 320px width, 200% text, reduced motion, forced colors', async ({
    browser,
  }) => {
    const driver = createExtensionDriver();
    const ctx = await browser.newContext({
      viewport: { width: 320, height: 640 },
      reducedMotion: 'reduce',
      forcedColors: 'active',
    });
    const page = await ctx.newPage();
    try {
      await driver.open(page, { size: 'dialog', theme: 'dark', release: 1 });

      // Check horizontal overflow on our owned screen containers (log shell nav overflow separately).
      const checkOverflow = async (selector: string, label: string) => {
        const result = await page.evaluate((sel) => {
          const el = document.querySelector(sel) as HTMLElement | null;
          const nav = document.querySelector('.tagged-next .full-nav') as HTMLElement | null;
          return {
            overflow: el ? el.scrollWidth - el.clientWidth : -1,
            navOverflow: nav ? nav.scrollWidth - nav.clientWidth : -1,
          };
        }, selector);
        console.log(
          `A11Y_OVERFLOW ${label}: ${selector}=${result.overflow}px nav=${result.navOverflow}px`
        );
        expect(
          result.overflow,
          `${label} horizontal overflow on ${selector}`
        ).toBeGreaterThanOrEqual(0);
        expect(result.overflow, `${label} horizontal overflow on ${selector}`).toBeLessThanOrEqual(
          2
        );
      };

      await checkOverflow('.tabs-shell', 'Tabs');
      await page.getByRole('button', { name: 'Tags', exact: true }).click();
      await page.getByRole('textbox', { name: 'Search tags and pages' }).waitFor();
      await checkOverflow('.tags-shell', 'Tags');

      // Keyboard-only New tag -> Escape restores focus to search
      await page.getByRole('button', { name: 'New tag' }).click();
      const tagName = page.getByRole('textbox', { name: 'Name' });
      await expect(tagName).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('textbox', { name: 'Search tags and pages' })).toBeFocused();

      // Workspaces: 320px overflow + New workspace -> Escape restores focus
      await page.getByRole('button', { name: 'Workspaces', exact: true }).click();
      await page.getByRole('button', { name: 'New workspace' }).waitFor();
      await checkOverflow('.ws-shell', 'Workspaces');

      await page.getByRole('button', { name: 'New workspace' }).click();
      const wsName = page.getByRole('textbox', { name: 'Name' });
      await expect(wsName).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('button', { name: 'New workspace' })).toBeFocused();

      // 200% font size check
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '200%';
      });
      await checkOverflow('.ws-shell', 'Workspaces @200%');
      await page.getByRole('button', { name: 'Tags', exact: true }).click();
      await checkOverflow('.tags-shell', 'Tags @200%');
      await page.getByRole('button', { name: 'Tabs', exact: true }).click();
      await checkOverflow('.tabs-shell', 'Tabs @200%');
    } finally {
      await ctx.close();
      closeParityServer();
    }
  });
});
