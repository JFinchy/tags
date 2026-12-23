import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import {
  type Harness,
  type LaunchedExtension,
  launchExtension,
  openHarness,
} from './support/extension-fixture';
import { type LocalSite, startLocalSite } from './support/local-site';
import { TAGGED_EXTENSION, TAGGED_EXTENSION_PATH } from './support/tagged-fixtures';

/**
 * Tagged M3-1 acceptance (§7.6 `!` mode, §7.13/§7.15 compare, §7.2/§3.8 profiles): switch a
 * real tab's environment, toggle a query preset, compare two environments in windows, and apply
 * a storage/auth profile on localhost, including the denied-before-grant path.
 *
 * Tabs the "user" opens are opened from the harness page (or Playwright, when the test needs the
 * page handle) and every Tagged action goes through the message API. Profiles, and one
 * environment and preset, are created through the Settings → Developer card. The switch/preset/compare tests seed the
 * IndexedDB v9 tables directly for fixed ids (`dev.list` runs first in `beforeAll` so Dexie has
 * built the schema); creating them through the card has its own test.
 */
test.describe.configure({ mode: 'serial' });

let site: LocalSite;
let launched: LaunchedExtension;
let harness: Harness;
let harnessWindowId: number;
/** Inside the headless screen: Chrome refuses tile bounds that are less than half visible. */
const windowBounds = { left: 0, top: 0, width: 800, height: 600 };

test.beforeAll(async () => {
  site = await startLocalSite();
  // Without this Playwright resizes the window a tile has just made back to 1280x720, at random.
  launched = await launchExtension(TAGGED_EXTENSION, '', { noViewportEmulation: true });
  try {
    harness = await openHarness(launched.context, launched.extensionId);
    harnessWindowId = await harness.page.evaluate(
      async () => (await chrome.tabs.getCurrent())?.windowId as number
    );
    // Opens the IndexedDB at v9 (all migrations) before any raw seeding connection appears.
    await harness.request('dev.list', { filter: '' });
  } catch (error) {
    await launched.close();
    throw error;
  }
});
test.afterAll(async () => {
  await launched?.close();
  await site?.close();
});

interface TabInfo {
  id: number;
  windowId: number;
  index: number;
  url: string;
}
const allTabs = (): Promise<TabInfo[]> =>
  harness.page.evaluate(async () =>
    (await chrome.tabs.query({})).map((t) => ({
      id: t.id as number,
      windowId: t.windowId,
      index: t.index,
      url: t.url || t.pendingUrl || '',
    }))
  );

async function openTab(url: string, props: { active?: boolean } = {}) {
  const id = await harness.page.evaluate(
    async ([u, p]) =>
      (await chrome.tabs.create({ url: u as string, ...(p as { active?: boolean }) })).id as number,
    [url, props] as const
  );
  await expect
    .poll(() => harness.page.evaluate(async (i) => (await chrome.tabs.get(i)).status, id))
    .toBe('complete');
  return id;
}

const tabUrl = (id: number): Promise<string> =>
  harness.page.evaluate(async (i) => (await chrome.tabs.get(i)).url ?? '', id);

interface SeedDev {
  environments?: Array<{ id: string; label: string; origin: string }>;
  presets?: Array<{ id: string; name: string; params: Record<string, string> }>;
}

/** Plants rows straight into the v9 tables (there is no create message for these two kinds). */
async function seedDev(seed: SeedDev) {
  await harness.page.evaluate(async (s) => {
    const open = () =>
      new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('tagged');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    const db = await open();
    if (db.version < 9 || !db.objectStoreNames.contains('devEnvironments')) {
      const version = db.version;
      db.close();
      throw new Error(`tagged DB is not at v9 (version ${version}); run dev.list first`);
    }
    const tx = db.transaction(['devEnvironments', 'queryPresets'], 'readwrite');
    const now = Date.now();
    for (const [i, e] of (s.environments ?? []).entries()) {
      tx.objectStore('devEnvironments').put({ ...e, createdAt: now + i });
    }
    for (const [i, p] of (s.presets ?? []).entries()) {
      tx.objectStore('queryPresets').put({ ...p, createdAt: now + i });
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, seed);
}

/** Every window but the harness's goes, every other tab goes, dev rows and bounds are reset. */
async function reset() {
  await harness.page.evaluate(async (keep) => {
    for (const w of await chrome.windows.getAll()) {
      if (w.id !== keep) await chrome.windows.remove(w.id as number).catch(() => undefined);
    }
    const mine = await chrome.tabs.getCurrent();
    for (const t of await chrome.tabs.query({ windowId: keep })) {
      if (t.id !== mine?.id) await chrome.tabs.remove(t.id as number).catch(() => undefined);
    }
  }, harnessWindowId);
  await harness.page.evaluate(async () => {
    const db: IDBDatabase = await new Promise((resolve, reject) => {
      const req = indexedDB.open('tagged');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const tx = db.transaction(['devEnvironments', 'queryPresets', 'authProfiles'], 'readwrite');
    tx.objectStore('devEnvironments').clear();
    tx.objectStore('queryPresets').clear();
    tx.objectStore('authProfiles').clear();
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
  await harness.page.evaluate(
    async ([id, b]) => {
      await chrome.windows
        .update(id as number, {
          state: 'normal' as const,
          left: (b as typeof windowBounds).left,
          top: (b as typeof windowBounds).top,
          width: (b as typeof windowBounds).width,
          height: (b as typeof windowBounds).height,
        })
        .catch(() => undefined);
    },
    [harnessWindowId, windowBounds] as const
  );
  await harness.page.bringToFront();
}
test.beforeEach(reset);

const PROFILE_PERMISSIONS = {
  permissions: ['cookies'],
  origins: ['http://localhost/*', 'http://127.0.0.1/*'],
};

async function openSettings(extension: LaunchedExtension) {
  const page = await extension.context.newPage();
  await page.goto(`chrome-extension://${extension.extensionId}/tagged.html#settings`);
  await expect(page.getByTestId('developer-card')).toBeVisible({ timeout: 15_000 });
  return page;
}

test('! environment switch swaps the origin of a real tab, keeping path, query and hash', async () => {
  const target = `${site.origin}/app/deep?x=1#section`;
  const id = await openTab(target);
  await seedDev({ environments: [{ id: 'e-local', label: 'local', origin: site.altOrigin }] });

  // The `!` row list (prefix-ranked) and the no-match state for an unknown `!token`.
  expect(await harness.request('dev.list', { filter: 'loc' })).toEqual({
    items: [{ kind: 'environment', id: 'e-local', name: 'local', detail: site.altOrigin }],
  });
  expect(await harness.request('dev.list', { filter: 'zzz-nothing' })).toEqual({ items: [] });

  const r = await harness.request('dev.run', { kind: 'environment', id: 'e-local' });
  expect(r).toEqual({
    summary: `Switched to local (${site.altOrigin})`,
    outcome: 'switched',
  });
  await expect.poll(() => tabUrl(id)).toBe(`${site.altOrigin}/app/deep?x=1#section`);

  // An unknown environment id is an error, not a silent no-op.
  await expect(
    harness.request('dev.run', { kind: 'environment', id: 'does-not-exist' })
  ).rejects.toBeTruthy();
});

test('! preset toggles its query param on and off, leaving the rest of the query alone', async () => {
  const target = `${site.altOrigin}/page?a=2`;
  const id = await openTab(target);
  await seedDev({ presets: [{ id: 'p-debug', name: 'debug', params: { debug: '1' } }] });

  expect(await harness.request('dev.list', { filter: 'deb' })).toEqual({
    items: [{ kind: 'preset', id: 'p-debug', name: 'debug', detail: 'debug=1' }],
  });

  const on = await harness.request('dev.run', { kind: 'preset', id: 'p-debug' });
  expect(on).toEqual({ summary: 'debug on', outcome: 'on' });
  await expect.poll(() => tabUrl(id)).toBe(`${site.altOrigin}/page?a=2&debug=1`);

  const off = await harness.request('dev.run', { kind: 'preset', id: 'p-debug' });
  expect(off).toEqual({ summary: 'debug off', outcome: 'off' });
  await expect.poll(() => tabUrl(id)).toBe(target);
});

test('compare environments opens the same path on the other origin, tiled in two windows', async () => {
  const target = `${site.origin}/cmp/path?q=1`;
  const id = await openTab(target);
  await seedDev({ environments: [{ id: 'e-other', label: 'other', origin: site.altOrigin }] });

  // The split branch (chrome.tabs.createSplit, Chrome 155+) is unit-tested through the fake;
  // this Chromium may or may not have it, so assert the branch the browser actually takes.
  const hasSplit = await harness.page.evaluate(
    () => typeof (chrome.tabs as { createSplit?: unknown }).createSplit === 'function'
  );
  // The window Playwright opens is wider than the headless screen (800×600), and Chrome refuses
  // to tile a half that would be mostly off it. Fit the window to the screen first.
  await harness.page.evaluate(
    async ([id, b]) => {
      await chrome.windows.update(id as number, b as chrome.windows.UpdateInfo);
    },
    [harnessWindowId, windowBounds] as const
  );
  await expect
    .poll(() => harness.page.evaluate(async () => (await chrome.windows.getCurrent()).width))
    .toBe(windowBounds.width);
  const before = await harness.page.evaluate(async () => {
    const w = await chrome.windows.getCurrent();
    return {
      id: w.id as number,
      left: w.left ?? 0,
      top: w.top ?? 0,
      width: w.width ?? 1280,
      height: w.height ?? 720,
    };
  });

  const r = await harness.request('dev.compare', { id: 'e-other' });

  if (hasSplit) {
    expect(r).toEqual({ summary: 'Comparing with other side by side', mode: 'split' });
    const tabs = (await allTabs()).filter((t) => t.windowId === before.id);
    const urls = tabs.sort((a, b) => a.index - b.index).map((t) => t.url);
    const sourceAt = urls.indexOf(target);
    expect(sourceAt).toBeGreaterThanOrEqual(0);
    expect(urls[sourceAt + 1]).toBe(`${site.altOrigin}/cmp/path?q=1`);
    await expect
      .poll(async () => (await allTabs()).filter((t) => t.windowId !== before.id).length)
      .toBe(0);
  } else {
    expect(r).toEqual({ summary: 'Comparing with other in tiled windows', mode: 'tiled' });
    const half = Math.floor(before.width / 2);
    const windows = await harness.page.evaluate(async () =>
      (await chrome.windows.getAll()).map((w) => ({
        id: w.id as number,
        left: w.left ?? 0,
        top: w.top ?? 0,
        width: w.width ?? 0,
        height: w.height ?? 0,
      }))
    );
    expect(windows).toHaveLength(2);
    const source = windows.find((w) => w.id === before.id);
    const other = windows.find((w) => w.id !== before.id);
    expect(source).toBeTruthy();
    expect(other).toBeTruthy();
    // Left half: the original window, same origin, untouched URL. Right half: the other origin.
    expect(source).toMatchObject({ left: before.left, top: before.top });
    expect(other).toMatchObject({
      left: before.left + half,
      top: before.top,
      height: before.height,
    });
    // Linux headless tiles to the exact halves. macOS Chrome will not make a window narrower than
    // 500px, so there a smaller half comes out wider and the two overlap. That minimum is briefly a
    // few px more on a window whose toolbar is still changing (501 to 520 seen): a range there only.
    const widths = [
      [source, half],
      [other, before.width - half],
    ] as const;
    for (const [w, wanted] of widths) {
      if (process.platform === 'darwin' && wanted < 500) {
        expect(w?.width).toBeGreaterThanOrEqual(500);
        expect(w?.width).toBeLessThanOrEqual(540);
      } else {
        expect(w?.width).toBe(wanted);
      }
    }
    // They overlap by no more than what the left window has over its half.
    const overlap = (source?.left ?? 0) + (source?.width ?? 0) - (other?.left ?? 0);
    expect(overlap).toBeLessThanOrEqual((source?.width ?? 0) - half);
    expect(await tabUrl(id)).toBe(target);
    const otherTabs = (await allTabs()).filter((t) => t.windowId === (other?.id as number));
    expect(otherTabs.map((t) => t.url)).toEqual([`${site.altOrigin}/cmp/path?q=1`]);
  }
});

test('storage/auth profile: refused without profile access, nothing injected', async () => {
  const settings = await openSettings(launched);
  const card = settings.getByTestId('developer-card');
  await card.getByLabel('Name').fill('e2e');
  await card.getByLabel('Pattern').fill('http://localhost/*');
  await card.getByLabel('localStorage (optional JSON)').fill('{"tagged_e2e":"yes"}');
  await card.getByRole('button', { name: 'Add profile' }).click();
  await expect(card.getByTestId('profile-e2e')).toBeVisible({ timeout: 15_000 });
  // Never granted at install, and rendering the card asks for nothing (§7.2).
  await expect(card.getByRole('checkbox', { name: /Profile access/ })).not.toBeChecked();
  expect(await settings.evaluate((p) => chrome.permissions.contains(p), PROFILE_PERMISSIONS)).toBe(
    false
  );
  await settings.close();

  const { items } = await harness.request('dev.list', { filter: 'e2e' });
  const profile = items.find((p) => p.kind === 'profile');
  const page = await launched.context.newPage();
  await page.goto(`${site.altOrigin}/profile-page`);
  const denied = await harness.request('dev.run', { kind: 'profile', id: profile?.id as string });
  expect(denied).toMatchObject({ outcome: 'denied', missing: 'host' });
  expect(await page.evaluate(() => window.localStorage.getItem('tagged_e2e'))).toBeNull();
});

test('the card creates an environment and a preset, and #dev finds the environment origin', async () => {
  const settings = await launched.context.newPage();
  await settings.goto(`chrome-extension://${launched.extensionId}/tagged.html#settings`);
  const card = settings.getByTestId('developer-card');
  await expect(card).toBeVisible({ timeout: 15_000 });

  await card.getByLabel('Environment label').fill('e2e-env');
  await card.getByLabel('Environment origin').fill(site.altOrigin);
  await card.getByRole('button', { name: 'Add environment' }).click();
  await expect(card.getByTestId('environment-e2e-env')).toBeVisible({ timeout: 15_000 });
  await card.getByLabel('Preset title').fill('e2e-preset');
  await card.getByLabel('Preset query').fill('debug=1');
  await card.getByRole('button', { name: 'Add preset' }).click();
  await expect(card.getByTestId('preset-e2e-preset')).toBeVisible({ timeout: 15_000 });
  await settings.close();

  await openTab(`${site.altOrigin}/on-dev`);
  await openTab(`${site.origin}/not-dev`);
  const { results } = await harness.request('palette.query', { input: '#dev ' });
  const urls = results.map((r) => (r.kind === 'tab' ? r.tab.url : ''));
  expect(urls).toContain(`${site.altOrigin}/on-dev`);
  expect(urls).not.toContain(`${site.origin}/not-dev`);
});

/**
 * Headless Chromium has no way to accept the optional-permission prompt (`permissions.request`
 * stays pending), so the granted paths run on a temporary copy of the e2e build whose manifest
 * holds the same two grants up front. The prompt itself is on the manual-testing list.
 */
test.describe('with profile access granted', () => {
  let dir: string;
  let granted: LaunchedExtension;
  let worker: Harness;

  test.beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'tagged-m3-'));
    await cp(TAGGED_EXTENSION_PATH, dir, { recursive: true });
    const manifestPath = path.join(dir, 'manifest.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    manifest.permissions.push(...PROFILE_PERMISSIONS.permissions);
    manifest.optional_permissions = ['notifications'];
    manifest.host_permissions = PROFILE_PERMISSIONS.origins;
    delete manifest.optional_host_permissions;
    await writeFile(manifestPath, JSON.stringify(manifest));
    granted = await launchExtension({ ...TAGGED_EXTENSION, extensionPath: dir }, '');
    worker = await openHarness(granted.context, granted.extensionId);
  });
  test.afterAll(async () => {
    await granted?.close();
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  // The general contract run has no host access; this build does, so the case runs in full.
  test('contract: documentId targeting with host access', async () => {
    const outcome = await worker.runContractCase(
      'scripting.executeScript targets one documentId, which a navigation retires',
      { a: site.origin, b: site.altOrigin }
    );
    expect(outcome, outcome.ok ? undefined : outcome.error).toEqual({ ok: true });
  });

  test('a profile writes localStorage and cookies into a localhost page', async () => {
    const settings = await openSettings(granted);
    const card = settings.getByTestId('developer-card');
    await expect(card.getByRole('checkbox', { name: /Profile access/ })).toBeChecked();
    await card.getByLabel('Name').fill('e2e');
    await card.getByLabel('Pattern').fill('http://localhost/*');
    await card.getByLabel('localStorage (optional JSON)').fill('{"tagged_e2e":"yes"}');
    await card.getByLabel('Cookies (optional JSON)').fill('{"e2e_cookie":"v1"}');
    await card.getByRole('button', { name: 'Add profile' }).click();
    await expect(card.getByTestId('profile-e2e')).toBeVisible({ timeout: 15_000 });
    await settings.close();

    const page = await granted.context.newPage();
    await page.goto(`${site.altOrigin}/profile-page`);
    const { items } = await worker.request('dev.list', { filter: 'e2e' });
    const applied = await worker.request('dev.run', {
      kind: 'profile',
      id: items[0]?.id as string,
    });
    expect(applied).toEqual({
      summary: `Applied e2e to ${site.altOrigin} (1 localStorage, 1 cookies).`,
      outcome: 'applied',
    });
    expect(await page.evaluate(() => window.localStorage.getItem('tagged_e2e'))).toBe('yes');
    // HttpOnly by default: the page cannot read it, the browser holds it.
    expect(await page.evaluate(() => document.cookie)).not.toContain('e2e_cookie');
    const [cookie] = await granted.context.cookies(site.altOrigin);
    expect(cookie).toMatchObject({
      name: 'e2e_cookie',
      value: 'v1',
      path: '/',
      sameSite: 'Lax',
      httpOnly: true,
      secure: false,
      expires: -1,
    });
  });
});
