import { expect, test } from '@playwright/test';
import {
  type Harness,
  type LaunchedExtension,
  launchExtension,
  openHarness,
} from './support/extension-fixture';
import { type LocalSite, startLocalSite } from './support/local-site';
import { TAGGED_EXTENSION } from './support/tagged-fixtures';

/**
 * Tagged M2b-1 acceptance: per-site rules, private sites, duplicate handling and the keep-loaded
 * memory rule, in real Chromium against the `--mode e2e` build and a local server. Tabs the "user"
 * opens are opened from the harness page (Tagged did not open them); every Tagged action goes
 * through the message API. Site "a" is 127.0.0.1, site "b" is localhost (same server).
 */
test.describe.configure({ mode: 'serial' });

let site: LocalSite;
let launched: LaunchedExtension;
let harness: Harness;
let harnessWindowId: number;

test.beforeAll(async () => {
  site = await startLocalSite();
  launched = await launchExtension(TAGGED_EXTENSION, '', { noViewportEmulation: true });
  try {
    harness = await openHarness(launched.context, launched.extensionId);
    harnessWindowId = await harness.page.evaluate(
      async () => (await chrome.tabs.getCurrent())?.windowId as number
    );
  } catch (error) {
    await launched.close();
    throw error;
  }
});
test.afterAll(async () => {
  await launched?.close();
  await site?.close();
});

const a = (path: string) => `${site.origin}${path}`;
const b = (path: string) => `${site.altOrigin}${path}`;

interface TabInfo {
  id: number;
  windowId: number;
  url: string;
  active: boolean;
  autoDiscardable: boolean;
}
const allTabs = (): Promise<TabInfo[]> =>
  harness.page.evaluate(async () =>
    (await chrome.tabs.query({})).map((t) => ({
      id: t.id as number,
      windowId: t.windowId,
      url: t.url || t.pendingUrl || '',
      active: t.active,
      autoDiscardable: t.autoDiscardable !== false,
    }))
  );
const tabsWith = async (url: string) => (await allTabs()).filter((t) => t.url === url);

async function openTab(url: string, props: { active?: boolean; windowId?: number } = {}) {
  const id = await harness.page.evaluate(
    async ([u, p]) =>
      (
        await chrome.tabs.create({
          url: u as string,
          ...(p as { active?: boolean; windowId?: number }),
        })
      ).id as number,
    [url, props] as const
  );
  await expect
    .poll(() => harness.page.evaluate(async (i) => (await chrome.tabs.get(i)).status, id))
    .toBe('complete');
  return id;
}

/** Every tab except the harness's goes, every rule goes, duplicates back to the default. */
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
  for (const r of (await harness.request('sites.list', {})).rules) {
    await harness.request('sites.delete', { id: r.id });
  }
  await harness.request('duplicates.set', { patch: { action: 'flag', match: 'ignore-hash' } });
  for (const s of (await harness.request('snapshots.list', {})).snapshots) {
    await harness.request('snapshots.delete', { id: s.id });
  }
  await harness.page.bringToFront();
}
test.beforeEach(reset);

test('a hostile wildcard pattern cannot wedge the worker (linear matcher, caps)', async () => {
  await harness.request('sites.save', { rule: { pattern: 'a*a*a*a*a*a*a*b.com', private: true } });
  const started = Date.now();
  const r = await harness.request('sites.resolve', {
    url: `https://${'a'.repeat(60)}.com/`,
  });
  expect(r.private).toBe(false);
  expect(Date.now() - started).toBeLessThan(2000);
  // Over the caps is refused with a message, not stored.
  await expect(
    harness.request('sites.save', { rule: { pattern: `${'a*'.repeat(20)}.com` } })
  ).rejects.toBeTruthy();
  // A trailing-dot host is still the same site.
  await harness.request('sites.save', { rule: { pattern: 'localhost', private: true } });
  expect((await harness.request('sites.resolve', { url: 'http://localhost.:1/x' })).private).toBe(
    true
  );
});

test('a rule resolves field by field: the most specific rule wins each field it sets', async () => {
  const broad = await harness.request('sites.save', {
    rule: { pattern: '127.0.0.1', shelf: 'slow', defaultTags: ['site'], memory: 'keep-loaded' },
    description: 'Everything on the local server',
  });
  const narrow = await harness.request('sites.save', {
    rule: { pattern: '127.0.0.1/docs', shelf: 'fast' },
  });
  const r = await harness.request('sites.resolve', { url: a('/docs/page') });
  expect(r.fields).toMatchObject({ shelf: 'fast', defaultTags: ['site'], memory: 'keep-loaded' });
  expect(r.sources).toMatchObject({ shelf: narrow.rule.id, defaultTags: broad.rule.id });
  expect(r.matched.map((m) => m.pattern)).toEqual(['127.0.0.1/docs', '127.0.0.1', '*.*']); // the built-in pack matches too
  const other = await harness.request('sites.resolve', { url: a('/elsewhere') });
  expect(other.fields.shelf).toBe('slow');
  const none = await harness.request('sites.resolve', { url: b('/x') });
  expect(none.fields.shelf).toBe('default');
  // The built-in pack sorts first (createdAt 0) and carries no description; the saved rule does.
  const broadAgain = (await harness.request('sites.list', {})).rules.find(
    (r: { pattern: string }) => r.pattern === '127.0.0.1'
  );
  expect(broadAgain?.description).toBeTruthy();
});

test('private site: stash window leaves it open and says so; it is absent from search, the omnibox and snapshots', async () => {
  await harness.request('sites.markPrivate', { url: a('/secret') });
  const secretUrl = a('/secret-inbox');
  const secret = await openTab(secretUrl);
  await openTab(b('/public-1'));
  await openTab(b('/public-2'));

  // Search: the private open tab is not listed, the public ones are.
  const q = await harness.request('palette.query', { input: '' });
  const urls = q.results.flatMap((x) => (x.kind === 'tab' ? [x.tab.url] : []));
  expect(urls).toContain(b('/public-1'));
  expect(urls).not.toContain(secretUrl);
  const omni = await harness.omniboxQuery('secret');
  expect(JSON.stringify(omni)).not.toContain('secret-inbox');

  // A snapshot never holds it.
  await harness.request('commands.run', { id: 'snapshot-now' });
  const { snapshots } = await harness.request('snapshots.list', {});
  const { snapshot } = await harness.request('snapshots.get', { id: snapshots[0]?.id as string });
  const held = snapshot.windows.flatMap((w) => w.tabs.map((t) => t.url));
  expect(held).toContain(b('/public-1'));
  expect(held).not.toContain(secretUrl);

  // Direct stash refuses.
  const direct = await harness.request('stash.tabs', { tabIds: [secret] });
  expect(direct.stashed).toBe(0);
  expect(direct.summary).toMatch(/private/);

  // Stash window: public tabs stashed, the private one left open, and the toast says so.
  const r = await harness.request('commands.run', { id: 'stash-window' });
  expect(r.summary).toMatch(/Stashed 2 · left 1 private tab open/);
  expect(await tabsWith(secretUrl)).toHaveLength(1);
  expect(await tabsWith(b('/public-1'))).toHaveLength(0);
});

test('duplicates, default flag: both tabs are marked "dup", is:dup finds them, nothing closes', async () => {
  const first = await openTab(b('/dup'), { active: false });
  const second = await openTab(b('/dup#other'));
  await expect
    .poll(async () => {
      const q = await harness.request('palette.query', { input: 'is:dup' });
      return q.results.flatMap((x) => (x.kind === 'tab' ? [x.tab.id] : [])).sort((x, y) => x - y);
    })
    .toEqual([first, second].sort((x, y) => x - y));
  expect(await tabsWith(b('/dup'))).toHaveLength(1);
  expect(await tabsWith(b('/dup#other'))).toHaveLength(1);
});

test('duplicates, jump: the new tab closes and the existing one is brought to the front', async () => {
  await harness.request('duplicates.set', { patch: { action: 'jump' } });
  const existing = await openTab(b('/jump'), { active: false });
  const w2 = await harness.page.evaluate(
    async () => (await chrome.windows.create({ focused: true, url: 'about:blank' })).id as number
  );
  await harness.page.evaluate(
    async ([id, url]) => {
      await chrome.tabs.create({ windowId: id as number, url: url as string, active: true });
    },
    [w2, b('/jump')] as const
  );
  await expect.poll(async () => (await tabsWith(b('/jump'))).length).toBe(1);
  const left = (await tabsWith(b('/jump')))[0];
  expect(left?.id).toBe(existing);
  await expect.poll(async () => (await tabsWith(b('/jump')))[0]?.active).toBe(true);
});

test('duplicates, a site rule overrides the global action (allow on this site)', async () => {
  await harness.request('duplicates.set', { patch: { action: 'jump' } });
  await harness.request('sites.save', {
    rule: { pattern: 'localhost', duplicates: { action: 'allow' } },
  });
  await openTab(b('/allowed'), { active: false });
  await openTab(b('/allowed'));
  await harness.page.waitForTimeout(1500); // nothing should happen; give the worker time to (not) act
  expect(await tabsWith(b('/allowed'))).toHaveLength(2);
});

test('memory keep-loaded sets autoDiscardable:false while the rule exists, and restores it when removed', async () => {
  const rule = await harness.request('sites.save', {
    rule: { pattern: '127.0.0.1/keep', memory: 'keep-loaded' },
  });
  const kept = await openTab(a('/keep/page'), { active: false });
  const plain = await openTab(a('/plain'), { active: false });
  await expect
    .poll(async () => (await allTabs()).find((t) => t.id === kept)?.autoDiscardable)
    .toBe(false);
  expect((await allTabs()).find((t) => t.id === plain)?.autoDiscardable).toBe(true);
  await harness.request('sites.delete', { id: rule.rule.id });
  await expect
    .poll(async () => (await allTabs()).find((t) => t.id === kept)?.autoDiscardable)
    .toBe(true);
});

test('a page Tagged opens itself on top of an open copy (Cmd+Enter, new tab) is never treated as a duplicate', async () => {
  // `results.open` with `newTab` deliberately opens a second copy of a tab that is already open.
  // Without the "Tagged opened it" exemption, `jump` would close the new tab and `close-old` the
  // original. (A snapshot restore cannot do this: it skips URLs that are already open.)
  for (const action of ['jump', 'close-old'] as const) {
    await harness.request('duplicates.set', { patch: { action } });
    const url = b(`/self-open-${action}`);
    const original = await openTab(url, { active: false });
    const opened = await harness.request('results.open', {
      target: { kind: 'tab', tabId: original },
      newTab: true,
    });
    expect(opened.tabId).not.toBe(original);
    await harness.page.waitForTimeout(1500); // the engine had every chance to close something
    expect((await tabsWith(url)).map((t) => t.id).sort()).toEqual([original, opened.tabId].sort());
  }
  // The control: the same duplicate opened by "the user" (not through Tagged) IS handled.
  await harness.request('duplicates.set', { patch: { action: 'jump' } });
  const url = b('/user-open');
  await openTab(url, { active: false });
  await harness.page.evaluate(async (u) => {
    await chrome.tabs.create({ url: u, active: true });
  }, url);
  await expect.poll(async () => (await tabsWith(url)).length).toBe(1);
});
