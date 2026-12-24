import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { checkAllowed, report } from './compare';
import { extensionDriver } from './driver';
import { LIST, prototypeDriver } from './prototype-driver';
import { runScenario } from './runner';
import type { Scenario } from './scenario';

// Every file in scenarios/ runs: one cannot be written and then forgotten.
const folder = path.join(__dirname, 'scenarios');
const beans = path.join(__dirname, '../../.beans');
const files = readdirSync(folder).filter((f) => f.endsWith('.ts'));
const scenarios = files.map((f) => require(path.join(folder, f)).scenario as Scenario);

test('each scenario is named after its file and belongs to a screen in the list', () => {
  const screens: string[] = JSON.parse(readFileSync(LIST, 'utf8')).screens.map(
    (s: { screen: string }) => s.screen
  );
  expect(scenarios.length).toBeGreaterThan(0);
  for (const [i, scenario] of scenarios.entries()) {
    expect(`${scenario.name}.ts`).toBe(files[i]);
    expect(screens).toContain(scenario.screen);
    expect(scenario.sizes.length * scenario.themes.length, scenario.name).toBeGreaterThan(0);
    // Two sides can agree on a step that did nothing, so each says what it expects.
    expect(Object.keys(scenario.expect ?? {}), scenario.name).not.toEqual([]);
  }
});

test('a screen’s shared test is a scenario written for that screen', () => {
  const list: { screen: string; scenario?: string }[] = JSON.parse(
    readFileSync(LIST, 'utf8')
  ).screens;
  for (const entry of list.filter((s) => s.scenario)) {
    const found = scenarios.find((s) => entry.scenario === `tests/parity/scenarios/${s.name}.ts`);
    expect(found?.screen, entry.scenario).toBe(entry.screen);
  }
});

test('the list of allowed differences is well formed and names real scenarios', () => {
  const allowed = JSON.parse(readFileSync(LIST, 'utf8')).allowedDifferences;
  expect(() => checkAllowed(allowed)).not.toThrow();
  for (const d of allowed) {
    const of = scenarios.find((s) => s.name === d.scenario);
    expect(of, d.scenario).toBeDefined();
    // One for a size or theme that never runs would never be found stale.
    if (d.size) expect(of?.sizes, d.scenario).toContain(d.size);
    if (d.theme) expect(of?.themes, d.scenario).toContain(d.theme);
    expect(
      readdirSync(beans).some((f) => f.startsWith(`${d.ticket}--`)),
      d.ticket
    ).toBe(true);
  }
});

// Until the new interface is in the loop, the prototype is compared with a second
// load of itself: that proves each scenario measures the same thing twice.
for (const scenario of scenarios) {
  for (const size of scenario.sizes) {
    for (const theme of scenario.themes) {
      test(`${scenario.name}, ${size} ${theme}`, async ({ browser }, testInfo) => {
        const found = await runScenario(browser, testInfo, {
          reference: prototypeDriver(),
          candidate: extensionDriver ?? prototypeDriver(),
          scenario,
          env: { size, theme, release: scenario.release ?? 1, given: scenario.given },
        });
        expect(found, report(found)).toEqual([]);
      });
    }
  }
}
