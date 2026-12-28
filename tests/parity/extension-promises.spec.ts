import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { report } from './compare';
import { createExtensionDriver, PARITY_HTML } from './extension-driver';
import { CHROME_DRAWS, INSTEAD, STARTS, sizesOf, WAITING } from './extension-starts';
import { runScenario } from './runner';
import type { Scenario } from './scenario';

/**
 * Every scenario written for the prototype, on the real new interface: its steps can be done, its
 * words, focus and messages are there, and the page has no error. Boxes and pictures are not
 * compared yet: that needs the same sample data on both sides (UI-6, “Every screen matches”).
 */
const folder = path.join(__dirname, 'scenarios');
const scenarios = readdirSync(folder)
  .filter((f) => f.endsWith('.ts'))
  .map((f) => (require(path.join(folder, f)) as { scenario: Scenario }).scenario);

test.skip(!existsSync(PARITY_HTML), 'requires build:e2e parity.html');

test('the screens still to be built are real scenarios', () => {
  const names = scenarios.map((s) => s.name);
  for (const name of Object.keys({ ...WAITING, ...INSTEAD, ...CHROME_DRAWS })) {
    expect(names).toContain(name);
  }
  for (const file of Object.values(CHROME_DRAWS)) {
    expect(existsSync(path.join(__dirname, '../..', file)), file).toBe(true);
  }
});

const driver = createExtensionDriver();
const started: typeof driver = {
  ...driver,
  async open(page, env) {
    await driver.open(page, env);
    if (env.given) await STARTS[env.given]?.(page);
  },
};

for (const scenario of scenarios.filter((s) => !(s.name in CHROME_DRAWS))) {
  for (const size of sizesOf(scenario)) {
    const theme = scenario.themes[0] ?? 'dark';
    const here: Scenario = {
      ...scenario,
      expect: INSTEAD[scenario.name]?.expect ?? scenario.expect,
      // The full page has no button to itself.
      steps: (INSTEAD[scenario.name]?.steps ?? scenario.steps).filter(
        (s) => size !== 'page' || !('click' in s) || !s.click.includes('Open the full page')
      ),
    };
    test(`promises, ${scenario.name}, ${size}`, async ({ browser }, testInfo) => {
      const run = () =>
        runScenario(browser, testInfo, {
          reference: started,
          scenario: here,
          env: { size, theme, release: scenario.release ?? 1, given: scenario.given },
        });
      const ticket = WAITING[scenario.name];
      if (ticket) {
        const passes = await run().then(
          (found) => found.length === 0,
          () => false
        );
        expect(passes, `it works now: take it out of WAITING (${ticket})`).toBe(false);
        return;
      }
      const found = await run();
      expect(found, report(found)).toEqual([]);
    });
  }
}
