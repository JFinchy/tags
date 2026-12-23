// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { createMessageRouter, MESSAGE_TYPE } from '../../background/messages';
import { makeMeaningEnv } from '../../test-support/meaning-env';
import { tagPage } from '../tags';
import { normalisedKey } from '../url-key';
import { applyTidy, planTidy, type TidyDeps } from './tidy';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const A = 'https://s.example/a';
const B = 'https://s.example/b';
const sender = {
  id: ID,
  url: `${ORIGIN}/tagged.html`,
  frameId: 0,
  tab: { id: 9999, url: `${ORIGIN}/tagged.html` },
};

let e: ReturnType<typeof makeMeaningEnv>;
let deps: TidyDeps;
let windowId: number;
beforeEach(async () => {
  e = makeMeaningEnv();
  deps = { api: e.api, db: e.db, locks: e.locks, now: e.now, sites: e.sites };
  windowId = (await e.api.windows.getAll())[0]?.id as number;
});

const open = (url: string) => e.api.fake.addTab({ url, title: url, windowId, active: false });

async function stash() {
  const plan = await planTidy(deps, windowId);
  if (plan.status !== 'ok') throw new Error(plan.reason);
  const choices = plan.groups.map((g) => ({ name: g.name, tabs: g.tabs }));
  return applyTidy(deps, windowId, 'stash', choices);
}

async function undo(id: string): Promise<string> {
  const router = createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, locks: e.locks, now: e.now, sites: e.sites },
    { extensionId: ID, origin: ORIGIN }
  );
  const reply = (await router.handle(
    { type: MESSAGE_TYPE, op: 'tabs.bulkUndo', args: { id } },
    sender
  )) as { value: { summary: string } };
  if (!reply.value) throw new Error(JSON.stringify(reply));
  return reply.value.summary;
}

const marks = async (url: string) => (await e.api.bookmarks.search({ url })).length;
const counts = async () => [
  await marks(A),
  await marks(B),
  await e.db.tags.count(),
  await e.db.pages.count(),
  await e.db.stashedGroups.count(),
];

describe('Undo of a Tidy stash', () => {
  it('removes the bookmarks, tags and records it made, however often it is repeated', async () => {
    open(A);
    open(B);
    for (let round = 0; round < 3; round += 1) {
      const r = await stash();
      expect(await counts()).toEqual([1, 1, 1, 2, 1]);
      expect(await undo(r.undo?.id as string)).toContain('Removed what Tidy saved');
      expect(await counts()).toEqual([0, 0, 0, 0, 0]);
      for (const tab of await e.api.tabs.query({})) e.api.fake.completeLoad(tab.id);
    }
  });

  it('keeps what was there before, and puts the page back as it was', async () => {
    await tagPage(e.db, { url: A, title: 'Mine' }, ['keep'], { now: e.now });
    const before = await e.db.pages.get(normalisedKey(A));
    open(A);
    open(B);
    const r = await stash();
    await undo(r.undo?.id as string);
    expect(await e.db.pages.get(normalisedKey(A))).toEqual(before);
    expect((await e.db.tags.toArray()).map((t) => t.name)).toEqual(['keep']);
  });

  it('keeps anything edited since, and says so', async () => {
    open(A);
    open(B);
    const r = await stash();
    await tagPage(e.db, { url: A, title: A }, ['mine'], { now: e.now });
    const [bookmark] = await e.api.bookmarks.search({ url: B });
    await e.api.bookmarks.update(bookmark?.id as string, { title: 'Renamed by me' });
    const [group] = await e.db.stashedGroups.toArray();
    await e.db.stashedGroups.update(group?.id as string, { title: 'Mine now' });
    expect(await undo(r.undo?.id as string)).toContain('edited since, so kept');
    expect([await marks(A), await marks(B)]).toEqual([1, 1]);
    expect(await e.db.pages.count()).toBe(2);
    expect((await e.db.tags.toArray()).map((t) => t.name).sort()).toEqual(['mine', 's.example']);
    expect(await e.db.stashedGroups.count()).toBe(1);
  });

  it('never removes a bookmark whose tab did not come back, and can try again', async () => {
    open(A);
    open(B);
    const r = await stash();
    let fail = true;
    e.api.fake.beforeCall('tabs.create', () => {
      if (fail) {
        fail = false;
        throw new Error('no');
      }
    });
    await undo(r.undo?.id as string);
    expect([await marks(A), await marks(B)]).toEqual([1, 0]);
    expect(await e.db.stashedGroups.count()).toBe(1);
    e.api.fake.beforeCall('tabs.create', () => undefined);
    await undo(r.undo?.id as string);
    expect(await counts()).toEqual([0, 0, 0, 0, 0]);
  });

  it('leaves everything when the Undo has expired', async () => {
    open(A);
    open(B);
    const r = await stash();
    const at = e.now();
    const router = createMessageRouter(
      {
        api: e.api,
        db: e.db,
        mru: e.mru,
        locks: e.locks,
        now: () => at + 2 * 60 * 60 * 1000,
        sites: e.sites,
      },
      { extensionId: ID, origin: ORIGIN }
    );
    await router.handle(
      { type: MESSAGE_TYPE, op: 'tabs.bulkUndo', args: { id: r.undo?.id } },
      sender
    );
    expect(await counts()).toEqual([1, 1, 1, 2, 1]);
  });
});

describe('Tidy says what it left and why', () => {
  const choose = (tabs: { id: number; url?: string }[], name = 'G') => ({
    name,
    tabs: tabs.map((t) => ({ tabId: t.id, url: t.url as string })),
  });

  it('counts playing, unnamed and lone tabs', async () => {
    const [a, b, c, d] = [1, 2, 3, 4].map((n) => open(`https://s.example/${n}`));
    e.api.fake.setAudible(a?.id as number, true);
    const stashed = await applyTidy(deps, windowId, 'stash', [
      choose([a, b] as never),
      choose([c] as never, '  '),
    ]);
    expect(stashed.summary).toContain('1 playing sound (left open)');
    expect(stashed.summary).toContain('1 in a group with no name (left alone)');
    const grouped = await applyTidy(deps, windowId, 'group', [choose([d] as never)]);
    expect(grouped.summary).toContain('1 alone in its group (not grouped)');
  });

  it('stops at a failure that is not about one tab, and says what was done', async () => {
    const tabs = [1, 2, 3, 4].map((n) => open(`https://s.example/${n}`));
    // The first call makes the Tagged folder, the second the first tab's bookmark.
    e.api.fake.beforeCall(
      'bookmarks.create',
      () => {
        throw new Error('bookmarks are read-only');
      },
      { skip: 2 }
    );
    const r = await applyTidy(deps, windowId, 'stash', [
      choose(tabs.slice(0, 2)),
      choose(tabs.slice(2), 'H'),
    ]);
    expect(r.summary).toBe(
      'Stashed 1 tab · stopped because Tagged could not save a bookmark, 3 tabs left open'
    );
  });
});
