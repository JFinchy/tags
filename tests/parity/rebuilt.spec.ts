/**
 * The other half of planted.spec.ts: the same screen built another way, as a
 * framework would build it, must pass. Then one thing a person or a screen reader
 * would notice is wrong in that build, and it must fail.
 */
import { type Browser, expect, type Page, type TestInfo, test } from '@playwright/test';
import { report } from './compare';
import type { Driver } from './driver';
import { prototypeDriver } from './prototype-driver';
import { runScenario } from './runner';
import type { Scenario } from './scenario';

const scenario: Scenario = {
  name: 'rebuilt',
  screen: 'What to try: New: one line per page',
  sizes: ['dialog'],
  themes: ['dark'],
  steps: [],
  expect: { focus: 'search-input' },
};
const menu: Scenario = {
  ...scenario,
  steps: [{ rightClick: 'row:"OAuth 2.0"' }],
  expect: { words: ['Peek', 'Save and close'] },
};

/** Runs in the page: one row, the search icon and the current tab's pill, built again. */
function rebuildDialog() {
  /** A new element that looks like `from`, carrying nothing else of it over. */
  const like = (from: Element, tag: string, ...children: (Node | string)[]) => {
    const to = document.createElement(tag);
    const s = getComputedStyle(from);
    // Left out, it follows `color`, as it does where nothing sets it.
    for (const p of s)
      if (p !== '-webkit-text-fill-color') to.style.setProperty(p, s.getPropertyValue(p));
    for (const a of from.attributes)
      if (/^(role|aria-|data-part|data-tab|data-on|id$|type$|tabindex|title$)/.test(a.name))
        to.setAttribute(a.name, a.value);
    to.append(...children);
    return to;
  };
  const plain = (...children: Node[]) => {
    const to = document.createElement('div');
    to.style.display = 'contents';
    to.append(...children);
    return to;
  };
  const q = <T extends Element = HTMLElement>(s: string, from: ParentNode = document) =>
    from.querySelector(s) as T;

  const row = q('.row[data-tab="4"]');
  const box = q<HTMLInputElement>('input', row);
  const check = like(box, 'input') as HTMLInputElement;
  const fav = q('.fav', row);
  const [title, badge, detail, tags, tag, age] = [
    '.t',
    '.badge',
    'small',
    '.tags',
    '.tg',
    '.meta',
  ].map((s) => q(s, row)) as HTMLElement[] as [
    HTMLElement,
    HTMLElement,
    HTMLElement,
    HTMLElement,
    HTMLElement,
    HTMLElement,
  ];
  const emoji = q('.e', tag);
  const built = like(
    row,
    'div',
    plain(like(q('.lead', row), 'div', check, like(fav, 'div', fav.textContent ?? ''))),
    like(
      q('.what', row),
      'div',
      // The title's words in a box of their own, as a highlighter would leave them.
      like(
        q('b', row),
        'div',
        like(title, 'div', plain(...[title.textContent ?? ''].map((t) => new Text(t)))),
        like(badge, 'div', '6 min', ' read')
      ),
      like(detail, 'div', 'oauth', '.net')
    ),
    plain(like(tags, 'ul', like(tag, 'li', like(emoji, 'i', emoji.textContent ?? ''), ' auth'))),
    like(age, 'div', '1 hour ago'),
    like(q('.more', row), 'button', q('.more > svg', row)),
    q('.pop', row)
  );
  // The named element with another color, and its words, in one inside, with the old.
  const words = built.querySelector('[data-part="row-title"]') as HTMLElement;
  const inner = like(title, 'span', words.textContent ?? '');
  inner.removeAttribute('data-part');
  words.style.color = 'red';
  words.replaceChildren(inner);
  // A list inside an option is only drawing.
  built.querySelector('ul')?.setAttribute('role', 'presentation');
  built.querySelector('li')?.setAttribute('role', 'presentation');
  row.replaceWith(built);

  // The same magnifier, as a sprite with its path data written the other way.
  const icon = q<SVGElement>('.ask > svg');
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', icon.getAttribute('class') ?? '');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML =
    '<defs><symbol id="zz-find"><g><path d="m21,21 -4.34,-4.34"/><circle cx="11.0" cy="11" r="8"></circle></g></symbol></defs><use href="#zz-find"/>';
  icon.replaceWith(svg);

  // The pill behind the current tab: a real element inside a wrapper, not ::before.
  const current = q('.full-nav .nav[aria-current]');
  if (current) {
    const pill = document.createElement('i');
    pill.setAttribute('aria-hidden', 'true');
    const s = getComputedStyle(current, '::before');
    for (const p of s) pill.style.setProperty(p, s.getPropertyValue(p));
    current.append(pill);
    document.head.append(
      Object.assign(document.createElement('style'), {
        textContent: '.full-nav .nav[aria-current]::before{content:none!important}',
      })
    );
  }
}

/** Runs in the page: each menu that opens is shown by a copy of it on the body. */
function portalMenus() {
  const like = (from: Element, tag: string, ...children: (Node | string)[]) => {
    const to = document.createElement(tag);
    const s = getComputedStyle(from);
    for (const p of s) to.style.setProperty(p, s.getPropertyValue(p));
    const part = from.getAttribute('data-part');
    if (part) to.dataset.part = part;
    to.append(...children);
    return to;
  };
  const build = (pop: HTMLElement) => {
    const items = [...pop.children].map((c) => {
      if (c.tagName === 'HR') {
        const line = like(c, 'div');
        line.setAttribute('role', 'separator');
        return line;
      }
      if (c.tagName !== 'BUTTON') return like(c, 'div', c.textContent ?? '');
      const [label, key] = [c.querySelector('span'), c.querySelector('kbd')];
      const item = like(
        c,
        'div',
        like(label as Element, 'div', label?.textContent ?? ''),
        ...(key ? [like(key, 'span', key.textContent ?? '')] : [])
      );
      item.setAttribute('role', 'button');
      item.tabIndex = 0;
      return item;
    });
    const inner = document.createElement('div');
    inner.append(...items);
    const to = like(pop, 'div', inner);
    to.setAttribute('popover', 'manual');
    document.body.append(to);
    pop.style.visibility = 'hidden';
    pop.removeAttribute('data-part');
    for (const e of pop.querySelectorAll('[data-part]')) e.removeAttribute('data-part');
    to.showPopover();
    (items[0] as HTMLElement).focus();
  };
  new MutationObserver((_, watch) => {
    const pop = document.querySelector<HTMLElement>('.pop.placed:popover-open');
    if (!pop) return;
    watch.disconnect();
    // Once it has its place and has grown to its size.
    setTimeout(() => build(pop), 60);
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });
}

function rebuilt(build: () => void = rebuildDialog, wrong?: () => void): Driver {
  return {
    name: 'rebuilt',
    async open(page: Page, env) {
      await prototypeDriver().open(page, env);
      await page.evaluate(build);
      if (wrong) await page.evaluate(wrong);
    },
  };
}

const run = (browser: Browser, testInfo: TestInfo, candidate: Driver, of: Scenario) =>
  runScenario(browser, testInfo, {
    reference: prototypeDriver(),
    candidate,
    scenario: of,
    env: { size: 'dialog', theme: 'dark', release: 1 },
    allowed: [],
  });

test('the dialog built another way passes', async ({ browser }, testInfo) => {
  const found = await run(browser, testInfo, rebuilt(), scenario);
  expect(found, report(found)).toEqual([]);
});

test('a menu portaled to the body and built another way passes', async ({ browser }, testInfo) => {
  const found = await run(browser, testInfo, rebuilt(portalMenus), menu);
  expect(found, report(found)).toEqual([]);
});

/** Each is one thing wrong in the rebuilt screen. */
const wrongs: Record<string, { wrong: () => void; of: Scenario }> = {
  'a title in another color': {
    wrong: () => {
      const t = document.querySelector<HTMLElement>('[data-tab="4"] [data-part="row-title"] span');
      if (t) t.style.setProperty('color', 'rgb(200, 100, 100)');
    },
    of: scenario,
  },
  'no space between two words': {
    wrong: () => {
      const t = document.querySelector('[data-tab="4"] [data-part="row-title"]');
      if (t) t.textContent = 'OAuth 2.0 redirectURIs explained';
    },
    of: scenario,
  },
  'a gap inside a word': {
    wrong: () => {
      const t = document.querySelector<HTMLElement>('[data-tab="4"] [data-part="row-detail"]');
      if (t) t.innerHTML = 'oauth<span style="margin-left:4px">.net</span>';
    },
    of: scenario,
  },
  'the pill gone from the current tab': {
    wrong: () => document.querySelector('.full-nav .nav[aria-current] i')?.remove(),
    of: scenario,
  },
  'another icon': {
    wrong: () => {
      const c = document.querySelector('#zz-find circle');
      c?.setAttribute('r', '6');
    },
    of: scenario,
  },
  'an icon drawn moved': {
    wrong: () => document.querySelector('#zz-find g')?.setAttribute('transform', 'translate(2 0)'),
    of: scenario,
  },
  'a row the screen reader does not know is one': {
    wrong: () => document.querySelector('[data-tab="4"]')?.removeAttribute('role'),
    of: scenario,
  },
};
for (const [name, { wrong, of }] of Object.entries(wrongs)) {
  test(`rebuilt with ${name}, it fails`, async ({ browser }, testInfo) => {
    const found = await run(browser, testInfo, rebuilt(rebuildDialog, wrong), of);
    expect(found).not.toEqual([]);
  });
}

/** Planted in the portaled menu as it is built. */
const inMenu: Record<string, () => void> = {
  'an item the keyboard cannot reach': () => (item: HTMLElement) => {
    item.tabIndex = -1;
  },
  'an item that is not a button to a screen reader': () => (item: HTMLElement) => {
    item.removeAttribute('role');
  },
  'an item missing': () => (item: HTMLElement) => item.remove(),
  'another label': () => (item: HTMLElement) => {
    (item.firstElementChild as HTMLElement).textContent = 'Glance';
  },
  'an item out of place': () => (item: HTMLElement) => item.parentElement?.append(item),
};
for (const [name, make] of Object.entries(inMenu)) {
  test(`a portaled menu with ${name} fails`, async ({ browser }, testInfo) => {
    const candidate: Driver = {
      name: 'rebuilt',
      async open(page, env) {
        await rebuilt(portalMenus).open(page, env);
        await page.evaluate(`{
          const change = (${String(make)})();
          new MutationObserver((_, watch) => {
            const second = document.querySelectorAll('[popover="manual"] [role="button"]')[1];
            if (!second) return;
            watch.disconnect();
            change(second);
          }).observe(document.body, { childList: true });
        }`);
      },
    };
    const found = await run(browser, testInfo, candidate, menu);
    expect(found).not.toEqual([]);
  });
}
