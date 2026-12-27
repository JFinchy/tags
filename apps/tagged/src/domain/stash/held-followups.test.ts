import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Env, makeEnv } from '../../test-support/env';
import { bulkClose } from '../bulk/close';
import { readUndo, undoBulkClose } from '../bulk/undo';
import { mergeDuplicates } from '../context/duplicates';
import { resetData } from '../data/reset';
import { normalisedKey } from '../url-key';
import { stashGroup } from './group';
import { followUpHeld } from './held';
import { CLOSE_WAIT } from './remove';
import { replayJournal } from './replay';
import { loadFolderState, prepareStash, type StashOptions, stashTabs } from './stash';

/** What else a held close (a page that asked "Leave site?") must not break. */

let env: Env;
let options: StashOptions;
const wait = CLOSE_WAIT.ms;

beforeEach(() => {
  CLOSE_WAIT.ms = 20;
  env = makeEnv();
  options = { now: env.now, locks: env.locks };
});
afterEach(() => {
  CLOSE_WAIT.ms = wait;
  env.close();
});

const open = (path: string) =>
  env.api.fake.addTab({ url: `https://a.example/${path}`, title: path });
const asks = (path: string) => {
  const tab = open(path);
  env.api.fake.askBeforeClose(tab.id);
  return tab;
};

describe('a kept tab does not block data actions', () => {
  const merge = (keys: string[]) =>
    mergeDuplicates(
      { api: env.api, db: env.db, ...options, isPrivate: () => false } as Parameters<
        typeof mergeDuplicates
      >[0],
      keys
    );
  const hold = async () => {
    const stuck = asks('stuck');
    await stashTabs(env.api, env.db, [stuck], options);
    env.api.fake.answerClose(stuck.id, 'cancel');
  };

  it('Reset goes ahead', async () => {
    await hold();
    const r = await resetData({ api: env.api, db: env.db, locks: env.locks });
    expect(r.status).toBe('reset');
    // Its row would bring the page's tags back (`tags-mbnv`); the tab itself is left alone.
    expect(await env.db.pendingClose.count()).toBe(0);
    expect(await env.api.tabs.query({ url: 'https://a.example/stuck' })).toHaveLength(1);
  });

  it('Merge duplicates goes ahead for other pages, not for the held one', async () => {
    await hold();
    const other = await merge(['https://x.example/', 'http://x.example/']);
    expect(other.summary).toBe('Those pages are no longer duplicates.');
    const held = await merge(['https://a.example/stuck', 'http://a.example/stuck']);
    expect(held.summary).toBe('A close is in progress. Try again in a moment.');
  });
});

describe('a repeated stash of a held tab', () => {
  const rows = () => env.db.pendingClose.toArray();
  const groupOfTwo = async () => {
    const a = open('a');
    const b = asks('b');
    const gid = await env.api.tabs.group({ tabIds: [a.id, b.id] });
    await env.api.tabGroups.update(gid, { title: 'Research' });
    return { a, b, gid };
  };
  const leave = async (tabId: number) => {
    env.api.fake.answerClose(tabId, 'leave');
    await new Promise((r) => setTimeout(r, 10));
    await followUpHeld({ api: env.api, db: env.db, ...options }, tabId);
  };
  const expectInGroupAndTagged = async () => {
    const key = normalisedKey('https://a.example/b');
    const [group] = await env.db.stashedGroups.toArray();
    expect(group?.pageKeys).toContain(key);
    const tags = await env.db.tags.bulkGet((await env.db.pages.get(key))?.tagIds ?? []);
    expect(tags.map((t) => t?.name).sort()).toEqual(['Research', 'site']);
  };
  const withSiteTag = () => ({ ...options, defaultTagsFor: async () => ['site'] });

  it('keeps its tags and its group (stashed alone)', async () => {
    const { b, gid } = await groupOfTwo();
    await stashGroup(env.api, env.db, gid, withSiteTag());
    await stashTabs(env.api, env.db, [b], withSiteTag());
    await leave(b.id);
    await expectInGroupAndTagged();
  });

  it('keeps its group when the group is stashed again', async () => {
    const { b, gid } = await groupOfTwo();
    await stashGroup(env.api, env.db, gid, withSiteTag());
    await stashGroup(env.api, env.db, gid, withSiteTag());
    await leave(b.id);
    await expectInGroupAndTagged();
  });

  it('keeps its mark before the close is tried (a worker may die there)', async () => {
    const stuck = asks('stuck');
    await stashTabs(env.api, env.db, [stuck], options);
    const [row] = await rows();
    await prepareStash(
      env.api,
      env.db,
      await env.api.tabs.get(stuck.id),
      stuck.url as string,
      env.now,
      async () => row?.sessionId as string,
      () => loadFolderState(env.api, env.db)
    );
    expect((await rows())[0]?.removing).toBe(true);
  });

  it('keeps its mark when the second close fails', async () => {
    const stuck = asks('stuck');
    await stashTabs(env.api, env.db, [stuck], options);
    const { session } = env.api.storage;
    const noNotes = {
      ...env.api,
      storage: {
        ...env.api.storage,
        session: {
          ...session,
          get: (key?: string) =>
            key?.startsWith('closeAsked:')
              ? Promise.reject(new Error('storage is gone'))
              : session.get(key),
        },
      },
    } as Env['api'];
    const r = await stashTabs(noNotes, env.db, [stuck], options);
    expect(r.failures[0]?.reason).toBe('tab close failed: storage is gone');
    expect((await rows())[0]?.removing).toBe(true);
  });
});

describe('default site tags and a worker that dies', () => {
  const tagged = async () => {
    const page = await env.db.pages.get(normalisedKey('https://a.example/x'));
    return (await env.db.tags.bulkGet(page?.tagIds ?? [])).map((t) => t?.name);
  };
  const withSiteTag = () => ({ ...options, defaultTagsFor: async () => ['site'] });

  it('are on the page before the journal row goes', async () => {
    const tab = open('x');
    const real = env.db.pendingClose.delete.bind(env.db.pendingClose);
    let atDelete: unknown;
    env.db.pendingClose.delete = ((key: string) => {
      return tagged().then((names) => {
        atDelete = names;
        return real(key);
      });
    }) as typeof env.db.pendingClose.delete;
    await stashTabs(env.api, env.db, [tab], withSiteTag());
    expect(atDelete).toEqual(['site']);
  });

  it('are applied at replay when it died right after the close', async () => {
    const tab = open('x');
    const real = env.db.pages.put;
    env.db.pages.put = (() => Promise.reject(new Error('died'))) as unknown as typeof real;
    await stashTabs(env.api, env.db, [tab], withSiteTag());
    env.db.pages.put = real;
    await replayJournal(env.api, env.db, options);
    expect(await tagged()).toEqual(['site']);
  });
});

describe('the pending group record', () => {
  it('is still there at the first close when a replay was queued ahead', async () => {
    const tabs = [open('a'), open('b')];
    const gid = await env.api.tabs.group({ tabIds: tabs.map((t) => t.id) });
    await env.db.pendingClose.put({
      key: 'x|999',
      sessionId: 'x',
      tabId: 999,
      normalisedUrl: 'https://z.example/',
      url: 'https://z.example/',
      title: 'z',
      reason: 'stash',
      status: 'failed',
      createdAt: 1,
      updatedAt: 1,
    });
    let release!: () => void;
    const busy = env.locks.request(
      'tagged-stash',
      () =>
        new Promise<void>((r) => {
          release = r;
        })
    );
    const replay = replayJournal(env.api, env.db, options);
    const stash = stashGroup(env.api, env.db, gid, options);
    let records = -1;
    env.api.fake.beforeCall('tabs.remove', async () => {
      records = (await env.db.stashedGroups.toArray()).length;
    });
    await new Promise((r) => setTimeout(r, 30));
    // Nothing closes until its turn.
    expect(env.api.fake.ops()).not.toContain('tabs.remove');
    release();
    await Promise.all([busy, replay, stash]);
    expect(records).toBe(1);
  });
});

describe('a bulk close where every tab is held', () => {
  const bulk = async (hostId: number) =>
    bulkClose(
      { api: env.api, db: env.db, ...options, isPrivate: () => false, ready: async () => {} },
      { action: 'close-others', host: await env.api.tabs.get(hostId), protectedIds: new Set() }
    );
  const undoUrls = async () =>
    (await readUndo(env.db))?.tabs.map((t) => t.url.split('/').pop()).sort();

  it('has an Undo record for a later Leave, and keeps what the earlier one held', async () => {
    const host = open('host');
    open('earlier');
    await bulk(host.id);
    const stuck = asks('stuck');
    const r = await bulk(host.id);
    expect(r).toMatchObject({ status: 'closed', closed: 0, asking: 1 });
    env.api.fake.answerClose(stuck.id, 'leave');
    expect(await undoUrls()).toEqual(['earlier', 'stuck']);
    await bulk(host.id);
    const undone = await undoBulkClose(env.api, env.db, (await readUndo(env.db))?.id as string, 0);
    expect(undone).toMatchObject({ status: 'undone', restored: 2 });
  });

  it("does not list a tab twice when asked again, nor keep another session's tabs", async () => {
    const host = open('host');
    asks('stuck');
    await env.db.meta.put({
      key: 'bulkUndo',
      value: {
        id: 'old',
        closedAt: 0,
        sessionId: 'before',
        tabs: [{ url: 'https://a.example/old', title: 'old', windowId: 1, index: 0 }],
      },
    });
    await bulk(host.id);
    await bulk(host.id);
    expect(await undoUrls()).toEqual(['stuck']);
  });
});

describe('a site made private while its tab is held', () => {
  const isPrivate = () => true;
  const withTags = () => ({ ...options, defaultTagsFor: async () => ['site'] });
  const expectNothingWritten = async () => {
    expect(await env.db.pendingClose.count()).toBe(0);
    expect(await env.db.pages.count()).toBe(0);
    expect(await env.db.tags.count()).toBe(0);
    expect(await env.db.shelfLog.count()).toBe(0);
  };
  const held = async () => {
    const stuck = asks('stuck');
    await stashTabs(env.api, env.db, [stuck], withTags());
    // As the Shelf sweep would have it: a Leave adds a log entry.
    await env.db.pendingClose.toCollection().modify({ reason: 'shelf' });
    return stuck;
  };

  it('gets no log entry, page record or tag on Leave', async () => {
    const stuck = await held();
    env.api.fake.answerClose(stuck.id, 'leave');
    await new Promise((r) => setTimeout(r, 10));
    await followUpHeld({ api: env.api, db: env.db, ...options, isPrivate }, stuck.id);
    await expectNothingWritten();
  });

  it('the same at replay', async () => {
    const stuck = await held();
    env.api.fake.answerClose(stuck.id, 'leave');
    await replayJournal(env.api, env.db, { ...options, isPrivate });
    await expectNothingWritten();
  });

  it('the same at replay in a later browser session', async () => {
    await held();
    await env.db.pendingClose.toCollection().modify({ sessionId: 'before' });
    await replayJournal(env.api, env.db, { ...options, isPrivate });
    await expectNothingWritten();
  });

  it('waits for the site rules before it looks', async () => {
    const stuck = await held();
    env.api.fake.answerClose(stuck.id, 'leave');
    await new Promise((r) => setTimeout(r, 10));
    let loaded = false;
    const rules = {
      ready: async () => {
        loaded = true;
      },
      isPrivate: () => loaded,
    };
    await followUpHeld({ api: env.api, db: env.db, ...options, ...rules }, stuck.id);
    await expectNothingWritten();
  });
});
