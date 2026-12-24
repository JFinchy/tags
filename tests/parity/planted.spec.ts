/**
 * Proof that the runner fails when it should: a throwaway copy of the dialog,
 * with no script of its own, gets one planted mistake at a time in one row.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { type Browser, expect, type Page, type TestInfo, test } from '@playwright/test';
import { type Difference, report } from './compare';
import type { Driver } from './driver';
import { PROTOTYPE, prototypeDriver } from './prototype-driver';
import { part, type Run, runScenario } from './runner';
import type { Scenario } from './scenario';

const scenario: Scenario = {
  name: 'planted',
  screen: 'What to try: New: one line per page',
  sizes: ['dialog'],
  themes: ['dark'],
  steps: [],
  expect: { focus: 'search-input' },
};
const env = { size: 'dialog', theme: 'dark', release: 1 } as const;

/** The dialog's markup and styles, saved as a page of its own. */
function copyDriver(testInfo: TestInfo, plant?: () => void, edit = (html: string) => html): Driver {
  return {
    name: 'copy',
    async open(page, e) {
      await prototypeDriver().open(page, e);
      const html = await page.evaluate(() => {
        const root = document.documentElement;
        const styles = [...document.querySelectorAll('style')].map((s) => s.textContent).join('\n');
        const attrs = [...root.attributes].map(
          (a) => `${a.name}="${a.value.replace(/"/g, '&quot;')}"`
        );
        return `<!doctype html><html ${attrs.join(' ')}><meta charset="utf-8"><style>${styles}</style><body><div class="stage"><section class="browser"><div class="page">${document.getElementById('pal')?.outerHTML}</div></section></div>`;
      });
      const file = testInfo.outputPath('copy.html');
      writeFileSync(file, edit(html));
      await page.goto(pathToFileURL(file).href);
      await page.locator('#q').focus();
      if (plant) await page.evaluate(plant);
    },
  };
}

/** Pixels of the frame color in the attached picture: where the runner pointed. */
async function marked(browser: Browser, testInfo: TestInfo) {
  const shot = testInfo.attachments.find((a) => a.contentType?.startsWith('image/'));
  if (!shot?.body) return -1;
  const page = await browser.newPage();
  const count = await page.evaluate(
    async (data) => {
      const img = new Image();
      img.src = data;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const x = c.getContext('2d') as CanvasRenderingContext2D;
      x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4)
        if ((d[i] ?? 0) > 240 && (d[i + 1] ?? 255) < 20 && (d[i + 2] ?? 0) > 195) n++;
      return n;
    },
    `data:${shot.contentType};base64,${shot.body.toString('base64')}`
  );
  await page.close();
  return count;
}

const against = (browser: Browser, testInfo: TestInfo, candidate: Driver, over?: Partial<Run>) =>
  runScenario(browser, testInfo, {
    reference: prototypeDriver(),
    candidate,
    scenario,
    env,
    allowed: [],
    ...over,
  });
const kinds = (found: Difference[]) => [...new Set(found.map((d) => d.kind))];

test('an untouched copy passes, with a picture', async ({ browser }, testInfo) => {
  const found = await against(browser, testInfo, copyDriver(testInfo));
  expect(found, report(found)).toEqual([]);
  expect(testInfo.attachments.some((a) => a.contentType?.startsWith('image/'))).toBe(true);
  expect(await marked(browser, testInfo)).toBe(0);
});

/** The row for “OAuth 2.0 redirect URIs explained” in the copy. */
const plants: Record<string, { plant: () => void; wants: Difference['kind'][]; marks: boolean }> = {
  'a 2 px move': {
    plant: () => {
      const lead = document.querySelector<HTMLElement>('[data-tab="4"] [data-part="row-icon"]');
      if (lead) lead.style.translate = '2px 0';
    },
    wants: ['box'],
    marks: true,
  },
  'a changed word': {
    plant: () => {
      const t = document.querySelector('[data-tab="4"] [data-part="row-title"]');
      if (t) t.textContent = 'OAuth 2.0 redirect URLs explained';
    },
    wants: ['words', 'rows', 'text'],
    marks: true,
  },
  'two rows in the wrong order': {
    plant: () => {
      const row = document.querySelector('[data-tab="4"]');
      row?.nextElementSibling?.after(row);
    },
    wants: ['words', 'rows', 'text'],
    marks: true,
  },
  'rows reordered by CSS alone': {
    plant: () => {
      const row = document.querySelector<HTMLElement>('[data-tab="4"]');
      const list = row?.parentElement;
      if (!row || !list) return;
      list.style.display = 'flex';
      list.style.flexDirection = 'column';
      row.style.order = '1';
    },
    wants: ['rows', 'box'],
    marks: true,
  },
  'another color': {
    plant: () => {
      const tag = document.querySelector<HTMLElement>('[data-tab="4"] [data-part="tag"]');
      if (tag) tag.style.color = 'rgb(255, 255, 255)';
    },
    wants: ['style'],
    marks: true,
  },
  'a missing part': {
    plant: () => document.querySelector('[data-tab="4"] [data-part="tag"]')?.remove(),
    wants: ['count'],
    marks: true,
  },
  'focus in the wrong place': {
    plant: () => document.querySelector<HTMLElement>('[data-part="nav-tab"]')?.focus(),
    wants: ['focus', 'expect'],
    marks: false,
  },
  // What has no part name, or hides behind one.
  'an unnamed icon removed': {
    plant: () => document.querySelector('#pal svg')?.remove(),
    wants: ['count'],
    marks: true,
  },
  'an unnamed icon redrawn': {
    plant: () => {
      const svg = document.querySelector('#pal svg');
      if (svg) svg.innerHTML = '<circle cx="12" cy="12" r="9"/>';
    },
    wants: ['count'],
    marks: true,
  },
  'an extra dot': {
    plant: () => {
      const dot = document.createElement('i');
      dot.style.cssText = 'position:fixed;left:300px;top:20px;width:8px;height:8px;background:red';
      document.querySelector('#pal')?.append(dot);
    },
    wants: ['count'],
    marks: true,
  },
  'an extra pseudo-element': {
    plant: () => {
      const s = document.head.appendChild(document.createElement('style'));
      s.textContent = '[data-tab="4"] .what::after{content:"*"}';
    },
    wants: ['count'],
    marks: true,
  },
  'a covered tag': {
    plant: () => {
      const b = document.querySelector('[data-tab="4"] [data-part="tag"]')?.getBoundingClientRect();
      const d = document.body.appendChild(document.createElement('div'));
      d.style.cssText = `position:fixed;z-index:99;left:${b?.x}px;top:${b?.y}px;width:${b?.width}px;height:${b?.height}px`;
    },
    wants: ['style'],
    marks: true,
  },
  'an italic title': {
    plant: () => {
      const t = document.querySelector<HTMLElement>('[data-tab="4"] [data-part="row-title"]');
      if (t) t.style.fontStyle = 'italic';
    },
    wants: ['style'],
    marks: true,
  },
  'a faded wrapper with no name': {
    plant: () => {
      const w = document.querySelector<HTMLElement>('[data-tab="4"] .what');
      if (w) w.style.opacity = '0.5';
    },
    wants: ['style'],
    marks: true,
  },
  'words moved inside their box': {
    plant: () => {
      const w = document.querySelector<HTMLElement>('[data-tab="4"] .what small');
      if (w) w.style.paddingLeft = '8px';
    },
    wants: ['box'],
    marks: true,
  },
  'a button that is no longer a button': {
    plant: () => document.querySelector('[data-part="nav-tab"]')?.setAttribute('role', 'link'),
    wants: ['aria'],
    marks: false,
  },
  'a stray native tooltip': {
    plant: () => document.querySelector('[data-tab="4"] .what b')?.setAttribute('title', 'x'),
    wants: ['count'],
    marks: true,
  },
  'a button the keyboard cannot reach': {
    plant: () => document.querySelector('[data-part="nav-tab"]')?.setAttribute('tabindex', '-1'),
    wants: ['count'],
    marks: true,
  },
  'no pointer on a button': {
    plant: () => {
      const b = document.querySelector<HTMLElement>('[data-part="nav-tab"]');
      if (b) b.style.cursor = 'text';
    },
    wants: ['style'],
    marks: true,
  },
  'another caret color': {
    plant: () => {
      const q = document.querySelector<HTMLElement>('#q');
      if (q) q.style.caretColor = 'red';
    },
    wants: ['style'],
    marks: true,
  },
};

for (const [name, { plant, wants, marks }] of Object.entries(plants)) {
  test(`${name} fails, and the picture shows where`, async ({ browser }, testInfo) => {
    const found = await against(browser, testInfo, copyDriver(testInfo, plant));
    for (const kind of wants) expect(kinds(found), report(found)).toContain(kind);
    if (marks) expect(await marked(browser, testInfo)).toBeGreaterThan(50);
    expect(testInfo.attachments.some((a) => a.name.endsWith('.txt'))).toBe(true);
  });
}

test('a 1 px move passes', async ({ browser }, testInfo) => {
  const plant = () => {
    const lead = document.querySelector<HTMLElement>('[data-tab="4"] [data-part="row-icon"]');
    if (lead) lead.style.translate = '1px 0';
  };
  const found = await against(browser, testInfo, copyDriver(testInfo, plant));
  expect(found, report(found)).toEqual([]);
});

function changedPrototype(testInfo: TestInfo, from: string, to: string) {
  const file = testInfo.outputPath('changed.html');
  const html = readFileSync(PROTOTYPE, 'utf8');
  expect(html).toContain(from);
  writeFileSync(file, html.replace(from, to));
  return file;
}

test('a changed prototype with the old fingerprint fails, even when nothing shows', async ({
  browser,
}, testInfo) => {
  const html = changedPrototype(testInfo, '</html>', '<!-- edited --></html>');
  const found = await against(browser, testInfo, prototypeDriver({ html }));
  expect(kinds(found), report(found)).toEqual(['fingerprint']);
  expect(found[0]?.actual).toContain('set sha256');
  expect(testInfo.attachments.some((a) => a.contentType === 'image/png')).toBe(true);
});

test('and when it does show, the picture marks it', async ({ browser }, testInfo) => {
  const html = changedPrototype(
    testInfo,
    "'OAuth 2.0 redirect URIs explained'",
    "'OAuth 2.0 redirect URLs explained'"
  );
  const found = await against(browser, testInfo, prototypeDriver({ html }));
  expect(kinds(found), report(found)).toContain('fingerprint');
  expect(kinds(found)).toContain('text');
  expect(await marked(browser, testInfo)).toBeGreaterThan(50);
});

test('a scenario that finds nothing to compare fails', async ({ browser }, testInfo) => {
  const found = await against(browser, testInfo, copyDriver(testInfo), {
    scenario: { ...scenario, parts: ['no-such-part'] },
  });
  expect(found.some((d) => d.kind === 'expect' && d.expected === 'no-such-part')).toBe(true);
});

test('a page that reaches for the network fails', async ({ browser }, testInfo) => {
  const plant = () => {
    document.body.appendChild(new Image()).src = 'https://example.invalid/x.png';
  };
  const found = await against(browser, testInfo, copyDriver(testInfo, plant));
  expect(report(found)).toContain('asked the network for https://example.invalid/x.png');
});

test('nothing is measured without the font', async ({ browser }, testInfo) => {
  const noFont = (html: string) => html.replace(/@font-face\s*{[^}]*}/, '');
  await expect(against(browser, testInfo, copyDriver(testInfo, undefined, noFont))).rejects.toThrow(
    'Instrument Sans is not loaded'
  );
});

test('a pointer left by a click does not count', async ({ browser }, testInfo) => {
  const found = await against(browser, testInfo, prototypeDriver(), {
    scenario: { ...scenario, steps: [{ click: 'row[2] row-title' }], expect: {} },
  });
  expect(found, report(found)).toEqual([]);
});

test('a highlight or a tick in the wrong place fails, with a picture', async ({
  browser,
}, testInfo) => {
  const plant = () => {
    document.querySelector('[data-on]')?.removeAttribute('data-on');
    document.querySelector('#q')?.removeAttribute('aria-activedescendant');
    document.querySelector('[data-tab="4"]')?.setAttribute('aria-selected', 'true');
  };
  const found = await against(browser, testInfo, copyDriver(testInfo, plant));
  expect(kinds(found), report(found)).toEqual(expect.arrayContaining(['highlight', 'selected']));
  expect(await marked(browser, testInfo)).toBeGreaterThan(50);
});

test('an approved difference passes, and only with the approval', async ({ browser }, testInfo) => {
  const plant = () => {
    const tag = document.querySelector<HTMLElement>('[data-tab="4"] [data-part="tag"]');
    if (tag) tag.style.color = 'rgb(255, 255, 255)';
  };
  const first = await against(browser, testInfo, copyDriver(testInfo, plant));
  const allowed = first.map((d) => ({
    scenario: scenario.name,
    kind: d.kind,
    part: d.part,
    property: d.property,
    expected: d.expected,
    actual: d.actual,
    ticket: 'tags-vq3n',
    reason: 'planted',
    approved: true,
  }));
  expect(allowed.length).toBeGreaterThan(0);
  const run = (list: unknown[]) =>
    against(browser, testInfo, copyDriver(testInfo, plant), { allowed: list });
  expect(await run(allowed)).toEqual([]);
  await expect(run(allowed.map((a) => ({ ...a, approved: false })))).rejects.toThrow('OK');
  const left = await against(browser, testInfo, copyDriver(testInfo), { allowed });
  expect(kinds(left), 'entries that outlived their difference').toEqual(['stale']);
});

test('every kind of step works, and what hangs outside the dialog is compared too', async ({
  browser,
}, testInfo) => {
  const steps: Scenario = {
    ...scenario,
    steps: [
      { rightClick: 'row[2]' },
      { press: 'Escape' },
      { hover: 'nav-tab:"Tags"' },
      { click: 'icon-button[1]' },
      { waitFor: 'panel-title:"Settings"' },
      { press: 'Escape' },
      { click: 'search-input' },
      { type: '> add' },
    ],
    expect: { focus: 'search-input' },
  };
  const found = await against(browser, testInfo, prototypeDriver(), { scenario: steps });
  expect(found, report(found)).toEqual([]);
  const tip: Scenario = {
    ...scenario,
    steps: [{ hover: 'row[1] tag[0]' }, { hover: 'icon-button[0]' }, { waitFor: 'tooltip' }],
    expect: { words: ['Open as a full page'] },
  };
  expect(await against(browser, testInfo, prototypeDriver(), { scenario: tip })).toEqual([]);
});

test('a part that is written wrongly is an error', async ({ page }) => {
  for (const bad of ['', 'Row', 'row[x]', 'row>tag', 'row:text'])
    expect(() => part(page, bad), bad).toThrow('Not a part');
});

test('a state with sample data of its own', async ({ browser }, testInfo) => {
  const found = await against(browser, testInfo, prototypeDriver(), {
    scenario: { ...scenario, expect: { words: ['Chrome closed unexpectedly', 'Read next'] } },
    env: { ...env, given: 'reading' },
  });
  // The offer is not part of this state, so only that promise is broken.
  expect(found.map((d) => d.expected)).toEqual([
    'Chrome closed unexpectedly',
    'Chrome closed unexpectedly',
  ]);
});

test('a state the prototype does not have is an error', async ({ browser }, testInfo) => {
  await expect(
    against(browser, testInfo, prototypeDriver(), { env: { ...env, given: 'nope' } })
  ).rejects.toThrow('no state called');
});

test('the copy driver is not the reference in disguise', async ({
  page,
}: { page: Page }, testInfo) => {
  await copyDriver(testInfo).open(page, env);
  expect(await page.locator('script').count()).toBe(0);
});

test('a step that changes nothing fails', async ({ browser }, testInfo) => {
  const found = await against(browser, testInfo, prototypeDriver(), {
    scenario: { ...scenario, steps: [{ press: 'F9' }], expect: {} },
  });
  expect(found.map((d) => d.property)).toEqual(['steps', 'steps']);
});

test('one idle step among others fails, unless it says why', async ({ browser }, testInfo) => {
  const run = (idle: Scenario['steps'][number]) =>
    against(browser, testInfo, prototypeDriver(), {
      scenario: { ...scenario, steps: [idle, { press: 'ArrowDown' }], expect: {} },
    });
  const found = await run({ press: 'F9' });
  expect(found.map((d) => d.actual)).toContain('the same screen after {"press":"F9"}');
  expect(await run({ press: 'F9', noChange: 'F9 is nobody’s key' })).toEqual([]);
});

test('a step that says it changes nothing, and does, fails', async ({ browser }, testInfo) => {
  const found = await against(browser, testInfo, prototypeDriver(), {
    scenario: { ...scenario, steps: [{ press: 'ArrowDown', noChange: 'untrue' }], expect: {} },
  });
  expect(found.map((d) => d.property)).toEqual(['steps', 'steps']);
});

/** The prototype itself with one change, for what needs its scripts (menus). */
const changed = (change: (page: Page) => Promise<unknown>): Driver => ({
  name: 'changed',
  async open(page, e) {
    await prototypeDriver().open(page, e);
    await change(page);
  },
});

test('menu items in another order fail', async ({ browser }, testInfo) => {
  const swap = (page: Page) =>
    page.evaluate(() => {
      for (const menu of document.querySelectorAll('.pop')) {
        const first = menu.querySelector('button');
        first?.nextElementSibling?.after(first);
      }
    });
  const found = await against(browser, testInfo, changed(swap), {
    scenario: { ...scenario, steps: [{ rightClick: 'row[2]' }], expect: {} },
  });
  expect(kinds(found), report(found)).toContain('aria');
});

test('a lost ellipsis on a cut title fails', async ({ browser }, testInfo) => {
  const cut = (overflow: string) =>
    changed((page) =>
      page.addStyleTag({
        content: `[data-tab="4"] .what small { display: block; width: 30px !important; min-width: 0 !important; max-width: 30px !important; overflow: hidden; white-space: nowrap; text-overflow: ${overflow} !important }`,
      })
    );
  const found = await against(browser, testInfo, cut('clip'), { reference: cut('ellipsis') });
  expect([...new Set(found.map((d) => d.property))], report(found)).toEqual(['textOverflow']);
});

test('something drawn outside the frame fails', async ({ browser }, testInfo) => {
  const plant = () => {
    const toast = document.body.appendChild(document.createElement('div'));
    toast.style.cssText = 'position:fixed;left:8px;bottom:8px;background:#222;color:#fff';
    toast.textContent = 'Saved';
  };
  const found = await against(browser, testInfo, copyDriver(testInfo, plant));
  expect(report(found)).toContain('word “Saved”');
  expect(await marked(browser, testInfo)).toBeGreaterThan(50);
});

test('a screen that draws after a moment is waited for', async ({ browser }, testInfo) => {
  // As a framework does: the frame is there first, the rows arrive after a reply.
  const late = () => {
    const list = document.querySelector('#list');
    const rows = [...(list?.childNodes ?? [])];
    list?.replaceChildren();
    setTimeout(() => list?.append(...rows), 150);
  };
  const found = await against(browser, testInfo, copyDriver(testInfo, late));
  expect(found, report(found)).toEqual([]);
});
