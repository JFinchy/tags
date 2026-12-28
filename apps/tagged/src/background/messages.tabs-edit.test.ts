import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMruTracker } from '../domain/mru';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { createSiteRegistry } from '../domain/sites';
import { tagPage } from '../domain/tags/tags';
import { type Env, makeEnv } from '../test-support/env';
import { createMessageRouter, MESSAGE_TYPE } from './messages';

let env: Env;
let router: ReturnType<typeof createMessageRouter>;

const EXT_ID = 'test-ext';
const ORIGIN = `chrome-extension://${EXT_ID}`;
let sender: {
  id: string;
  url: string;
  frameId: number;
  tab: { id: number; windowId: number; index: number; active: boolean; pinned: boolean };
};

async function call<T = unknown>(op: string, args: Record<string, unknown> = {}): Promise<T> {
  const reply = await router.handle({ type: MESSAGE_TYPE, op, args }, sender);
  if (!reply || !reply.ok) {
    throw new Error(`${op} failed: ${reply ? reply.error : 'no reply'}`);
  }
  return reply.value as T;
}

beforeEach(async () => {
  env = makeEnv();
  const sites = createSiteRegistry({
    api: env.api,
    db: env.db,
    locks: env.locks,
    now: env.now,
  });
  await sites.ready();
  const mru = createMruTracker(env.api, { now: env.now, sites });
  await env.api.storage.local.set({ [UI_NEXT_KEY]: true });
  const win = env.api.fake.addWindow({ focused: true });
  const pageTab = env.api.fake.addTab({
    windowId: win.id,
    url: `${ORIGIN}/tagged.html`,
    title: 'Tagged',
    active: true,
  });
  sender = { id: EXT_ID, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: pageTab };
  router = createMessageRouter(
    { api: env.api, db: env.db, mru, locks: env.locks, now: env.now, sites },
    { extensionId: EXT_ID, origin: ORIGIN }
  );
});

afterEach(() => {
  env.close();
});

describe('tabs edit & peek RPCs', () => {
  it('closes non-pinned tabs, skips pinned/audible, and asks confirm above 10', async () => {
    const win = env.api.fake.addWindow({ focused: true });
    const pinned = env.api.fake.addTab({
      windowId: win.id,
      url: 'https://a.example/pin',
      pinned: true,
    });
    const tabs = Array.from({ length: 12 }, (_, i) =>
      env.api.fake.addTab({ windowId: win.id, url: `https://a.example/${i}`, title: `T${i}` })
    );
    const first = await call<{ confirm?: { token: string; count: number }; closed: number }>(
      'tabs.close',
      { tabIds: [pinned.id, ...tabs.map((t) => t.id)] }
    );
    expect(first.closed).toBe(0);
    expect(first.confirm?.count).toBe(12);

    const second = await call<{ closed: number; skipped: number }>('tabs.close', {
      tabIds: [pinned.id, ...tabs.map((t) => t.id)],
      confirm: first.confirm?.token,
    });
    expect(second.closed).toBe(12);
    expect(second.skipped).toBe(1);
    expect(await env.api.tabs.get(pinned.id)).toBeTruthy();
  });

  it('keeps the last window alive when closing all non-pinned tabs', async () => {
    const win = env.api.fake.addWindow({ focused: true });
    const t = env.api.fake.addTab({ windowId: win.id, url: 'https://a.example/only' });
    await call('tabs.close', { tabIds: [t.id] });
    const remaining = await env.api.tabs.query({});
    expect(remaining.length).toBeGreaterThanOrEqual(1);
  });

  it('groups, moves, reorders, pins, mutes, and updates page meta', async () => {
    const w1 = env.api.fake.addWindow({ focused: true });
    const w2 = env.api.fake.addWindow({ focused: false });
    const a = env.api.fake.addTab({ windowId: w1.id, url: 'https://a.example/1', title: 'One' });
    const b = env.api.fake.addTab({ windowId: w1.id, url: 'https://a.example/2', title: 'Two' });

    const g = await call<{ grouped: number; groupId?: number }>('tabs.group', {
      tabIds: [a.id, b.id],
      title: 'Work',
      color: 'blue',
    });
    expect(g.grouped).toBe(2);
    expect(g.groupId).toBeDefined();

    const r = await call<{ moved: number }>('tabs.reorder', {
      tabIds: [b.id],
      windowId: w1.id,
      index: 0,
    });
    expect(r.moved).toBe(1);

    const m = await call<{ moved: number }>('tabs.moveToWindow', {
      tabIds: [b.id],
      windowId: w2.id,
    });
    expect(m.moved).toBe(1);

    const p = await call<{ pinned: boolean }>('tabs.pin', { tabId: a.id, pinned: true });
    expect(p.pinned).toBe(true);

    const mt = await call<{ muted: boolean }>('tabs.mute', { tabId: a.id, muted: true });
    expect(mt.muted).toBe(true);

    const meta = await call<{ name?: string; note?: string }>('tabs.updateMeta', {
      key: 'https://a.example/1',
      url: 'https://a.example/1',
      title: 'One',
      name: 'Custom One',
      note: 'Important note',
    });
    expect(meta.name).toBe('Custom One');
    expect(meta.note).toBe('Important note');

    const cleared = await call<{ name?: string; note?: string }>('tabs.updateMeta', {
      key: 'https://a.example/1',
      url: 'https://a.example/1',
      name: null,
    });
    expect(cleared.name).toBeUndefined();
    expect(cleared.note).toBe('Important note');
  });

  it('returns peek data with tags, note, and related pages', async () => {
    await tagPage(env.db, { url: 'https://a.example/1', title: 'One' }, ['work'], { now: env.now });
    await tagPage(env.db, { url: 'https://b.example/2', title: 'Two' }, ['work'], { now: env.now });
    await call('tabs.updateMeta', {
      key: 'https://a.example/1',
      url: 'https://a.example/1',
      note: 'Check Safari redirect',
    });
    const peek = await call<{
      note?: string;
      tags: Array<{ name: string }>;
      related: Array<{ title: string }>;
    }>('tabs.peek', { key: 'https://a.example/1', url: 'https://a.example/1' });
    expect(peek.note).toBe('Check Safari redirect');
    expect(peek.tags.map((t) => t.name)).toEqual(['work']);
    expect(peek.related.map((r) => r.title)).toContain('Two');
  });

  it('supports reading.keep and tabs.list excludeTags + includeSaved + tagSlots', async () => {
    const win = env.api.fake.addWindow({ focused: true });
    env.api.fake.addTab({ windowId: win.id, url: 'https://a.example/open', title: 'Open' });
    await tagPage(env.db, { url: 'https://a.example/saved', title: 'Saved' }, ['alpha'], {
      now: env.now,
    });
    await env.db.reading.put({
      key: 'https://a.example/saved',
      status: 'unread',
      addedAt: env.now() - 40 * 24 * 3_600_000,
    });

    const kept = await call<{ kept: number }>('reading.keep', {
      keys: ['https://a.example/saved'],
    });
    expect(kept.kept).toBe(1);

    const openOnly = await call<{ saved: unknown[]; tagSlots: Array<{ name: string }> }>(
      'tabs.list',
      { includeSaved: false }
    );
    expect(openOnly.saved).toHaveLength(0);
    expect(openOnly.tagSlots.map((s) => s.name)).toContain('alpha');

    const excluded = await call<{ saved: unknown[] }>('tabs.list', {
      excludeTags: ['alpha'],
    });
    expect(excluded.saved).toHaveLength(0);
  });

  it('toggles tags on and off with Undo, undoes grouping, and undoes page meta edits', async () => {
    const win = env.api.fake.addWindow({ focused: true });
    const t1 = env.api.fake.addTab({
      windowId: win.id,
      url: 'https://a.example/tog',
      title: 'Toggle',
    });

    const added = await call<{ changed: number }>('tabs.toggleTag', {
      pages: [{ url: t1.url!, title: t1.title }],
      tag: 'focus',
      remove: false,
    });
    expect(added.changed).toBe(1);
    let page = await env.db.pages.get('https://a.example/tog');
    expect(page?.tagIds).toHaveLength(1);

    const removed = await call<{ changed: number }>('tabs.toggleTag', {
      pages: [{ url: t1.url!, title: t1.title }],
      tag: 'focus',
      remove: true,
    });
    expect(removed.changed).toBe(1);
    page = await env.db.pages.get('https://a.example/tog');
    expect(page?.tagIds).toHaveLength(0);

    // Undo removing the tag restores it
    const histAfterTag = await call<{ entries: Array<{ id: string; kind: string }> }>(
      'history.list',
      {
        limit: 5,
      }
    );
    const tagUndoId = histAfterTag.entries.find((e) => e.kind === 'tags.change')?.id;
    expect(tagUndoId).toBeDefined();
    await call('history.undo', { id: tagUndoId });
    page = await env.db.pages.get('https://a.example/tog');
    expect(page?.tagIds).toHaveLength(1);

    // Group + Undo
    await call('tabs.group', { tabIds: [t1.id], title: 'Focus', color: 'blue' });
    const histAfterGroup = await call<{ entries: Array<{ id: string; kind: string }> }>(
      'history.list',
      {
        limit: 5,
      }
    );
    const groupUndoId = histAfterGroup.entries.find((e) => e.kind === 'groups.change')?.id;
    expect(groupUndoId).toBeDefined();
    await call('history.undo', { id: groupUndoId });
    const ungrouped = await env.api.tabs.get(t1.id);
    expect(ungrouped.groupId ?? -1).toBe(-1);

    // Meta update + Undo
    await call('tabs.updateMeta', {
      key: 'https://a.example/tog',
      url: 'https://a.example/tog',
      name: 'Renamed',
      note: 'A note',
    });
    expect((await env.db.pages.get('https://a.example/tog'))?.note).toBe('A note');
    const histAfterMeta = await call<{ entries: Array<{ id: string; kind: string }> }>(
      'history.list',
      {
        limit: 5,
      }
    );
    const metaUndoId = histAfterMeta.entries.find((e) => e.kind === 'tabs.meta')?.id;
    expect(metaUndoId).toBeDefined();
    await call('history.undo', { id: metaUndoId });
    expect((await env.db.pages.get('https://a.example/tog'))?.note).toBeUndefined();
    expect((await env.db.pages.get('https://a.example/tog'))?.name).toBeUndefined();
  });

  it('rejects tabs.updateMeta when key does not match url', async () => {
    const reply = await router.handle(
      {
        type: MESSAGE_TYPE,
        op: 'tabs.updateMeta',
        args: {
          key: 'https://other.example/secret',
          url: 'https://public.example/page',
          note: 'Injected',
        },
      },
      sender
    );
    expect(reply?.ok).toBe(false);
    expect(await env.db.pages.get('https://other.example/secret')).toBeUndefined();
  });

  it('Peek shows the start of the page text, but not while presenting', async () => {
    const url = 'https://a.example/1';
    await env.db.excerpts.put({ key: url, url, text: 'How to bake bread', updatedAt: 1 } as never);
    expect(await call('tabs.peek', { key: url, url })).toMatchObject({
      description: 'How to bake bread',
    });
    await env.api.storage.local.set({ 'tagged.presenting': { on: true, mode: 'except' } });
    expect(await call('tabs.peek', { key: url, url })).not.toHaveProperty('description');
  });

  it('rejects tabs.peek when key does not match url', async () => {
    const reply = await router.handle(
      {
        type: MESSAGE_TYPE,
        op: 'tabs.peek',
        args: {
          key: 'https://other.example/secret',
          url: 'https://public.example/page',
        },
      },
      sender
    );
    expect(reply?.ok).toBe(false);
  });

  it('does not leak incognito tab titles via tabs.peek tabId', async () => {
    const privWin = env.api.fake.addWindow({ focused: false });
    const privTab = env.api.fake.addTab({
      windowId: privWin.id,
      url: 'https://secret.example/doc',
      title: 'Secret Incognito Title',
    });
    env.api.fake.setIncognito(privTab.id, true);
    const peek = await call<{ title: string }>('tabs.peek', {
      key: 'https://public.example/page',
      url: 'https://public.example/page',
      tabId: privTab.id,
    });
    expect(peek.title).not.toBe('Secret Incognito Title');
  });

  it('records real post-move index in tabs.moveToWindow history', async () => {
    const win1 = env.api.fake.addWindow({ focused: true });
    const win2 = env.api.fake.addWindow({ focused: false });
    env.api.fake.addTab({ windowId: win2.id, url: 'https://a.example/existing', title: 'Exist' });
    const tMove = env.api.fake.addTab({
      windowId: win1.id,
      url: 'https://a.example/move',
      title: 'Move Me',
    });
    await call('tabs.moveToWindow', { tabIds: [tMove.id], windowId: win2.id });
    const moved = await env.api.tabs.get(tMove.id);
    const rows = await env.db.history.toArray();
    const arrange = rows.find((r) => r.kind === 'tabs.arrange');
    expect(arrange).toBeDefined();
    const moves = (arrange!.parts[0]?.payload as { moves?: Array<{ toIndex: number }> })?.moves;
    expect(moves?.[0]?.toIndex).toBe(moved.index);
  });

  it('removes fallback tab when tabs.close is blocked by Leave site?', async () => {
    const win = env.api.fake.addWindow({ focused: true });
    const only = env.api.fake.addTab({
      windowId: win.id,
      url: 'https://a.example/ask',
      title: 'Asking',
    });
    // Close any default tabs in all windows so only `only` remains.
    for (const t of await env.api.tabs.query({})) {
      if (t.id !== only.id) await env.api.tabs.remove(t.id);
    }
    env.api.fake.askBeforeClose(only.id);
    const res = await call<{ closed: number; skipped: number }>('tabs.close', {
      tabIds: [only.id],
    });
    expect(res.closed).toBe(0);
    expect(res.skipped).toBe(1);
    const after = await env.api.tabs.query({});
    expect(after.map((t) => t.id)).toEqual([only.id]);
  });
});
