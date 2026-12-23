import path from 'node:path';
import { expect, test } from '@playwright/test';
import { chromeApiContractCases } from '../apps/tagged/src/platform/chrome-api.contract';
import {
  type Harness,
  type LaunchedExtension,
  launchExtension,
  openHarness,
} from './support/extension-fixture';
import { type LocalSite, startLocalSite } from './support/local-site';
import { TAGGED_EXTENSION } from './support/tagged-fixtures';

/**
 * The ChromeApi contract suite against REAL Chrome (reset proposal §7.8 rule 5): every case that
 * the in-memory fake passes in Vitest runs here through the real adapter, inside the extension
 * (the harness page). One browser serves all cases; each case cleans up after itself.
 *
 * Pages the cases open come from a local server (127.0.0.1 and localhost are the two "sites"),
 * so nothing needs external network.
 */
/**
 * Cases that need a permission the extension's manifest may not hold yet. They run (and must
 * pass) automatically once the permission is added; until then they skip, with the reason.
 */
const NEEDS_PERMISSION: Array<{ prefix: string; permission: string }> = [
  { prefix: 'alarms:', permission: 'alarms' },
];

let site: LocalSite;
let launched: LaunchedExtension;
let harness: Harness;

let permissions: string[];
let hasSplit: boolean;

test.beforeAll(async () => {
  site = await startLocalSite();
  // No viewport emulation: Chrome 143 crashes when `tabs.discard` swaps an emulated page.
  launched = await launchExtension(TAGGED_EXTENSION, '', { noViewportEmulation: true });
  try {
    harness = await openHarness(launched.context, launched.extensionId);
    permissions = await harness.manifestPermissions();
    hasSplit = await harness.page.evaluate(
      () => typeof (chrome.tabs as { createSplit?: unknown }).createSplit === 'function'
    );
  } catch (error) {
    await launched.close();
    throw error;
  }
});

test.afterAll(async () => {
  await launched?.close();
  await site?.close();
});

for (const contractCase of chromeApiContractCases) {
  test(contractCase.name, async () => {
    test.skip(
      contractCase.name.startsWith('split view:') && !hasSplit,
      'this Chrome has no tabs.createSplit/unsplit (Chrome 155+): check by hand on a newer Chrome'
    );
    for (const { prefix, permission } of NEEDS_PERMISSION) {
      test.skip(
        contractCase.name.startsWith(prefix) && !permissions.includes(permission),
        `the manifest has no "${permission}" permission yet`
      );
    }
    const outcome = await harness.runContractCase(contractCase.name, {
      a: site.origin,
      b: site.altOrigin,
    });
    expect(outcome, outcome.ok ? undefined : outcome.error).toEqual({ ok: true });
  });
}

test('the harness runs exactly the cases the fake runs', async () => {
  expect(await harness.contractCaseNames()).toEqual(chromeApiContractCases.map((c) => c.name));
  expect(path.basename(TAGGED_EXTENSION.extensionPath)).toBe('chrome-mv3-e2e');
});
