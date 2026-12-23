import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import {
  type Harness,
  type LaunchedExtension,
  launchExtension,
  openHarness,
} from './support/extension-fixture';
import { TAGGED_EXTENSION } from './support/tagged-fixtures';

/**
 * Lightening, routing around hand moves, and clearing site data in real Chromium, on local pages.
 * No test can accept a permission prompt, so this loads a COPY of the e2e build whose manifest
 * holds the two optional grants from the start. The product manifest is pinned elsewhere.
 */
test.describe.configure({ mode: 'serial' });

/** Base state hidden, shown only by an entrance animation; a dialog that waits to be told. */
const PAGE = `<!doctype html><meta charset="utf-8"><title>calm</title>
<style>
  @keyframes in { from { opacity: 0 } to { opacity: 1 } }
  #fade { opacity: 0; animation: in 30s 30s forwards }
  #dialog { transition: opacity 30s; opacity: 1 }
  #dialog.closing { opacity: 0 }
  @keyframes show { from, to { opacity: 1 } }
  @keyframes turn { to { transform: rotate(360deg) } }
  #loop, .loop { opacity: 0; animation: show 2s infinite }
  #pseudo::after { content: 'after'; opacity: 0; animation: show 2s infinite }
  #spin { display: inline-block; animation: turn 2s linear infinite }
</style>
<p id="loop">shown only by its loop</p>
<p id="pseudo">before </p>
<div id="spin">*</div>
<p id="fade">content</p>
<div id="dialog">dialog</div>
<video id="decor" muted loop autoplay></video>
<video id="sound" loop></video>
<script>
  window.events = [];
  for (const type of ['animationend', 'transitionend']) {
    document.addEventListener(type, (e) => events.push(type + ':' + e.target.id));
  }
  window.close_ = () => {
    const d = document.getElementById('dialog');
    d.addEventListener('transitionend', () => d.remove(), { once: true });
    d.classList.add('closing');
  };
  // A real video without a fixture file: record a canvas.
  const canvas = Object.assign(document.createElement('canvas'), { width: 32, height: 32 });
  const ctx = canvas.getContext('2d');
  const recorder = new MediaRecorder(canvas.captureStream(25), { mimeType: 'video/webm' });
  const chunks = [];
  let n = 0;
  const draw = setInterval(() => { ctx.fillStyle = n++ % 2 ? 'red' : 'blue'; ctx.fillRect(0, 0, 32, 32); }, 40);
  recorder.ondataavailable = (e) => chunks.push(e.data);
  recorder.onstop = () => {
    clearInterval(draw);
    const url = URL.createObjectURL(new Blob(chunks, { type: 'video/webm' }));
    const decor = document.getElementById('decor');
    decor.muted = true;
    decor.src = url;
    decor.play();
    const sound = document.getElementById('sound');
    sound.src = url;
    sound.play().catch(() => {});
  };
  recorder.start();
  setTimeout(() => recorder.stop(), 1500);
</script>`;

let server: http.Server;
let origin: string;
let dir: string;
let launched: LaunchedExtension;
let harness: Harness;

test.beforeAll(async () => {
  server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(PAGE);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tagged-granted-'));
  fs.cpSync(TAGGED_EXTENSION.extensionPath, dir, { recursive: true });
  const file = path.join(dir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  manifest.host_permissions = ['<all_urls>'];
  manifest.permissions.push('browsingData');
  fs.writeFileSync(file, JSON.stringify(manifest));
  launched = await launchExtension({ ...TAGGED_EXTENSION, extensionPath: dir }, '', {
    noViewportEmulation: true,
  });
  harness = await openHarness(launched.context, launched.extensionId);
  // The host's own free memory must not decide whether low power can be switched off.
  await harness.perfMemory({ capacity: 8e9, availableCapacity: 4e9 });
});
test.afterAll(async () => {
  await launched?.close();
  server?.closeAllConnections();
  server?.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

/** A background tab on the test page, once its video is playing. */
async function openBackground(name: string): Promise<{ id: number; page: Page }> {
  const url = `${origin}/${name}`;
  const opened = launched.context.waitForEvent('page');
  const id = await harness.page.evaluate(
    async (u) => (await chrome.tabs.create({ url: u, active: false })).id as number,
    url
  );
  const page = await opened;
  await page.waitForLoadState('load');
  // Playwright tells every page it is visible, even a background tab. Say otherwise in the
  // extension's own world, which is where the page function reads it.
  await harness.page.evaluate(
    (tabId) =>
      chrome.scripting.executeScript({
        target: { tabId },
        func: () => {
          Object.defineProperty(document, 'visibilityState', { get: () => 'hidden' });
        },
      }),
    id
  );
  await expect.poll(() => paused(page, 'decor')).toBe(false);
  return { id, page };
}
const paused = (page: Page, id: string) =>
  page.evaluate((i) => (document.getElementById(i) as HTMLVideoElement).paused, id);
const lit = (page: Page) =>
  page.evaluate(() => document.documentElement.hasAttribute('data-tagged-calm'));
const opacity = (page: Page, id: string) =>
  page.evaluate((i) => getComputedStyle(document.getElementById(i) as Element).opacity, id);

async function lowPower(on: boolean) {
  await harness.request('performance.lowPower', { on });
}
async function lighten() {
  await harness.request('performance.set', {
    patch: { lowPower: { lightenPages: true, cpuThreshold: 'off', battery: 'off' } },
  });
  // Past the five minutes in which a tab counts as just looked at.
  await harness.setNow(Date.now() + 6 * 60_000);
  await lowPower(true);
}

test('lighter pages show their content, finish their dialogs and pause only silent video', async () => {
  const { page } = await openBackground('fade');
  expect(await opacity(page, 'fade')).toBe('0');
  await lighten();
  await expect.poll(() => lit(page)).toBe(true);
  // A 30s entrance after a 30s delay is at its end state at once, and says so.
  await expect.poll(() => opacity(page, 'fade')).toBe('1');
  await expect
    .poll(() => page.evaluate(() => (window as any).events))
    .toContain('animationend:fade');
  await page.evaluate(() => (window as any).close_());
  await expect.poll(() => page.locator('#dialog').count()).toBe(0);
  await expect.poll(() => paused(page, 'decor')).toBe(true);
  expect(await paused(page, 'sound')).toBe(false);

  await lowPower(false);
  await expect.poll(() => lit(page)).toBe(false);
  await expect.poll(() => paused(page, 'decor')).toBe(false);
  await page.close();
});

test('a loop that is all that shows something keeps running; a spinner stops', async () => {
  const { page } = await openBackground('loop');
  const iterations = (id: string) =>
    page.evaluate(
      (i) => getComputedStyle(document.getElementById(i) as Element).animationIterationCount,
      id
    );
  const after = () =>
    page.evaluate(
      () => getComputedStyle(document.getElementById('pseudo') as Element, '::after').opacity
    );
  await lighten();
  await expect.poll(() => lit(page)).toBe(true);
  // One that only starts once the page is already lighter.
  await page.evaluate(() => {
    const late = Object.assign(document.createElement('p'), { id: 'late', className: 'loop' });
    late.textContent = 'late';
    document.body.append(late);
  });
  await expect.poll(() => iterations('spin')).toBe('1');
  // The late one is spared by its `animationstart`, which is only delivered on a frame: wait for
  // that rather than for a time, which a slow machine outlasts before the first frame.
  await expect.poll(() => opacity(page, 'late')).toBe('1');
  // Past any one-off end state: still shown on several later frames.
  for (let n = 0; n < 3; n += 1) {
    await page.waitForTimeout(150);
    expect(await opacity(page, 'loop')).toBe('1');
    expect(await opacity(page, 'late')).toBe('1');
    expect(await after()).toBe('1');
  }

  await lowPower(false);
  await expect.poll(() => lit(page)).toBe(false);
  await expect.poll(() => iterations('spin')).toBe('infinite');
  expect(await page.locator('[data-tagged-calm-loop], [data-tagged-calm-loop-after]').count()).toBe(
    0
  );
  await page.close();
});

test('revoking all-sites access in Chrome undoes open pages and switches lightening off', async () => {
  const { page } = await openBackground('revoke');
  await lighten();
  await expect.poll(() => paused(page, 'decor')).toBe(true);
  const settings = await launched.context.newPage();
  await settings.goto('chrome://extensions');
  await settings.evaluate(
    (extensionId) =>
      (chrome as any).developerPrivate.updateExtensionConfiguration({
        extensionId,
        hostAccess: 'ON_CLICK',
      }),
    launched.extensionId
  );
  await settings.close();
  await expect
    .poll(() =>
      harness.page.evaluate(() => chrome.permissions.contains({ origins: ['<all_urls>'] }))
    )
    .toBe(false);
  await expect.poll(() => lit(page)).toBe(false);
  await expect.poll(() => paused(page, 'decor')).toBe(false);
  await expect
    .poll(async () => (await harness.request('performance.get', {})).view.settings.lowPower)
    .toMatchObject({ lightenPages: false });
  await lowPower(false);
  await page.close();
});

test('a lightened page undoes itself when Tagged goes away', async () => {
  const restore = await launched.context.newPage();
  await restore.goto('chrome://extensions');
  await restore.evaluate(
    (extensionId) =>
      (chrome as any).developerPrivate.updateExtensionConfiguration({
        extensionId,
        hostAccess: 'ON_ALL_SITES',
      }),
    launched.extensionId
  );
  const { page } = await openBackground('gone');
  await lighten();
  await expect.poll(() => paused(page, 'decor')).toBe(true);
  await restore.evaluate(
    (id) => (chrome as any).management.setEnabled(id, false),
    launched.extensionId
  );
  await expect.poll(() => lit(page), { timeout: 20_000 }).toBe(false);
  await expect.poll(() => paused(page, 'decor')).toBe(false);
  await restore.close();
});
