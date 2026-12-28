import { existsSync } from 'node:fs';
import path from 'node:path';
import { type Browser, expect, type Page, type TestInfo, test } from '@playwright/test';
import { type Difference, report } from './compare';
import type { Driver, Env } from './driver';
import { createExtensionDriver, PARITY_HTML } from './extension-driver';
import { STARTS } from './extension-starts';
import { compareLooks } from './looks';
import { isDarkerEdge, LOOKS_ALLOWED } from './looks-allowed';
import { prototypeDriver } from './prototype-driver';
import { runScenario } from './runner';
import type { Scenario, Step, Theme } from './scenario';

/**
 * The finished screens look like the prototype: every word, box, icon and control both sides show,
 * in the place the screen opens. What the sample data makes different is left out (looks.ts); what
 * is different on purpose is written down (looks-allowed.ts).
 */
interface Look {
  /** Steps that only the prototype needs to get to the same place. */
  after?: Step[];
  /**
   * The full page's own screens are a dialog over the page in the prototype and a column in it
   * here. Both are 680 wide inside, so the page is opened at the dialog's size.
   */
  column?: true;
  /** The prototype shows it in the page itself, as high as the window. */
  big?: true;
  /** Compare only this part: the rest of the screen is the Tabs view's. */
  only?: string;
  /** How many words must be on both sides, so that the comparison cannot become empty. */
  shared: number;
}
/**
 * Finished screens that are not held against the prototype, and why.
 * - `try-data` (Back up, import and reset in the full page): the prototype has rows that lead on,
 *   here each part is done on the screen itself. The user has not said which it should be.
 * - `project-by-kind`: the Workspaces view around the kinds differs from the prototype since before.
 * - `about`, `push-steps`: only the drawn GitHub logo differs, which the test page has no icon for.
 * - `why-open`, `your-week`: only the websites’ own icons differ, as in `try-ask`. The user has not
 *   said yes for these screens.
 * - `today`: all of it matches but the edge of the box that is not ticked, which is darker here.
 *   Darker edges were approved, but not this pair of colors: the user has not said.
 * - `site-pages`, `worth-keeping`, `suggest-tab-groups`: still waiting, see extension-starts.ts.
 */
const toPage: Step[] = [{ click: 'button:"Open the full page"' }];
const SCREENS: Record<string, Look> = {
  history: { shared: 21 },
  'settings-list': { shared: 82 },
  'settings-colors': { shared: 49 },
  'settings-idle': { shared: 66 },
  'settings-habits': { shared: 74 },
  'settings-power': { shared: 95 },
  'settings-data': { shared: 17 },
  'settings-search': { column: true, shared: 48 },
  'settings-ai': { column: true, shared: 56 },
  'settings-learned': { column: true, shared: 32 },
  'settings-github': { column: true, after: toPage, shared: 85 },
  'settings-health': { column: true, shared: 16 },
  setup: { column: true, shared: 51 },
  'present-choose': { shared: 5 },
  presenting: { shared: 5 },
  'news-push': { shared: 12 },
  'search-when': { only: 'list-head', shared: 5 },
  'paste-pile': { shared: 30 },
  'snooze-until': { shared: 30 },
  'end-of-day': { shared: 52 },
  'news-morning': { shared: 17 },
  'pickup-back': { shared: 5 },
  'pickup-note': { shared: 5 },
  'site-rules': { shared: 78 },
  'site-paths': { column: true, big: true, shared: 29 },
  'site-stored': { after: toPage, shared: 20 },
  'site-users': { after: toPage, shared: 36 },
  'try-ask': { shared: 18 },
  'save-quote': { shared: 10 },
  'saved-before': { shared: 10 },
  'news-week': { shared: 5 },
  'news-crash': { shared: 13 },
  'news-merged': { shared: 14 },
  'news-habit': { shared: 2 },
  'news-renamed': { shared: 15 },
  'news-group-tags': { shared: 15 },
};
const THEMES: Theme[] = ['dark', 'light'];

/** One line above the list. */
const isNews = (name: string) =>
  /^(news|pickup)-/.test(name) || ['save-quote', 'saved-before'].includes(name);
const load = (name: string): Scenario =>
  require(path.join(__dirname, 'scenarios', `${name}.ts`)).scenario;

const built = createExtensionDriver();
const extension = (look: Look, plant?: (page: Page) => Promise<unknown>): Driver => ({
  ...built,
  async open(page, env) {
    // Room around the dialog, so that it is as wide as the prototype's.
    if (look.column) await page.setViewportSize({ width: 720, height: look.big ? 900 : 680 });
    else if (env.size === 'dialog') await page.setViewportSize({ width: 744, height: 900 });
    await built.open(page, look.column ? { ...env, size: 'page' } : env);
    if (env.given) await STARTS[env.given]?.(page);
    // Nothing is under the pointer in the prototype either.
    await page.mouse.move(1, 1);
    await plant?.(page);
  },
});

async function lookAt(
  browser: Browser,
  testInfo: TestInfo,
  name: string,
  theme: Theme,
  plant?: (page: Page) => Promise<unknown>
) {
  const look = SCREENS[name] as Look;
  const { expect: _, ...scenario } = load(name);
  const env: Env = {
    size: scenario.sizes[0] ?? 'dialog',
    theme,
    release: scenario.release ?? 1,
    given: scenario.given,
  };
  // The page the prototype's own steps lead to is where the extension's version starts.
  const steps = scenario.steps.filter(
    (s) => !('click' in s && s.click === 'button:"Open the full page"')
  );
  let shared: string[] = [];
  const found = await runScenario(browser, testInfo, {
    reference: {
      ...prototypeDriver(),
      after: look.after,
      root: look.column && !look.big ? 'dialog' : undefined,
    },
    candidate: extension(look, plant),
    // The rest of the first screen is the Tabs view's.
    scenario: {
      ...scenario,
      steps,
      ...(isNews(name) && { root: 'offer', parts: ['offer'], steps: [] }),
      ...(look.only && { root: look.only, parts: [look.only] }),
    },
    env,
    allowed: [],
    comparing(a, b) {
      const looks = compareLooks(a, b);
      shared = looks.shared;
      return looks.found;
    },
  });
  return { found, shared };
}

/** Takes the allowed ones out, and adds each that did not happen. */
function settle(name: string, found: Difference[]): Difference[] {
  const mine = LOOKS_ALLOWED.filter((g) => g.screens.includes(name)).flatMap((g) => g.differences);
  const same = (d: Difference) =>
    mine.find((m) =>
      (['kind', 'part', 'property', 'expected', 'actual'] as const).every((k) => m[k] === d[k])
    );
  const used = new Set(found.map(same));
  return [
    ...found.filter((d) => !same(d) && !isDarkerEdge(d)),
    ...mine
      .filter((m) => !used.has(m))
      .map((m) => ({
        kind: 'stale' as const,
        part: m.part,
        property: m.property,
        expected: `the allowed “${m.expected}” / “${m.actual}”`,
        actual: 'no such difference: take the entry out',
      })),
  ];
}

test.skip(!existsSync(PARITY_HTML), 'requires build:e2e parity.html');

for (const [name, look] of Object.entries(SCREENS)) {
  for (const theme of THEMES) {
    test(`looks, ${name}, ${theme}`, async ({ browser }, testInfo) => {
      const { found, shared } = await lookAt(browser, testInfo, name, theme);
      const left = settle(name, found);
      testInfo.annotations.push({ type: 'words compared', description: `${shared.length}` });
      expect(left, report(left)).toEqual([]);
      expect(shared.length).toBeGreaterThanOrEqual(look.shared);
    });
  }
}

// Proof that it fails when it should: one small mistake at a time, in a screen that is right.
const PLANTS: [string, string, Partial<Difference>][] = [
  [
    'a switch that is 2 px too far down',
    '.tagged-next .tick input { margin-top: 3px !important }',
    { kind: 'box', property: 'from its line' },
  ],
  [
    'a slightly different gray',
    '.tagged-next .tick small { color: color-mix(in oklab, var(--soft) 85%, var(--ink)) !important }',
    { kind: 'style', property: 'color' },
  ],
  [
    'a missing switch',
    '.tagged-next .tick input { visibility: hidden !important }',
    { kind: 'count', expected: '1', actual: '0' },
  ],
  [
    'lines 2 px too far apart',
    '.tagged-next .say { row-gap: 6px !important }',
    { kind: 'box', property: expect.stringContaining('below') as unknown as string },
  ],
  [
    'letters half a pixel too large',
    '.tagged-next .tick b { font-size: 14px !important }',
    { kind: 'style', property: 'fontSize' },
  ],
];
for (const [name, css, expected] of PLANTS) {
  test(`looks, planted: ${name} is found`, async ({ browser }, testInfo) => {
    const { found } = await lookAt(browser, testInfo, 'settings-habits', 'dark', (page) =>
      page.addStyleTag({ content: css })
    );
    expect(settle('settings-habits', found)).toContainEqual(expect.objectContaining(expected));
  });
}
