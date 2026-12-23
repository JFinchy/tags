import { expect } from '@playwright/test';
import { startLocalSite } from './support/local-site';
import { test } from './support/tagged-fixtures';

/**
 * Tagged M4-5 in real Chromium, with no model: a request is previewed from the palette, and tabs
 * change only after the click.
 */
test('a typed request shows what it would do, and acts only on the click', async ({
  context,
  extensionId,
}) => {
  const site = await startLocalSite();
  try {
    const pages = [];
    for (const path of ['/one', '/two']) {
      const page = await context.newPage();
      await page.goto(`${site.altOrigin}${path}`);
      pages.push(page);
    }
    const other = await context.newPage();
    await other.goto(`${site.origin}/keep`);
    const app = await context.newPage();
    await app.goto(`chrome-extension://${extensionId}/tagged.html`);

    const box = app.getByRole('combobox');
    await box.fill('stash tabs from localhost');
    const row = app.getByRole('button', { name: /Do this/ });
    await expect(row).toBeVisible();
    await row.click();
    const panel = app.getByRole('region', { name: 'Do this' });
    await expect(panel).toContainText('Stash 2 tabs from localhost in this window');
    await expect(panel).toContainText('Suggested without AI');
    await expect(panel.getByRole('listitem')).toHaveText([/Page \/one/, /Page \/two/]);
    expect(pages.some((p) => p.isClosed())).toBe(false);

    await panel.getByRole('button', { name: 'Do it' }).click();
    await expect(panel).toContainText('Stashed 2');
    await expect.poll(() => pages.every((p) => p.isClosed())).toBe(true);
    expect(other.isClosed()).toBe(false);
  } finally {
    await site.close();
  }
});
