import { test, expect } from '@playwright/test';

test.describe('Web Application', () => {
  test('should load the home page successfully', async ({ page }) => {
    await page.goto('/');
    
    // Check that the page loads without errors
    await expect(page).toHaveTitle(/Tag Manager/);
    
    // Check for the main heading
    await expect(page.locator('h1')).toContainText('Tag Manager');
    
    // Verify no console errors
    const logs: string[] = [];
    page.on('console', msg => {
      if (msg.type() === 'error') {
        logs.push(msg.text());
      }
    });
    
    await page.waitForLoadState('networkidle');
    expect(logs).toHaveLength(0);
  });

  test('should load the component playground successfully', async ({ page }) => {
    await page.goto('/playground');
    
    // Check that the playground page loads
    await expect(page.locator('h1')).toContainText('Component Playground');
    
    // Verify key components are visible
    await expect(page.locator('text=Button Variants')).toBeVisible();
    await expect(page.locator('text=Input Components')).toBeVisible();
    await expect(page.locator('text=Card Components')).toBeVisible();
    await expect(page.locator('text=Badge Components')).toBeVisible();
    
    // Test theme selector
    await expect(page.locator('text=Theme Selector')).toBeVisible();
    
    // Test interactive elements
    const primaryButton = page.locator('button').filter({ hasText: 'Primary' }).first();
    await expect(primaryButton).toBeVisible();
    await primaryButton.click();
    
    // Test input functionality
    const searchInput = page.locator('input[placeholder*="Search"]').first();
    await expect(searchInput).toBeVisible();
    await searchInput.fill('test input');
    await expect(searchInput).toHaveValue('test input');
  });

  test('should display all UI component variants', async ({ page }) => {
    await page.goto('/playground');
    
    // Test Button variants
    await expect(page.locator('button:has-text("Primary")')).toBeVisible();
    await expect(page.locator('button:has-text("Secondary")')).toBeVisible();
    await expect(page.locator('button:has-text("Outline")')).toBeVisible();
    await expect(page.locator('button:has-text("Ghost")')).toBeVisible();
    
    // Test Badge variants 
    await expect(page.locator('.bg-green-100')).toBeVisible(); // Success badge
    await expect(page.locator('.bg-yellow-100')).toBeVisible(); // Warning badge
    await expect(page.locator('.bg-red-100')).toBeVisible(); // Error badge
    
    // Test Card variants
    await expect(page.locator('.shadow-sm')).toBeVisible(); // Default card
    await expect(page.locator('.shadow-md')).toBeVisible(); // Elevated card
    await expect(page.locator('.border')).toBeVisible(); // Outlined card
  });

  test('should have responsive design', async ({ page }) => {
    await page.goto('/playground');
    
    // Test desktop view
    await page.setViewportSize({ width: 1200, height: 800 });
    await expect(page.locator('h1')).toBeVisible();
    
    // Test tablet view
    await page.setViewportSize({ width: 768, height: 1024 });
    await expect(page.locator('h1')).toBeVisible();
    
    // Test mobile view
    await page.setViewportSize({ width: 375, height: 667 });
    await expect(page.locator('h1')).toBeVisible();
  });

  test('should handle theme switching', async ({ page }) => {
    await page.goto('/playground');
    
    // Find theme selector
    const themeButton = page.locator('button').filter({ hasText: /Ocean Blue|Forest|Purple|Orange|Rose|Slate/ }).first();
    
    if (await themeButton.isVisible()) {
      await themeButton.click();
      
      // Verify theme change by checking if CSS variables or classes changed
      await page.waitForTimeout(500); // Allow theme transition
      
      // Check that the page is still functional after theme change
      await expect(page.locator('h1')).toBeVisible();
    }
  });

  test('should load without JavaScript errors', async ({ page }) => {
    const jsErrors: string[] = [];
    
    page.on('pageerror', error => {
      jsErrors.push(error.message);
    });
    
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    
    expect(jsErrors).toHaveLength(0);
  });
}); 