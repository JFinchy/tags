import { readFileSync } from 'node:fs';
import type { Browser, BrowserContext, Locator, Page, TestInfo } from '@playwright/test';
import { applyAllowed, compare, type Difference, report, type Snapshot } from './compare';
import { type Driver, type Env, NOW, VIEWPORTS } from './driver';
import { measure } from './measure';
import { LIST } from './prototype-driver';
import type { Scenario, Step } from './scenario';

const SEGMENT = /^([a-z][a-z-]*)(?:\[(\d+)\]|:"([^"]*)")?(?:\s+|$)/;

/** `row[1] tag[0]` or `menu-item:"Peek"` to a locator of visible parts. */
export function part(page: Page, path: string): Locator {
  let rest = path.trim();
  let found: Locator | undefined;
  while (rest) {
    const m = SEGMENT.exec(rest);
    if (!m) throw new Error(`Not a part: “${path}”`);
    const [whole, name, index, text] = m;
    let next = (found ?? page).locator(`[data-part="${name}"]`).filter({ visible: true });
    if (text !== undefined) next = next.filter({ hasText: text });
    found = text === undefined ? next.nth(Number(index ?? 0)) : next.first();
    rest = rest.slice(whole.length);
  }
  if (!found) throw new Error('Not a part: empty');
  return found;
}

/**
 * Until the page has stopped changing (a framework draws after the event, and a
 * reply from the worker later still), then two frames and whatever still moves.
 */
const settle = (page: Page, quietFor = 200) =>
  page.evaluate(async (quietFor) => {
    await new Promise<void>((done) => {
      const end = () => {
        watch.disconnect();
        clearTimeout(cap);
        done();
      };
      let quiet = setTimeout(end, quietFor);
      const cap = setTimeout(end, 3000);
      const watch = new MutationObserver(() => {
        clearTimeout(quiet);
        quiet = setTimeout(end, quietFor);
      });
      watch.observe(document, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
    });
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    await Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().endTime !== Number.POSITIVE_INFINITY)
        .map((a) => a.finished.catch(() => undefined))
    );
  }, quietFor);

/** Every font the page ships must be in before anything is measured. */
export async function loadFonts(page: Page) {
  const state = await page.evaluate(async () => {
    const faces = [...document.fonts];
    await Promise.all(faces.map((f) => f.load().catch(() => undefined)));
    await document.fonts.ready;
    return faces.map((f) => ({ family: f.family.replace(/["']/g, ''), status: f.status }));
  });
  const ours = state.filter((f) => f.family === 'Instrument Sans');
  if (!ours.length || ours.some((f) => f.status !== 'loaded'))
    throw new Error(`Instrument Sans is not loaded: ${JSON.stringify(state)}`);
}

async function act(page: Page, step: Step, quietFor?: number) {
  if ('press' in step) await page.keyboard.press(step.press);
  else if ('type' in step) await page.keyboard.type(step.type);
  else if ('hover' in step) await part(page, step.hover).hover();
  else if ('waitFor' in step) await part(page, step.waitFor).waitFor();
  else {
    const right = 'rightClick' in step;
    await part(page, right ? step.rightClick : step.click).click(
      right ? { button: 'right' } : undefined
    );
  }
  await settle(page, quietFor);
}

/** The frame's tree without what floats in it, then the tree of each floating thing. */
async function ariaOf(page: Page, root = 'dialog') {
  const frame = page.locator(`[data-part="${root}"]`).filter({ visible: true }).first();
  const hide = (on: boolean) =>
    frame.evaluate((e, on) => {
      for (const layer of e.querySelectorAll('[data-parity-layer]'))
        if (on) layer.setAttribute('aria-hidden', 'true');
        else layer.removeAttribute('aria-hidden');
    }, on);
  await hide(true);
  const trees = [await frame.ariaSnapshot()];
  await hide(false);
  for (const layer of await page.locator('[data-parity-layer]').all())
    trees.push(await layer.ariaSnapshot());
  // A paragraph is read as its text.
  return trees.join('\n').replace(/- paragraph:/g, '- text:');
}

interface Side {
  driver: Driver;
  context: BrowserContext;
  page: Page;
  snapshot: Snapshot;
  /** Steps that broke their promise to change the screen, or not to. */
  idle: [string, string][];
  problems: string[];
}

async function runSide(
  browser: Browser,
  driver: Driver,
  scenario: Scenario,
  env: Env
): Promise<Side> {
  const viewport = VIEWPORTS[env.size];
  const context = await browser.newContext({
    viewport,
    colorScheme: env.theme,
    reducedMotion: 'reduce',
    timezoneId: 'UTC',
    locale: 'en-US',
  });
  try {
    context.setDefaultTimeout(10_000);
    const problems: string[] = [];
    await context.route(/^(?!file:|data:|blob:|about:)/, (route) => {
      const url = route.request().url();
      // The extension's test page is served locally; anything else is a fault.
      if (/^(?:https?:\/\/(?:localhost|127\.0\.0\.1)[:/]|chrome-extension:)/.test(url))
        return route.continue();
      problems.push(`asked the network for ${url}`);
      return route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') problems.push(m.text());
    });
    await page.clock.setFixedTime(NOW);
    await driver.open(page, env);
    await loadFonts(page);
    await settle(page, driver.quietFor);
    const read = async () => {
      const options = { root: driver.root ?? scenario.root, parts: scenario.parts };
      const found = await page.evaluate(measure, options);
      return { ...found, aria: await ariaOf(page, found.root) };
    };
    // Pixels, as they are quick to take and are exactly what a person sees change.
    const look = () => page.screenshot({ type: 'jpeg', quality: 80 });
    const idle: [string, string][] = [];
    let shown = scenario.steps.length + (driver.after?.length ?? 0) ? await look() : undefined;
    let last: Step | undefined;
    for (const step of [...scenario.steps, ...(driver.after ?? [])]) {
      last = step;
      await act(page, step, driver.quietFor);
      const now = await look();
      const same = !!shown?.equals(now);
      shown = now;
      const { noChange, ...what } = step;
      if (same && !noChange && !('waitFor' in step))
        idle.push(['a change on screen', `the same screen after ${JSON.stringify(what)}`]);
      else if (!same && noChange !== undefined)
        idle.push([`no change, as ${noChange}`, `a change after ${JSON.stringify(what)}`]);
    }
    // Park the pointer, so the two sides do not differ by where a click left it.
    if (last && ('click' in last || 'rightClick' in last)) {
      await page.mouse.move(viewport.width - 1, viewport.height - 1);
      await settle(page, driver.quietFor);
    }
    const snapshot = await read();
    return { driver, context, page, snapshot, idle, problems };
  } catch (e) {
    await context.close();
    throw new Error(`${driver.name}, ${scenario.name}, ${env.size} ${env.theme}: ${e}`);
  }
}

/** What the scenario itself promises, checked on each side on its own. */
function broken(scenario: Scenario, side: Side): Difference[] {
  const want = scenario.expect ?? {};
  const got = side.snapshot;
  const out: Difference[] = [];
  const fail = (property: string, expected: string, actual: string) =>
    out.push({ kind: 'expect', part: side.driver.name, property, expected, actual });
  if (want.rows?.some((r, i) => got.rows[i] !== r))
    fail('rows', want.rows.join(' | '), got.rows.slice(0, want.rows.length).join(' | '));
  if (want.focus !== undefined && got.focus.part !== want.focus)
    fail('focus', want.focus, got.focus.part);
  if (want.highlight !== undefined && got.highlight !== want.highlight)
    fail('highlight', want.highlight, got.highlight);
  if (want.message) {
    const said = got.parts.filter((p) => p.name === 'message').map((p) => p.text);
    if (!said.some((s) => want.message?.test(s)))
      fail('message', String(want.message), said.join(' | '));
  }
  for (const word of want.words ?? [])
    if (!got.words.includes(word)) fail('word', word, 'not on screen');
  for (const [expected, actual] of side.idle) fail('steps', expected, actual);
  if (!got.parts.length) fail('parts', 'something to compare', 'no named part');
  for (const name of scenario.parts ?? [])
    if (!got.parts.some((p) => p.name === name)) fail('part', name, 'not on screen');
  for (const problem of side.problems) fail('page', 'no error', problem);
  return out;
}

const byPart = ['box', 'style', 'text', 'label', 'count'];

/** What to frame on a picture: each differing part, else whatever shows the difference. */
function toMark(found: Difference[]): string[] {
  const marks = found.flatMap((d) => (d.part && !d.at && byPart.includes(d.kind) ? [d.part] : []));
  for (const d of found) {
    if (d.kind === 'focus') marks.push(':focus');
    if (d.kind === 'highlight') marks.push(':highlight');
    if (d.kind === 'selected') marks.push('row');
    // Plain words outside any part: frame the whole screen.
    if ((d.kind === 'words' || d.kind === 'rows') && !marks.length) marks.push('dialog', 'page');
  }
  return [...new Set(marks)];
}

/** Exact where there is something to look at, small and quick where there is not. */
const shotAs = (found: Difference[]) =>
  found.length ? ({ type: 'png' } as const) : ({ type: 'jpeg', quality: 80 } as const);

/** The screen, with a magenta frame on each thing that differs. */
async function picture(side: Side, found: Difference[]): Promise<Buffer> {
  const boxes = found.flatMap((d) => (d.at ? [d.at] : []));
  await side.page.evaluate(
    ({ marks, boxes, root }) => {
      const origin = [...document.querySelectorAll(`[data-part="${root}"]`)]
        .find((e) => e.checkVisibility())
        ?.getBoundingClientRect();
      const draw = (mark: string, x: number, y: number, w: number, h: number) => {
        const frame = document.body.appendChild(document.createElement('div'));
        frame.dataset.parityMark = mark;
        frame.style.cssText = `position:fixed;z-index:2147483647;pointer-events:none;left:${x}px;top:${y}px;width:${w}px;height:${h}px;box-shadow:inset 0 0 0 2px #ff00d4`;
      };
      for (const b of boxes)
        draw('paint', (origin?.x ?? 0) + b.x, (origin?.y ?? 0) + b.y, b.w, b.h);
      for (const mark of marks) {
        const [, name, index] = /^([a-z-]+)(?:\[(\d+)\])?$/.exec(mark) ?? [];
        let hit: Element[];
        if (mark === ':focus') hit = document.activeElement ? [document.activeElement] : [];
        else if (mark === ':highlight') hit = [...document.querySelectorAll('[data-on]')];
        else {
          const all = [...document.querySelectorAll(`[data-part="${name}"]`)].filter((e) =>
            e.checkVisibility({ opacityProperty: true, visibilityProperty: true })
          );
          hit = index === undefined ? all : all.slice(Number(index), Number(index) + 1);
        }
        for (const e of hit) {
          const b = e.getBoundingClientRect();
          draw(mark, b.x, b.y, b.width, b.height);
        }
      }
    },
    { marks: toMark(found), boxes, root: side.snapshot.root }
  );
  const shot = await side.page.screenshot(shotAs(found));
  await side.page.evaluate(() => {
    for (const e of document.querySelectorAll('[data-parity-mark]')) e.remove();
  });
  return shot;
}

/** One picture with the two beside each other, drawn in a page that is open already. */
async function sideBySide(
  page: Page,
  shots: [string, Buffer][],
  found: Difference[]
): Promise<Buffer> {
  const { type } = shotAs(found);
  const data = await page.evaluate(
    async ({ shots, type }) => {
      const bitmaps = await Promise.all(
        shots.map(async ([, base64]) => {
          const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
          return createImageBitmap(new Blob([bytes]));
        })
      );
      const gap = 12;
      const top = 28;
      const canvas = new OffscreenCanvas(
        bitmaps.reduce((n, b) => n + b.width + gap, -gap),
        top + Math.max(...bitmaps.map((b) => b.height))
      );
      const to = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
      to.fillStyle = '#888';
      to.fillRect(0, 0, canvas.width, canvas.height);
      let x = 0;
      for (const [i, bitmap] of bitmaps.entries()) {
        to.fillStyle = '#fff';
        to.fillRect(x, 0, bitmap.width, top);
        to.fillStyle = '#000';
        to.font = '14px sans-serif';
        to.fillText(shots[i]?.[0] ?? '', x + 8, 19);
        to.drawImage(bitmap, x, top);
        x += bitmap.width + gap;
      }
      const blob = await canvas.convertToBlob({ type: `image/${type}`, quality: 0.8 });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let text = '';
      for (let i = 0; i < bytes.length; i += 0x8000)
        text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(text);
    },
    { shots: shots.map(([name, shot]) => [name, shot.toString('base64')] as const), type }
  );
  return Buffer.from(data, 'base64');
}

export interface Run {
  reference: Driver;
  candidate?: Driver;
  scenario: Scenario;
  env: Env;
  /** Default: the list in the screens file. */
  allowed?: unknown[];
  /** How the two are held against each other. Default: everything, with the same sample data. */
  comparing?: (expected: Snapshot, actual: Snapshot) => Difference[];
}

/** Every difference that fails the scenario. Pictures are attached whatever the outcome. */
export async function runScenario(
  browser: Browser,
  testInfo: TestInfo,
  { reference, candidate, scenario, env, allowed, comparing = compare }: Run
): Promise<Difference[]> {
  const sides: Side[] = [];
  try {
    // At once: most of a side's time is spent waiting for the page to be still.
    const loads = await Promise.allSettled(
      [reference, candidate].flatMap((d) => (d ? [runSide(browser, d, scenario, env)] : []))
    );
    for (const load of loads) if (load.status === 'fulfilled') sides.push(load.value);
    const failed = loads.find((load) => load.status === 'rejected');
    if (failed) throw failed.reason;
    const [first, second] = sides as [Side, Side | undefined];
    const list = allowed ?? JSON.parse(readFileSync(LIST, 'utf8')).allowedDifferences;
    const compared = second ? comparing(first.snapshot, second.snapshot) : [];
    // A difference is only allowed for the pair of sides; promises and stale files never are.
    const { left, unused } = applyAllowed(
      scenario.name,
      compared,
      list as Parameters<typeof applyAllowed>[2],
      env
    );
    const found: Difference[] = [...left, ...sides.flatMap((s) => broken(scenario, s))];
    // An entry that outlives its difference would hide the next one.
    if (second)
      for (const d of unused)
        found.push({
          kind: 'stale',
          part: d.part,
          property: d.property,
          expected: `the allowed ${d.kind} difference “${d.expected}” / “${d.actual}”`,
          actual: 'no such difference: take the entry out',
        });
    for (const side of sides) {
      const stale = side.driver.stale?.();
      if (stale)
        found.push({ kind: 'fingerprint', expected: 'the recorded sha256', actual: stale });
    }

    const shots: [string, Buffer][] = [];
    for (const [i, side] of sides.entries()) {
      const label = `${i ? 'compared' : 'reference'}: ${side.driver.name}`;
      shots.push([label, await picture(side, found)]);
    }
    const id = `${scenario.name} ${env.size} ${env.theme}`;
    const { type } = shotAs(found);
    await testInfo.attach(`${id}.${type}`, {
      body:
        shots.length > 1
          ? await sideBySide(first.page, shots, found)
          : (shots[0] as [string, Buffer])[1],
      contentType: `image/${type}`,
    });
    if (found.length)
      await testInfo.attach(`${id}.txt`, { body: report(found), contentType: 'text/plain' });
    return found;
  } finally {
    await Promise.all(sides.map((s) => s.context.close()));
  }
}
