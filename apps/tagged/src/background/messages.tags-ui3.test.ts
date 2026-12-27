import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMruTracker } from '../domain/mru';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { createSiteRegistry } from '../domain/sites';
import { tagPage } from '../domain/tags/tags';
import { SWITCH_WARNED_KEY } from '../domain/workspaces/switch';
import { type Env, makeEnv } from '../test-support/env';
import { createMessageRouter, MESSAGE_TYPE } from './messages';

let env: Env;
let sites: ReturnType<typeof createSiteRegistry>;
let router: ReturnType<typeof createMessageRouter>;
let sender: {
  id: string;
  url: string;
  frameId: number;
  tab: { id: number; windowId: number; index: number; active: boolean; pinned: boolean };
};

const EXT_ID = 'test-ext';
const ORIGIN = `chrome-extension://${EXT_ID}`;

async function call<T = unknown>(op: string, args: Record<string, unknown> = {}): Promise<T> {
  const reply = await router.handle({ type: MESSAGE_TYPE, op, args }, sender);
  if (!reply || !reply.ok) {
    throw new Error(`${op} failed: ${reply ? reply.error : 'no reply'}`);
  }
  return reply.value as T;
}

beforeEach(async () => {
  env = makeEnv();
  sites = createSiteRegistry({ api: env.api, db: env.db, locks: env.locks, now: env.now });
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

describe('UI-3 tags & workspaces RPCs', () => {
  it('saves, clears, and returns emoji and about on tags.tree', async () => {
    await call('tags.saveMeta', {
      name: 'work/launch',
      about: 'Launch checklist',
      emoji: '👨‍💻',
      color: 'green',
    });
    let tree = await call<{
      rows: Array<{ name: string; emoji?: string; about?: string; color?: string }>;
    }>('tags.tree', {});
    const row = tree.rows.find((r) => r.name === 'work/launch');
    expect(row).toMatchObject({ emoji: '👨‍💻', about: 'Launch checklist', color: 'green' });

    // Clearing emoji keeps it undefined.
    await call('tags.saveMeta', { name: 'work/launch', emoji: null });
    tree = await call('tags.tree', {});
    expect(tree.rows.find((r) => r.name === 'work/launch')?.emoji).toBeUndefined();
  });

  it('suggests tags locally, respects refusals, and never suggests on private sites', async () => {
    const win = env.api.fake.addWindow({ focused: true });
    env.api.fake.addTab({
      windowId: win.id,
      url: 'https://docs.example.com/new',
      title: 'New Doc',
    });
    env.api.fake.addTab({
      windowId: win.id,
      url: 'https://private.example.com/secret',
      title: 'Secret',
    });
    await tagPage(env.db, { url: 'https://docs.example.com/old', title: 'Old Doc' }, ['research'], {
      now: env.now,
    });
    await call('sites.markPrivate', { url: 'https://private.example.com/secret' });
    await tagPage(env.db, { url: 'https://private.example.com/a', title: 'Old Priv' }, ['secret'], {
      now: env.now,
    });

    const first = await call<{ items: Array<{ key: string; url: string; tag: string }> }>(
      'tags.suggestions',
      {}
    );
    expect(first.items.map((i) => i.url)).toContain('https://docs.example.com/new');
    expect(first.items.map((i) => i.url)).not.toContain('https://private.example.com/secret');

    const hit = first.items.find((i) => i.url === 'https://docs.example.com/new')!;
    await call('tags.refuseSuggestion', { key: hit.key, url: hit.url });

    const second = await call<{ items: Array<{ url: string }> }>('tags.suggestions', {});
    expect(second.items.map((i) => i.url)).not.toContain('https://docs.example.com/new');
  });

  it('switches workspace via RPC and reads/clears active workspace', async () => {
    await env.api.storage.local.set({ [SWITCH_WARNED_KEY]: true });
    const saved = await call<{ id: string }>('workspaces.save', {
      name: 'Client',
      color: 'cyan',
      emoji: '🌴',
      include: ['work'],
      exclude: [],
    });
    const res = await call<{ status: string; active?: { id: string; name: string } }>(
      'workspaces.switch',
      { id: saved.id }
    );
    expect(res.status).toBe('switched');
    expect(await call('workspaces.active', {})).toMatchObject({
      active: { id: saved.id, name: 'Client', color: 'cyan', emoji: '🌴' },
    });
    await call('workspaces.leave', {});
    expect(await call('workspaces.active', {})).toEqual({});
  });

  it('undoes tags.saveMeta about/emoji changes and records caller place', async () => {
    await call('tags.saveMeta', {
      name: 'focus',
      about: 'Initial note',
      emoji: '🔥',
      color: 'orange',
    });
    await call('tags.saveMeta', {
      name: 'focus',
      about: 'Edited note',
      emoji: null,
      color: 'blue',
    });

    const entries = await env.db.history.toArray();
    const metaEntry = entries.find((e) => e.label === 'Updated #focus');
    expect(metaEntry).toBeDefined();
    expect(metaEntry?.place).toBe('page');

    await call('history.undo', { id: metaEntry?.id });
    const tree = await call<{
      rows: Array<{ name: string; about?: string; emoji?: string; color?: string }>;
    }>('tags.tree', {});
    const restored = tree.rows.find((r) => r.name === 'focus');
    expect(restored).toMatchObject({
      about: 'Initial note',
      emoji: '🔥',
      color: 'orange',
    });
  });

  it('uses exact site-rule matching in tags.suggestions and returns historyId on workspaces.delete', async () => {
    const win = env.api.fake.addWindow({ focused: true });
    env.api.fake.addTab({
      windowId: win.id,
      url: 'https://evilfoo.com/page',
      title: 'Evil Foo',
    });
    await sites.create({
      pattern: 'foo.com',
      defaultTags: ['legit'],
    });
    const sug = await call<{ items: Array<{ url: string; tag: string }> }>('tags.suggestions', {});
    expect(sug.items.map((i) => i.url)).not.toContain('https://evilfoo.com/page');

    const saved = await call<{ id: string }>('workspaces.save', {
      name: 'Temp',
      color: 'green',
      include: ['work'],
      exclude: [],
      note: 'Keep this note',
    });
    const del = await call<{ deleted: boolean; historyId?: string }>('workspaces.delete', {
      id: saved.id,
    });
    expect(del.deleted).toBe(true);
    expect(del.historyId).toBeDefined();

    await call('history.undo', { id: del.historyId });
    const restored = await env.db.workspaces.get(saved.id);
    expect(restored).toMatchObject({ id: saved.id, name: 'Temp', note: 'Keep this note' });
  });
});
