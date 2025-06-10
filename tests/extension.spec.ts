import { test, expect, chromium } from '@playwright/test';
import path from 'path';

test.describe('Browser Extension', () => {
  test('should load the extension successfully', async () => {
    // Path to the built extension
    const extensionPath = path.join(__dirname, '../apps/extension/.output/chrome-mv3');
    
    // Launch browser with extension loaded
    const context = await chromium.launchPersistentContext('', {
      headless: false,
      args: [
        `--disable-extensions-except=${extensionPath}`,
        `--load-extension=${extensionPath}`,
        '--no-first-run',
        '--no-default-browser-check',
      ],
    });

    // Get the extension page
    const page = await context.newPage();
    
    // Navigate to a test page to ensure extension context is available
    await page.goto('https://example.com');
    
    // Get extension ID from chrome://extensions
    await page.goto('chrome://extensions');
    
    // Wait for the extension to be visible
    await page.waitForSelector('extensions-item', { timeout: 10000 });
    
    // Check if our extension is loaded
    const extensionCard = page.locator('extensions-item').filter({ hasText: 'Tag Manager' });
    await expect(extensionCard).toBeVisible();
    
    await context.close();
  });

  test('should open extension popup with correct content', async () => {
    const extensionPath = path.join(__dirname, '../apps/extension/.output/chrome-mv3');
    
    const context = await chromium.launchPersistentContext('', {
      headless: false,
      args: [
        `--disable-extensions-except=${extensionPath}`,
        `--load-extension=${extensionPath}`,
        '--no-first-run',
        '--no-default-browser-check',
      ],
    });

    const page = await context.newPage();
    await page.goto('https://example.com');
    
    // Try to access the extension popup directly
    // Note: In real scenarios, you'd click the extension icon, but that's complex in Playwright
    // Instead, we'll navigate directly to the popup HTML
    const popupPath = `file://${extensionPath}/popup.html`;
    await page.goto(popupPath);
    
    // Verify popup content
    await expect(page.locator('text=Tag Manager')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('text=Organize your browsing')).toBeVisible();
    
    // Verify key UI elements are present
    await expect(page.locator('input[placeholder*="Search"]')).toBeVisible();
    await expect(page.locator('text=Current Workspace')).toBeVisible();
    await expect(page.locator('text=Quick Actions')).toBeVisible();
    await expect(page.locator('text=Recent Tabs')).toBeVisible();
    
    // Test interactive elements
    const searchInput = page.locator('input[placeholder*="Search"]');
    await searchInput.fill('test search');
    await expect(searchInput).toHaveValue('test search');
    
    // Test buttons are clickable
    const createButton = page.locator('button:has-text("Create New Workspace")');
    await expect(createButton).toBeVisible();
    await createButton.click();
    
    await context.close();
  });

  test('should have correct extension manifest', async () => {
    const extensionPath = path.join(__dirname, '../apps/extension/.output/chrome-mv3');
    
    // Read and verify manifest.json
    const fs = require('fs');
    const manifestPath = path.join(extensionPath, 'manifest.json');
    
    expect(fs.existsSync(manifestPath)).toBeTruthy();
    
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    
    // Verify essential manifest properties
    expect(manifest.name).toBe('Tag Manager');
    expect(manifest.description).toContain('Smart tab management');
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.action).toBeDefined();
    expect(manifest.action.default_popup).toBe('popup.html');
    expect(manifest.permissions).toContain('tabs');
    expect(manifest.permissions).toContain('storage');
  });

  test('should build extension files correctly', async () => {
    const extensionPath = path.join(__dirname, '../apps/extension/.output/chrome-mv3');
    const fs = require('fs');
    
    // Verify essential files exist
    const requiredFiles = [
      'manifest.json',
      'popup.html',
      'background.js'
    ];
    
    for (const file of requiredFiles) {
      const filePath = path.join(extensionPath, file);
      expect(fs.existsSync(filePath)).toBeTruthy();
    }
    
    // Verify popup.html contains the React app mount point
    const popupHtml = fs.readFileSync(path.join(extensionPath, 'popup.html'), 'utf8');
    expect(popupHtml).toContain('<div id="root">');
    expect(popupHtml).toContain('Tag Manager');
  });

  test('should handle extension popup UI interactions', async () => {
    const extensionPath = path.join(__dirname, '../apps/extension/.output/chrome-mv3');
    
    const context = await chromium.launchPersistentContext('', {
      headless: false,
      args: [
        `--disable-extensions-except=${extensionPath}`,
        `--load-extension=${extensionPath}`,
        '--no-first-run',
        '--no-default-browser-check',
      ],
    });

    const page = await context.newPage();
    const popupPath = `file://${extensionPath}/popup.html`;
    await page.goto(popupPath);
    
    // Wait for React to load
    await page.waitForSelector('#root', { timeout: 10000 });
    await page.waitForSelector('text=Tag Manager', { timeout: 5000 });
    
    // Test workspace card interactions
    const switchButton = page.locator('button:has-text("Switch")');
    if (await switchButton.isVisible()) {
      await switchButton.click();
    }
    
    // Test quick action buttons
    const quickActions = [
      'Create New Workspace',
      'Auto-tag Current Tabs', 
      'Suspend Inactive Tabs'
    ];
    
    for (const action of quickActions) {
      const button = page.locator(`button:has-text("${action}")`);
      await expect(button).toBeVisible();
      await button.click();
    }
    
    // Test recent tabs interaction
    const recentTabItems = page.locator('.group'); // Recent tab items have group class
    const count = await recentTabItems.count();
    expect(count).toBeGreaterThan(0);
    
    await context.close();
  });
}); 