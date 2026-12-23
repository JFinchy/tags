import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getOrCreateSessionId } from '../../platform/session';
import { type Env, makeEnv, taggedFolderChildren } from '../../test-support/env';
import { makeShelfEnv } from '../../test-support/shelf-env';
import { DAY_MS } from '../settings';
import { createSnooze } from '../snooze/snooze';
import { stashGroup } from './group';
import { replayJournal } from './replay';
import { type StashOptions, stashTabs } from './stash';

/** The last steps of a close: the page record is written before the journal row is dropped. */

let env: Env;
let options: StashOptions;

beforeEach(() => {
  env = makeEnv();
  options = { now: env.now, locks: env.locks };
});
afterEach(() => env.close());

const URL_A = 'https://a.example/page';
const open = () => env.api.fake.addTab({ url: URL_A, title: 'A' });

/** Fails the page write once, as a worker dying right after the close would leave things. */
function losePageWrite(db: Env['db']) {
  const real = db.pages.put.bind(db.pages);
  let lost = false;
  db.pages.put = ((...args: Parameters<typeof real>) => {
    if (!lost) {
      lost = true;
      return Promise.reject(new Error('died'));
    }
    return real(...args);
  }) as typeof db.pages.put;
  return () => {
    db.pages.put = real;
  };
}

const state = async (db: Env['db']) => ({
  rows: await db.pendingClose.count(),
  pages: (await db.pages.toArray()).map((p) => p.key),
});

describe('a failure between the close and the page record', () => {
  it('stash: the row stays and replay records the page, once', async () => {
    const restore = losePageWrite(env.db);
    await stashTabs(env.api, env.db, [open()], options);
    restore();
    expect(await state(env.db)).toEqual({ rows: 1, pages: [] });
    await replayJournal(env.api, env.db, options);
    await replayJournal(env.api, env.db, options);
    expect(await state(env.db)).toEqual({ rows: 0, pages: [URL_A] });
  });

  it.each([
    ['after a browser restart', 0, true],
    ['long after, same session', 3_600_000, false],
    ['soon after, same session', 0, false],
  ])('an unmarked row is recorded too: %s', async (_name, later, restarted) => {
    const restore = losePageWrite(env.db);
    await stashTabs(env.api, env.db, [open()], options);
    restore();
    await env.db.pendingClose.toCollection().modify({
      removing: false,
      ...(restarted ? { sessionId: 'an earlier one' } : {}),
    });
    await replayJournal(env.api, env.db, { locks: env.locks, now: () => env.now() + later });
    expect(await state(env.db)).toEqual({ rows: 0, pages: [URL_A] });
  });

  it('an old row whose tab is still open records nothing', async () => {
    const tab = open();
    env.api.fake.failNext('tabs.remove');
    await stashTabs(env.api, env.db, [tab], options);
    await replayJournal(env.api, env.db, { locks: env.locks, now: () => env.now() + 3_600_000 });
    expect(await state(env.db)).toEqual({ rows: 0, pages: [] });
  });

  it('snooze: replay records the page', async () => {
    const restore = losePageWrite(env.db);
    await createSnooze(
      { api: env.api, db: env.db, ...options, sites: env.sites },
      { tabIds: [open().id], wakeAt: env.now() + DAY_MS }
    );
    restore();
    expect((await state(env.db)).pages).toEqual([]);
    await replayJournal(env.api, env.db, options);
    expect(await state(env.db)).toEqual({ rows: 0, pages: [URL_A] });
  });

  it('Shelf: a row covered by a group record still gets its page', async () => {
    const e = makeShelfEnv();
    try {
      await e.enable();
      await e.pastGrace();
      const tabs = [e.idleTab(URL_A, 0), e.idleTab(`${URL_A}2`, 0)];
      await e.api.tabs.group({ tabIds: tabs.map((t) => t.id) });
      await e.seen();
      e.clock.t += 60 * DAY_MS;
      const restore = losePageWrite(e.db);
      await e.sweep();
      restore();
      expect(await e.db.pendingClose.count()).toBe(1);
      // As a row from before closes were marked: it goes the ordinary replay way.
      await e.db.pendingClose.toCollection().modify({ removing: false });
      await replayJournal(e.api, e.db, { locks: e.locks, now: e.deps.now });
      await replayJournal(e.api, e.db, { locks: e.locks, now: e.deps.now });
      expect((await state(e.db)).pages.sort()).toEqual([URL_A, `${URL_A}2`]);
      expect(await e.db.shelfLog.count()).toBe(1);
    } finally {
      e.close();
    }
  });
});

describe('a stashed group whose worker died', () => {
  async function group(title: string) {
    const a = open();
    const b = env.api.fake.addTab({ url: `${URL_A}2`, title: 'B' });
    const id = await env.api.tabs.group({ tabIds: [a.id, b.id] });
    await env.api.tabGroups.update(id, { title, color: 'blue' });
    return id;
  }
  const records = () => env.db.stashedGroups.toArray();

  it.each([
    ['work'],
    [''],
  ])('is completed by replay: the group record and its tag (%j)', async (title) => {
    const id = await group(title);
    // Dies after the closes: the final write of the record never lands.
    const put = env.db.stashedGroups.put.bind(env.db.stashedGroups);
    let writes = 0;
    env.db.stashedGroups.put = ((v: Parameters<typeof put>[0]) =>
      ++writes === 1 ? put(v) : Promise.reject(new Error('died'))) as unknown as typeof put;
    await expect(stashGroup(env.api, env.db, id, options)).rejects.toThrow('died');
    env.db.stashedGroups.put = put;

    await replayJournal(env.api, env.db, options);
    const [record] = await records();
    expect(record?.pending).toBeUndefined();
    expect(record?.pageKeys.sort()).toEqual([URL_A, `${URL_A}2`]);
    expect((await env.db.tags.toArray()).map((t) => t.name)).toEqual(title ? [title] : []);
  });

  it('keeps only what closed, and drops a record of nothing', async () => {
    const id = await group('work');
    const [first] = await env.api.tabs.query({ groupId: id });
    await env.db.stashedGroups.put({
      id: 'died-early',
      title: 'work',
      color: 'blue',
      pageKeys: [URL_A],
      stashedAt: 1,
      pending: {
        sessionId: await getOrCreateSessionId(env.api),
        tabs: [{ tabId: first?.id as number, key: URL_A }],
      },
    });
    await replayJournal(env.api, env.db, options);
    expect(await records()).toEqual([]);
    expect(await env.db.tags.count()).toBe(0);
  });

  it('leaves out a saved page whose tab is still open', async () => {
    const tab = open();
    await env.db.pages.put({
      key: URL_A,
      url: URL_A,
      title: 'A',
      tagIds: [],
      createdAt: 1,
      updatedAt: 1,
      retrievals: 0,
    });
    await env.db.stashedGroups.put({
      id: 'half',
      title: 'work',
      color: 'blue',
      pageKeys: [URL_A],
      stashedAt: 1,
      pending: {
        sessionId: await getOrCreateSessionId(env.api),
        tabs: [{ tabId: tab.id, key: URL_A }],
      },
    });
    await replayJournal(env.api, env.db, options);
    expect(await records()).toEqual([]);
  });

  it('never names a private page in the record it writes first', async () => {
    const id = await group('work');
    const written: string[][] = [];
    const put = env.db.stashedGroups.put.bind(env.db.stashedGroups);
    env.db.stashedGroups.put = ((v: Parameters<typeof put>[0]) => {
      written.push([...v.pageKeys]);
      return put(v);
    }) as unknown as typeof put;
    await stashGroup(env.api, env.db, id, { ...options, isPrivate: (u) => u === `${URL_A}2` });
    expect(written).toEqual([[URL_A], [URL_A]]);
  });

  it('closes nothing when the record cannot be written first', async () => {
    const id = await group('work');
    env.db.stashedGroups.put = (() =>
      Promise.reject(new Error('full'))) as unknown as typeof env.db.stashedGroups.put;
    await expect(stashGroup(env.api, env.db, id, options)).rejects.toThrow('full');
    expect(env.api.fake.ops()).not.toContain('tabs.remove');
  });
});

describe('a URL carrying a user name and password', () => {
  const SECRET = 'https://user:hunter2@a.example/private';
  const CLEAN = 'https://a.example/private';

  it('is closed, and neither the bookmark nor the journal keeps them', async () => {
    const tab = env.api.fake.addTab({ url: SECRET, title: '' });
    // Fail the close once so the journal row can be read.
    env.api.fake.failNext('tabs.remove');
    await stashTabs(env.api, env.db, [tab], options);
    const [row] = await env.db.pendingClose.toArray();
    expect([row?.url, row?.title]).toEqual([CLEAN, CLEAN]);
    expect((await taggedFolderChildren(env)).map((b) => [b.url, b.title])).toEqual([
      [CLEAN, CLEAN],
    ]);

    // The open tab still matches its row: replay can finish the job.
    await env.api.tabs.update(env.api.fake.addTab({ url: URL_A }).id, { active: true });
    expect((await replayJournal(env.api, env.db, options)).retried).toBe(1);
    expect((await env.db.pages.toArray()).map((p) => p.url)).toEqual([CLEAN]);
  });
});
