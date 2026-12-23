import { expect, test } from '@playwright/test';
import {
  type Harness,
  type LaunchedExtension,
  launchExtension,
  openHarness,
} from './support/extension-fixture';
import { type LocalSite, startLocalSite } from './support/local-site';
import { TAGGED_EXTENSION } from './support/tagged-fixtures';

/**
 * Tagged M4-2 acceptance (§7.8), in real Chromium: Meaning search finds a saved page by a query
 * that shares no word with it. The e2e build uses the fake model, so nothing is downloaded;
 * `apps/tagged/scripts/check-real-model.mjs` checks the real one.
 */
const GB = 1024 ** 3;
let site: LocalSite;
let launched: LaunchedExtension;
let harness: Harness;

test.beforeAll(async () => {
  site = await startLocalSite();
  launched = await launchExtension(TAGGED_EXTENSION);
  try {
    harness = await openHarness(launched.context, launched.extensionId);
  } catch (error) {
    await launched.close();
    throw error;
  }
});
test.afterAll(async () => {
  await launched?.close();
  await site?.close();
});

test('a saved page is found by meaning, after Meaning search is turned on', async () => {
  // Indexing pauses in low power, which a loaded test host can trigger for real.
  await harness.perfMemory({ capacity: 8 * GB, availableCapacity: 4 * GB });
  await harness.request('performance.set', {
    patch: { lowPower: { mode: 'off', cpuThreshold: 'off', battery: 'off', suspendIdleMin: 15 } },
  });
  for (const path of ['/postgres-vacuum', '/banana-bread']) {
    const page = await launched.context.newPage();
    await page.goto(`${site.origin}${path}`);
  }
  const ids = await harness.page.evaluate(
    async (origin) =>
      (await chrome.tabs.query({}))
        .filter((t) => t.url?.startsWith(origin))
        .map((t) => t.id as number),
    site.origin
  );
  await harness.request('stash.tabs', { tabIds: ids });

  const app = await launched.context.newPage();
  await app.goto(`chrome-extension://${launched.extensionId}/tagged.html`);
  const input = app.getByRole('combobox');
  const found = app.getByRole('option', { name: /postgres-vacuum/ });
  await input.fill('database cleanup');
  await expect(app.getByRole('listbox', { name: 'Tagged results' })).toHaveAttribute(
    'aria-busy',
    'false'
  );
  await expect(found).toHaveCount(0);

  await app.goto(`chrome-extension://${launched.extensionId}/tagged.html#settings`);
  const card = app.getByTestId('meaning-search');
  await card.getByRole('checkbox', { name: 'Meaning search' }).click();
  await expect(card).toContainText('Ready. 2 of 2 saved pages indexed.', { timeout: 60_000 });

  await app.goto(`chrome-extension://${launched.extensionId}/tagged.html`);
  await app.getByRole('combobox').fill('database cleanup');
  await expect(app.getByRole('option', { name: /postgres-vacuum/ })).toBeVisible();
  await expect(app.getByRole('option', { name: /banana-bread/ })).toHaveCount(0);
});
