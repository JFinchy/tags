import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FIRST_SEEN_SESSION_KEY, SEEN_LOCAL_KEY, saveActivity } from '../domain/shelf/activity';
import { MEMORY_CLAIMS_KEY, registerMemory } from '../domain/sites/memory';
import { stashTabs } from '../domain/stash';
import { tagPage } from '../domain/tags';
import { PRIVATE_WINDOW_MESSAGE, type Tab } from '../platform/chrome-api';
import { tabExists } from '../test-support/env';
import { makeShelfEnv, type ShelfEnv } from '../test-support/shelf-env';
import { handleCommand } from './commands';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse, sendMessage } from './messages';
import { createOmniboxHandlers } from './omnibox';
import { mintPopoverUrl } from './popover';

/** A private (incognito) window's tabs are never listed, suggested or stored (§7.16). */

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const popup = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };
const HIDDEN = 'https://hidden.test/diary';
const PUBLIC = 'https://public.test/page';

let e: ShelfEnv;
let router: ReturnType<typeof createMessageRouter>;
let normal: Tab;
let secret: Tab;

beforeEach(async () => {
  e = makeShelfEnv();
  await e.sites.ready();
  router = createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, locks: e.locks, now: e.deps.now, sites: e.sites },
    { extensionId: ID, origin: ORIGIN }
  );
  normal = e.api.fake.addTab({ url: PUBLIC, active: true, title: 'Public page' });
  const w = e.api.fake.addWindow({ focused: false });
  secret = e.api.fake.addTab({ url: HIDDEN, windowId: w.id, active: true, title: 'Dear diary' });
  for (const t of await e.api.tabs.query({ windowId: w.id })) e.api.fake.setIncognito(t.id, true);
});
afterEach(() => e.close());

/** Focuses the private window, as a person typing in it would. */
const inPrivate = () => e.api.windows.update(secret.windowId, { focused: true });
const call = (op: string, args: unknown, sender: unknown = popup) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, sender as never) as Promise<MessageResponse>;
const value = async (op: string, args: unknown, sender: unknown = popup) => {
  const r = await call(op, args, sender);
  if (!r.ok) throw new Error(`${op}: ${r.error}`);
  return r.value as never as Record<string, any>;
};
const nothingStored = async () => {
  expect(await e.db.pages.get(HIDDEN)).toBeUndefined();
  expect(await e.api.bookmarks.search({ url: HIDDEN })).toEqual([]);
  expect(await e.db.pendingClose.count()).toBe(0);
  expect(await e.db.snoozes.count()).toBe(0);
  expect(await tabExists(e.api, secret.id)).toBe(true);
};

describe('lists', () => {
  it('the tab list leaves private tabs out unless asked', async () => {
    expect((await e.api.tabs.query({})).map((t) => t.url)).not.toContain(HIDDEN);
    expect((await e.api.tabs.query({ includePrivate: true })).map((t) => t.url)).toContain(HIDDEN);
  });

  it('the palette and popup list no private tab', async () => {
    for (const input of ['', 'diary', 'hidden']) {
      const r = await value('palette.query', { input });
      expect(JSON.stringify(r.results)).not.toContain('hidden.test');
    }
    await inPrivate();
    const r = await value('palette.query', { input: '' });
    expect(JSON.stringify(r.results)).not.toContain('hidden.test');
  });

  it('the omnibox suggests none, and a forged tab token does not jump to one', async () => {
    expect(JSON.stringify(await router.search('diary'))).not.toContain('hidden.test');
    const omnibox = createOmniboxHandlers({
      api: e.api,
      db: e.db,
      now: e.deps.now,
      isPrivate: () => false,
      search: (input) => router.search(input),
      runtimeUrl: (p) => `${ORIGIN}${p}`,
      debounceMs: 0,
    });
    const outcome = await omnibox.onInputEntered(`tab:${secret.id}`, 'currentTab');
    expect(outcome).not.toMatchObject({ tabId: secret.id });
  });

  it('opening a private tab by id finds nothing', async () => {
    const r = await call('results.open', { target: { kind: 'tab', tabId: secret.id } });
    expect(r).toEqual({ ok: false, error: 'not-found' });
  });
});

describe('writes', () => {
  it('tagging a URL that is only open in a private window is refused', async () => {
    const r = await call('tags.tagPage', { url: HIDDEN, tags: ['x'] }, popup);
    expect(r).toEqual({ ok: false, error: 'private-window' });
    await expect(
      sendMessage(async () => r, 'tags.tagPage', { url: HIDDEN, tags: ['x'] })
    ).rejects.toThrow(PRIVATE_WINDOW_MESSAGE);
    await nothingStored();
  });

  it('tagging from a private window is refused even for a public URL', async () => {
    await inPrivate();
    const r = await call('tags.tagPage', { url: PUBLIC, tags: ['x'] }, popup);
    expect(r).toEqual({ ok: false, error: 'private-window' });
    expect(await e.db.pages.count()).toBe(0);
  });

  it('a URL also open in a normal window can still be tagged from there', async () => {
    e.api.fake.addTab({ url: HIDDEN, windowId: normal.windowId, active: false });
    expect((await call('tags.tagPage', { url: HIDDEN, tags: ['x'] }, popup)).ok).toBe(true);
  });

  it('a direct stash of a private tab says why, and writes nothing', async () => {
    const r = await value('stash.tabs', { tabIds: [secret.id] });
    expect(r).toMatchObject({ summary: PRIVATE_WINDOW_MESSAGE, stashed: 0 });
    await nothingStored();
  });

  it('the stash pipeline itself skips a private tab', async () => {
    const r = await stashTabs(e.api, e.db, [secret], { now: e.deps.now, locks: e.locks });
    expect(r.stashed).toBe(0);
    await nothingStored();
  });

  it.each([
    'stash-tab',
    'stash-window',
    'stash-group',
    'snooze-tab',
    'mark-site-private',
    'add-site-rule',
    'save-group-workspace',
    'review-pr',
  ])('%s from a private window refuses', async (id) => {
    await inPrivate();
    const before = (await e.api.tabs.query({ includePrivate: true })).length;
    const r = await value('commands.run', { id });
    expect(r.summary).toBe(PRIVATE_WINDOW_MESSAGE);
    expect(e.sites.rules().filter((x) => x.pattern.includes('hidden'))).toEqual([]);
    expect((await e.api.tabs.query({ includePrivate: true })).length).toBe(before);
    await nothingStored();
  });

  it('mark-private from the palette refuses a private window page', async () => {
    const r = await call('sites.markPrivate', { url: HIDDEN });
    expect(r).toEqual({ ok: false, error: 'private-window' });
    expect(e.sites.rules().filter((x) => x.pattern.includes('hidden'))).toEqual([]);
  });

  it('the stash shortcut in a private window says why', async () => {
    await inPrivate();
    const said: string[] = [];
    await handleCommand('stash-tab', { ...e.deps, report: (m: string) => said.push(m) } as never);
    expect(said).toEqual([PRIVATE_WINDOW_MESSAGE]);
    await nothingStored();
  });

  it('snooze by id, tab or group refuses', async () => {
    const wakeAt = e.deps.now() + 3_600_000;
    const byId = await value('snooze.create', { tabIds: [secret.id], wakeAt });
    expect(byId.summary).toBe(PRIVATE_WINDOW_MESSAGE);
    await inPrivate();
    await e.api.tabs.group({
      tabIds: [secret.id],
      createProperties: { windowId: secret.windowId },
    });
    for (const scope of ['tab', 'group']) {
      const r = await value('snooze.create', { scope, wakeAt });
      expect(r.summary).toBe(PRIVATE_WINDOW_MESSAGE);
    }
    await nothingStored();
  });

  it('the recently-used order never records a private tab', async () => {
    await e.mru.ready;
    await e.api.tabs.update(secret.id, { active: true });
    await e.api.windows.update(secret.windowId, { focused: true });
    await e.mru.flush();
    expect(await e.mru.order()).not.toContain(secret.id);
  });

  it('a private tab left before its activation is handled is not recorded either', async () => {
    const next = e.api.fake.addTab({ url: PUBLIC, windowId: secret.windowId });
    e.api.fake.setIncognito(next.id, true);
    await e.mru.ready;
    const first = e.api.tabs.update(secret.id, { active: true });
    const second = e.api.tabs.update(next.id, { active: true });
    await Promise.all([first, second]);
    expect(await e.mru.order()).not.toContain(secret.id);
    expect(await e.mru.order()).not.toContain(next.id);
  });

  it('the first-seen ledger never records a private tab', async () => {
    const full = await e.api.tabs.get(secret.id);
    await saveActivity(e.api, 's', [full], new Map([[secret.id, 5]]), () => false);
    expect(JSON.stringify(await e.api.storage.local.get(SEEN_LOCAL_KEY))).not.toContain('hidden');
    const seen = (await e.api.storage.session.get(FIRST_SEEN_SESSION_KEY))[FIRST_SEEN_SESSION_KEY];
    expect(seen).toEqual({});
  });

  it('a keep-loaded rule writes no claim for a private tab', async () => {
    await e.sites.create({ pattern: 'hidden.test', memory: 'keep-loaded' });
    const reg = registerMemory({ api: e.api, sites: e.sites });
    await reg.ready;
    await reg.keeper.reconcileTab(await e.api.tabs.get(secret.id));
    const claims = await e.api.storage.local.get(MEMORY_CLAIMS_KEY);
    expect(JSON.stringify(claims)).not.toContain('hidden');
    reg.stop();
  });

  it('a saved page opened from a private window counts no retrieval', async () => {
    await tagPage(e.db, { url: 'https://saved.test/a', title: 'A', bookmarkId: 'b' }, ['x'], {
      now: e.deps.now,
    });
    await inPrivate();
    await value('results.open', { target: { kind: 'archive', key: 'https://saved.test/a' } });
    expect((await e.db.pages.get('https://saved.test/a'))?.retrievals).toBe(0);
  });
});

describe('the in-page palette on a private page', () => {
  it('has no tag target, says why, and cannot tag', async () => {
    await e.api.tabs.update(secret.id, { active: true });
    await e.api.windows.update(secret.windowId, { focused: true });
    const url = await mintPopoverUrl(e.api, secret.id, 'tag', (p) => `${ORIGIN}${p}`);
    const sender = { id: ID, url, frameId: 2, tab: { id: secret.id, url: HIDDEN } };
    const r = await value('palette.query', { input: '' }, sender);
    expect(r.popoverContext).toEqual({
      mode: 'tag',
      tabId: secret.id,
      refusal: PRIVATE_WINDOW_MESSAGE,
    });
    expect(await call('tags.tagPage', { url: PUBLIC, tags: ['x'] }, sender)).toEqual({
      ok: false,
      error: 'private-window',
    });
  });
});
