import {
  expect,
  type Harness,
  launchExtension,
  makeProfileDir,
  openHarness,
  waitForWorker,
} from './support/extension-fixture';
import { type LocalSite, startLocalSite } from './support/local-site';
import { TAGGED_EXTENSION, test } from './support/tagged-fixtures';

/**
 * §7.14: low power's list of the tabs it muted lives in `storage.session`, which an extension
 * reload and a browser restart both clear. That is safe only because Chrome itself lifts an
 * extension's mutes when the extension is unloaded and does not restore them. This pins it: if a
 * Chrome version stops doing so, the list has to move somewhere that survives.
 *
 * Low power is off throughout, so nothing mutes the tabs again behind the test's back (a loaded
 * test machine can be short of memory, which turns it on by itself).
 */

let site: LocalSite;
test.beforeAll(async () => {
  site = await startLocalSite();
});
test.afterAll(async () => {
  await site?.close();
});

const PATHS = ['/muted-a', '/muted-b'];

/** The page tabs, by path, with whether each is muted. */
const mutes = (harness: Harness) =>
  harness.page.evaluate(async () =>
    Object.fromEntries(
      (await chrome.tabs.query({}))
        .filter((t) => (t.url || t.pendingUrl || '').includes('/muted-'))
        .map((t) => [new URL(t.url || t.pendingUrl || '').pathname, t.mutedInfo?.muted === true])
    )
  );

/** Mutes them as Tagged does: `tabs.update` from one of the extension's own contexts. */
async function mute(harness: Harness) {
  await harness.page.evaluate(async () => {
    for (const t of await chrome.tabs.query({})) {
      if (t.url?.includes('/muted-')) await chrome.tabs.update(t.id as number, { muted: true });
    }
  });
  expect(await mutes(harness)).toEqual({ '/muted-a': true, '/muted-b': true });
}

const AUDIBLE = { '/muted-a': false, '/muted-b': false };

test('Chrome gives the sound back when Tagged reloads, and after a browser restart', async () => {
  const profile = makeProfileDir();
  const launch = (relaunch: boolean) =>
    launchExtension(TAGGED_EXTENSION, profile.dir, {
      relaunch,
      args: ['--restore-last-session'],
    });
  try {
    const run1 = await launch(false);
    try {
      // An unpacked extension that reloads itself is refused unless developer mode is on.
      const chromePage = await run1.context.newPage();
      await chromePage.goto('chrome://extensions');
      await chromePage.evaluate(() =>
        (
          chrome as unknown as {
            developerPrivate: { updateProfileConfiguration(c: object): Promise<void> };
          }
        ).developerPrivate.updateProfileConfiguration({ inDeveloperMode: true })
      );
      await chromePage.close();

      let harness = await openHarness(run1.context, run1.extensionId);
      await harness.request('performance.set', {
        patch: { lowPower: { mode: 'off', cpuThreshold: 'off', battery: 'off' } },
      });
      for (const path of PATHS) {
        const page = await run1.context.newPage();
        await page.goto(`${site.origin}${path}`);
      }
      await harness.page.bringToFront();
      await mute(harness);

      const before = (await harness.status()).bootId;
      await harness.page.evaluate(() => {
        setTimeout(() => chrome.runtime.reload(), 50);
      });
      // The reload closes the extension's own pages.
      await expect.poll(() => harness.page.isClosed()).toBe(true);
      await expect(async () => {
        harness = await openHarness(run1.context, run1.extensionId);
      }).toPass();
      await waitForWorker(harness);
      expect((await harness.status()).bootId).not.toBe(before);
      expect(await mutes(harness)).toEqual(AUDIBLE);

      // Again, for the restart below.
      await mute(harness);
    } finally {
      await run1.close();
    }

    const run2 = await launch(true);
    try {
      const harness = await openHarness(run2.context, run2.extensionId);
      await waitForWorker(harness);
      // Both tabs came back with the session, and neither is muted.
      await expect.poll(() => mutes(harness)).toEqual(AUDIBLE);
    } finally {
      await run2.close();
    }
  } finally {
    profile.remove();
  }
});
