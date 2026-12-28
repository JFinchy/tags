/** The prototype's `?bare` and `?release=1`, and its `data-part` names. */
import { pathToFileURL } from 'node:url';
import { expect, type Page, test } from '@playwright/test';
import { NOW } from './driver';
import { PARTS } from './parts';
import { PROTOTYPE } from './prototype-driver';

test.use({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
test.use({ contextOptions: { reducedMotion: 'reduce' }, actionTimeout: 5000 });

let errors: string[] = [];
test.beforeEach(({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
});
test.afterEach(() => expect(errors).toEqual([]));

async function open(page: Page, query = '') {
  const url = pathToFileURL(PROTOTYPE);
  url.search = query;
  await page.clock.setFixedTime(NOW);
  await page.goto(url.href);
}
const box = (page: Page, selector: string) => page.locator(selector).boundingBox();
const run = (page: Page, id: string) =>
  page.evaluate((id) => document.querySelector<HTMLElement>(`[data-show="${id}"]`)?.click(), id);
const map = (page: Page, name: string) =>
  page.evaluate((name) => {
    const all = [...document.querySelectorAll<HTMLElement>('#map [data-do^="go:"]')];
    all.find((b) => b.textContent === name)?.click();
  }, name);
const commands = async (page: Page) => {
  await page.keyboard.press('Alt+KeyT');
  if (!(await page.locator('#q').isVisible())) await page.keyboard.press('Alt+KeyT');
  await page.locator('#q').fill('>');
  return page.locator('#list .row b').allTextContents();
};

test('without flags the side panel and the pretend browser are there', async ({ page }) => {
  await open(page);
  for (const s of ['.rail', '#strip', '.bar', '.fake >> nth=0'])
    await expect(page.locator(s)).toBeVisible();
  expect((await box(page, '#pal'))?.x).toBeGreaterThan(100);
});

test('?bare leaves only Tagged, at the size the extension shows it', async ({ page }) => {
  await open(page, '?bare');
  for (const s of ['.rail', '#strip', '.bar', '.fake >> nth=0', '#dim'])
    await expect(page.locator(s)).toBeHidden();
  expect(await box(page, '#pal')).toEqual({ x: 0, y: 0, width: 720, height: 680 });
  await page.keyboard.press('Alt+KeyE');
  expect(await box(page, '#full')).toEqual({ x: 0, y: 0, width: 1440, height: 900 });
});

test('?bare in a narrow or short window', async ({ page }) => {
  await page.setViewportSize({ width: 480, height: 600 });
  await open(page, '?bare');
  expect(await box(page, '#pal')).toEqual({ x: 0, y: 0, width: 480, height: 600 });
  await page.keyboard.press('Alt+KeyE');
  expect(await box(page, '#full')).toEqual({ x: 0, y: 0, width: 480, height: 600 });
});

test('?bare keeps other views of the dialog and the toolbar popup at the top left', async ({
  page,
}) => {
  await open(page, '?bare');
  await page.locator('[data-do="view:tags"]').click();
  expect(await box(page, '#full')).toEqual({ x: 0, y: 0, width: 720, height: 680 });
  await map(page, 'Toolbar button, for pages that allow no dialog');
  expect(await box(page, '#pal')).toEqual({ x: 0, y: 0, width: 560, height: 680 });
});

/** Words that only a later release may show. */
const LATER_WORDS =
  /how this works|presenting|everything about|why is (this|it)|how you got here|end of day|what i did today|paste a pile|save this quote|\bquotes?\b|stored data|steps|sort by kind|leave yourself a note|welcome back|your week|own ai key|until something happens|you saved this page|⌥[JYKD]\b/i;

/** Every release 1 screen, one after another, as the text a person can read. */
async function walk(page: Page, query: string) {
  const seen: Record<string, string> = {};
  const read = async (name: string) => {
    seen[name] = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('#pal, #full, :popover-open')]
        .filter((e) => e.checkVisibility())
        .map((e) => e.innerText)
        .join('\n')
    );
  };
  /** A fresh start, so one screen cannot leave something over the next. */
  const home = () => open(page, query);
  await read('dialog');
  seen.commands = (await commands(page)).join('\n');
  for (const prefix of ['@', '!']) {
    await page.locator('#q').fill(prefix);
    await read(prefix);
  }
  await home();
  await page.locator('#m-r1').evaluate((m: HTMLElement) => m.showPopover());
  await read('row menu');
  await home();
  await page.keyboard.press('Space');
  await read('peek');
  await home();
  await page.keyboard.press('Alt+Enter');
  await page.keyboard.press('ControlOrMeta+KeyK');
  await read('bulk menu');
  for (const id of ['settings', 'snooze', 'sessions', 'ai', 'idle', 'power', 'data']) {
    await run(page, id);
    await read(id);
  }
  for (const name of [
    'Search',
    'Duplicates, groups and snooze',
    'What Tagged has learned',
    'GitHub',
    'Check saved pages',
    'First-time setup',
  ]) {
    await map(page, name);
    await read(name);
  }
  await run(page, 'spaces');
  await read('workspaces');
  await page.locator('#m-w1').evaluate((m: HTMLElement) => m.showPopover());
  await read('workspace menu');
  await home();
  await page.locator('#keys [data-do="open:keys"]').click();
  await read('shortcuts');
  for (const tab of ['Rules', 'Pages', 'Paths and link options', 'Test users']) {
    await map(page, tab);
    await read(`site ${tab}`);
  }
  await run(page, 'tagman');
  await read('tags');
  await run(page, 'tabs');
  await read('full tabs');
  return seen;
}

test('?release=1 shows nothing that comes later, on any screen', async ({ page }) => {
  test.slow();
  await open(page, '?release=1');
  const seen = await walk(page, '?release=1');
  expect(Object.keys(seen)).toHaveLength(29);
  // The walk really arrives where it says.
  for (const [screen, marker] of [
    ['row menu', 'Copy link'],
    ['bulk menu', 'Copy as Markdown'],
    ['settings', 'Keeping tabs tidy'],
    ['ai', 'Continue without AI'],
    ['data', 'Reset Tagged'],
    ['shortcuts', 'Find and open'],
    ['workspace menu', 'Edit workspace'],
    ['site Test users', 'New test user'],
  ] as const)
    expect(seen[screen], screen).toContain(marker);
  for (const [screen, text] of Object.entries(seen)) {
    expect(text.length, screen).toBeGreaterThan(10);
    expect(text.match(LATER_WORDS)?.[0] ?? '', screen).toBe('');
  }
});

test('the same walk without the flag does find them', async ({ page }) => {
  test.slow();
  await open(page);
  const all = Object.values(await walk(page, '')).join('\n');
  for (const word of [
    'How this works',
    'Start presenting',
    'Presenting',
    'Everything about this',
    'Why is this open?',
    'How you got here',
    'End of day',
    'What I did today',
    'Paste a pile of links',
    'Show quotes',
    'Stored data',
    'Add steps, for a push',
    'Sort by kind',
    'Your week',
    'Your own AI key',
    'Or until something happens',
    '⌥J',
    '⌥K',
  ])
    expect(all, word).toContain(word);
});

test('?release=1: the keys for later features do nothing', async ({ page }) => {
  await open(page, '?release=1');
  const before = await page.locator('#pal').innerText();
  for (const key of ['Alt+KeyJ', 'Alt+KeyY', 'Alt+KeyK', 'Alt+KeyD']) {
    await page.keyboard.press(key);
    expect(await page.locator('#pal').innerText(), key).toBe(before);
    await expect(page.locator('#sub')).toBeHidden();
  }
});

test('?release=1: date words and pasted links are just text', async ({ page }) => {
  await open(page, '?release=1');
  await page.locator('#q').fill('yesterday');
  await expect(page.locator('#list .whenline')).toHaveCount(0);
  await expect(page.locator('#list')).not.toContainText('not saved');
  await page.locator('#q').fill('');
  const prevented = await page.locator('#q').evaluate((q) => {
    const data = new DataTransfer();
    data.setData('text', 'https://a.example/1 https://b.example/2');
    const e = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
    q.dispatchEvent(e);
    return e.defaultPrevented;
  });
  expect(prevented).toBe(false);
  await expect(page.locator('#f-pile')).toHaveCount(0);
});

test('?release=1: switching workspaces asks for no note and shows none', async ({ page }) => {
  await open(page, '?release=1');
  for (const key of ['Alt+Shift+Digit1', 'Alt+Shift+Digit2', 'Alt+Shift+Digit1']) {
    await page.keyboard.press(key);
    await expect(page.locator('#pal .offer')).toHaveCount(0);
  }
  await run(page, 'spaces');
  await expect(page.locator('#fullbody .offer')).toHaveCount(0);
});

test('?release=1: no offer, card or tip from a later release appears', async ({ page }) => {
  await open(page, '?release=1');
  for (const id of ['quote', 'been', 'week', 'eod', 'present', 'push']) {
    await run(page, id);
    await expect(page.locator('#pal .offer'), id).toHaveCount(0);
    await expect(page.locator('#pal'), id).not.toContainText(LATER_WORDS);
    await expect(page.locator('.live'), id).toHaveCount(0);
  }
  await run(page, 'tips');
  await page.locator('#bulk [data-do="bulk:save"]').click();
  await expect(page.locator('#said')).toContainText('Saved and closed');
  await expect(page.locator('#said')).not.toContainText('Next time');
});

test('?release=1: hidden screens asked for by a demo do not open or break', async ({ page }) => {
  await open(page, '?release=1');
  for (const id of ['about', 'trail', 'today', 'pile', 'project', 'store', 'secret']) {
    await run(page, id);
    await expect(page.locator('#pal, #full').first()).not.toContainText(LATER_WORDS);
  }
  for (const name of ['Pages with quotes', 'The next morning', 'While you present', 'Stored data'])
    await map(page, name);
});

test('every listed part name is used, and names survive a redraw', async ({ page }) => {
  await open(page, '?bare&release=1');
  const found = new Set<string>();
  const collect = async () => {
    for (const name of await page
      .locator('[data-part]')
      .evaluateAll((l) => l.map((e) => (e as HTMLElement).dataset.part ?? '')))
      found.add(name);
  };
  await collect();
  await page.keyboard.press('Space');
  await page.keyboard.press('Alt+Enter');
  await page.keyboard.press('Alt+Digit1');
  await collect();
  // Each row still has its parts after being drawn again.
  const rows = await page.locator('#list .row').count();
  for (const name of ['row', 'row-title', 'row-icon'])
    expect(await page.locator(`#list [data-part="${name}"]`).count(), name).toBe(rows);
  await expect(page.locator('#list [data-on]')).toHaveCount(1);
  for (const id of ['offers', 'settings', 'snooze', 'ai', 'idle', 'suggest', 'spaces', 'tagman']) {
    await run(page, id);
    await collect();
  }
  await run(page, 'tabs');
  await collect();
  await run(page, 'mood');
  await page.keyboard.press('Alt+Shift+Digit2');
  await collect();
  // The list has the bar of the workspace; every other screen has its chip.
  await page
    .locator('[data-part="nav-tab"]')
    .filter({ hasText: 'Tags', visible: true })
    .first()
    .click();
  await collect();
  await run(page, 'look');
  await collect();
  await run(page, 'lines');
  await page.locator('#q').fill('zzzz');
  await collect();
  await page.locator('#q').fill('> show snoozed');
  await page.keyboard.press('Enter');
  await collect();
  for (const name of ['Paths and link options', 'First-time setup', 'Low power is on']) {
    await map(page, name);
    await collect();
  }
  await run(page, 'many');
  await page.locator('#tagq').fill('a');
  await collect();
  await run(page, 'lines');
  await page.locator('[data-part="icon-button"]').filter({ visible: true }).first().hover();
  await page.locator('[data-part="tooltip"]').waitFor();
  await collect();
  expect([...PARTS].filter((n) => !found.has(n))).toEqual([]);
  expect([...found].filter((n) => !PARTS.includes(n))).toEqual([]);
});

test('?release=1: every demo and map entry runs without an error', async ({ page }) => {
  test.slow();
  await open(page, '?release=1');
  const { demos, entries } = await page.evaluate(() => ({
    demos: [...document.querySelectorAll<HTMLElement>('[data-show]')].map(
      (e) => e.dataset.show ?? ''
    ),
    entries: [...document.querySelectorAll('#map [data-do^="go:"]')].map(
      (e) => e.textContent ?? ''
    ),
  }));
  expect(Math.min(demos.length, entries.length)).toBeGreaterThan(50);
  for (const [click, names] of [
    [run, demos],
    [map, entries],
  ] as const)
    for (const name of names) {
      await open(page, '?release=1');
      await click(page, name);
      expect(errors, name).toEqual([]);
    }
});
