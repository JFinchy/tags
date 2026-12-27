import { expect, test } from '@playwright/test';
import { closeParityServer, createExtensionDriver } from './parity/extension-driver';

/**
 * Seeded random click & key monkey test (`tags-ibwb`) across Tabs, Tags, and Workspaces.
 * Defaults to a fast 5s smoke run in normal CI; set `MONKEY_MS=600000` for the full 10-minute run.
 */
const DURATION_MS = Number(process.env.MONKEY_MS ?? 5_000);
const SEED = Number(process.env.MONKEY_SEED ?? 42);

function makeRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

const KEYS = [
  'ArrowDown',
  'ArrowUp',
  'Tab',
  'Escape',
  'Enter',
  'Space',
  'Alt+BracketRight',
  'Alt+BracketLeft',
  'ControlOrMeta+KeyZ',
];

const QUERIES = ['work', 'auth', '-pdf', '>', '@', '#work', ''];

test('random clicks and keys across Tabs, Tags, and Workspaces stay error-free', async ({
  browser,
}) => {
  test.setTimeout(Math.max(60_000, DURATION_MS + 60_000));
  const rng = makeRng(SEED);
  const driver = createExtensionDriver();
  const ctx = await browser.newContext({ viewport: { width: 760, height: 720 } });
  const page = await ctx.newPage();
  const errors: string[] = [];

  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });

  try {
    await driver.open(page, { size: 'dialog', theme: 'dark', release: 1 });

    const deadline = Date.now() + DURATION_MS;
    let steps = 0;

    while (Date.now() < deadline) {
      steps += 1;
      const roll = rng();

      if (roll < 0.2) {
        // Switch among Tabs / Tags / Workspaces
        const views = ['Tabs', 'Tags', 'Workspaces'];
        const pick = views[Math.floor(rng() * views.length)] ?? 'Tabs';
        await page
          .getByRole('button', { name: pick, exact: true })
          .click({ timeout: 2000 })
          .catch(() => undefined);
      } else if (roll < 0.5) {
        // Click a visible non-destructive button inside `.tagged-next`
        const btns = page.locator('.tagged-next button:visible:not([disabled])');
        const count = await btns.count();
        if (count > 0) {
          const idx = Math.floor(rng() * count);
          const btn = btns.nth(idx);
          const label = ((await btn.textContent().catch(() => '')) ?? '').toLowerCase();
          if (!label.includes('use the old') && !label.includes('close')) {
            await btn.click({ timeout: 1500 }).catch(() => undefined);
          }
        }
      } else if (roll < 0.72) {
        // Type a query into the first visible text input
        const inputs = page.locator('.tagged-next input[type="text"]:visible:not([disabled])');
        const count = await inputs.count();
        if (count > 0) {
          const idx = Math.floor(rng() * count);
          const q = QUERIES[Math.floor(rng() * QUERIES.length)] ?? '';
          await inputs
            .nth(idx)
            .fill(q, { timeout: 1500 })
            .catch(() => undefined);
        }
      } else {
        // Send a random key combo
        const key = KEYS[Math.floor(rng() * KEYS.length)] ?? 'Tab';
        await page.keyboard.press(key).catch(() => undefined);
      }

      // Periodically ensure the app root is still mounted & visible
      if (steps % 25 === 0) {
        const mounted = await page.locator('.tagged-next').count();
        expect(mounted, `app unmounted after ${steps} steps`).toBeGreaterThan(0);
      }
    }

    console.log(`MONKEY_DONE duration=${DURATION_MS}ms steps=${steps} errors=${errors.length}`);
    expect(errors, errors.join('\n')).toEqual([]);
  } finally {
    await ctx.close();
    closeParityServer();
  }
});
