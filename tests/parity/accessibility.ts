import type { Page } from '@playwright/test';
import { STARTS } from './extension-starts';
import type { Size } from './scenario';

/** The finished screens, each with the way there, for `accessibility.spec.ts` (`tags-9oao`). */
export interface Place {
  name: string;
  given?: string;
  sizes: readonly Size[];
  /** Only this part: the rest of the screen is not finished yet. */
  part?: string;
  go: (page: Page) => Promise<void>;
}
const both = ['page', 'dialog'] as const;
const page = ['page'] as const;
const button = (name: string) => (p: Page) =>
  p.getByRole('button', { name, exact: true }).first().click();
const start = (name: string) => STARTS[name] as (p: Page) => Promise<void>;
/** One of the settings, by its title. */
const setting = (title: string) => async (p: Page) => {
  await start('settings')(p);
  await p.locator('[data-part="setting"]').filter({ hasText: title }).first().click();
};
const then =
  (...steps: Array<(p: Page) => Promise<void>>) =>
  async (p: Page) => {
    for (const step of steps) await step(p);
  };
const steps = (n: number) =>
  then(start('setup'), ...Array.from({ length: n }, () => button('Next')));

export const PLACES: readonly Place[] = [
  { name: 'history', given: 'history', sizes: both, go: start('history') },
  { name: 'news', given: 'offers', sizes: both, part: '.offer', go: async () => undefined },
  { name: 'ask', sizes: both, go: start('ask') },
  { name: 'shortcuts', sizes: both, go: button('Shortcuts') },
  { name: 'settings', sizes: both, go: start('settings') },
  { name: 'colors', sizes: both, go: start('look') },
  { name: 'idle', given: 'idle', sizes: both, go: start('idle') },
  { name: 'habits', sizes: both, go: setting('Duplicates, groups') },
  { name: 'power', sizes: both, go: start('power') },
  { name: 'tag settings', sizes: both, go: setting('Tag suggestions') },
  { name: 'full page only', sizes: ['dialog'], go: start('ai') },
  { name: 'rules', sizes: both, go: start('rules') },
  { name: 'pages', sizes: both, go: site('Pages') },
  { name: 'paths', given: 'paths', sizes: both, go: start('paths') },
  { name: 'path form', given: 'paths', sizes: both, go: then(start('paths'), button('Add path')) },
  { name: 'test users', given: 'profiles', sizes: page, go: start('profiles') },
  {
    name: 'test user form',
    given: 'profiles',
    sizes: page,
    go: then(start('profiles'), button('New test user')),
  },
  { name: 'tidy', sizes: page, go: setting('Suggest tab groups') },
  { name: 'keep', sizes: page, go: start('keep') },
  { name: 'search', sizes: page, go: setting('Bookmarks, search by meaning') },
  { name: 'ai', sizes: page, go: start('ai') },
  { name: 'learned', sizes: page, go: setting('What Tagged has learned') },
  { name: 'github', sizes: page, go: setting('Pull request states') },
  { name: 'developer', sizes: page, go: setting('Developer options') },
  { name: 'data', sizes: page, go: start('data') },
  { name: 'health', sizes: page, go: setting('Check saved pages') },
  { name: 'setup', sizes: page, go: steps(0) },
  { name: 'setup bookmarks', sizes: page, go: steps(1) },
  { name: 'setup tabs', sizes: page, go: steps(2) },
  { name: 'setup import', sizes: page, go: steps(3) },
  { name: 'setup try', sizes: page, go: steps(4) },
  { name: 'setup yours', sizes: page, go: steps(5) },
];
function site(tab: string) {
  return async (p: Page) => {
    await start('site')(p);
    await p.locator('[data-part="segment"]').filter({ hasText: tab }).click();
  };
}

/** Controls a person can use now. Runs in the page. */
export const CONTROLS =
  'button, a[href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])';

export interface Text {
  text: string;
  where: string;
  ratio: number;
  need: number;
  color: string;
  on: string;
}

/**
 * How well every text reads against what is painted behind it, translucent layers and faded parents
 * included. The canvas mixes the colors, so it is what the browser does with them.
 */
export function contrast(part: string): Text[] {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
  type Rgb = [number, number, number];
  const over = (under: Rgb, color: string, alpha = 1): Rgb => {
    ctx.globalAlpha = 1;
    ctx.fillStyle = `rgb(${under.join()})`;
    ctx.fillRect(0, 0, 1, 1);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3) as Rgb;
  };
  const light = (c: Rgb) => {
    const [r, g, b] = c.map((v) => {
      const x = v / 255;
      return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    }) as Rgb;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: Rgb, b: Rgb) => {
    const [x, y] = [light(a), light(b)].sort((m, n) => n - m) as [number, number];
    return (x + 0.05) / (y + 0.05);
  };
  const root = document.querySelector(part) as HTMLElement;
  /** What `el` stands on, and `color` painted there. */
  const paint = (el: Element, color: string, own = 1): [Rgb, Rgb] => {
    const chain: Element[] = [];
    for (let e: Element | null = el; e; e = e.parentElement) chain.unshift(e);
    let back: Rgb = [255, 255, 255];
    const faded: [Rgb, number][] = [];
    for (const e of chain) {
      const s = getComputedStyle(e);
      if (Number(s.opacity) < 1) faded.push([back, Number(s.opacity)]);
      back = over(back, s.backgroundColor);
    }
    let front = over(back, color, own);
    for (const [under, alpha] of faded.reverse()) {
      back = over(under, `rgb(${back.join()})`, alpha);
      front = over(under, `rgb(${front.join()})`, alpha);
    }
    return [front, back];
  };
  const seen = new Map<string, Text>();
  const add = (el: Element, text: string, color: string, own = 1) => {
    const s = getComputedStyle(el);
    const size = Number.parseFloat(s.fontSize);
    const need = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700) ? 3 : 4.5;
    const [front, back] = paint(el, color, own);
    const where = `${el.parentElement?.className ?? ''} > ${el.tagName.toLowerCase()}.${el.className}`;
    const r = Math.round(ratio(front, back) * 100) / 100;
    const key = `${where}${front}${back}`;
    if (!seen.has(key))
      seen.set(key, {
        text: text.slice(0, 40),
        where,
        ratio: r,
        need,
        color: `rgb(${front.join()})`,
        on: `rgb(${back.join()})`,
      });
  };
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const el = n.parentElement as HTMLElement;
    const text = n.textContent?.trim();
    if (!text || el.tagName === 'OPTION' || !el.checkVisibility()) continue;
    if (el.closest(':disabled') || el.closest('[aria-hidden="true"] i')) continue;
    add(el, text, getComputedStyle(el).color);
  }
  for (const el of root.querySelectorAll<HTMLInputElement>('input, textarea, select')) {
    if (el.disabled || /^(checkbox|radio|file)$/.test(el.type) || !el.checkVisibility()) continue;
    add(el, el.value || 'typed text', getComputedStyle(el).color);
    if (el.placeholder && !el.value) {
      const s = getComputedStyle(el, '::placeholder');
      add(el, `placeholder: ${el.placeholder}`, s.color, Number(s.opacity));
    }
  }
  // The edge is all that shows where a field or checkbox is: against its inside and the page.
  for (const el of root.querySelectorAll<HTMLInputElement>(
    '.cb, .sw-toggle, .field, .sel, .text'
  )) {
    if (el.disabled || !el.checkVisibility() || el.matches(':checked, :indeterminate')) continue;
    if (el.classList.contains('cb') && Number(getComputedStyle(el).opacity) < 1) continue;
    const color = /^(\S+\(.*?\)) .*inset/.exec(getComputedStyle(el).boxShadow)?.[1];
    const outside = el.parentElement as HTMLElement;
    // A switch is found by its edge against the page; its inside only says on or off.
    for (const on of el.matches('.sw-toggle') ? [outside] : [el, outside]) {
      const [front, back] = paint(on, color ?? 'transparent');
      const where = `edge of .${el.className} against ${on === el ? 'its inside' : 'the page'}`;
      const r = Math.round(ratio(front, back) * 100) / 100;
      seen.set(`${where}${front}${back}`, {
        text: 'edge',
        where,
        ratio: r,
        need: 3,
        color: `rgb(${front.join()})`,
        on: `rgb(${back.join()})`,
      });
    }
  }
  return [...seen.values()];
}

/** What a screen reader would miss or say twice. */
export function unnamed(part: string): string[] {
  const root = document.querySelector(part) as HTMLElement;
  const out: string[] = [];
  const tell = (e: Element) => e.outerHTML.replace(/\s+/g, ' ').slice(0, 140);
  const textOf = (id: string | null) =>
    (id ?? '')
      .split(' ')
      .map((x) => document.getElementById(x)?.textContent ?? '')
      .join('')
      .trim();
  const nameOf = (e: Element) =>
    e.getAttribute('aria-label')?.trim() ||
    textOf(e.getAttribute('aria-labelledby')) ||
    [...((e as HTMLInputElement).labels ?? [])]
      .map((l) => l.textContent)
      .join('')
      .trim() ||
    (/^(BUTTON|A|SUMMARY)$/.test(e.tagName) ? e.textContent?.trim() : '');
  const shown = (s: string) =>
    [...root.querySelectorAll<HTMLElement>(s)].filter((e) => e.checkVisibility());
  for (const e of shown('button, a, input, select, textarea, summary, [role], [tabindex="0"]')) {
    if (e.matches('[role="alert"], [role="status"], main')) continue;
    if (!nameOf(e)) out.push(`no name: ${tell(e)}`);
  }
  for (const e of shown('fieldset, section'))
    if (!nameOf(e) && !e.querySelector(':scope > legend'))
      out.push(`group without a name: ${tell(e)}`);
  for (const e of shown(
    '[aria-describedby], [aria-controls], [aria-labelledby], [aria-activedescendant]'
  ))
    for (const a of [
      'aria-describedby',
      'aria-controls',
      'aria-labelledby',
      'aria-activedescendant',
    ])
      for (const id of (e.getAttribute(a) ?? '').split(' ').filter(Boolean))
        if (!document.getElementById(id)) out.push(`${a} leads nowhere: ${tell(e)}`);
  const live = '[aria-live]:not([aria-live="off"]), [role="alert"], [role="status"], output';
  for (const e of root.querySelectorAll(live))
    if (e.parentElement?.closest(live)) out.push(`said twice: ${tell(e)}`);
  const ids = [...root.querySelectorAll('[id]')].map((e) => e.id);
  for (const id of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) out.push(`two of #${id}`);
  // Same name, same kind, another purpose: “Edit”, “Edit”, “Edit”.
  const names = shown('button:not([data-part="segment"])').map((e) => nameOf(e) as string);
  for (const n of new Set(names.filter((x, i) => names.indexOf(x) !== i)))
    out.push(`same name: ${n}`);
  let level = 0;
  for (const h of shown('h1, h2, h3, h4')) {
    const now = Number(h.tagName[1]);
    if (level && now > level + 1)
      out.push(`heading jumps from ${level} to ${now}: ${h.textContent}`);
    level = now;
  }
  return out;
}

/** What is cut off, out of reach or on top of something else. */
export function cutOff([controls, part]: readonly [string, string]): string[] {
  const root = document.querySelector(part) as HTMLElement;
  const out: string[] = [];
  const tell = (e: Element) =>
    `${e.tagName.toLowerCase()}.${e.className} “${(e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 40)}”`;
  const app = document.querySelector('.tagged-next') as HTMLElement;
  const frame = app.getBoundingClientRect();
  const doc = document.documentElement;
  if (doc.scrollWidth > doc.clientWidth + 1) out.push(`page scrolls sideways: ${doc.scrollWidth}`);
  const body = app.querySelector('.full-body') as HTMLElement;
  if (body.scrollWidth > body.clientWidth + 1)
    out.push(
      `body scrolls sideways: ${body.scrollWidth} in ${body.clientWidth}: ${[
        ...body.querySelectorAll('*'),
      ]
        .filter(
          (e) =>
            e.getBoundingClientRect().right >
            body.getBoundingClientRect().left + body.clientWidth + 1
        )
        .slice(0, 3)
        .map(tell)
        .join(', ')}`
    );
  const all = [...root.querySelectorAll<HTMLElement>('*')].filter((e) => e.checkVisibility());
  for (const e of all) {
    const r = e.getBoundingClientRect();
    const text = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim());
    const control = e.matches(controls);
    if (!r.width || !r.height || (!text && !control)) continue;
    if (r.right > frame.right + 1 || r.left < frame.left - 1)
      out.push(`outside: ${tell(e)} ${Math.round(r.left)}-${Math.round(r.right)}`);
    const s = getComputedStyle(e);
    if (e.tagName !== 'INPUT' && s.overflowX !== 'visible' && e.scrollWidth > e.clientWidth + 1)
      out.push(`cut: ${tell(e)} ${e.scrollWidth} in ${e.clientWidth}`);
    // Up to 6 px is the room to press around a link in the last line; a line of text is more.
    if (text && e.scrollHeight > e.clientHeight + 6 && s.display !== 'inline')
      out.push(`too tall: ${tell(e)} ${e.scrollHeight} in ${e.clientHeight}`);
    if (text && r.width < 30 && (e.textContent?.trim().length ?? 0) > 8)
      out.push(`squeezed: ${tell(e)}`);
  }
  // What scrolled out of the body, or under the title that stays, is not on top of anything.
  const top = Math.max(
    body.getBoundingClientRect().top,
    ...all.filter((e) => e.matches('.on-screen')).map((e) => e.getBoundingClientRect().bottom)
  );
  const boxes = all
    .filter((e) => e.matches(controls))
    .map((e) => {
      const r = e.getBoundingClientRect();
      const scrolls = body.contains(e) && !e.closest('.on-screen');
      return [
        e,
        scrolls ? new DOMRect(r.x, Math.max(r.y, top), r.width, r.bottom - Math.max(r.y, top)) : r,
      ] as const;
    })
    .filter(([, r]) => r.height > 0);
  boxes.forEach(([a, x], i) => {
    for (const [b, y] of boxes.slice(i + 1)) {
      if (a.contains(b) || b.contains(a)) continue;
      if (
        x.left < y.right - 1 &&
        y.left < x.right - 1 &&
        x.top < y.bottom - 1 &&
        y.top < x.bottom - 1
      )
        out.push(`on top of each other: ${tell(a)} and ${tell(b)}`);
    }
  });
  return out;
}

/** What the keyboard is on, and whether that shows. Runs in the page. */
export function focused() {
  const e = document.activeElement as HTMLElement | null;
  if (!e || e === document.body) return undefined;
  const s = getComputedStyle(e);
  const clear = (color: string) => /^transparent$|, 0\)$|\/ 0\)$/.test(color);
  const field = e.closest('.field, .text');
  const r = e.getBoundingClientRect();
  const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  return {
    stop: e.dataset.stop,
    name: (e.getAttribute('aria-label') || e.textContent || e.tagName).trim().slice(0, 60),
    ring:
      (s.outlineStyle !== 'none' && s.outlineWidth !== '0px' && !clear(s.outlineColor)) ||
      // A field in a box shows it on the box.
      (field !== null && getComputedStyle(field).boxShadow.includes('1.5px')),
    covered: !top || !(e.contains(top) || top.contains(e)),
  };
}
