import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { setCommitPolls } from '../domain/snapshots/restore';
import { TAB_GROUP_ID_NONE, type Tab } from '../platform/chrome-api';
import { type Env, makeEnv } from '../test-support/env';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';
import { mintPopoverUrl } from './popover';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const popup = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };

let e: Env;
let router: ReturnType<typeof createMessageRouter>;
beforeEach(() => {
  e = makeEnv();
  router = createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, sites: e.sites, locks: e.locks, now: e.now },
    { extensionId: ID, origin: ORIGIN }
  );
});
// Written for the old interface, where the full page alone may do more.
beforeEach(() => e.api.storage.local.set({ [UI_NEXT_KEY]: false }));
afterEach(() => e.close());

const call = (op: string, args: unknown, sender: unknown) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, sender as never) as Promise<MessageResponse>;
const value = async (op: string, args: unknown, sender: unknown) => {
  const r = await call(op, args, sender);
  if (!r.ok) throw new Error(`${op}: ${r.error}`);
  return r.value as never as Record<string, unknown> & Record<string, never>;
};

/** A window of web tabs, with the first one standing in for the page the palette opened over. */
async function windowWith(urls: string[]) {
  const w = e.api.fake.addWindow({ focused: true });
  const blank = (await e.api.tabs.query({ windowId: w.id }))[0] as Tab;
  const tabs = urls.map((url) => e.api.fake.addTab({ windowId: w.id, url, active: false }));
  await e.api.tabs.remove(blank.id);
  return { windowId: w.id, tabs };
}
const fullTabAt = (tab: Tab) => ({
  id: ID,
  url: `${ORIGIN}/tagged.html`,
  frameId: 0,
  tab: { id: tab.id, url: `${ORIGIN}/tagged.html` },
});
async function popoverOver(host: Tab) {
  const url = await mintPopoverUrl(e.api, host.id, 'palette', (p) => `${ORIGIN}${p}`);
  return { id: ID, url, frameId: 2, tab: host };
}
const urlsIn = async (windowId: number) =>
  (await e.api.tabs.query({ windowId })).map((t) => t.url || t.pendingUrl);

describe('the bulk tab commands over the palette', () => {
  it('"Close tabs from {site}" lists the host site, never closes the host, snapshots first, and undoes', async () => {
    const { windowId, tabs } = await windowWith([
      'https://github.com/a',
      'https://gist.github.com/b',
      'https://alice.github.io/',
      'https://example.com/',
    ]);
    const popover = await popoverOver(tabs[0] as Tab);
    const listed = await value('commands.list', { filter: 'close tabs from' }, popover);
    expect((listed.commands as Array<{ title: string }>).map((c) => c.title)).toEqual([
      'Close tabs from github.com',
      'Close tabs from github.com in all windows',
    ]);
    e.api.fake.clearLog();
    const r = await value('commands.run', { id: 'close-site' }, popover);
    expect(r.summary).toBe('Closed 1 tab');
    expect(await urlsIn(windowId)).toEqual([
      'https://github.com/a',
      'https://alice.github.io/',
      'https://example.com/',
    ]);
    expect(e.api.fake.ops().indexOf('windows.getAll')).toBeLessThan(
      e.api.fake.ops().indexOf('tabs.remove')
    );
    const undo = (r.undo as { id: string }).id;
    const back = await value('tabs.bulkUndo', { id: undo }, popover);
    expect(back).toEqual({ summary: 'Restored 1 tab', restored: 1 });
    expect(await urlsIn(windowId)).toContain('https://gist.github.com/b');
  });

  it('above 10 tabs the command asks first, and answering with the token closes them', async () => {
    const urls = [
      'https://keep.test/',
      ...Array.from({ length: 12 }, (_, i) => `https://z.test/${i}`),
    ];
    const { windowId, tabs } = await windowWith(urls);
    const popover = await popoverOver(tabs[0] as Tab);
    const ask = await value('commands.run', { id: 'close-right' }, popover);
    expect(ask.summary).toBe('Close 12 tabs? Enter to confirm');
    expect((await e.api.tabs.query({ windowId })).length).toBe(13);
    const token = (ask.confirm as { token: string }).token;
    const done = await value('commands.run', { id: 'close-right', confirm: token }, popover);
    expect(done.summary).toBe('Closed 12 tabs');
    expect(await urlsIn(windowId)).toEqual(['https://keep.test/']);
  });

  it('a stale confirmation token asks again instead of closing', async () => {
    const { windowId, tabs } = await windowWith([
      'https://keep.test/',
      ...Array.from({ length: 11 }, (_, i) => `https://z.test/${i}`),
    ]);
    const popover = await popoverOver(tabs[0] as Tab);
    const ask = await value('commands.run', { id: 'close-right' }, popover);
    const token = (ask.confirm as { token: string }).token;
    e.api.fake.addTab({ windowId, url: 'https://z.test/new', active: false });
    const again = await value('commands.run', { id: 'close-right', confirm: token }, popover);
    expect(again.summary).toBe('Close 12 tabs? Enter to confirm');
    expect((await e.api.tabs.query({ windowId })).length).toBe(13);
  });

  it('skips pinned and audible tabs and says so', async () => {
    const { tabs } = await windowWith([
      'https://keep.test/',
      'https://a.test/',
      'https://b.test/',
      'https://c.test/',
    ]);
    await e.api.tabs.update((tabs[1] as Tab).id, { pinned: true });
    e.api.fake.setAudible((tabs[2] as Tab).id, true);
    const popover = await popoverOver(tabs[0] as Tab);
    const r = await value('commands.run', { id: 'close-others' }, popover);
    expect(r.summary).toBe('Closed 1 tab · left open: 1 pinned, 1 playing sound');
  });

  it('close-site-all reaches other windows but still spares the tab the palette is in', async () => {
    const one = await windowWith(['https://github.com/a', 'https://x.test/']);
    const two = await windowWith(['https://github.com/b', 'https://y.test/']);
    await e.api.windows.update(one.windowId, { focused: true });
    const popover = await popoverOver(one.tabs[0] as Tab);
    const r = await value('commands.run', { id: 'close-site-all' }, popover);
    expect(r.summary).toBe('Closed 1 tab');
    expect(await urlsIn(one.windowId)).toContain('https://github.com/a');
    expect(await urlsIn(two.windowId)).toEqual(['https://y.test/']);
  });

  it('on the full tab it acts on the last web tab, and never closes the full tab itself', async () => {
    const { windowId, tabs } = await windowWith([
      'https://work.test/',
      'https://a.test/',
      'https://b.test/',
    ]);
    const full = e.api.fake.addTab({ windowId, url: `${ORIGIN}/tagged.html`, active: false });
    await e.mru.flush();
    e.api.fake.setLastAccessed((tabs[0] as Tab).id, Date.now());
    const sender = fullTabAt(full);
    const r = await value('commands.run', { id: 'close-others' }, sender);
    expect(r.summary).toBe('Closed 2 tabs');
    expect(await urlsIn(windowId)).toEqual(['https://work.test/', `${ORIGIN}/tagged.html`]);
  });

  it('"Sort tabs by site" sorts the window the palette is over', async () => {
    const { windowId, tabs } = await windowWith([
      'https://keep.test/',
      'https://z.test/',
      'https://a.test/',
    ]);
    const popover = await popoverOver(tabs[0] as Tab);
    const r = await value('commands.run', { id: 'sort-by-site' }, popover);
    expect(r.summary).toBe('Sorted 3 tabs by site');
    expect(await urlsIn(windowId)).toEqual([
      'https://a.test/',
      'https://keep.test/',
      'https://z.test/',
    ]);
    expect((await value('commands.run', { id: 'sort-by-site' }, popover)).summary).toBe(
      'Already sorted by site.'
    );
  });

  it('"Move tabs from {site} to a new window"', async () => {
    const { windowId, tabs } = await windowWith([
      'https://github.com/a',
      'https://x.test/',
      'https://github.com/b',
    ]);
    const popover = await popoverOver(tabs[0] as Tab);
    const r = await value('commands.run', { id: 'move-site-window' }, popover);
    expect(r.summary).toBe('Moved 2 tabs to a new window');
    expect(await urlsIn(windowId)).toEqual(['https://x.test/']);
  });

  it('refuses in a private window, and on a page with no site', async () => {
    const { tabs } = await windowWith(['https://a.test/', 'https://b.test/']);
    e.api.fake.setIncognito((tabs[0] as Tab).id, true);
    const priv = await popoverOver(await e.api.tabs.get((tabs[0] as Tab).id));
    expect((await value('commands.run', { id: 'close-right' }, priv)).summary).toBe(
      'Bulk tab actions are not available in private windows.'
    );
    const listed = await value('commands.list', { filter: 'close' }, priv);
    expect((listed.commands as Array<{ id: string }>).map((c) => c.id)).not.toContain(
      'close-right'
    );

    const chrome = e.api.fake.addTab({ url: 'chrome://settings/', active: true });
    const popover = await popoverOver(chrome);
    expect((await value('commands.run', { id: 'close-site' }, popover)).summary).toBe(
      'This page has no site to act on.'
    );
    const ids = (
      (await value('commands.list', { filter: '' }, popover)).commands as Array<{ id: string }>
    ).map((c) => c.id);
    expect(ids).toContain('close-right');
    expect(ids).not.toContain('close-site');
  });

  it('a command run with a bad confirm token is a bad request', async () => {
    for (const confirm of ['', 'x'.repeat(201), 5, null]) {
      expect(await call('commands.run', { id: 'close-right', confirm }, popup)).toEqual({
        ok: false,
        error: 'bad-request',
      });
    }
  });

  it('"Undo last bulk close" brings the tabs back from the persisted record, with no id and no toast', async () => {
    const { windowId, tabs } = await windowWith([
      'https://keep.test/',
      'https://a.test/',
      'https://b.test/',
    ]);
    const popover = await popoverOver(tabs[0] as Tab);
    expect((await value('commands.run', { id: 'undo-bulk-close' }, popover)).summary).toMatch(
      /^Nothing to undo/
    );
    await value('commands.run', { id: 'close-others' }, popover);
    expect(await urlsIn(windowId)).toEqual(['https://keep.test/']);
    // The reply (and its Undo id) is lost, as when the worker dies: the command still works.
    const back = await value('commands.run', { id: 'undo-bulk-close' }, popover);
    expect(back.summary).toBe('Restored 2 tabs');
    expect(await urlsIn(windowId)).toEqual([
      'https://keep.test/',
      'https://a.test/',
      'https://b.test/',
    ]);
    // Used up: a second run has nothing.
    expect((await value('commands.run', { id: 'undo-bulk-close' }, popover)).summary).toMatch(
      /^Nothing to undo/
    );
  });

  it('"Undo last bulk close" follows the 1-hour rule', async () => {
    const { tabs } = await windowWith(['https://keep.test/', 'https://a.test/']);
    const popover = await popoverOver(tabs[0] as Tab);
    await value('commands.run', { id: 'close-others' }, popover);
    const later = createMessageRouter(
      {
        api: e.api,
        db: e.db,
        mru: e.mru,
        sites: e.sites,
        locks: e.locks,
        now: () => 61 * 60 * 1000 + 5_000,
      },
      { extensionId: ID, origin: ORIGIN }
    );
    const r = (await later.handle(
      { type: MESSAGE_TYPE, op: 'commands.run', args: { id: 'undo-bulk-close' } },
      popover as never
    )) as MessageResponse;
    expect(r.ok && (r.value as { summary: string }).summary).toContain(
      'Undo is no longer available'
    );
  });

  it('Undo still brings the tabs back after the extension reloads', async () => {
    const { windowId, tabs } = await windowWith(['https://a.example/1', 'https://a.example/2']);
    const popover = await popoverOver(tabs[0] as Tab);
    const r = await value('commands.run', { id: 'close-others' }, popover);
    expect(await urlsIn(windowId)).toEqual(['https://a.example/1']);
    await e.api.storage.session.remove(Object.keys(await e.api.storage.session.get()));
    const back = await value('tabs.bulkUndo', { id: (r.undo as { id: string }).id }, popup);
    expect(back.restored).toBe(1);
    // Which window it was cannot be trusted after a reload: it is open again, somewhere.
    const all = (await e.api.tabs.query({})).map((t) => t.url || t.pendingUrl);
    expect(all.filter((u) => u === 'https://a.example/2')).toHaveLength(1);
  });

  it('tabs.bulkUndo validates its arguments', async () => {
    for (const args of [
      {},
      { id: '' },
      { id: 5 },
      { id: 'x'.repeat(101) },
      { id: 'a', extra: 1 },
      null,
    ]) {
      expect(await call('tabs.bulkUndo', args, popup), JSON.stringify(args)).toEqual({
        ok: false,
        error: 'bad-request',
      });
    }
    expect(await value('tabs.bulkUndo', { id: 'gone' }, popup)).toEqual({
      summary: expect.stringContaining('Undo is no longer available'),
      restored: 0,
    });
  });
});

describe('snapshot commands and the snapshots.* ops', () => {
  it('"Snapshot now" saves, and says so again when nothing changed', async () => {
    await windowWith(['https://a.test/']);
    const first = await value('commands.run', { id: 'snapshot-now' }, popup);
    expect(first.summary).toMatch(/^Snapshot saved \(\d+ tabs\)$/);
    const second = await value('commands.run', { id: 'snapshot-now' }, popup);
    expect(second.summary).toMatch(/^Nothing has changed since the last snapshot/);
    expect(await e.db.snapshots.count()).toBe(1);
  });

  it('"Open snapshots" opens the full tab at #snapshots', async () => {
    await value('commands.run', { id: 'open-snapshots' }, popup);
    const tabs = await e.api.tabs.query({});
    expect(tabs.some((t) => (t.url || t.pendingUrl) === `${ORIGIN}/tagged.html#snapshots`)).toBe(
      true
    );
  });

  it('every snapshots.* op is refused from the toolbar popup and a popover; the full tab may call them', async () => {
    const { tabs } = await windowWith(['https://a.test/']);
    const popover = await popoverOver(tabs[0] as Tab);
    const full = fullTabAt(tabs[0] as Tab);
    const ops: Array<[string, unknown]> = [
      ['snapshots.list', {}],
      ['snapshots.get', { id: 'x' }],
      ['snapshots.restore', { id: 'x' }],
      ['snapshots.restoreTab', { id: 'x', windowId: 1, tabIndex: 0 }],
      ['snapshots.delete', { id: 'x' }],
    ];
    for (const [op, args] of ops) {
      expect(await call(op, args, popup), `${op} popup`).toEqual({
        ok: false,
        error: 'bad-request',
      });
      expect(await call(op, args, popover), `${op} popover`).toEqual({
        ok: false,
        error: 'bad-request',
      });
    }
    expect((await call('snapshots.list', {}, full)).ok).toBe(true);
  });

  it('validates arguments', async () => {
    const { tabs } = await windowWith(['https://a.test/']);
    const full = fullTabAt(tabs[0] as Tab);
    const bad: Array<[string, unknown]> = [
      ['snapshots.list', { x: 1 }],
      ['snapshots.get', {}],
      ['snapshots.get', { id: '   ' }],
      ['snapshots.get', { id: 'x'.repeat(101) }],
      ['snapshots.get', { id: 'a', more: 1 }],
      ['snapshots.restore', { id: 'a', windowIds: [] }],
      ['snapshots.restore', { id: 'a', windowIds: ['1'] }],
      ['snapshots.restore', { id: 'a', windowIds: [1.5] }],
      ['snapshots.restore', { id: 'a', confirmed: 'yes' }],
      ['snapshots.restore', { id: 'a', mode: 'x' }],
      ['snapshots.restoreTab', { id: 'a', windowId: 1 }],
      ['snapshots.restoreTab', { id: 'a', windowId: 1, tabIndex: -1 }],
      ['snapshots.restoreTab', { id: 'a', windowId: '1', tabIndex: 0 }],
      ['snapshots.delete', { id: '' }],
    ];
    for (const [op, args] of bad) {
      expect(await call(op, args, full), `${op} ${JSON.stringify(args)}`).toEqual({
        ok: false,
        error: 'bad-request',
      });
    }
    expect(await call('snapshots.get', { id: 'missing' }, full)).toEqual({
      ok: false,
      error: 'not-found',
    });
    expect(await call('snapshots.restore', { id: 'missing' }, full)).toEqual({
      ok: false,
      error: 'not-found',
    });
  });

  it('close three tabs, and the list says 3 are not open; restoring a window brings them back in a new window', async () => {
    const { windowId, tabs } = await windowWith([
      'https://keep.test/',
      'https://a.test/1',
      'https://a.test/2',
      'https://a.test/3',
    ]);
    const full = fullTabAt(tabs[0] as Tab);
    await value('commands.run', { id: 'snapshot-now' }, popup);
    for (const t of tabs.slice(1)) await e.api.tabs.remove(t.id);
    const list = await value('snapshots.list', {}, full);
    const [row] = list.snapshots as Array<{ id: string; notOpen: number; windowCount: number }>;
    expect(row?.notOpen).toBe(3);
    const detail = (await value('snapshots.get', { id: row?.id }, full)).snapshot as {
      windows: Array<{ windowId: number; notOpen: number; tabs: Array<{ status: string }> }>;
    };
    const mine = detail.windows.find((w) => w.notOpen === 3);
    expect(mine?.tabs.filter((t) => t.status === 'closed')).toHaveLength(3);
    const before = (await e.api.windows.getAll()).map((w) => w.id);
    const res = await value(
      'snapshots.restore',
      { id: row?.id, windowIds: [mine?.windowId] },
      full
    );
    expect(res.status).toBe('restored');
    expect(res.summary).toBe('Restored 3 tabs · 1 already open');
    const fresh = (await e.api.windows.getAll()).filter((w) => !before.includes(w.id));
    expect(fresh).toHaveLength(1);
    expect(
      (await e.api.tabs.query({ windowId: fresh[0]?.id })).map((t) => t.url || t.pendingUrl)
    ).toEqual(['https://a.test/1', 'https://a.test/2', 'https://a.test/3']);
    expect(await urlsIn(windowId)).toEqual(['https://keep.test/']);
    expect(
      ((await value('snapshots.list', {}, full)).snapshots as Array<{ notOpen: number }>)[0]
        ?.notOpen
    ).toBe(0);
  });

  it('a restore of more than 50 tabs asks first', async () => {
    const urls = Array.from({ length: 55 }, (_, i) => `https://m.test/${i}`);
    const { tabs } = await windowWith(['https://keep.test/', ...urls]);
    const full = fullTabAt(tabs[0] as Tab);
    await value('commands.run', { id: 'snapshot-now' }, popup);
    for (const t of tabs.slice(1)) await e.api.tabs.remove(t.id);
    const id = ((await value('snapshots.list', {}, full)).snapshots as Array<{ id: string }>)[0]
      ?.id;
    const ask = await value('snapshots.restore', { id }, full);
    expect(ask).toMatchObject({ status: 'confirm', wouldOpen: 55 });
    expect((await value('snapshots.restore', { id, confirmed: true }, full)).status).toBe(
      'restored'
    );
  });

  it('restoreTab opens one tab in the window of the asking page; delete removes the snapshot', async () => {
    const { windowId, tabs } = await windowWith(['https://keep.test/', 'https://only.test/']);
    const full = fullTabAt(tabs[0] as Tab);
    await value('commands.run', { id: 'snapshot-now' }, popup);
    await e.api.tabs.remove((tabs[1] as Tab).id);
    const id = ((await value('snapshots.list', {}, full)).snapshots as Array<{ id: string }>)[0]
      ?.id as string;
    const detail = (await value('snapshots.get', { id }, full)).snapshot as {
      windows: Array<{ windowId: number; tabs: Array<{ url: string }> }>;
    };
    const w = detail.windows.find((x) => x.tabs.some((t) => t.url === 'https://only.test/'));
    const tabIndex = w?.tabs.findIndex((t) => t.url === 'https://only.test/') as number;
    const opened = await value(
      'snapshots.restoreTab',
      { id, windowId: w?.windowId, tabIndex },
      full
    );
    expect(opened.status).toBe('opened');
    expect(await urlsIn(windowId)).toContain('https://only.test/');
    expect(
      (await value('snapshots.restoreTab', { id, windowId: w?.windowId, tabIndex }, full)).status
    ).toBe('already-open');
    expect(await value('snapshots.delete', { id }, full)).toEqual({ deleted: true });
    expect(await value('snapshots.delete', { id }, full)).toEqual({ deleted: false });
  });

  it('"Restore last snapshot" asks first, naming the tabs, then restores the newest snapshot with closed tabs', async () => {
    const { tabs } = await windowWith([
      'https://keep.test/',
      'https://gone.test/1',
      'https://gone.test/2',
    ]);
    await value('commands.run', { id: 'snapshot-now' }, popup);
    // Nothing is closed yet: there is nothing to restore.
    expect((await value('commands.run', { id: 'restore-last-snapshot' }, popup)).summary).toBe(
      'Every tab of your snapshots is open already.'
    );
    for (const t of tabs.slice(1)) await e.api.tabs.remove(t.id);
    const ask = await value('commands.run', { id: 'restore-last-snapshot' }, popup);
    expect(ask.summary).toMatch(/^Restore 2 tabs from Today \d\d:\d\d\? Enter to confirm$/);
    const before = (await e.api.tabs.query({})).length;
    const token = (ask.confirm as { token: string }).token;
    expect((await e.api.tabs.query({})).length).toBe(before);
    const done = await value(
      'commands.run',
      { id: 'restore-last-snapshot', confirm: token },
      popup
    );
    expect(done.summary).toMatch(/^Restored 2 tabs/);
    // A token for a state that changed asks again.
    const again = await value(
      'commands.run',
      { id: 'restore-last-snapshot', confirm: token },
      popup
    );
    expect(again.summary).toBe('Every tab of your snapshots is open already.');
  });

  it('tags nothing of a private window into a snapshot', async () => {
    const { tabs } = await windowWith(['https://public.test/']);
    const priv = e.api.fake.addWindow({ focused: false });
    const t = e.api.fake.addTab({ windowId: priv.id, url: 'https://secret.test/', active: false });
    for (const x of await e.api.tabs.query({ windowId: priv.id }))
      e.api.fake.setIncognito(x.id, true);
    void t;
    await value('commands.run', { id: 'snapshot-now' }, popup);
    const rows = await e.db.snapshots.toArray();
    expect(JSON.stringify(rows)).not.toContain('secret.test');
    expect(JSON.stringify(rows)).toContain('public.test');
    expect(tabs[0]?.groupId).toBe(TAB_GROUP_ID_NONE);
  });
});

setCommitPolls(0);
