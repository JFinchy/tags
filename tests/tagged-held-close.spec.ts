import type { BrowserContext, Dialog, Page } from '@playwright/test';
import { expect, type Harness } from './support/extension-fixture';
import { type LocalSite, startLocalSite } from './support/local-site';
import { test } from './support/tagged-fixtures';

/** A page asking "Leave site?" must not freeze stashing, whatever the user answers. */

let site: LocalSite;
test.beforeAll(async () => {
  site = await startLocalSite();
});
test.afterAll(async () => {
  await site.close();
});

async function askingPage(page: Page, path: string) {
  await page.goto(`${site.origin}${path}`);
  await page.evaluate(() => {
    window.addEventListener('beforeunload', (e) => {
      e.preventDefault();
      e.returnValue = '';
    });
  });
  // Chrome only asks for a page the person has interacted with.
  await page.locator('body').click();
  await page.bringToFront();
}

const stash = async (harness: Harness) => {
  const r = await harness.runCommand('stash-tab');
  if (r.status !== 'stashed') throw new Error(`stash did ${JSON.stringify(r)}`);
  return r;
};

const journal = async (harness: Harness) => (await harness.dump()).journal;

for (const answer of ['dismiss', 'accept'] as const) {
  test(`stash answers while the page asks; then ${answer === 'accept' ? 'Leave' : 'Cancel'}`, async ({
    context,
    harness,
  }) => {
    const stuck = await context.newPage();
    const asked: Array<import('@playwright/test').Dialog> = [];
    stuck.on('dialog', (d) => asked.push(d));
    await askingPage(stuck, `/held-${answer}`);

    const first = await stash(harness);
    expect(first.result).toMatchObject({ stashed: 0, failed: 1, asking: 1 });
    expect(asked).toHaveLength(1);
    await asked[0]?.[answer]();

    // The lock is free: an ordinary tab stashes at once.
    const other = await context.newPage();
    await other.goto(`${site.origin}/plain-${answer}`);
    await other.bringToFront();
    expect((await stash(harness)).result.stashed).toBe(1);

    if (answer === 'accept') {
      await expect.poll(async () => (await journal(harness)).length).toBe(0);
      const saved = (await harness.dump()).bookmarks.filter((b) => b.url?.endsWith('/held-accept'));
      expect(saved).toHaveLength(1);
    } else {
      await harness.replay();
      expect(stuck.isClosed()).toBe(false);
      expect((await journal(harness)).map((r) => r.removing)).toEqual([true]);
      // The bookmark written before the close stays (and is indexed like any in that folder).
      const saved = (await harness.dump()).bookmarks.filter((x) =>
        x.url?.endsWith('/held-dismiss')
      );
      expect(saved).toHaveLength(1);
    }
  });
}

/**
 * A second `tabs.remove` while the dialog is open closes the tab in Chrome, unsaved work and all.
 * Whatever asks a second time, Tagged must not make that call: the words stay on the page.
 */
const WORDS = 'my unsaved words';

async function unsavedPage(context: BrowserContext, path: string) {
  const page = await context.newPage();
  const asked: Dialog[] = [];
  page.on('dialog', (d) => asked.push(d));
  await askingPage(page, path);
  await page.evaluate(() => document.body.append(document.createElement('textarea')));
  await page.locator('textarea').fill(WORDS);
  await page.bringToFront();
  return { page, asked };
}

/** A second or so for a forced close to arrive, then: open, asked once, and the words are there. */
async function expectKept(page: Page, asked: Dialog[], answered = false) {
  await new Promise((r) => setTimeout(r, 1_000));
  expect(page.isClosed()).toBe(false);
  expect(asked).toHaveLength(1);
  // The page runs no script while its dialog is up.
  if (!answered) await asked[0]?.dismiss();
  await expect(page.locator('textarea')).toHaveValue(WORDS);
}

/** `close-others`, run with `keep` as the tab in front. */
async function closeOthers(harness: Harness, keep: Page) {
  await keep.bringToFront();
  return harness.request('commands.run', { id: 'close-others' as never });
}

const plainPage = async (context: BrowserContext, path: string) => {
  const page = await context.newPage();
  await page.goto(`${site.origin}${path}`);
  return page;
};

test('the stash shortcut pressed twice while the page asks', async ({ context, harness }) => {
  const { page, asked } = await unsavedPage(context, '/twice');
  expect((await stash(harness)).result).toMatchObject({ asking: 1 });
  await page.bringToFront();
  const second = await stash(harness);
  expect(second.result).toMatchObject({ stashed: 0, failed: 1, asking: 1 });
  expect(second.summary).toContain('close it yourself');
  await expectKept(page, asked);
});

test('stash, then a bulk close, while the page asks', async ({ context, harness }) => {
  const keep = await plainPage(context, '/keep-a');
  const { page, asked } = await unsavedPage(context, '/then-bulk');
  await stash(harness);
  await closeOthers(harness, keep);
  await expectKept(page, asked);
});

test('a bulk close, again, then the shortcut, while the page asks', async ({
  context,
  harness,
}) => {
  const keep = await plainPage(context, '/keep-b');
  const { page, asked } = await unsavedPage(context, '/bulk-twice');
  expect((await closeOthers(harness, keep)).summary).toContain('asking before it closes');
  await closeOthers(harness, keep);
  await new Promise((r) => setTimeout(r, 1_000));
  expect(page.isClosed()).toBe(false);
  await page.bringToFront();
  expect((await stash(harness)).result).toMatchObject({ asking: 1 });
  await expectKept(page, asked);
});

test('Cancel, then stash again: no second close, the words stay', async ({ context, harness }) => {
  const { page, asked } = await unsavedPage(context, '/cancel-again');
  await stash(harness);
  await asked[0]?.dismiss();
  await page.bringToFront();
  expect((await stash(harness)).result).toMatchObject({ asking: 1 });
  await expectKept(page, asked, true);
});
