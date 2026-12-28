import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type OmniboxResult, omniboxSuggestions } from '../domain/omnibox/suggestions';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { type Env, makeEnv } from '../test-support/env';
import { ACCESS } from './access';
import { createMessageRouter, MESSAGE_TYPE, type MessageOp } from './messages';
import { ALL_OPS, shownWhilePresenting } from './presenting';

/** In every hidden thing below. No answer may hold it while presenting. */
const SECRET = 'zebrasecret';
const ORIGIN = 'chrome-extension://test-ext';
let env: Env;
let router: ReturnType<typeof createMessageRouter>;
let sender: { id: string; url: string; frameId: number; tab: unknown };

const send = (op: string, args: unknown = {}) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, sender as never);
async function ask<T = Record<string, unknown>>(op: string, args: unknown = {}): Promise<T> {
  const reply = await send(op, args);
  if (!reply?.ok) throw new Error(`${op}: ${reply?.error}`);
  return reply.value as T;
}

const WORK_SPACE = '11111111-1111-4111-8111-111111111111';
const HOME_SPACE = '22222222-2222-4222-8222-222222222222';
const WORK = 'https://work.example/a';
const HOME = `https://${SECRET}.example/plan`;

beforeEach(async () => {
  env = makeEnv();
  await env.api.storage.local.set({ [UI_NEXT_KEY]: true });
  const { db } = env;
  const tag = (id: string, name: string) => ({
    id,
    name,
    key: name,
    color: 'blue' as const,
    createdAt: 1,
  });
  await db.tags.bulkPut([
    { ...tag('t1', 'work/api'), about: `about ${SECRET}` },
    { ...tag('t0', 'work'), createdAt: 1 },
    tag('t2', SECRET),
    tag('t3', `${SECRET}/trip`),
  ]);
  const page = (url: string, title: string, tagIds: string[]) => ({
    key: url,
    url,
    title,
    tagIds,
    note: `note ${SECRET}`,
    createdAt: 1,
    updatedAt: 1,
    retrievals: 0,
  });
  await db.pages.bulkPut([
    // Seen, and tagged with something hidden too.
    page(WORK, 'Work page', ['t1', 't2']),
    page(HOME, `Plan ${SECRET}`, ['t3']),
    page(`https://loose.example/${SECRET}`, SECRET, []),
  ]);
  const space = (id: string, name: string, include: string[]) => ({
    id,
    name,
    key: name.toLowerCase(),
    color: 'blue' as const,
    include,
    exclude: [`${SECRET}/not`],
    note: `left at ${SECRET}`,
    createdAt: 1,
    updatedAt: 1,
  });
  await db.workspaces.bulkPut([
    // Without the exclude, or the work page would be bumped out.
    { ...space(WORK_SPACE, 'Work', ['work']), exclude: [] },
    space(HOME_SPACE, `Home ${SECRET}`, [`${SECRET}/trip`]),
  ]);
  const win = env.api.fake.addWindow({ focused: true });
  const own = env.api.fake.addTab({
    windowId: win.id,
    url: `${ORIGIN}/tagged.html`,
    title: 'Tagged',
    active: true,
  });
  const behind = { windowId: win.id, active: false };
  env.api.fake.addTab({ ...behind, url: WORK, title: 'Work page', openerTabId: own.id });
  env.api.fake.addTab({ ...behind, url: HOME, title: `Plan ${SECRET}` });
  sender = { id: 'test-ext', url: `${ORIGIN}/tagged.html`, frameId: 0, tab: own };
  await env.sites.ready();
  router = createMessageRouter(
    { api: env.api, db, mru: env.mru, locks: env.locks, now: env.now, sites: env.sites },
    { extensionId: 'test-ext', origin: ORIGIN }
  );
});
afterEach(() => env.close());

const only = { on: true, mode: 'only', keepId: WORK_SPACE };
const except = { on: true, mode: 'except', hideIds: [HOME_SPACE] };

/** What the messages that need something are asked. A new one that is shown needs a line here. */
const ASK: Partial<Record<MessageOp, unknown[]>> = {
  'palette.query': [{ input: '' }, { input: 'plan' }, { input: '@' }, { input: SECRET }],
  'meaning.query': [{ input: 'plan of the trip' }],
  'tags.suggest': [{ prefix: '' }, { prefix: SECRET.slice(0, 3), limit: 100 }],
  'tags.suggestForPage': [{ url: WORK }],
  'tags.defaultsForPage': [{ url: WORK }],
  'tabs.peek': [{ key: WORK, url: WORK }],
  'commands.list': [{ filter: '' }, { filter: 'home' }, { filter: SECRET.slice(0, 4) }],
  'tabs.list': [{}, { filter: 'saved' }, { query: 'e' }, { sort: 'space' }],
};
/** They open something: nothing to read. */
const OPENS = new Set(['full.open', 'results.open', 'popover.close', 'ai.cancel']);

describe('while presenting', () => {
  it('the planted word is really there, so that this test can fail', async () => {
    for (const [op, args] of [
      ['tabs.list', {}],
      ['tags.tree', {}],
      ['workspaces.list', {}],
      ['palette.query', { input: '' }],
      ['tags.suggest', { prefix: '' }],
      ['commands.list', { filter: '' }],
      ['tabs.peek', { key: WORK, url: WORK }],
    ] as const) {
      expect(JSON.stringify(await ask(op, args)), op).toContain(SECRET);
    }
  });

  for (const [name, state] of [
    ['only one workspace', only],
    ['everything except one', except],
  ] as const) {
    it(`${name}: no message says anything hidden`, async () => {
      // In no workspace: hidden by the first, shown by the second.
      if (state.mode === 'except') await env.db.pages.delete(`https://loose.example/${SECRET}`);
      await ask('presenting.set', state);
      for (const op of ALL_OPS) {
        if (shownWhilePresenting(op) === 'held') {
          // Whatever it is asked, and before it does anything.
          if (ACCESS[op].page !== 'never') {
            expect(await send(op), op).toEqual({ ok: false, error: 'presenting' });
          }
          continue;
        }
        if (ACCESS[op].changes || OPENS.has(op)) continue;
        for (const args of ASK[op] ?? [{}]) {
          const text = JSON.stringify(await ask(op, args));
          // What was typed comes back in the query.
          const typed = JSON.stringify(args).includes(SECRET);
          const seen = typed
            ? JSON.stringify(((await ask(op, args)) as { results?: unknown }).results)
            : text;
          expect(seen, `${op} ${JSON.stringify(args)}`).not.toContain(SECRET);
        }
      }
    });
  }

  it('the address bar finds a shown page, without the name of a hidden tag', async () => {
    const shown = (found: OmniboxResult[]) => omniboxSuggestions('work', found);
    for (const next of [true, false]) {
      await env.api.storage.local.set({ [UI_NEXT_KEY]: next });
      await ask('presenting.set', { on: false });
      expect(JSON.stringify(shown(await router.search('work')))).toContain(SECRET);
      for (const state of [only, except]) {
        await ask('presenting.set', state);
        const found = JSON.stringify(shown(await router.search('work')));
        expect(found).toMatch(/Work.{0,20}page/);
        expect(found).not.toContain(SECRET);
      }
    }
  });

  it('Closing idle tabs and Memory: only shown tabs, and no numbers about the others', async () => {
    const old = env.now() - 40 * 24 * 3_600_000;
    for (const t of await env.api.tabs.query({})) env.api.fake.setLastAccessed(t.id, old);
    const [hidden] = (await env.api.tabs.query({})).filter((t) => t.url === HOME);
    env.api.fake.setAudible(hidden?.id as number, true);
    await ask('shelf.settings.set', { patch: { enabled: true } });
    await ask('shelf.keep', { tabId: hidden?.id, on: true });
    const log = { url: HOME, title: `Plan ${SECRET}`, bookmarkId: 'b', shelvedAt: env.now() };
    await env.db.shelfLog.put({ ...log, id: 1, normalisedUrl: HOME } as never);
    // There before, or the rest proves nothing.
    expect(JSON.stringify(await ask('performance.get'))).toContain(SECRET);
    const idle = await ask<{ recent: unknown[]; kept: unknown[] }>('shelf.state');
    expect([idle.recent.length, idle.kept.length]).toEqual([1, 1]);
    await ask('presenting.set', only);
    expect(JSON.stringify(await ask('performance.get'))).not.toContain(SECRET);
    expect(await ask('performance.get')).toMatchObject({ view: { kept: {}, duplicates: 0 } });
    expect(JSON.stringify(await ask('shelf.state'))).not.toContain(SECRET);
    // What acts on tabs that are not shown stays shut.
    for (const op of ['performance.flagged', 'shelf.sweep', 'shelf.shelve', 'shelf.undo']) {
      expect(await send(op), op).toEqual({ ok: false, error: 'presenting' });
    }
  });

  it('still shows what may be seen', async () => {
    await ask('presenting.set', only);
    const list = await ask<{ open: Array<{ title: string; tags: string[] }> }>('tabs.list');
    expect(list.open.find((t) => t.title === 'Work page')?.tags).toEqual(['work/api']);
    const tree = await ask<{ rows: Array<{ name: string; count: number }> }>('tags.tree');
    expect(tree.rows.map((r) => [r.name, r.count])).toEqual([
      ['work', 1],
      ['work/api', 1],
    ]);
    const commands = await ask<{ commands: Array<{ id: string }> }>('commands.list', {
      filter: '',
    });
    const ids = commands.commands.map((c) => c.id);
    expect(ids).toEqual(
      expect.arrayContaining(['stash-tab', 'close-others', `open-workspace:${WORK_SPACE}`])
    );
    expect(ids).not.toContain(`open-workspace:${HOME_SPACE}`);
    const spaces = await ask<{ workspaces: Array<{ name: string }> }>('workspaces.list');
    expect(spaces.workspaces.map((w) => w.name)).toEqual(['Work']);
  });

  it('is stored where a restart leaves it, and stopping shows everything again', async () => {
    await ask('presenting.set', only);
    expect(await env.api.storage.local.get('tagged.presenting')).toMatchObject({
      'tagged.presenting': { on: true },
    });
    expect(await ask('presenting.get')).toMatchObject({
      on: true,
      mode: 'only',
      keepId: WORK_SPACE,
    });
    expect(await ask('presenting.set', { on: false })).toMatchObject({
      on: false,
      keepId: WORK_SPACE,
    });
    expect(JSON.stringify(await ask('tabs.list'))).toContain(SECRET);
  });

  it('refuses a choice that would hide nothing, or everything, without a word', async () => {
    for (const bad of [
      { on: true },
      { on: true, mode: 'only' },
      { on: true, mode: 'only', keepId: 'gone' },
      { on: true, mode: 'except', hideIds: ['gone'] },
      { on: true, mode: 'except', hideIds: HOME_SPACE },
      { on: 'yes', mode: 'only', keepId: WORK_SPACE },
      null,
    ]) {
      expect(await send('presenting.set', bad), JSON.stringify(bad)).toEqual({
        ok: false,
        error: 'bad-request',
      });
    }
    expect(await ask('presenting.get')).toMatchObject({ on: false });
  });

  it('the front page of another window is as hidden as any', async () => {
    const other = env.api.fake.addWindow({ focused: false });
    env.api.fake.addTab({
      windowId: other.id,
      url: `https://${SECRET}.example/plan?2`,
      title: `Other ${SECRET}`,
      active: true,
    });
    await ask('presenting.set', only);
    for (const [op, args] of [
      ['tabs.list', {}],
      ['palette.query', { input: '' }],
    ] as const) {
      expect(JSON.stringify(await ask(op, args)), op).not.toContain(SECRET);
    }
    // And the page you are on shows, whatever it is.
    await env.api.windows.update(other.id, { focused: true });
    const list = await ask<{ open: Array<{ title: string }> }>('tabs.list');
    expect(list.open.map((t) => t.title)).toContain(`Other ${SECRET}`);
  });

  it('says how many pages a choice hides, before it hides them', async () => {
    const { on: _, ...choice } = only;
    // The page of the other workspace, one in none, and two New Tab pages.
    expect(await ask('presenting.preview', only)).toEqual({
      pages: 4,
      open: 3,
      // The two New Tab pages cannot be saved.
      away: { go: 3, aside: 2, stay: 0 },
    });
    expect(await ask('presenting.preview', except)).toEqual({
      pages: 1,
      open: 1,
      away: { go: 1, aside: 0, stay: 0 },
    });
    expect(await send('presenting.preview', choice)).toMatchObject({ ok: false });
    expect(await ask('presenting.get')).toMatchObject({ on: false });
    await ask('presenting.set', only);
    expect(await send('presenting.preview', only)).toEqual({ ok: false, error: 'presenting' });
  });

  it('undo reaches only what was done since, and does not name it', async () => {
    const step = (id: string, at: number) => ({
      id,
      at,
      expiresAt: at + 1e9,
      kind: 'tabs.close',
      label: `Closed ${SECRET}`,
      place: 'dialog' as const,
      status: 'done' as const,
      parts: [],
    });
    await env.db.history.bulkPut([step('before', env.now() - 1000)]);
    await ask('presenting.set', only);
    await env.db.history.bulkPut([step('since', env.now() + 1)]);
    const { entries } = await ask<{ entries: Array<{ id: string }> }>('history.list');
    expect(entries.map((e) => e.id)).toEqual(['since']);
    expect(JSON.stringify(entries)).not.toContain(SECRET);
  });

  it('refuses an answer that was on its way when presenting began', async () => {
    const slow = send('sites.list');
    await env.api.storage.local.set({ 'tagged.presenting': { ...only, hideIds: [] } });
    expect(await slow).toEqual({ ok: false, error: 'presenting' });
  });
});
