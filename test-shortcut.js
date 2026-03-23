const { chromium } = require('@playwright/test');
const path = require('path');

(async () => {
  console.log('Starting shortcut test...');
  const extensionPath = path.join(__dirname, 'apps/extension/.output/chrome-mv3');
  
  const context = await chromium.launchPersistentContext('', {
    headless: false,
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
    ],
  });

  const page = await context.newPage();
  console.log('Navigating to example.com...');
  await page.goto('https://example.com');
  
  // Wait a moment for extension to initialize
  await page.waitForTimeout(3000);

  // Check if blue bar indicator is present
  const hasIndicator = await page.evaluate(() => {
    const el = document.getElementById('tm-active-indicator');
    if (el) {
      console.log('Indicator text:', el.innerText);
      return true;
    }
    return false;
  });
  console.log('Indicator found:', hasIndicator);

  console.log('Pressing Meta+Shift+P...');
  await page.keyboard.press('Meta+Shift+P');
  
  // Wait to see if UI mounts
  await page.waitForTimeout(3000);
  
  // Check if tm-root-wrapper exists in shadow DOM
  const hasShadowRoot = await page.evaluate(() => {
    const host = document.querySelector('tag-manager-modal');
    if (!host) {
      console.log('No tag-manager-modal element found');
      return false;
    }
    const wrapper = host.shadowRoot?.querySelector('#tm-root-wrapper');
    if (wrapper) {
      console.log('Wrapper found with styles:', wrapper.style.cssText);
      return true;
    }
    return false;
  });
  
  console.log('Shadow Root UI mounted?', hasShadowRoot);
  
  await context.close();
  console.log('Test complete.');
})();