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
 * Tagged M2b-2 acceptance: tab groups (group by tag, Shelf a group as one unit, suspend collapsed
 * groups) and Snooze, in real Chromium against the `--mode e2e` build and a local server. Time
 * moves with the harness clock (`setNow`); tabs, groups, bookmarks and the journal are real. The
 * notifications permission needs a user gesture, so it is in the manual inbox, not here.
 */
test.describe.configure({ mode: 'serial' });

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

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

const url = (path: string) => `${site.origin}${path}`;

interface TabInfo {
  id: number;
  windowId: number;
  url: string;
  active: boolean;
  groupId: number;
  discarded: boolean;
  pinned: boolean;
  index: number;
}
const allTabs = (): Promise<TabInfo[]> =>
  harness.page.evaluate(async () =>
    (await chrome.tabs.query({})).map((t) => ({
      id: t.id as number,
      windowId: t.windowId,
      url: t.url || t.pendingUrl || '',
      active: t.active,
      groupId: t.groupId,
      discarded: t.discarded === true,
      pinned: t.pinned,
      index: t.index,
    }))
  );
const tabsWith = async (u: string) => (await allTabs()).filter((t) => t.url === u);
const tabExists = async (u: string) => (await tabsWith(u)).length > 0;

async function openTab(u: string, props: { active?: boolean } = { active: false }) {
  const id = await harness.page.evaluate(
    async ([target, p]) =>
      (await chrome.tabs.create({ url: target as string, ...(p as { active?: boolean }) }))
        .id as number,
    [u, props] as const
  );
  await expect
    .poll(() => harness.page.evaluate(async (i) => (await chrome.tabs.get(i)).status, id))
    .toBe('complete');
  await harness.page.bringToFront();
  return id;
}

/** Groups the tabs in the harness window; returns the group id. */
const groupTabs = (ids: number[], title: string, color: string) =>
  harness.page.evaluate(
    async ([tabIds, t, c]) => {
      const g = await chrome.tabs.group({
        tabIds: tabIds as number[],
        createProperties: { windowId: (await chrome.tabs.getCurrent())?.windowId as number },
      });
      await chrome.tabGroups.update(g, { title: t as string, color: c as never });
      return g;
    },
    [ids, title, color] as const
  );
const groupInfo = (id: number) =>
  harness.page.evaluate(async (g) => {
    const x = await chrome.tabGroups.get(g);
    return { title: x.title ?? '', color: x.color as string, collapsed: x.collapsed };
  }, id);
const allGroups = () =>
  harness.page.evaluate(async () =>
    (await chrome.tabGroups.query({})).map((g) => ({
      id: g.id,
      title: g.title ?? '',
      color: g.color as string,
    }))
  );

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
  for (const s of (await harness.request('snooze.list', {})).snoozes) {
    await harness.request('snooze.cancel', { id: s.id });
  }
  for (const s of (await harness.request('snapshots.list', {})).snapshots) {
    await harness.request('snapshots.delete', { id: s.id });
  }
  await harness.request('shelf.settings.set', { patch: { enabled: false, groups: 'unit' } });
  await harness.request('groups.settings.set', { patch: { suspendCollapsed: 'off' } });
  await harness.setNow(Date.now());
  await harness.page.bringToFront();
}
test.beforeEach(reset);

const localDate = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

test('group by tag: a new group takes the tag name and colour, an existing group and a pinned tab are left alone; Undo ungroups', async () => {
  const tagged1 = url('/gt-1');
  const tagged2 = url('/gt-2');
  const inGroup = url('/gt-existing');
  const pinned = url('/gt-pinned');
  const t1 = await openTab(tagged1);
  const t2 = await openTab(tagged2);
  const existing = await openTab(inGroup);
  const pin = await openTab(pinned);
  await harness.page.evaluate(
    async (id) => void (await chrome.tabs.update(id, { pinned: true })),
    pin
  );
  const existingGroup = await groupTabs([existing], 'Mine', 'pink');
  for (const u of [tagged1, tagged2, inGroup, pinned]) {
    await harness.request('tags.tagPage', { url: u, title: u, tags: ['proj'] });
  }
  const color = (await harness.request('tags.suggest', { prefix: 'proj' }))[0]?.color as string;
  expect(color).toBeTruthy();

  const r = await harness.request('commands.run', { id: 'group-by-tag' });
  expect(r.summary).toMatch(/^Grouped 2 tabs into 1 new group/);
  const tabs = await allTabs();
  const g1 = tabs.find((t) => t.id === t1)?.groupId as number;
  expect(g1).toBeGreaterThan(-1);
  expect(tabs.find((t) => t.id === t2)?.groupId).toBe(g1);
  expect(await groupInfo(g1)).toMatchObject({ title: 'proj', color });
  // The existing group still holds exactly its tab, and keeps its look; the pinned tab is not grouped.
  expect(tabs.find((t) => t.id === existing)?.groupId).toBe(existingGroup);
  expect(await groupInfo(existingGroup)).toMatchObject({ title: 'Mine', color: 'pink' });
  expect(tabs.find((t) => t.id === pin)?.groupId).toBe(-1);

  expect(r.undo?.id).toBeTruthy();
  const undone = await harness.request('tabs.bulkUndo', { id: r.undo?.id as string });
  expect(undone.restored).toBe(2);
  const after = await allTabs();
  expect(after.find((t) => t.id === t1)?.groupId).toBe(-1);
  expect(after.find((t) => t.id === t2)?.groupId).toBe(-1);
  expect(after.find((t) => t.id === existing)?.groupId).toBe(existingGroup);
});

test('Shelf: an idle group goes as one unit into a dated subfolder and Undo brings it back; a group holding the active tab stays', async () => {
  const t0 = Date.now();
  // Low power divides Shelf's idle times by 4 (§7.14); this test asserts the configured ones.
  await harness.request('performance.set', { patch: { lowPower: { mode: 'off' } } });
  await harness.request('shelf.settings.set', { patch: { enabled: true } });
  expect(await harness.runShelfSweep()).toMatchObject({ status: 'grace' });

  const urls = [url('/sg-1'), url('/sg-2')];
  const ids = [await openTab(urls[0] as string), await openTab(urls[1] as string)];
  const idle = await groupTabs(ids, 'Research', 'red');
  const keptUrls = [url('/sg-keep-1'), url('/sg-keep-2')];
  const keptIds = [await openTab(keptUrls[0] as string), await openTab(keptUrls[1] as string)];
  await groupTabs(keptIds, 'In use', 'green');
  // The kept group holds the tab the person is looking at.
  await harness.page.evaluate(
    async (id) => void (await chrome.tabs.update(id, { active: true })),
    keptIds[0] as number
  );

  await harness.setNow(t0);
  await harness.shelfKeepAlive();
  expect(await harness.runShelfSweep()).toMatchObject({ status: 'ok', shelved: 0 });

  const at = t0 + 2 * DAY;
  await harness.setNow(at);
  await harness.shelfKeepAlive();
  const result = await harness.runShelfSweep();
  expect(result).toMatchObject({ status: 'ok', shelved: 2, failed: 0 });
  await expect.poll(() => tabExists(urls[0] as string)).toBe(false);
  expect(await tabExists(urls[1] as string)).toBe(false);
  // The group with the active tab is untouched, exempt tab and all.
  expect(await tabExists(keptUrls[0] as string)).toBe(true);
  expect(await tabExists(keptUrls[1] as string)).toBe(true);

  const state = await harness.shelfState();
  expect(state.log).toHaveLength(1);
  expect(state.log[0]).toMatchObject({ title: 'Research', tabCount: 2 });
  const folder = await harness.page.evaluate(async (id) => {
    const node = (await chrome.bookmarks.get(id))[0];
    const kids = await chrome.bookmarks.getChildren(id);
    return {
      title: node?.title ?? '',
      parentId: node?.parentId,
      urls: kids.map((k) => k.url ?? ''),
    };
  }, state.log[0]?.bookmarkId as string);
  expect(folder.title).toBe(`Research ${localDate(at)}`);
  expect(folder.parentId).toBe(state.shelfFolderId);
  expect(folder.urls).toEqual(urls);

  const undo = await harness.request('shelf.undo', {});
  expect(undo.summary).toMatch(/^Restored group "Research": 2 tabs/);
  const back = (await allTabs())
    .filter((t) => urls.includes(t.url))
    .sort((x, y) => x.index - y.index);
  expect(back.map((t) => t.url)).toEqual(urls);
  expect(new Set(back.map((t) => t.groupId)).size).toBe(1);
  expect(back[0]?.groupId).toBeGreaterThan(-1);
  expect(await groupInfo(back[0]?.groupId as number)).toMatchObject({
    title: 'Research',
    color: 'red',
  });
  await expect
    .poll(() =>
      harness.page.evaluate(
        async (id) =>
          chrome.bookmarks.get(id).then(
            () => true,
            () => false
          ),
        state.log[0]?.bookmarkId as string
      )
    )
    .toBe(false);
  void idle;
});

test('collapsed groups: after the delay the tabs of a collapsed group are discarded; an expanded group is not', async () => {
  await harness.request('groups.settings.set', { patch: { suspendCollapsed: '10m' } });
  const base = Date.now();
  await harness.setNow(base);
  const a = [url('/cg-1'), url('/cg-2')];
  const aIds = [await openTab(a[0] as string), await openTab(a[1] as string)];
  const gA = await groupTabs(aIds, 'Fold', 'blue');
  const b = [url('/cg-3'), url('/cg-4')];
  const bIds = [await openTab(b[0] as string), await openTab(b[1] as string)];
  const gB = await groupTabs(bIds, 'Open', 'cyan');

  await harness.page.evaluate(
    async (g) => void (await chrome.tabGroups.update(g, { collapsed: true })),
    gA
  );
  // The worker heard the collapse (it recorded the time and set the alarm).
  await expect
    .poll(() =>
      launched.worker.evaluate(
        async () => (await chrome.alarms.get('collapsed-groups'))?.scheduledTime ?? 0
      )
    )
    .toBeGreaterThan(0);
  await harness.setNow(base + 9 * MIN);
  expect((await harness.runCollapsedGroups()).suspended).toBe(0);

  await harness.setNow(base + 11 * MIN);
  const run = await harness.runCollapsedGroups();
  expect(run).toMatchObject({ groups: 1, suspended: 2 });
  await expect
    .poll(async () => (await allTabs()).filter((t) => a.includes(t.url) && t.discarded).length)
    .toBe(2);
  expect((await allTabs()).filter((t) => b.includes(t.url) && t.discarded)).toHaveLength(0);
  expect(await groupInfo(gB)).toMatchObject({ collapsed: false });
});

test('snooze: bookmarked before it closes, wakes inactive at the time, and shows in #snoozed meanwhile', async () => {
  const base = Date.now();
  await harness.setNow(base);
  const target = url('/snooze-me');
  const id = await openTab(target);
  const eventsBefore = (await harness.events()).length;
  const wakeAt = base + HOUR;

  const r = await harness.request('snooze.create', { tabIds: [id], wakeAt });
  expect(r.result).toMatchObject({ status: 'snoozed', tabs: 1, wakeAt });
  await expect.poll(() => tabExists(target)).toBe(false);

  // Bookmark first, then the close (§7.16 rule 1), and the page is saved in Tagged.
  const events = (await harness.events()).slice(eventsBefore);
  const created = events.findIndex((e) => e.ev === 'bookmarks.onCreated' && e.url === target);
  const removed = events.findIndex((e) => e.ev === 'tabs.onRemoved' && e.id === String(id));
  expect(created).toBeGreaterThan(-1);
  expect(removed).toBeGreaterThan(created);
  expect((await harness.dump()).bookmarks.map((b) => b.url)).toContain(target);
  const state = await harness.snoozeState();
  expect(state.rows).toHaveLength(1);
  expect(state.rows[0]).toMatchObject({ status: 'sleeping', wakeAt });
  expect(state.alarm?.scheduledTime).toBeGreaterThanOrEqual(wakeAt - 1000);

  // The #snoozed view lists it, with Wake now and Cancel.
  const page = await launched.context.newPage();
  await page.goto(`chrome-extension://${launched.extensionId}/tagged.html#snoozed`);
  await expect(page.getByTestId('snoozed-view')).toBeVisible();
  await expect(page.getByText(/wakes /)).toBeVisible();
  await expect(page.getByRole('button', { name: /Wake now/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Cancel/ })).toBeVisible();
  // The palette finds it with is:snoozed.
  const q = await harness.request('palette.query', { input: 'is:snoozed ' });
  expect(q.results.map((x) => x.key)).toHaveLength(1);
  await page.close();
  await harness.page.bringToFront();

  // Not yet.
  await harness.setNow(base + 59 * MIN);
  expect((await harness.runSnoozeWake()).woken).toBe(0);
  expect(await tabExists(target)).toBe(false);

  // At the time it comes back: in the background, discarded (lazy), once.
  await harness.setNow(base + HOUR + MIN);
  const woke = await harness.runSnoozeWake();
  expect(woke).toMatchObject({ woken: 1, reopened: 1 });
  await expect.poll(async () => (await tabsWith(target)).length).toBe(1);
  const back = (await tabsWith(target))[0];
  expect(back?.active).toBe(false);
  await expect.poll(async () => (await tabsWith(target))[0]?.discarded).toBe(true);
  expect((await harness.runSnoozeWake()).woken).toBe(0);
  expect(await tabsWith(target)).toHaveLength(1);
  expect((await harness.dump()).bookmarks.map((b) => b.url)).toContain(target); // the bookmark stays
  expect((await harness.request('snooze.list', {})).snoozes).toHaveLength(0);
});

test('snooze: several tabs wake together; a private site is refused and stays open (shared groups and group recreation are unit-tested)', async () => {
  const base = Date.now();
  await harness.setNow(base);
  const urls = [url('/sn-g-1'), url('/sn-g-2')];
  const ids = [await openTab(urls[0] as string), await openTab(urls[1] as string)];
  const g = await groupTabs(ids, 'Later', 'purple');
  void g;
  // `scope: group` resolves the palette's own tab, which is the harness page: snooze by tab ids for the group's tabs
  const create = await harness.request('snooze.create', { tabIds: ids, wakeAt: base + HOUR });
  expect(create.result).toMatchObject({ status: 'snoozed', tabs: 2 });
  await harness.setNow(base + HOUR + MIN);
  expect(await harness.runSnoozeWake()).toMatchObject({ woken: 1, reopened: 2 });
  await expect
    .poll(async () => (await allTabs()).filter((t) => urls.includes(t.url)).length)
    .toBe(2);
  const mine = (await allTabs()).filter((t) => urls.includes(t.url));
  expect(mine.every((t) => t.groupId === -1)).toBe(true); // tab ids snooze loose tabs: no group record
  expect((await allGroups()).length).toBe(0);
  await harness.request('sites.markPrivate', { url: url('/sn-secret') });
  const secret = await openTab(url('/sn-secret-page'));
  const refused = await harness.request('snooze.create', {
    tabIds: [secret],
    wakeAt: base + 2 * HOUR,
  });
  expect(refused.result.status).toBe('refused');
  expect(await tabExists(url('/sn-secret-page'))).toBe(true);
  for (const r of (await harness.request('sites.list', {})).rules) {
    await harness.request('sites.delete', { id: r.id });
  }
});
