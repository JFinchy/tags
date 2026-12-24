import { expect, type Page, test } from '@playwright/test';
import {
  type Harness,
  type LaunchedExtension,
  launchExtension,
  openHarness,
} from './support/extension-fixture';
import { startIconSite } from './support/icon-site';
import { type LocalSite, startLocalSite } from './support/local-site';
import { TAGGED_EXTENSION } from './support/tagged-fixtures';

/** A real discard, and Chrome's real icon cache: neither exists in the unit fakes. */
let launched: LaunchedExtension;
let harness: Harness;
let site: LocalSite;

test.beforeEach(async () => {
  site = await startLocalSite();
  launched = await launchExtension(TAGGED_EXTENSION, '', { noViewportEmulation: true });
  harness = await openHarness(launched.context, launched.extensionId);
});
test.afterEach(async () => {
  await launched?.close();
  await site?.close();
});

const openPage = async (url: string): Promise<Page> => {
  const page = await launched.context.newPage();
  await page.goto(url);
  return page;
};

test('the box suspends a site’s tabs but leaves the Keep loaded one', async () => {
  await harness.request('sites.save', {
    rule: { pattern: 'localhost/two', memory: 'keep-loaded' },
  });
  await openPage(`${site.altOrigin}/one`);
  await openPage(`${site.altOrigin}/two`);
  const app = await openPage(`chrome-extension://${launched.extensionId}/tagged.html`);

  await app.getByRole('combobox').fill('suspend tabs from localhost');
  await app.getByRole('button', { name: /Do this/ }).click();
  const panel = app.getByRole('region', { name: 'Do this' });
  await expect(panel).toContainText(
    'Suspend 1 tab from localhost in this window. Keeps 1 loaded by a Sites rule'
  );
  await expect(panel.getByRole('list', { name: 'Kept' })).toContainText('Page /two');
  await panel.getByRole('button', { name: 'Do it' }).click();
  await expect(panel).toContainText('skipped 1 (1 kept loaded by a Sites rule)');

  const discarded = () =>
    app.evaluate(async () =>
      (await chrome.tabs.query({}))
        .filter((t) => t.discarded)
        .map((t) => new URL(t.url as string).pathname)
    );
  await expect.poll(discarded).toEqual(['/one']);
});

test('Reading shows Chrome’s icons: own, borrowed from the site’s root, or the letter', async () => {
  const icons = await startIconSite();
  // Its own host and port, so its root and its articles are one site.
  const other = await startIconSite('red');
  try {
    const visit = async (url: string) => {
      await openPage(url);
      await expect
        .poll(() =>
          harness.page.evaluate(
            async (u) => !!(await chrome.tabs.query({})).find((t) => t.url === u)?.favIconUrl,
            url
          )
        )
        .toBe(true);
    };
    await visit(`${icons.origin}/white/page`);
    await visit(`${icons.origin}/square/page`);
    await visit(`${other.origin}/`);

    const view = await openPage(`chrome-extension://${launched.extensionId}/tagged.html#reading`);
    const served = icons.requests() + other.requests();
    await view.getByRole('button', { name: 'Add links' }).click();
    await view
      .getByLabel('Links to add')
      .fill(
        [
          `[White](${icons.origin}/white/page)`,
          `[Coloured](${icons.origin}/square/page)`,
          `[Unread](${other.origin}/never/opened)`,
          '[Unknown](https://never-visited.example/plain)',
        ].join('\n')
      );
    await view.getByRole('button', { name: 'Preview' }).click();
    await view.getByRole('button', { name: 'Add 4' }).click();

    const item = (name: string) => view.getByTestId('reading-item').filter({ hasText: name });
    for (const layout of ['Tiles', 'List']) {
      await view.getByRole('button', { name: layout }).click();
      for (const [name, plate] of [
        ['White', /bg-neutral-800/],
        ['Coloured', /bg-white/],
        ['Unread', /bg-white/],
      ] as const) {
        const icon = item(name).locator('img');
        await expect(icon).toHaveClass(plate);
        // Drawn 1:1.
        expect(
          await icon.evaluate((i: HTMLImageElement) => [i.clientWidth, i.naturalWidth])
        ).toEqual([32, 32]);
      }
      await expect(item('Unknown').locator('img')).toHaveCount(0);
      await expect(item('Unknown').locator('[aria-hidden="true"]').first()).toHaveText('N');
    }
    expect(icons.requests() + other.requests()).toBe(served);
  } finally {
    icons.close();
    other.close();
  }
});
