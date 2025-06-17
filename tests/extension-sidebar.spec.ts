import { test as base, expect, chromium, type Page, type Browser } from '@playwright/test';

// Extend the base test to connect to a running browser instance
const test = base.extend<{ browser: Browser; page: Page }>({ 
  browser: async ({}, use) => {
    // Connect to the browser instance launched by the user with --remote-debugging-port=9222
    const browser = await chromium.connectOverCDP('http://localhost:9222');
    await use(browser);
    // We don't close the browser since we didn't launch it.
  },
  page: async ({ browser }, use) => {
    // Use the first open page in the browser
    const context = browser.contexts()[0];
    const page = context.pages()[0] || (await context.newPage());
    await use(page);
  },
});

const SHADOW_HOST_ID = '#tag-manager-extension-shadow-host';

test.describe('Extension Sidebar UI and Theme', () => {
  test('should open the sidebar and apply the default theme', async ({ page }) => {
    // Navigate to a blank page to host the content script
    await page.goto('about:blank');

    // Use keyboard shortcut to toggle the sidebar
    await page.keyboard.press('Control+Shift+S');

    // Use locators which are recommended for assertions. They can pierce Shadow DOM.
    const sidebar = page.locator(`${SHADOW_HOST_ID} div.fixed`);

    // 1. Check if the sidebar is visible
    await expect(sidebar).toBeVisible();

    // 2. Check if the 'data-theme' attribute is set
    const themeAttribute = await sidebar.getAttribute('data-theme');
    console.log(`🎨 Sidebar data-theme attribute: ${themeAttribute}`);
    expect(themeAttribute).not.toBeNull();
    expect(themeAttribute).not.toBe('');

    // 3. Get and log the computed background color
    const backgroundColor = await sidebar.evaluate((el) => {
      return window.getComputedStyle(el).backgroundColor;
    });
    console.log(`🎨 Sidebar computed background color: ${backgroundColor}`);

    // A basic assertion. If themes work, this should not be transparent or white.
    expect(backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
    expect(backgroundColor).not.toBe('rgb(255, 255, 255)');
  });
});
