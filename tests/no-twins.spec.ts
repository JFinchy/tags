import fs from 'node:fs';
import { expect, NO_TWINS_EXTENSION_PATH, test } from './support/no-twins-fixtures';

test.describe('No Twins — build & manifest', () => {
  test('produces the required extension files', () => {
    for (const file of ['manifest.json', 'background.js']) {
      expect(fs.existsSync(`${NO_TWINS_EXTENSION_PATH}/${file}`)).toBeTruthy();
    }
  });

  test('manifest declares the minimal, no-host-permissions surface', () => {
    const manifest = JSON.parse(
      fs.readFileSync(`${NO_TWINS_EXTENSION_PATH}/manifest.json`, 'utf8')
    );

    expect(manifest.manifest_version).toBe(3);
    expect(manifest.name).toBe('No Twins - Stop Duplicate Tabs');
    expect(manifest.permissions).toEqual(
      expect.arrayContaining([
        'tabs',
        'storage',
        'contextMenus',
        'windows',
        'notifications',
        'tabGroups',
      ])
    );
    expect(manifest.host_permissions ?? []).toEqual([]);
    expect(manifest.action.default_popup).toBeTruthy();
    expect(manifest.options_ui.page).toBeTruthy();
  });
});

test.describe('No Twins — popup', () => {
  test('loads, shows the header, and has no console errors', async ({ context, extensionId }) => {
    const errors: string[] = [];
    const page = await context.newPage();
    page.on('pageerror', (err) => errors.push(String(err)));

    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(page.getByText('No Twins', { exact: true })).toBeVisible();
    // "Prevent duplicate tabs" appears twice (header subhead + toggle
    // label) — .first() is enough to confirm the popup actually rendered.
    await expect(page.getByText('Prevent duplicate tabs').first()).toBeVisible();
    await expect(page.getByText('Duplicates open now')).toBeVisible();
    await expect(
      page.getByText(/No duplicates right now|Nothing closed yet/).first()
    ).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('the enabled toggle round-trips through the real background message contract', async ({
    context,
    extensionId,
  }) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(page.getByText('No Twins', { exact: true })).toBeVisible();

    const getEnabled = () =>
      page.evaluate(
        async () => (await chrome.runtime.sendMessage({ type: 'GET_STATE' })).data.settings.enabled
      );

    await expect.poll(getEnabled).toBe(true);

    // The master enabled toggle is the first checkbox in the popup's DOM order.
    await page.getByRole('checkbox').first().click();
    await expect.poll(getEnabled).toBe(false);
  });
});

test.describe('No Twins — options page', () => {
  test('loads and shows the site rules section', async ({ context, extensionId }) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/options.html`);
    await expect(page.getByText('Site rules')).toBeVisible();
  });
});
