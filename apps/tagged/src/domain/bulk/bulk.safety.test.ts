import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TAB_GROUP_ID_NONE, type Tab } from '../../platform/chrome-api';
import { getOrCreateSessionId } from '../../platform/session';
import { type Env, makeEnv } from '../../test-support/env';
import { listSnapshots, setCommitPolls } from '../snapshots';
import {
  type BulkDeps,
  bulkClose,
  readUndo,
  UNDO_MAX_AGE_MS,
  type UndoRecord,
  undoBulkClose,
} from './index';

/**
 * The safety rules of a bulk close: bulk close does not bookmark, so the snapshot and Undo must
 * never lose a tab. Each test pins one guard (and was mutation-checked by hand).
 */

setCommitPolls(0);

let e: Env;
let deps: BulkDeps;
beforeEach(() => {
  e = makeEnv();
  deps = {
    api: e.api,
    db: e.db,
    locks: e.locks,
    now: e.now,
    extensionOrigin: 'chrome-extension://tagged.test',
    isPrivate: () => false,
  };
});
afterEach(() => {
  setCommitPolls(0);
  vi.restoreAllMocks();
  e.close();
});

/** Opens `urls` in one fresh window and returns the tabs. The browser's own window stays. */
async function windowWith(urls: string[]) {
  const w = e.api.fake.addWindow({ focused: true });
  for (const t of await e.api.tabs.query({ windowId: w.id })) {
    e.api.fake.addTab({ windowId: w.id, url: 'https://placeholder.invalid/', active: false });
    await e.api.tabs.remove(t.id);
  }
  for (const url of urls) e.api.fake.addTab({ windowId: w.id, url, active: false });
  const [placeholder] = await e.api.tabs.query({
    windowId: w.id,
    url: 'https://placeholder.invalid/*',
  });
  if (placeholder) await e.api.tabs.remove(placeholder.id);
  return { windowId: w.id, tabs: await e.api.tabs.query({ windowId: w.id }) };
}
const shown = (t: Tab) => t.url || t.pendingUrl;
const urlsIn = async (windowId: number) => (await e.api.tabs.query({ windowId })).map(shown);
const at = (tabs: Tab[], i: number) => tabs[i] as Tab;
const sessionKey = 'taggedSessionId';

describe('tabs that cannot be reopened are never closed', () => {
  it('close-others leaves file://, chrome://, view-source: and over-8KB tabs open, and counts them', async () => {
    const long = `https://long.test/${'x'.repeat(9000)}`;
    const { windowId, tabs } = await windowWith([
      'https://keep.com/',
      'https://b.com/',
      'file:///tmp/notes.html',
      'chrome://settings/',
      'view-source:https://b.com/',
      long,
      'https://c.com/',
    ]);
    const res = await bulkClose(deps, {
      action: 'close-others',
      host: at(tabs, 0),
      protectedIds: new Set([at(tabs, 0).id]),
    });
    expect(res).toMatchObject({ status: 'closed', closed: 2, skipped: { unrecoverable: 4 } });
    expect(await urlsIn(windowId)).toEqual([
      'https://keep.com/',
      'file:///tmp/notes.html',
      'chrome://settings/',
      'view-source:https://b.com/',
      long,
    ]);
    // Everything that did close is in the snapshot AND in the Undo record.
    const snap = (await listSnapshots(e.db))[0];
    const stored = new Set(snap?.windows.flatMap((w) => w.tabs.map((t) => t.url)));
    const undo = await readUndo(e.db);
    expect(undo?.tabs.map((t) => t.url)).toEqual(['https://b.com/', 'https://c.com/']);
    for (const t of undo?.tabs ?? []) expect(stored.has(t.url)).toBe(true);
  });

  it('only unrecoverable tabs match: nothing closes, and they are counted', async () => {
    const { tabs } = await windowWith(['https://keep.com/', 'file:///a', 'chrome://newtab/']);
    const res = await bulkClose(deps, {
      action: 'close-others',
      host: at(tabs, 0),
      protectedIds: new Set([at(tabs, 0).id]),
    });
    expect(res).toMatchObject({ status: 'nothing', skipped: { unrecoverable: 2 } });
  });

  it('INVARIANT: a tab whose page is not in the snapshot just written stays open', async () => {
    const { windowId, tabs } = await windowWith([
      'https://a.com/1',
      'https://a.com/2',
      'https://a.com/3',
    ]);
    // After the snapshot, before the close: tab 3 navigates to another page of the same site.
    e.api.fake.beforeCall('tabs.get', async () => {
      await e.api.tabs.update(at(tabs, 2).id, { url: 'https://a.com/new' });
      e.api.fake.completeLoad(at(tabs, 2).id);
    });
    const res = await bulkClose(deps, {
      action: 'close-site',
      host: at(tabs, 0),
      protectedIds: new Set([at(tabs, 0).id]),
    });
    // The hook fires before the first re-read, so tab 3 is already on /new when it is read.
    expect(res).toMatchObject({ status: 'closed', closed: 1, changed: 1 });
    expect(await urlsIn(windowId)).toEqual(['https://a.com/1', 'https://a.com/new']);
    const snap = (await listSnapshots(e.db))[0];
    expect(snap?.windows.flatMap((w) => w.tabs.map((t) => t.url))).not.toContain(
      'https://a.com/new'
    );
  });
});

describe('tabs in popup and app windows', () => {
  it('are not candidates: they do not count toward the confirm, and are reported as left open', async () => {
    const { tabs } = await windowWith(Array.from({ length: 8 }, (_, i) => `https://a.com/${i}`));
    const popup = e.api.fake.addWindow({ type: 'popup' });
    for (let i = 0; i < 5; i += 1) {
      e.api.fake.addTab({ windowId: popup.id, url: `https://a.com/p${i}`, active: false });
    }
    // 8 + 5 = 13 would need a confirmation; 8 tabs of a normal window do not.
    const res = await bulkClose(deps, {
      action: 'close-site-all',
      host: at(tabs, 0),
      protectedIds: new Set([at(tabs, 0).id]),
    });
    expect(res).toMatchObject({ status: 'closed', closed: 7 });
    expect(res.status === 'closed' && res.skipped.unrecoverable).toBe(5);
    expect((await e.api.tabs.query({ windowId: popup.id })).length).toBe(6);
  });

  it('INVARIANT: a tab that is in another window than its snapshot entry stays open, even if its URL is in the snapshot', async () => {
    const { windowId, tabs } = await windowWith(['https://a.com/1', 'https://a.com/2']);
    const popup = e.api.fake.addWindow({ type: 'popup' });
    // After the snapshot, before the re-read: tab 2 moves into the popup window. Its URL is in
    // the snapshot (for the normal window), but the popup is not.
    e.api.fake.beforeCall('tabs.get', async () => {
      await e.api.tabs.move(at(tabs, 1).id, { windowId: popup.id, index: -1 });
    });
    const res = await bulkClose(deps, {
      action: 'close-site',
      host: at(tabs, 0),
      protectedIds: new Set([at(tabs, 0).id]),
    });
    expect(res).toMatchObject({ status: 'closed', closed: 0, changed: 1 });
    expect(await urlsIn(windowId)).toEqual(['https://a.com/1']);
    expect(await urlsIn(popup.id)).toContain('https://a.com/2');
  });
});

describe('the Undo record is written before the first tab closes', () => {
  it('exists, with every planned tab, when the first tabs.remove runs', async () => {
    const { tabs } = await windowWith(['https://k.com/', 'https://a.com/', 'https://b.com/']);
    let seen: UndoRecord | undefined;
    e.api.fake.beforeCall('tabs.remove', async () => {
      seen = await readUndo(e.db);
    });
    await bulkClose(deps, {
      action: 'close-others',
      host: at(tabs, 0),
      protectedIds: new Set([at(tabs, 0).id]),
    });
    expect(seen?.tabs.map((t) => t.url)).toEqual(['https://a.com/', 'https://b.com/']);
  });

  it('REFUSES, closing nothing, when the Undo record cannot be written', async () => {
    const { windowId, tabs } = await windowWith(['https://k.com/', 'https://a.com/']);
    vi.spyOn(e.db.meta, 'put').mockRejectedValueOnce(new Error('QuotaExceededError'));
    e.api.fake.clearLog();
    const res = await bulkClose(deps, {
      action: 'close-others',
      host: at(tabs, 0),
      protectedIds: new Set([at(tabs, 0).id]),
    });
    expect(res).toMatchObject({ status: 'refused' });
    expect((res as { error: string }).error).toContain('Undo');
    expect(e.api.fake.ops()).not.toContain('tabs.remove');
    expect(await urlsIn(windowId)).toHaveLength(2);
  });

  it('a worker that dies mid-loop leaves an Undo that brings back the tabs that did close', async () => {
    const urls = ['https://k.com/', ...Array.from({ length: 5 }, (_, i) => `https://m.com/${i}`)];
    const { windowId, tabs } = await windowWith(urls);
    // The third close never returns: the worker was killed there. Its lock is lost with it.
    e.api.fake.beforeCall('tabs.remove', () => new Promise<void>(() => undefined), { skip: 2 });
    void bulkClose(deps, {
      action: 'close-others',
      host: at(tabs, 0),
      protectedIds: new Set([at(tabs, 0).id]),
    });
    await vi.waitFor(async () => expect((await urlsIn(windowId)).length).toBe(4));
    const record = await readUndo(e.db);
    expect(record?.tabs).toHaveLength(5); // everything planned
    const undone = await undoBulkClose(e.api, e.db, record?.id as string, e.now());
    expect(undone).toMatchObject({ status: 'undone', restored: 2, alreadyOpen: 3, failed: 0 });
    expect((await urlsIn(windowId)).sort()).toEqual([...urls].sort());
  });

  it('the record is trimmed to the tabs that closed', async () => {
    const { tabs } = await windowWith(['https://k.com/', 'https://a.com/', 'https://b.com/']);
    e.api.fake.beforeCall('tabs.get', async () => {
      await e.api.tabs.update(at(tabs, 1).id, { pinned: true });
    });
    await bulkClose(deps, {
      action: 'close-others',
      host: at(tabs, 0),
      protectedIds: new Set([at(tabs, 0).id]),
    });
    expect((await readUndo(e.db))?.tabs.map((t) => t.url)).toEqual(['https://b.com/']);
  });

  it('a close that closed nothing puts the earlier Undo back', async () => {
    const { tabs } = await windowWith([
      'https://k.com/',
      'https://a.com/1',
      'https://a.com/2',
      'https://z.com/',
    ]);
    const first = await bulkClose(deps, {
      action: 'close-site',
      host: at(tabs, 1),
      protectedIds: new Set([at(tabs, 1).id]),
    });
    expect(first).toMatchObject({ closed: 1 });
    const earlier = await readUndo(e.db);
    e.api.fake.beforeCall('tabs.get', async () => {
      await e.api.tabs.update(at(tabs, 3).id, { pinned: true });
    });
    const second = await bulkClose(deps, {
      action: 'close-site',
      host: at(tabs, 3),
      protectedIds: new Set(),
    });
    // z.com is the host's site; its only tab got pinned: nothing closes.
    expect(second).toMatchObject({ status: 'closed', closed: 0 });
    expect(await readUndo(e.db)).toEqual(earlier);
  });
});

describe('re-read right before closing', () => {
  const run = (tabs: Tab[], extra: { protectedIds?: Set<number> } = {}) =>
    bulkClose(deps, {
      action: 'close-site',
      host: at(tabs, 0),
      protectedIds: extra.protectedIds ?? new Set([at(tabs, 0).id]),
    });

  it('a tab that starts playing sound after the plan is left open', async () => {
    const { windowId, tabs } = await windowWith(['https://a.com/1', 'https://a.com/2']);
    e.api.fake.beforeCall('windows.getAll', () => e.api.fake.setAudible(at(tabs, 1).id, true));
    const res = await run(tabs);
    expect(res).toMatchObject({ status: 'closed', closed: 0, changed: 1 });
    expect(await urlsIn(windowId)).toHaveLength(2);
  });

  it('a tab that gets a close-journal row after the plan is left open', async () => {
    const { windowId, tabs } = await windowWith(['https://a.com/1', 'https://a.com/2']);
    const sessionId = await getOrCreateSessionId(e.api);
    e.api.fake.beforeCall(
      'windows.getAll',
      async () => {
        await e.db.pendingClose.put({
          key: `${sessionId}|${at(tabs, 1).id}`,
          sessionId,
          tabId: at(tabs, 1).id,
          normalisedUrl: 'https://a.com/2',
          url: 'https://a.com/2',
          title: 'x',
          reason: 'stash',
          status: 'bookmarked',
          createdAt: 1,
          updatedAt: 1,
        });
        // The plan reads the windows first; the hook fires at the snapshot's read, after the plan.
      },
      { skip: 1 }
    );
    const res = await run(tabs);
    expect(res).toMatchObject({ status: 'closed', closed: 0, changed: 1 });
    expect(await urlsIn(windowId)).toHaveLength(2);
  });

  it('a tab that becomes protected (the palette moved onto it) after the plan is left open', async () => {
    const { windowId, tabs } = await windowWith(['https://a.com/1', 'https://a.com/2']);
    const protectedIds = new Set([at(tabs, 0).id]);
    e.api.fake.beforeCall(
      'windows.getAll',
      () => {
        protectedIds.add(at(tabs, 1).id);
      },
      { skip: 1 } // the plan's own read; the hook fires at the snapshot's, after the plan
    );
    const res = await run(tabs, { protectedIds });
    expect(res).toMatchObject({ status: 'closed', closed: 0, changed: 1 });
    expect(await urlsIn(windowId)).toHaveLength(2);
  });
});

describe('confirmation tokens expire after 60 seconds', () => {
  it('a token older than a minute asks again; a fresh one closes', async () => {
    let clock = 5_000_000;
    const timed = { ...deps, now: () => clock };
    const { windowId, tabs } = await windowWith(
      Array.from({ length: 13 }, (_, i) => `https://many.com/${i}`)
    );
    const req = {
      action: 'close-site' as const,
      host: at(tabs, 0),
      protectedIds: new Set([at(tabs, 0).id]),
    };
    const ask = (await bulkClose(timed, req)) as { token: string };
    clock += 61_000;
    const stale = await bulkClose(timed, { ...req, confirm: ask.token });
    expect(stale.status).toBe('confirm');
    expect((await e.api.tabs.query({ windowId })).length).toBe(13);
    const fresh = (await bulkClose(timed, req)) as { token: string };
    clock += 59_000;
    expect(await bulkClose(timed, { ...req, confirm: fresh.token })).toMatchObject({
      status: 'closed',
      closed: 12,
    });
  });
});

describe('Undo', () => {
  async function closedRecord() {
    const { windowId, tabs } = await windowWith([
      'https://k.com/',
      'https://a.com/1',
      'https://a.com/2',
    ]);
    const res = await bulkClose(deps, {
      action: 'close-others',
      host: at(tabs, 0),
      protectedIds: new Set([at(tabs, 0).id]),
    });
    return { windowId, undoId: (res as { undoId: string }).undoId };
  }

  it('is valid for 1 hour, and not a minute longer', async () => {
    const { undoId } = await closedRecord();
    const record = (await readUndo(e.db)) as UndoRecord;
    expect(await undoBulkClose(e.api, e.db, undoId, record.closedAt + UNDO_MAX_AGE_MS + 1)).toEqual(
      { status: 'expired' }
    );
    expect(await readUndo(e.db)).toBeUndefined(); // an expired record is dropped

    const again = await closedRecord();
    const rec2 = (await readUndo(e.db)) as UndoRecord;
    expect(
      (await undoBulkClose(e.api, e.db, again.undoId, rec2.closedAt + UNDO_MAX_AGE_MS)).status
    ).toBe('undone');
  });

  it('is not valid in another browser session (its window ids mean nothing)', async () => {
    const { undoId } = await closedRecord();
    await e.api.storage.session.set({ [sessionKey]: 'a-new-session' });
    expect(await undoBulkClose(e.api, e.db, undoId, e.now())).toEqual({ status: 'expired' });
  });

  it('a record without a session (an old build) is expired', async () => {
    const { undoId } = await closedRecord();
    const record = (await readUndo(e.db)) as UndoRecord;
    const { sessionId: _drop, ...old } = record;
    await e.db.meta.put({ key: 'bulkUndo', value: old });
    expect(await undoBulkClose(e.api, e.db, undoId, e.now())).toEqual({ status: 'expired' });
  });

  it('keeps the tabs that could not be reopened for another try, without duplicating the rest', async () => {
    const { windowId, undoId } = await closedRecord();
    e.api.fake.failNext('tabs.create', 'Cannot create', { skip: 1 });
    const first = await undoBulkClose(e.api, e.db, undoId, e.now());
    expect(first).toMatchObject({ status: 'undone', restored: 1, failed: 1 });
    expect((await readUndo(e.db))?.tabs).toHaveLength(1);
    const second = await undoBulkClose(e.api, e.db, undoId, e.now());
    expect(second).toMatchObject({ status: 'undone', restored: 1, failed: 0 });
    expect(await readUndo(e.db)).toBeUndefined();
    expect((await urlsIn(windowId)).sort()).toEqual([
      'https://a.com/1',
      'https://a.com/2',
      'https://k.com/',
    ]);
  });

  it('a window that could not be opened keeps every tab of it in the slot', async () => {
    const { windowId, tabs } = await windowWith([
      'https://k.com/',
      'https://a.com/1',
      'https://a.com/2',
    ]);
    const res = await bulkClose(deps, {
      action: 'close-others',
      host: at(tabs, 0),
      protectedIds: new Set([at(tabs, 0).id]),
    });
    // Its window is gone too (it only held tabs that were closed): Undo needs a new one.
    await e.api.windows.remove(windowId);
    e.api.fake.failNext('windows.create', 'no window');
    const undone = await undoBulkClose(e.api, e.db, (res as { undoId: string }).undoId, e.now());
    expect(undone).toMatchObject({ restored: 0, failed: 2 });
    expect((await readUndo(e.db))?.tabs).toHaveLength(2);
  });

  describe('more than 10 tabs', () => {
    it('comes back with every URL intact: each tab is discarded only after its URL committed', async () => {
      setCommitPolls(40);
      const urls = Array.from({ length: 12 }, (_, i) => `https://many.com/${i}`);
      const { windowId, tabs } = await windowWith(['https://k.com/', ...urls]);
      const first = await bulkClose(deps, {
        action: 'close-others',
        host: at(tabs, 0),
        protectedIds: new Set([at(tabs, 0).id]),
      });
      const askedFirst = first as { token?: string };
      const closed = await bulkClose(deps, {
        action: 'close-others',
        host: at(tabs, 0),
        protectedIds: new Set([at(tabs, 0).id]),
        ...(askedFirst.token === undefined ? {} : { confirm: askedFirst.token }),
      });
      expect(closed).toMatchObject({ status: 'closed', closed: 12 });
      // New tabs load for a moment before their URL commits, as in a real browser.
      e.api.tabs.onCreated((t) => {
        setTimeout(() => e.api.fake.completeLoad(t.id), 60);
      });
      const blankWhenDiscarded: number[] = [];
      const orig = e.api.tabs.discard.bind(e.api.tabs);
      vi.spyOn(e.api.tabs, 'discard').mockImplementation(async (id) => {
        if (!(await e.api.tabs.get(id)).url) blankWhenDiscarded.push(id);
        return orig(id);
      });
      const undone = await undoBulkClose(
        e.api,
        e.db,
        (closed as { undoId: string }).undoId,
        e.now()
      );
      expect(undone).toMatchObject({ status: 'undone', restored: 12, failed: 0 });
      expect(blankWhenDiscarded).toEqual([]);
      const after = (await e.api.tabs.query({ windowId })).sort((a, b) => a.index - b.index);
      expect(after.map(shown)).toEqual(['https://k.com/', ...urls]);
      // The host tab was never closed; every reopened tab is discarded.
      expect(after.map((t) => t.discarded === true)).toEqual([false, ...urls.map(() => true)]);
    });
  });
});

void TAB_GROUP_ID_NONE;
