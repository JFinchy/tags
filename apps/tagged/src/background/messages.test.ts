import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ArchiveIndex } from '../domain/palette';
import { type Env, makeEnv } from '../test-support/env';
import {
  createMessageRouter,
  DEFAULT_ALLOWED_PAGES,
  handlePopoverConnect,
  isTrustedSender,
  MESSAGE_TYPE,
  type MessageOp,
  type MessageResponse,
  type PopoverPortLike,
  type SenderLike,
  type SenderPolicy,
  sendMessage,
} from './messages';
import {
  hasPopoverCapability,
  mintPopoverUrl,
  POPOVER_PORT_NAME,
  popupWantsTag,
  removePopoverFrame,
} from './popover';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const policy: SenderPolicy = { extensionId: ID, origin: ORIGIN };
const TAB = { id: 5, url: 'https://news.example/' };
/** Most router operations use the full tab; popover authorization has dedicated tests below. */
const goodSender = { id: ID, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: TAB };
const popoverSender = (url: string, tab: { id: number; url?: string } = TAB) => ({
  id: ID,
  url,
  frameId: 2,
  tab,
});

describe('isTrustedSender', () => {
  const at = (page: string, extra: object = {}) => ({ id: ID, url: `${ORIGIN}${page}`, ...extra });

  it.each([
    ['popup: toolbar, no frame id or tab', at('/popup.html')],
    ['full tab: top frame, in a tab', at('/tagged.html', { frameId: 0, tab: TAB })],
    ['popover: child frame, in a tab', at('/popover.html', { frameId: 3, tab: TAB })],
    [
      'popover with the reported origin',
      at('/popover.html', { frameId: 1, tab: TAB, origin: ORIGIN }),
    ],
  ])('accepts %s', (_n, sender) => {
    expect(isTrustedSender(sender, policy)).toBe(true);
  });

  it.each([
    ['popup carrying a tab (opened by hand in a tab)', at('/popup.html', { frameId: 0, tab: TAB })],
    ['popup in a child frame', at('/popup.html', { frameId: 1 })],
    ['full tab with no tab', at('/tagged.html', { frameId: 0 })],
    ['full tab with no frame id', at('/tagged.html', { tab: TAB })],
    ['full tab in a child frame', at('/tagged.html', { frameId: 1, tab: TAB })],
    ['popover with no tab', at('/popover.html', { frameId: 1 })],
    ['popover with no frame id', at('/popover.html', { tab: TAB })],
    ['popover as a top frame (opened as a page)', at('/popover.html', { frameId: 0, tab: TAB })],
    ['popover with a null tab', at('/popover.html', { frameId: 1, tab: null })],
    ['a non-numeric frame id', at('/popup.html', { frameId: '0' })],
    ['a negative frame id', at('/popover.html', { frameId: -1, tab: TAB })],
    [
      'a reported origin that is not ours',
      at('/popup.html', { frameId: 0, origin: 'https://evil.example' }),
    ],
    [
      'a reported origin of another extension',
      at('/popup.html', { frameId: 0, origin: `chrome-extension://${'y'.repeat(32)}` }),
    ],
    ['no sender', undefined],
    ['no id', { url: `${ORIGIN}/popup.html`, frameId: 0 }],
    [
      'another extension',
      { id: 'z'.repeat(32), url: `chrome-extension://${'z'.repeat(32)}/popup.html`, frameId: 0 },
    ],
    [
      'our id but a web page url (a content script would report this)',
      { id: ID, url: 'https://evil.example/popup.html', frameId: 0 },
    ],
    ['our id but no url', { id: ID, frameId: 0 }],
    ['our origin but a page that is not allowed', at('/harness.html', { frameId: 0 })],
    ['our origin, a path that only ends like an allowed page', at('/x/popup.html', { frameId: 0 })],
    [
      'another extension origin with our id',
      { id: ID, url: `chrome-extension://${'y'.repeat(32)}/popup.html`, frameId: 0 },
    ],
    ['a lookalike host', { id: ID, url: `https://${ID}.evil.example/popup.html`, frameId: 0 }],
    ['an unparsable url', { id: ID, url: 'not a url', frameId: 0 }],
  ])('rejects %s', (_name, sender) => {
    expect(isTrustedSender(sender as never, policy)).toBe(false);
  });

  it('allows extra pages when the policy lists them, as a top frame, tab or not (the e2e harness)', () => {
    const p = { ...policy, allowedPages: [...DEFAULT_ALLOWED_PAGES, '/harness.html'] };
    expect(isTrustedSender(at('/harness.html', { frameId: 0, tab: TAB }), p)).toBe(true);
    expect(isTrustedSender(at('/harness.html', { frameId: 0 }), p)).toBe(true);
    expect(isTrustedSender(at('/harness.html'), p)).toBe(false);
    expect(isTrustedSender(at('/harness.html', { frameId: 1, tab: TAB }), p)).toBe(false);
    // Pages the policy leaves out stay out, even with the right shape.
    expect(
      isTrustedSender(at('/popup.html', { frameId: 0 }), {
        ...policy,
        allowedPages: ['/tagged.html'],
      })
    ).toBe(false);
  });

  it('requires real extension origin when accepting a dynamic popover URL (kills M5)', () => {
    const dynamicOrigin = `chrome-extension://${'d'.repeat(32)}`;
    expect(
      isTrustedSender(
        { id: ID, url: `${dynamicOrigin}/popover.html`, frameId: 2, tab: TAB, origin: ORIGIN },
        policy
      )
    ).toBe(true);
    expect(
      isTrustedSender(
        { id: ID, url: `${dynamicOrigin}/popover.html`, frameId: 2, tab: TAB },
        policy
      )
    ).toBe(false);
    expect(
      isTrustedSender(
        {
          id: ID,
          url: `${dynamicOrigin}/popover.html`,
          frameId: 2,
          tab: TAB,
          origin: dynamicOrigin,
        },
        policy
      )
    ).toBe(false);
  });
});

describe('the router', () => {
  let env: Env;
  let router: ReturnType<typeof createMessageRouter>;
  beforeEach(() => {
    env = makeEnv();
    router = createMessageRouter(
      { api: env.api, db: env.db, mru: env.mru, sites: env.sites, now: env.now },
      policy
    );
  });
  afterEach(() => {
    env.close();
  });

  const call = (op: string, args: unknown, sender: unknown = goodSender) =>
    router.handle({ type: MESSAGE_TYPE, op, args }, sender as never) as Promise<MessageResponse>;

  it('ignores messages that are not ours, so other listeners can have them', () => {
    expect(router.handle({ type: 'tagged-test', op: 'status' }, goodSender)).toBeUndefined();
    expect(router.handle('hello', goodSender)).toBeUndefined();
    expect(router.handle(null, goodSender)).toBeUndefined();
    expect(router.handle(undefined, undefined)).toBeUndefined();
  });

  it('rejects an untrusted sender before looking at the op, and does so for unknown ops too', async () => {
    const evil = { id: ID, url: 'https://evil.example/', frameId: 2, tab: TAB };
    expect(await call('tags.suggest', { prefix: '' }, evil)).toEqual({
      ok: false,
      error: 'rejected',
    });
    expect(await call('no.such.op', {}, evil)).toEqual({ ok: false, error: 'rejected' });
    expect(await call('tags.tagPage', { url: 'https://a.com/', tags: ['x'] }, null)).toEqual({
      ok: false,
      error: 'rejected',
    });
    expect(await env.db.pages.count()).toBe(0);
  });

  it('accepts a router request with the real toolbar popup sender shape', async () => {
    const toolbarPopup = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };
    expect(await call('tags.suggest', { prefix: '' }, toolbarPopup)).toEqual({
      ok: true,
      value: [],
    });
  });

  it('an unknown op from a trusted sender is unknown-op, including prototype names', async () => {
    expect(await call('nope', {})).toEqual({ ok: false, error: 'unknown-op' });
    expect(await call('toString', {})).toEqual({ ok: false, error: 'unknown-op' });
    expect(await call('__proto__', {})).toEqual({ ok: false, error: 'unknown-op' });
  });

  it('tags.tagPage then tags.suggest round-trip', async () => {
    const tagged = await call('tags.tagPage', {
      url: 'https://example.com/a',
      title: 'A',
      tags: ['Auth', '#bug'],
    });
    expect(tagged).toMatchObject({ ok: true, value: { tags: ['Auth', 'bug'] } });
    const suggested = await call('tags.suggest', { prefix: 'au' });
    expect(suggested).toMatchObject({ ok: true, value: [{ name: 'Auth', count: 1 }] });
  });

  it.each([
    ['tags.tagPage', null],
    ['tags.tagPage', { url: 'javascript:alert(1)', tags: ['x'] }],
    ['tags.tagPage', { url: 'chrome://settings', tags: ['x'] }],
    ['tags.tagPage', { url: 'https://a.com/', tags: [] }],
    ['tags.tagPage', { url: 'https://a.com/', tags: ['#'] }],
    ['tags.tagPage', { url: 'https://a.com/', tags: [1] }],
    ['tags.tagPage', { url: 'https://a.com/', tags: Array.from({ length: 51 }, () => 'x') }],
    ['tags.tagPage', { url: 'https://a.com/', tags: ['x'], title: 5 }],
    ['tags.suggest', {}],
    ['tags.suggest', { prefix: 3 }],
    ['tags.suggest', { prefix: '', limit: 0 }],
    ['tags.suggest', { prefix: '', limit: 1000 }],
    ['palette.query', { input: 7 }],
    ['palette.query', { input: 'x'.repeat(10_001) }],
    ['palette.query', { input: '', chips: 'nope' }],
  ] as Array<
    [MessageOp, unknown]
  >)('%s with bad arguments %j is a bad-request and changes nothing', async (op, args) => {
    expect(await call(op, args)).toEqual({ ok: false, error: 'bad-request' });
    expect(await env.db.pages.count()).toBe(0);
    expect(await env.db.tags.count()).toBe(0);
  });

  it('palette.query returns open tabs by MRU, then archive, honouring chips', async () => {
    const a = env.api.fake.addTab({ url: 'https://example.com/a', title: 'Alpha' });
    const b = env.api.fake.addTab({ url: 'https://example.com/b', title: 'Beta' });
    await env.api.tabs.update(a.id, { active: true });
    await call('tags.tagPage', { url: 'https://example.com/b', title: 'Beta', tags: ['x'] });
    await call('tags.tagPage', { url: 'https://example.com/c', title: 'Gamma', tags: ['x'] });

    const all = await call('palette.query', { input: '' });
    if (!all.ok) throw new Error(all.error);
    const keys = (all.value as { results: Array<{ key: string }> }).results.map((r) => r.key);
    expect(keys.slice(0, 2)).toEqual([`tab:${a.id}`, `tab:${b.id}`]);
    expect(keys.at(-1)).toBe('page:https://example.com/c');
    expect(keys.filter((k) => k.endsWith('/b'))).toEqual([]); // b is open: shown once, as the tab

    const chip = await call('palette.query', { input: '', chips: ['#x'] });
    if (!chip.ok) throw new Error(chip.error);
    expect((chip.value as { results: Array<{ key: string }> }).results.map((r) => r.key)).toEqual([
      `tab:${b.id}`,
      'page:https://example.com/c',
    ]);
  });

  it('palette.query tells the parser which tags exist: a typed #auth is that tag, not a prefix', async () => {
    await call('tags.tagPage', { url: 'https://example.com/1', title: 'One', tags: ['auth'] });
    await call('tags.tagPage', { url: 'https://example.com/2', title: 'Two', tags: ['authz'] });
    const r = await call('palette.query', { input: '#auth' });
    if (!r.ok) throw new Error(r.error);
    const value = r.value as { query: { include: string[] }; results: Array<{ key: string }> };
    expect(value.query.include).toEqual(['auth']);
    expect(value.results.map((x) => x.key)).toEqual(['page:https://example.com/1']);
    // A prefix that is not a tag stays a prefix.
    const p = await call('palette.query', { input: '#aut' });
    if (!p.ok) throw new Error(p.error);
    expect((p.value as { results: unknown[] }).results).toHaveLength(2);
  });

  it('results.open focuses an existing tab (including unfocused windows and non-HTTP URLs) or opens a copy (kills M14)', async () => {
    const win1 = await env.api.windows.get(1);
    const tab = env.api.fake.addTab({
      windowId: win1.id,
      url: 'https://example.com/a',
      active: false,
    });
    const otherWin = env.api.fake.addWindow({ focused: true });
    expect((await env.api.windows.get(win1.id)).focused).toBe(false);
    expect((await env.api.windows.get(otherWin.id)).focused).toBe(true);

    const focused = await call('results.open', { target: { kind: 'tab', tabId: tab.id } });
    expect(focused).toMatchObject({ ok: true, value: { tabId: tab.id, kind: 'tab' } });
    expect((await env.api.tabs.get(tab.id)).active).toBe(true);
    expect((await env.api.windows.get(tab.windowId)).focused).toBe(true);

    const settingsTab = env.api.fake.addTab({
      windowId: win1.id,
      url: 'chrome://settings',
      active: false,
    });
    expect(await call('results.open', { target: { kind: 'tab', tabId: settingsTab.id } })).toEqual({
      ok: true,
      value: { tabId: settingsTab.id, url: 'chrome://settings', kind: 'tab' },
    });
    expect(
      await call('results.open', { target: { kind: 'tab', tabId: settingsTab.id }, newTab: true })
    ).toEqual({ ok: false, error: 'bad-request' });
    expect(await call('results.open', { target: { kind: 'tab', tabId: 999999 } })).toEqual({
      ok: false,
      error: 'not-found',
    });

    const opened = (await call('results.open', {
      target: { kind: 'tab', tabId: tab.id },
      newTab: true,
    })) as MessageResponse<'results.open'>;
    expect(opened).toMatchObject({ ok: true, value: { kind: 'tab' } });
    if (!opened.ok) throw new Error(opened.error);
    expect(opened.value.tabId).not.toBe(tab.id);
    expect(opened.value.url).toBe(tab.url);
  });

  it('results.open resolves an archive key, rejects non-HTTP archive URLs, and updates retrievals (kills M12)', async () => {
    const tagged = (await call('tags.tagPage', {
      url: 'https://example.com/archived',
      title: 'Archived',
      tags: ['read'],
    })) as MessageResponse<'tags.tagPage'>;
    if (!tagged.ok) throw new Error(tagged.error);
    const reopened = await call('results.open', {
      target: { kind: 'archive', key: tagged.value.key },
    });
    expect(reopened).toMatchObject({
      ok: true,
      value: { url: 'https://example.com/archived', kind: 'archive' },
    });
    expect((await env.db.pages.get(tagged.value.key))?.retrievals).toBe(1);
    expect(
      await call('results.open', { target: { kind: 'archive', key: 'https://missing.example/' } })
    ).toEqual({ ok: false, error: 'not-found' });

    await env.db.pages.put({
      key: 'javascript:alert(1)',
      url: 'javascript:alert(1)',
      title: 'Bad archive record',
      tagIds: [],
      createdAt: 1,
      updatedAt: 1,
      retrievals: 0,
    });
    const tabsBefore = (await env.api.tabs.query({})).length;
    expect(
      await call('results.open', { target: { kind: 'archive', key: 'javascript:alert(1)' } })
    ).toEqual({ ok: false, error: 'bad-request' });
    expect((await env.api.tabs.query({})).length).toBe(tabsBefore);
  });

  it('results.open jumps to an open PR sub-page of the stashed base, never a second tab (§7.17, review #2)', async () => {
    const PR = 'https://github.com/ledger/ledger/pull/482';
    const tagged = (await call('tags.tagPage', {
      url: PR,
      title: 'Fix stash',
      tags: ['read'],
    })) as MessageResponse<'tags.tagPage'>;
    if (!tagged.ok) throw new Error(tagged.error);
    const files = env.api.fake.addTab({ url: `${PR}/files`, active: false });
    const before = (await env.api.tabs.query({})).length;
    const jumped = await call('results.open', {
      target: { kind: 'archive', key: tagged.value.key },
    });
    expect(jumped).toMatchObject({
      ok: true,
      // the result URL is the stored page's, never the caller's (open.ts contract)
      value: { kind: 'tab', tabId: files.id, url: PR },
    });
    expect((await env.api.tabs.query({})).length).toBe(before);
  });

  it('results.open jumps from a stashed sub-page to an open base or sibling sub-page', async () => {
    const PR = 'https://github.com/ledger/ledger/pull/482';
    const tagged = (await call('tags.tagPage', {
      url: `${PR}/files`,
      title: 'Files',
      tags: ['read'],
    })) as MessageResponse<'tags.tagPage'>;
    if (!tagged.ok) throw new Error(tagged.error);
    const base = env.api.fake.addTab({ url: PR, active: false });
    const before = (await env.api.tabs.query({})).length;
    const jumped = await call('results.open', {
      target: { kind: 'archive', key: tagged.value.key },
    });
    expect(jumped).toMatchObject({ ok: true, value: { kind: 'tab', tabId: base.id } });
    expect((await env.api.tabs.query({})).length).toBe(before);
    // A sibling sub-page is the same page too: both identity sets meet at the base URL.
    await env.api.tabs.remove(base.id);
    const commits = env.api.fake.addTab({ url: `${PR}/commits`, active: false });
    const jumped2 = await call('results.open', {
      target: { kind: 'archive', key: tagged.value.key },
    });
    expect(jumped2).toMatchObject({ ok: true, value: { kind: 'tab', tabId: commits.id } });
    expect((await env.api.tabs.query({})).length).toBe(before);
  });

  it('stash.tabs resolves live tabs, tolerates already-closed tabs, and rejects invalid inputs', async () => {
    const selected = env.api.fake.addTab({ url: 'https://example.com/stash', title: 'Stash me' });
    const left = env.api.fake.addTab({ url: 'https://example.com/leave', active: false });
    const reply = await call('stash.tabs', { tabIds: [selected.id, 999999] });
    expect(reply).toMatchObject({ ok: true, value: { stashed: 1, summary: 'Stashed 1' } });
    await expect(env.api.tabs.get(selected.id)).rejects.toThrow();
    expect((await env.api.tabs.get(left.id)).url).toBe('https://example.com/leave');
    expect(await call('stash.tabs', { tabIds: [] })).toEqual({ ok: false, error: 'bad-request' });
    expect(await call('stash.tabs', { tabIds: [selected.id, selected.id] })).toEqual({
      ok: false,
      error: 'bad-request',
    });
  });

  it('requires a live tab-bound popover capability across router lives and revokes on close', async () => {
    const bare = `${ORIGIN}/popover.html`;
    expect(await call('tags.suggest', { prefix: '' }, popoverSender(bare))).toEqual({
      ok: false,
      error: 'rejected',
    });
    expect(await call('no.such.op', {}, popoverSender(bare))).toEqual({
      ok: false,
      error: 'rejected',
    });

    const first = await mintPopoverUrl(env.api, TAB.id, 'palette', (path) => `${ORIGIN}${path}`);
    const token = new URL(first).searchParams.get('capability') as string;
    expect(await call('tags.suggest', { prefix: '' }, popoverSender(first))).toEqual({
      ok: true,
      value: [],
    });
    const wrongUrl = new URL(first);
    wrongUrl.searchParams.set('capability', `${token[0] === 'A' ? 'B' : 'A'}${token.slice(1)}`);
    expect(await call('tags.suggest', { prefix: '' }, popoverSender(wrongUrl.toString()))).toEqual({
      ok: false,
      error: 'rejected',
    });
    expect(JSON.stringify(await env.api.storage.session.get())).not.toContain(token);
    expect(await call('tags.suggest', { prefix: '' }, popoverSender(first, { id: 99 }))).toEqual({
      ok: false,
      error: 'rejected',
    });

    // A new router has no memory of the grant: storage.session is what survives a worker restart.
    const restarted = createMessageRouter(
      { api: env.api, db: env.db, mru: env.mru, sites: env.sites, locks: env.locks, now: env.now },
      policy
    );
    expect(
      await restarted.handle(
        { type: MESSAGE_TYPE, op: 'tags.suggest', args: { prefix: '' } },
        popoverSender(first) as never
      )
    ).toEqual({ ok: true, value: [] });

    const replacement = await mintPopoverUrl(env.api, TAB.id, 'tag', (path) => `${ORIGIN}${path}`);
    expect(await call('tags.suggest', { prefix: '' }, popoverSender(first))).toEqual({
      ok: false,
      error: 'rejected',
    });
    expect(await call('tags.suggest', { prefix: '' }, popoverSender(replacement))).toEqual({
      ok: true,
      value: [],
    });
    const host = env.api.fake.addTab({ url: 'https://host.example/', title: 'Host page' });
    env.api.fake.grantActiveTab(host.id);
    await call('tags.tagPage', { url: host.url as string, title: 'Host page', tags: ['alpha'] });
    const tagModeUrl = await mintPopoverUrl(env.api, host.id, 'tag', (path) => `${ORIGIN}${path}`);
    const tagModeQuery = await call(
      'palette.query',
      { input: '' },
      popoverSender(tagModeUrl, { id: host.id, url: host.url })
    );
    expect(tagModeQuery).toMatchObject({
      ok: true,
      value: {
        popoverContext: {
          mode: 'tag',
          tabId: host.id,
          target: {
            key: `tab:${host.id}`,
            url: 'https://host.example/',
            title: 'Host page',
            tagNames: ['alpha'],
          },
        },
      },
    });
    const fullTabQuery = await call('palette.query', { input: '' });
    expect(
      fullTabQuery.ok && (fullTabQuery.value as { popoverContext?: unknown }).popoverContext
    ).toBeUndefined();

    const closable = await mintPopoverUrl(
      env.api,
      host.id,
      'palette',
      (path) => `${ORIGIN}${path}`
    );
    // Reject non-popover senders and non-plain-empty-object args on popover.close (kills M7).
    expect(await call('popover.close', {}, goodSender)).toEqual({
      ok: false,
      error: 'bad-request',
    });
    expect(
      await call('popover.close', {}, { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` })
    ).toEqual({ ok: false, error: 'bad-request' });
    for (const badArgs of [null, [], 'x', 123, { extra: 1 }]) {
      expect(
        await call(
          'popover.close',
          badArgs,
          popoverSender(closable, { id: host.id, url: host.url })
        )
      ).toEqual({ ok: false, error: 'bad-request' });
    }

    // Transient frame removal error leaves capability intact so Esc can retry cleanly.
    env.api.fake.failNext('scripting.executeScript', 'transient remove failure');
    expect(
      await call('popover.close', {}, popoverSender(closable, { id: host.id, url: host.url }))
    ).toEqual({ ok: false, error: 'failed' });
    expect(
      await call('popover.close', {}, popoverSender(closable, { id: host.id, url: host.url }))
    ).toEqual({
      ok: true,
      value: { closed: true },
    });
    expect(env.api.fake.scriptingCalls.at(-1)?.func).toBe(removePopoverFrame);
    expect(
      await call(
        'tags.suggest',
        { prefix: '' },
        popoverSender(closable, { id: host.id, url: host.url })
      )
    ).toEqual({ ok: false, error: 'rejected' });
    // Capability revocation is per tab, not a global logout of every open palette.
    expect(await call('tags.suggest', { prefix: '' }, popoverSender(replacement))).toMatchObject({
      ok: true,
      value: [{ name: 'alpha', count: 1 }],
    });
  });

  it('popover.close with reopen also opens the toolbar popup', async () => {
    const host = env.api.fake.addTab({ url: 'https://host.example/page' });
    const opened = vi.spyOn(env.api.action, 'openPopup').mockResolvedValue();
    env.api.fake.grantActiveTab(host.id);
    const url = await mintPopoverUrl(env.api, host.id, 'tag', (p) => `${ORIGIN}${p}`, host.url);
    const sender = { id: ID, origin: ORIGIN, url, tab: { id: host.id, url: host.url }, frameId: 7 };
    for (const bad of [{ reopen: 'yes' }, { reopen: true, extra: 1 }]) {
      expect(await call('popover.close', bad, sender)).toEqual({ ok: false, error: 'bad-request' });
    }
    expect(opened).not.toHaveBeenCalled();
    expect(await call('popover.close', { reopen: true }, sender)).toMatchObject({ ok: true });
    expect(opened).toHaveBeenCalledTimes(1);
    // Tag mode is carried over to the popup.
    expect(await popupWantsTag(env.api, env.now())).toBe(true);
  });

  it('sendMessage unwraps a reply and throws on a failure', async () => {
    const viaRouter = (m: unknown) => router.handle(m, goodSender) as Promise<unknown>;
    const suggestions = await sendMessage(viaRouter, 'tags.suggest', { prefix: '' });
    expect(suggestions).toEqual([]);
    await expect(sendMessage(viaRouter, 'tags.suggest', { prefix: 1 as never })).rejects.toThrow(
      /bad-request/
    );
    await expect(
      sendMessage(async () => undefined, 'tags.suggest', { prefix: '' })
    ).rejects.toThrow(/no reply/);
  });

  it('handlePopoverConnect tracks live popovers, ignores non-matching ports, protects re-injections, and handles auth races', async () => {
    const makeFakePort = (name: string, sender?: SenderLike) => {
      const listeners: Array<() => void> = [];
      const posted: unknown[] = [];
      let disconnected = false;
      const port: PopoverPortLike = {
        name,
        sender,
        postMessage: (m) => {
          posted.push(m);
        },
        disconnect: () => {
          disconnected = true;
        },
        onDisconnect: {
          addListener: (fn) => {
            listeners.push(fn);
          },
        },
      };
      return {
        port,
        posted,
        isDisconnected: () => disconnected,
        triggerDisconnect: () => {
          for (const fn of [...listeners]) fn();
        },
      };
    };

    const otherPort = makeFakePort('other', popoverSender(`${ORIGIN}/popover.html`));
    expect(await handlePopoverConnect(otherPort.port, env.api, policy)).toBe(false);
    expect(otherPort.isDisconnected()).toBe(false);

    const url1 = await mintPopoverUrl(env.api, TAB.id, 'palette', (p) => `${ORIGIN}${p}`, TAB.url);
    const badToken = new URL(url1);
    const tok1 = badToken.searchParams.get('capability') as string;
    badToken.searchParams.set('capability', `${tok1[0] === 'A' ? 'B' : 'A'}${tok1.slice(1)}`);
    const rejectedPort = makeFakePort(POPOVER_PORT_NAME, popoverSender(badToken.toString()));
    expect(await handlePopoverConnect(rejectedPort.port, env.api, policy)).toBe(false);
    expect(rejectedPort.isDisconnected()).toBe(true);
    expect(rejectedPort.posted).toEqual([]);
    rejectedPort.triggerDisconnect();
    expect(await hasPopoverCapability(env.api, TAB.id, url1)).toBe(true);

    // Authorized port connects and its disconnect revokes that exact grant.
    const livePort = makeFakePort(POPOVER_PORT_NAME, popoverSender(url1));
    expect(await handlePopoverConnect(livePort.port, env.api, policy)).toBe(true);
    expect(livePort.posted).toEqual([{ ok: true }]);
    livePort.triggerDisconnect();
    await Promise.resolve();
    expect(await hasPopoverCapability(env.api, TAB.id, url1)).toBe(false);

    // Re-injection: old port disconnect must NOT revoke a newer grant on the same tab.
    const grantA = await mintPopoverUrl(
      env.api,
      TAB.id,
      'palette',
      (p) => `${ORIGIN}${p}`,
      TAB.url
    );
    const portA = makeFakePort(POPOVER_PORT_NAME, popoverSender(grantA));
    expect(await handlePopoverConnect(portA.port, env.api, policy)).toBe(true);
    const grantB = await mintPopoverUrl(env.api, TAB.id, 'tag', (p) => `${ORIGIN}${p}`, TAB.url);
    portA.triggerDisconnect();
    await Promise.resolve();
    expect(await hasPopoverCapability(env.api, TAB.id, grantB)).toBe(true);

    // Disconnect-during-auth race still revokes once storage.session.get settles.
    const grantRace = await mintPopoverUrl(
      env.api,
      TAB.id,
      'palette',
      (p) => `${ORIGIN}${p}`,
      TAB.url
    );
    const racePort = makeFakePort(POPOVER_PORT_NAME, popoverSender(grantRace));
    env.api.fake.beforeCall('storage.session.get', () => {
      racePort.triggerDisconnect();
    });
    expect(await handlePopoverConnect(racePort.port, env.api, policy)).toBe(false);
    await Promise.resolve();
    expect(await hasPopoverCapability(env.api, TAB.id, grantRace)).toBe(false);
  });

  it('tells the palette and the command list which tabs are panes of a split', async () => {
    const a = env.api.fake.addTab({ url: 'https://one.example/', title: 'one', active: true });
    const b = env.api.fake.addTab({ url: 'https://two.example/', title: 'two' });
    env.api.fake.addTab({ url: 'https://three.example/', title: 'three' });
    env.api.fake.setSplitView([a.id, b.id]);
    await env.api.tabs.update(a.id, { active: true });
    const found = (await call('palette.query', { input: '' })) as MessageResponse<'palette.query'>;
    if (!found.ok) throw new Error(found.error);
    expect(
      Object.fromEntries(
        found.value.results.flatMap((r) => (r.kind === 'tab' ? [[r.tab.title, r.tab.split]] : []))
      )
    ).toEqual({ one: true, two: true, three: undefined });
    const listed = (await call(
      'commands.list',
      { filter: 'stash current' },
      { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` }
    )) as MessageResponse<'commands.list'>;
    if (!listed.ok) throw new Error(listed.error);
    expect(listed.value.commands.map((c) => c.title)).toContain(
      'Stash current tab and its split partner'
    );
  });

  it('commands.list validates arguments and lists active/shared group and recent stashed groups', async () => {
    for (const bad of [null, [], {}, { filter: 1 }, { filter: 'x'.repeat(201) }]) {
      expect(await call('commands.list', bad), JSON.stringify(bad)).toEqual({
        ok: false,
        error: 'bad-request',
      });
    }

    const a = env.api.fake.addTab({ url: 'https://example.com/a', title: 'Alpha', active: true });
    const b = env.api.fake.addTab({ url: 'https://example.com/b', title: 'Beta', active: false });
    const grp = env.api.fake.addGroup([a.id, b.id], { title: 'Auth work', color: 'purple' });
    const taggedTab = env.api.fake.addTab({
      url: `${ORIGIN}/tagged.html`,
      title: 'Tagged',
      active: true,
    });
    const fullSender = { id: ID, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: taggedTab };

    // On tagged.html, activeGroup resolves from the most recent non-extension MRU tab (`a` in grp).
    const listed = (await call(
      'commands.list',
      { filter: '' },
      fullSender
    )) as MessageResponse<'commands.list'>;
    expect(listed.ok).toBe(true);
    if (!listed.ok) throw new Error(listed.error);
    expect(listed.value.commands.map((c) => c.id)).toContain('stash-group');
    expect(listed.value.commands.map((c) => c.id)).toContain('copy-group-markdown');
    expect(listed.value.commands.find((c) => c.id === 'stash-group')).toMatchObject({
      subtitle: 'Auth work · 2 tabs',
      color: 'purple',
    });

    // Shared group omits `stash-group` while keeping read-only `copy-group-markdown`.
    env.api.fake.setGroupShared(grp.id, true);
    const listedShared = (await call(
      'commands.list',
      { filter: 'group' },
      fullSender
    )) as MessageResponse<'commands.list'>;
    if (!listedShared.ok) throw new Error(listedShared.error);
    const sharedIds = listedShared.value.commands.map((c) => c.id);
    expect(sharedIds).toContain('copy-group-markdown');
    expect(sharedIds).not.toContain('stash-group');
    expect(sharedIds).not.toContain('snooze-group');

    // Stashed groups cap at 5 most recent.
    for (let i = 1; i <= 6; i += 1) {
      await env.db.stashedGroups.put({
        id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
        title: `Old ${i}`,
        color: 'cyan',
        pageKeys: ['https://example.com/a'],
        stashedAt: i * 100,
      });
    }
    const restores = (await call(
      'commands.list',
      { filter: 'restore stashed' },
      fullSender
    )) as MessageResponse<'commands.list'>;
    if (!restores.ok) throw new Error(restores.error);
    expect(restores.value.commands.map((c) => c.title)).toEqual([
      'Restore stashed group: Old 6',
      'Restore stashed group: Old 5',
      'Restore stashed group: Old 4',
      'Restore stashed group: Old 3',
      'Restore stashed group: Old 2',
    ]);
  });

  it('commands.run rejects invalid command ids and missing restore targets', async () => {
    for (const bad of [
      null,
      [],
      {},
      { id: '' },
      { id: 'run-shelf' },
      { id: 'dev-staging' },
      { id: 'restore-group:not-a-uuid' },
      { id: 'toString' },
      { id: 42 },
    ]) {
      expect(await call('commands.run', bad), JSON.stringify(bad)).toEqual({
        ok: false,
        error: 'bad-request',
      });
    }
    expect(
      await call('commands.run', { id: 'restore-group:123e4567-e89b-12d3-a456-426614174000' })
    ).toEqual({
      ok: false,
      error: 'not-found',
    });
  });

  it('commands.run resolves target tab/window distinctly across popover, popup, and full-tab', async () => {
    const win1 = await env.api.windows.get(1);
    const web1 = env.api.fake.addTab({
      windowId: win1.id,
      url: 'https://example.com/web1',
      title: 'Web One [v1]',
      active: true,
    });
    const win2 = env.api.fake.addWindow({ focused: true });
    const web2 = env.api.fake.addTab({
      windowId: win2.id,
      url: 'https://example.com/web2',
      title: 'Web Two',
      active: false,
    });
    const taggedTab = env.api.fake.addTab({
      windowId: win2.id,
      url: `${ORIGIN}/tagged.html`,
      title: 'Tagged',
      active: true,
    });

    // 1. Popover on `web1` (even while win2 is focused!) targets `web1` specifically.
    const popUrl = await mintPopoverUrl(env.api, web1.id, 'palette', (p) => `${ORIGIN}${p}`);
    const popSender = popoverSender(popUrl, { id: web1.id, url: web1.url });
    expect(await call('commands.run', { id: 'copy-url' }, popSender)).toEqual({
      ok: true,
      value: { summary: 'Copied URL', clipboardText: 'https://example.com/web1' },
    });
    expect(await call('commands.run', { id: 'copy-markdown' }, popSender)).toEqual({
      ok: true,
      value: {
        summary: 'Copied Markdown link',
        clipboardText: '[Web One \\[v1\\]](https://example.com/web1)',
      },
    });

    // 2. Popup targets the active tab in lastFocusedWindow (`web2` once focused).
    await env.api.tabs.update(web2.id, { active: true });
    const popupSender = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };
    expect(await call('commands.run', { id: 'copy-url' }, popupSender)).toEqual({
      ok: true,
      value: { summary: 'Copied URL', clipboardText: 'https://example.com/web2' },
    });

    // 3. Full-tab (`tagged.html` active in win2): `stash-window` stashes ONLY win2 (leaving win1 open),
    //    `previous-tab` switches away from `taggedTab` back to `web2`, and `stash-tab` targets `web2`.
    await env.api.tabs.update(taggedTab.id, { active: true });
    const fullSender = { id: ID, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: taggedTab };
    expect(await call('commands.run', { id: 'previous-tab' }, fullSender)).toEqual({
      ok: true,
      value: { summary: 'Switched to previous tab', closeSurface: true },
    });
    expect((await env.api.tabs.get(web2.id)).active).toBe(true);

    await env.api.tabs.update(taggedTab.id, { active: true });
    expect(await call('commands.run', { id: 'stash-window' }, fullSender)).toEqual({
      ok: true,
      value: { summary: 'Stashed 1 · 2 not stashable' }, // web2 stashed; initial newtab + tagged.html left open
    });
    await expect(env.api.tabs.get(web2.id)).rejects.toThrow();
    expect((await env.api.tabs.get(web1.id)).url).toBe('https://example.com/web1');
  });

  it('commands.run executes stash-group -> restore-group, copy-group-markdown, and open-tagged-tab', async () => {
    const a = env.api.fake.addTab({ url: 'https://example.com/g1', title: 'G1', active: false });
    const b = env.api.fake.addTab({ url: 'https://example.com/g2', title: 'G2', active: false });
    const ext = env.api.fake.addTab({ url: 'chrome://settings', title: 'Settings', active: false });
    env.api.fake.addGroup([a.id, b.id, ext.id], { title: 'Auth work', color: 'purple' });
    await env.api.tabs.update(a.id, { active: true });

    const popupSender = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };
    expect(await call('commands.run', { id: 'copy-group-markdown' }, popupSender)).toEqual({
      ok: true,
      value: {
        summary: 'Copied 2 Markdown links',
        clipboardText: '- [G1](https://example.com/g1)\n- [G2](https://example.com/g2)',
      },
    });

    expect(await call('commands.run', { id: 'stash-group' }, popupSender)).toEqual({
      ok: true,
      value: { summary: 'Stashed group "Auth work" (2 tabs) · 1 not stashable' },
    });
    await expect(env.api.tabs.get(a.id)).rejects.toThrow();
    await expect(env.api.tabs.get(b.id)).rejects.toThrow();
    expect((await env.api.tabs.get(ext.id)).url).toBe('chrome://settings');

    const listed = (await call(
      'commands.list',
      { filter: 'Restore' },
      popupSender
    )) as MessageResponse<'commands.list'>;
    if (!listed.ok) throw new Error(listed.error);
    const restoreCmd = listed.value.commands[0];
    expect(restoreCmd?.id).toMatch(/^restore-group:/);

    expect(await call('commands.run', { id: restoreCmd?.id as never }, popupSender)).toEqual({
      ok: true,
      value: { summary: 'Restored group "Auth work" (2 tabs)', closeSurface: true },
    });
    const restoredGroups = await env.api.tabGroups.query({ title: 'Auth work' });
    // Original group 1 remains open holding only `chrome://settings`, while restore creates group 2.
    expect(restoredGroups).toHaveLength(2);
    const newestGroup = restoredGroups.at(-1);
    expect(newestGroup).toMatchObject({ title: 'Auth work', color: 'purple' });
    expect(
      (await env.api.tabs.query({ groupId: newestGroup?.id })).map((t) => t.pendingUrl || t.url)
    ).toEqual(['https://example.com/g1', 'https://example.com/g2']);
    expect((await env.db.pages.get('https://example.com/g1'))?.retrievals).toBe(1);

    // open-tagged-tab opens once, then focuses the existing tab on the second run.
    expect(await call('commands.run', { id: 'open-tagged-tab' }, popupSender)).toEqual({
      ok: true,
      value: { summary: 'Opened Tagged tab', closeSurface: true },
    });
    const taggedTabsAfterFirst = (await env.api.tabs.query({})).filter(
      (t) => (t.pendingUrl || t.url) === `${ORIGIN}/tagged.html`
    );
    expect(taggedTabsAfterFirst).toHaveLength(1);
    await env.api.tabs.update(ext.id, { active: true });
    expect(await call('commands.run', { id: 'open-tagged-tab' }, popupSender)).toEqual({
      ok: true,
      value: { summary: 'Focused Tagged tab', closeSurface: true },
    });
    expect(
      (await env.api.tabs.query({})).filter(
        (t) => (t.pendingUrl || t.url) === `${ORIGIN}/tagged.html`
      )
    ).toHaveLength(1);
    expect((await env.api.tabs.get(taggedTabsAfterFirst[0]?.id as number)).active).toBe(true);
  });

  it('results.open across windows does not clobber MRU so previous-tab returns to the true previous tab (Major #4)', async () => {
    const win1 = await env.api.windows.get(1);
    const a2 = env.api.fake.addTab({
      windowId: win1.id,
      url: 'https://example.com/a2',
      title: 'A2',
      active: false,
    });
    const a1 = env.api.fake.addTab({
      windowId: win1.id,
      url: 'https://example.com/a1',
      title: 'A1',
      active: true,
    });
    const win2 = env.api.fake.addWindow({ focused: true });
    const b = env.api.fake.addTab({
      windowId: win2.id,
      url: 'https://example.com/b',
      title: 'B',
      active: true,
    });
    expect((await env.mru.order())[0]).toBe(b.id);

    const jumped = await call('results.open', { target: { kind: 'tab', tabId: a2.id } });
    expect(jumped).toMatchObject({ ok: true, value: { tabId: a2.id, kind: 'tab' } });
    expect((await env.mru.order()).slice(0, 2)).toEqual([a2.id, b.id]);
    expect((await env.mru.order()).indexOf(b.id)).toBeLessThan(
      (await env.mru.order()).indexOf(a1.id)
    );

    const popupSender = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };
    expect(await call('commands.run', { id: 'previous-tab' }, popupSender)).toEqual({
      ok: true,
      value: { summary: 'Switched to previous tab', closeSurface: true },
    });
    expect((await env.api.tabs.get(b.id)).active).toBe(true);
    expect((await env.api.windows.get(win2.id)).focused).toBe(true);
  });

  it('commands.run stash-group reports partial failures, separates NotFound from DB errors, trims blank titles, and scopes restore windowId (Minor #1)', async () => {
    const a = env.api.fake.addTab({ url: 'https://example.com/p1', active: false });
    const b = env.api.fake.addTab({ url: 'https://example.com/p2', active: false });
    const ext = env.api.fake.addTab({ url: 'chrome://settings', active: false });
    const grp = env.api.fake.addGroup([a.id, b.id, ext.id], { title: '   ', color: 'cyan' });
    await env.api.tabs.update(a.id, { active: true });
    const popupSender = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };

    // 1. Partial failure + unsupported tab surfaces both details and normalises blank title to Untitled group.
    env.api.fake.failNext('bookmarks.create', 'disk full', { skip: 1 });
    expect(await call('commands.run', { id: 'stash-group' }, popupSender)).toEqual({
      ok: true,
      value: {
        summary: 'Stashed group "Untitled group" (1 tab) · 1 not stashable · 1 failed (left open)',
      },
    });
    expect((await env.api.tabs.get(a.id)).url).toBe('https://example.com/p1');

    // 2. Post-stash DB failure maps to 'failed', NOT 'not-found'; missing groupId maps to 'not-found'.
    const putSpy = vi
      .spyOn(env.db.stashedGroups, 'put')
      .mockRejectedValueOnce(new Error('idb failure'));
    const noise = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await call('commands.run', { id: 'stash-group' }, popupSender)).toEqual({
      ok: false,
      error: 'failed',
    });
    putSpy.mockRestore();

    await env.api.tabs.update(ext.id, { active: true });
    env.api.fake.failNext('tabGroups.get', `No group with id: ${grp.id}.`);
    expect(await call('commands.run', { id: 'stash-group' }, popupSender)).toEqual({
      ok: false,
      error: 'not-found',
    });
    noise.mockRestore();

    // 3. Shared blank-title group reports "Untitled group" honestly.
    env.api.fake.setGroupShared(grp.id, true);
    expect(await call('commands.run', { id: 'stash-group' }, popupSender)).toEqual({
      ok: true,
      value: { summary: 'Left shared group "Untitled group" open' },
    });

    // 4. Restoring from tagged.html in win1 while win2 is focused opens the group in win1 and trims blank titles.
    const [savedGroup] = await env.db.stashedGroups.toArray();
    if (!savedGroup) throw new Error('expected saved stashedGroup');
    const win1 = await env.api.windows.get(1);
    const taggedTab = env.api.fake.addTab({
      windowId: win1.id,
      url: `${ORIGIN}/tagged.html`,
      active: true,
    });
    const win2 = env.api.fake.addWindow({ focused: true });
    env.api.fake.addTab({ windowId: win2.id, url: 'https://example.com/w2', active: true });
    const fullSender = { id: ID, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: taggedTab };

    expect(
      await call('commands.run', { id: `restore-group:${savedGroup.id}` }, fullSender)
    ).toEqual({
      ok: true,
      value: { summary: 'Restored group "Untitled group" (1 tab)', closeSurface: true },
    });
    const restoredGroups = await env.api.tabGroups.query({ windowId: win1.id, color: 'cyan' });
    expect(restoredGroups.some((g) => g.windowId === win1.id)).toBe(true);
  });

  it('guards stash.tabs and commands.run stash-tab against shared Chrome tab groups (Minor #1)', async () => {
    const shared = env.api.fake.addTab({ url: 'https://shared.example/1', active: true });
    env.api.fake.addGroup([shared.id], { title: 'Team', color: 'blue', shared: true });
    const popupSender = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };

    expect(await call('stash.tabs', { tabIds: [shared.id] })).toEqual({
      ok: true,
      value: { stashed: 0, summary: 'Stashed 0 · skipped 1 in shared group' },
    });
    expect(await call('commands.run', { id: 'stash-tab' }, popupSender)).toEqual({
      ok: true,
      value: { summary: 'Stashed 0 · skipped 1 in shared group' },
    });
    expect((await env.api.tabs.get(shared.id)).url).toBe('https://shared.example/1');
  });

  it('enforces own-property plain objects, popup fallback parity, pendingUrl exclusion, and popover isolation (Minor #2, kills M23)', async () => {
    // 1. Prototype-inherited properties are rejected.
    const protoFilter = Object.create({ filter: '' });
    const protoId = Object.create({ id: 'copy-url' });
    expect(await call('commands.list', protoFilter)).toEqual({ ok: false, error: 'bad-request' });
    expect(await call('commands.run', protoId)).toEqual({ ok: false, error: 'bad-request' });
    // A class instance with its own properties has them, but is not a plain object (kills M48).
    class Filter {
      filter = '';
    }
    class Run {
      id = 'copy-url';
    }
    expect(await call('commands.list', new Filter())).toEqual({ ok: false, error: 'bad-request' });
    expect(await call('commands.run', new Run())).toEqual({ ok: false, error: 'bad-request' });

    // 2. When only own-extension tabs exist (including still-loading pendingUrl tagged.html),
    //    popup does NOT copy or stash tagged.html (matches full-tab).
    const [initial] = await env.api.tabs.query({});
    if (initial) await env.api.tabs.remove(initial.id);
    const taggedTab = env.api.fake.addTab({ url: `${ORIGIN}/tagged.html`, active: true });
    // Create a second still-loading tagged.html tab via raw tabs.create without completing load.
    const loadingTagged = await env.api.tabs.create({
      url: `${ORIGIN}/tagged.html`,
      active: false,
    });
    expect(loadingTagged.pendingUrl).toBe(`${ORIGIN}/tagged.html`);
    const popupSender = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };
    expect(await call('commands.run', { id: 'copy-url' }, popupSender)).toEqual({
      ok: true,
      value: { summary: 'No URL to copy.' },
    });
    expect(await call('commands.run', { id: 'stash-tab' }, popupSender)).toEqual({
      ok: true,
      value: { summary: 'No active tab to stash.' },
    });
    expect((await env.api.tabs.get(taggedTab.id)).url).toBe(`${ORIGIN}/tagged.html`);
    await env.api.tabs.remove(loadingTagged.id);

    // 3. Popover capability stays isolated to its own host tab even if hostTab disappears (kills M23).
    const win1 = await env.api.windows.get(taggedTab.windowId);
    const web1 = env.api.fake.addTab({
      windowId: win1.id,
      url: 'https://example.com/host-web1',
      active: false,
    });
    const win2 = env.api.fake.addWindow({ focused: true });
    const web2 = env.api.fake.addTab({
      windowId: win2.id,
      url: 'https://example.com/focused-web2',
      active: true,
    });
    const popUrl = await mintPopoverUrl(env.api, web1.id, 'palette', (p) => `${ORIGIN}${p}`);
    // Pass web1.id in sender.tab too so ONLY the `ctx?.popover` branch handles missing hostTab identically.
    const popSender = popoverSender(popUrl, { id: web1.id, url: web1.url });
    await env.api.tabs.remove(web1.id);

    expect(await call('commands.run', { id: 'copy-url' }, popSender)).toEqual({
      ok: true,
      value: { summary: 'No URL to copy.' },
    });
    expect(await call('commands.run', { id: 'stash-window' }, popSender)).toEqual({
      ok: true,
      value: { summary: 'No active window to stash.' },
    });
    expect((await env.api.tabs.get(web2.id)).url).toBe('https://example.com/focused-web2');
  });

  it('treats a whitespace-only active-tab URL as no URL for copy-url and copy-markdown (M1c follow-up)', async () => {
    const [initial] = await env.api.tabs.query({});
    if (initial) await env.api.tabs.remove(initial.id);
    const blank = env.api.fake.addTab({ url: 'https://example.com/blank', active: true });
    env.api.fake.pushStateUrl(blank.id, '   ');
    const popupSender = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };
    for (const id of ['copy-url', 'copy-markdown']) {
      expect(await call('commands.run', { id }, popupSender)).toEqual({
        ok: true,
        value: { summary: 'No URL to copy.' },
      });
    }
  });
});

describe('the archive index is built once and reused', () => {
  let env: Env;
  beforeEach(async () => {
    env = makeEnv();
    const rows = Array.from({ length: 20 }, (_, i) => ({
      key: `https://e.com/${i}`,
      url: `https://e.com/${i}`,
      title: `Page ${i}`,
      tagIds: [],
      bookmarkId: `b${i}`,
      createdAt: 1,
      updatedAt: 1,
      retrievals: 0,
    }));
    await env.db.pages.bulkPut(rows);
  });
  afterEach(() => {
    env.close();
  });
  const query = (router: ReturnType<typeof createMessageRouter>) =>
    router.handle({ type: MESSAGE_TYPE, op: 'palette.query', args: { input: 'page' } }, goodSender);

  it('two queries index each page once, not once per query', async () => {
    const archive = new ArchiveIndex();
    const router = createMessageRouter(
      { api: env.api, db: env.db, mru: env.mru, sites: env.sites, now: env.now, archive },
      policy
    );
    expect(await query(router)).toMatchObject({ ok: true });
    expect(archive.stats.added).toBe(20);
    expect(await query(router)).toMatchObject({ ok: true });
    expect(archive.stats.added).toBe(20);
    expect(archive.stats.vacuums).toBe(0);
  });

  it('an index the router makes itself is also kept between queries', async () => {
    const router = createMessageRouter(
      { api: env.api, db: env.db, mru: env.mru, sites: env.sites, now: env.now },
      policy
    );
    type Reply = { ok: true; value: { results: Array<{ key: string }> } };
    const first = (await query(router)) as Reply;
    const second = (await query(router)) as Reply;
    expect(second.value.results.map((r) => r.key)).toEqual(first.value.results.map((r) => r.key));
    // A page changed between queries is the only thing re-indexed.
    await env.db.pages.update('https://e.com/3', { title: 'Renamed', updatedAt: 99 });
    const third = (await query(router)) as { ok: true; value: { results: Array<{ key: string }> } };
    expect(third.value.results).toHaveLength(19); // "Renamed" no longer matches "page"
  });

  it('warm() builds the index before the first query, which then adds nothing', async () => {
    const archive = new ArchiveIndex();
    const router = createMessageRouter(
      { api: env.api, db: env.db, mru: env.mru, sites: env.sites, now: env.now, archive },
      policy
    );
    await router.warm();
    expect(archive.stats.added).toBe(20);
    await query(router);
    expect(archive.stats.added).toBe(20);
  });

  it('warm() never rejects, and the router keeps working after a failed warm-up', async () => {
    const archive = new ArchiveIndex();
    const router = createMessageRouter(
      { api: env.api, db: env.db, mru: env.mru, sites: env.sites, now: env.now, archive },
      policy
    );
    const original = env.db.pages.toArray.bind(env.db.pages);
    let failures = 1;
    env.db.pages.toArray = (() => {
      if (failures-- > 0) return Promise.reject(new Error('disk on fire'));
      return original();
    }) as typeof env.db.pages.toArray;
    const noise = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(router.warm()).resolves.toBeUndefined();
    expect(noise).toHaveBeenCalled();
    expect(await query(router)).toMatchObject({ ok: true });
    expect(archive.stats.added).toBe(20);
    noise.mockRestore();
  });

  // §7.8 L6 timings are report-only initially. Keep only a loose fake-indexeddb sanity ceiling
  // here so shared CI scheduling does not turn a latency report into a flaky functional gate.
  const CI_SANITY_LIMIT_MS = 1_200;

  it('first palette.query after warm-up over 10k pages (latency report)', async () => {
    const rows = Array.from({ length: 10_000 }, (_, i) => ({
      key: `https://big.example/${i}`,
      url: `https://big.example/${i}`,
      title: `Page ${i} about things`,
      tagIds: [],
      bookmarkId: `x${i}`,
      createdAt: 1,
      updatedAt: i,
      retrievals: 0,
    }));
    await env.db.pages.bulkPut(rows);
    const router = createMessageRouter(
      { api: env.api, db: env.db, mru: env.mru, sites: env.sites, now: env.now },
      policy
    );
    const w0 = performance.now();
    await router.warm();
    const warm = performance.now() - w0;
    const q0 = performance.now();
    const result = await query(router);
    const first = performance.now() - q0;
    expect(result).toMatchObject({ ok: true });
    console.info(
      `10k pages (fake-indexeddb): warm ${warm.toFixed(0)} ms, first query after warm ${first.toFixed(0)} ms`
    );
    expect(first).toBeLessThan(CI_SANITY_LIMIT_MS);
  });
});
