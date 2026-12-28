import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { saveEnvironment, savePreset, saveProfile } from '../domain/dev/store';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { type Env, makeEnv } from '../test-support/env';
import { fakePages } from '../test-support/pages';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';
import { mintPopoverUrl } from './popover';

/**
 * The palette's `!` mode over runtime messaging (§7.6): `dev.list` fills the row list,
 * `dev.run` applies the highlighted row to the tab the palette was opened over, and
 * `dev.compare` opens the same path beside the current one (§7.15). The worker resolves the
 * target tab from the SENDER (popover host / popup active tab / full-tab MRU) — the client
 * never names a tab id, which is the sender check for these ops (§7.16).
 */

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const fullTab = {
  id: ID,
  url: `${ORIGIN}/tagged.html`,
  frameId: 0,
  tab: { id: 5, url: 'https://news.example/' },
};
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

const call = (op: string, args: unknown, sender: unknown = fullTab) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, sender as never) as Promise<MessageResponse>;
const value = async (op: string, args: unknown, sender: unknown = fullTab) => {
  const r = await call(op, args, sender);
  if (!r.ok) throw new Error(`${op}: ${r.error}`);
  return r.value as never as Record<string, any>;
};
const bad = { ok: false, error: 'bad-request' };
const missing = { ok: false, error: 'not-found' };

async function seedAll() {
  const clock = { t: 1_000 };
  const now = () => {
    clock.t += 1;
    return clock.t;
  };
  const env = await saveEnvironment(e.db, { label: 'local', origin: 'http://localhost:3000' }, now);
  const staging = await saveEnvironment(
    e.db,
    { label: 'staging', origin: 'https://staging.test' },
    now
  );
  const preset = await savePreset(e.db, { name: 'debug', params: { debug: '1' } }, now);
  const profile = await saveProfile(
    e.db,
    { name: 'admin', pattern: 'http://localhost/*', localStorage: { theme: 'dark' } },
    now
  );
  return { env, staging, preset, profile };
}

describe('dev.list', () => {
  it('lists every stored item with its kind and detail, prefix matches first', async () => {
    await seedAll();
    const { items } = await value('dev.list', { filter: '' });
    expect(items.map((i: any) => `${i.kind}:${i.name}`)).toEqual([
      'environment:local',
      'environment:staging',
      'preset:debug',
      'profile:admin',
    ]);
    expect(items[0]).toMatchObject({ kind: 'environment', detail: 'http://localhost:3000' });
    expect(items[2]).toMatchObject({ kind: 'preset', detail: 'debug=1' });
    expect(items[3]).toMatchObject({ kind: 'profile', detail: 'http://localhost/*' });
  });

  it('matches the typed filter case-insensitively; a prefix outranks a substring', async () => {
    await seedAll();
    await saveEnvironment(
      e.db,
      { label: 'local-admin', origin: 'http://localhost:4000' },
      () => 99_999
    );
    const { items } = await value('dev.list', { filter: 'LOC' });
    expect(items.map((i: any) => i.name)).toEqual(['local', 'local-admin']);
    const { items: sub } = await value('dev.list', { filter: 'min' });
    // Sorted by rank, then kind, then name: the environment comes before the profile.
    expect(sub.map((i: any) => i.name)).toEqual(['local-admin', 'admin']);
  });

  it('rejects a missing, non-string or oversized filter', async () => {
    expect(await call('dev.list', {})).toEqual(bad);
    expect(await call('dev.list', { filter: 7 })).toEqual(bad);
    expect(await call('dev.list', { filter: 'x'.repeat(201) })).toEqual(bad);
    expect(await call('dev.list', { filter: '', extra: true })).toEqual(bad);
  });
});

describe('dev.run: environment switch', () => {
  it('swaps the active tab origin, keeping path, query and hash', async () => {
    const { staging } = await seedAll();
    const tab = e.api.fake.addTab({
      url: 'http://localhost:3000/invoices/482?tab=lines#top',
      active: true,
    });
    const r = await value('dev.run', { kind: 'environment', id: staging.id });
    expect(r.outcome).toBe('switched');
    expect(r.summary).toContain('staging');
    const after = await e.api.tabs.get(tab.id);
    expect(after.pendingUrl ?? after.url).toBe('https://staging.test/invoices/482?tab=lines#top');
  });

  it('unknown id is not-found; a non-http page is refused with a clear message', async () => {
    expect(await call('dev.run', { kind: 'environment', id: 'nope' })).toEqual(missing);
    const { env } = await seedAll();
    e.api.fake.addTab({ url: 'chrome://extensions', active: true });
    const r = await value('dev.run', { kind: 'environment', id: env.id });
    expect(r.outcome).toBe('refused');
    expect(String(r.summary).length).toBeGreaterThan(0);
    expect(await call('dev.run', { kind: 'nope', id: env.id })).toEqual(bad);
    expect(await call('dev.run', { kind: 'environment', id: 1 })).toEqual(bad);
  });
});

describe('dev.run: preset toggle', () => {
  it('adds the params, then removes only them on the second run', async () => {
    const { preset } = await seedAll();
    const tab = e.api.fake.addTab({ url: 'http://localhost:3000/x?a=1', active: true });
    const on = await value('dev.run', { kind: 'preset', id: preset.id });
    expect(on.outcome).toBe('on');
    let after = await e.api.tabs.get(tab.id);
    expect(after.pendingUrl ?? after.url).toBe('http://localhost:3000/x?a=1&debug=1');
    const off = await value('dev.run', { kind: 'preset', id: preset.id });
    expect(off.outcome).toBe('off');
    after = await e.api.tabs.get(tab.id);
    expect(after.pendingUrl ?? after.url).toBe('http://localhost:3000/x?a=1');
  });
});

describe('dev.run: what a preset leaves behind and who sees it', () => {
  it('keeps nothing about a private page, and still toggles off', async () => {
    const { preset } = await seedAll();
    await e.sites.create({ pattern: 'localhost', private: true });
    const tab = e.api.fake.addTab({ url: 'http://localhost:3000/x?token=SECRET', active: true });
    expect((await value('dev.run', { kind: 'preset', id: preset.id })).outcome).toBe('on');
    expect(JSON.stringify(await e.api.storage.session.get())).not.toContain('SECRET');
    expect((await value('dev.run', { kind: 'preset', id: preset.id })).outcome).toBe('off');
    const after = await e.api.tabs.get(tab.id);
    expect(after.pendingUrl ?? after.url).toBe('http://localhost:3000/x?token=SECRET');
  });

  it.each([
    'preset',
    'environment',
  ] as const)('!%s refuses in a shared tab group and says why', async (kind) => {
    const { preset, staging } = await seedAll();
    const url = 'http://localhost:3000/x';
    const tab = e.api.fake.addTab({ url, active: true });
    e.api.fake.addGroup([tab.id], { title: 'team', shared: true });
    const r = await value('dev.run', { kind, id: kind === 'preset' ? preset.id : staging.id });
    expect(r.outcome).toBe('refused');
    expect(r.summary).toContain('shared tab group');
    const after = await e.api.tabs.get(tab.id);
    expect(after.pendingUrl ?? after.url).toBe(url);
    expect(await e.api.storage.session.get()).not.toHaveProperty(`devPreset:${preset.id}`);
  });
});

describe('dev.run: profile apply', () => {
  it('reports no-match, denied and applied against the fake permissions', async () => {
    const { profile } = await seedAll();
    const pages = fakePages(e);
    const other = e.api.fake.addTab({ url: 'https://other.test/page', active: true });
    const none = await value('dev.run', { kind: 'profile', id: profile.id });
    expect(none.outcome).toBe('no-match');
    expect(e.api.fake.scriptingCalls).toHaveLength(0);

    const local = e.api.fake.addTab({ url: 'http://localhost:3000/app', active: true });
    const denied = await value('dev.run', { kind: 'profile', id: profile.id });
    expect(denied.outcome).toBe('denied');
    expect(denied.missing).toBe('host');
    expect(denied.summary).toContain('permission');
    expect(e.api.fake.scriptingCalls).toHaveLength(0);

    e.api.fake.setPermission('http://localhost/*', true);
    const applied = await value('dev.run', { kind: 'profile', id: profile.id });
    expect(applied.outcome).toBe('applied');
    expect(pages.storage('http://localhost:3000')).toEqual({ theme: 'dark' });
    expect(applied.summary).toContain('http://localhost:3000');
    // The profile injects; it never navigates the tab.
    expect((await e.api.tabs.get(local.id)).pendingUrl ?? '').toBe('');
    expect((await e.api.tabs.get(other.id)).pendingUrl ?? '').toBe('');
  });

  it('a cookies profile without the cookies permission is denied before any injection', async () => {
    const clock = { t: 1 };
    const now = () => {
      clock.t += 1;
      return clock.t;
    };
    const withCookies = await saveProfile(
      e.db,
      {
        name: 'login',
        pattern: 'http://localhost/*',
        cookies: [{ name: 'session', value: 'abc' }],
      },
      now
    );
    e.api.fake.setPermission('http://localhost/*', true);
    e.api.fake.addTab({ url: 'http://localhost:3000/', active: true });
    const r = await value('dev.run', { kind: 'profile', id: withCookies.id });
    expect(r.outcome).toBe('denied');
    expect(r.missing).toBe('cookies');
    expect(e.api.fake.scriptingCalls).toHaveLength(0);
    expect(e.api.fake.cookies.all()).toHaveLength(0);
  });
});

describe('dev.compare', () => {
  it('tiles two windows when createSplit is absent (the e2e path)', async () => {
    const { staging } = await seedAll();
    e.api.fake.addTab({ url: 'http://localhost:3000/invoices/482?tab=lines', active: true });
    const before = (await e.api.windows.getAll()).length;
    const r = await value('dev.compare', { id: staging.id });
    expect(r.mode).toBe('tiled');
    expect(r.summary).toContain('staging');
    expect((await e.api.windows.getAll()).length).toBe(before + 1);
  });

  it('uses the split when the browser has createSplit', async () => {
    const { staging } = await seedAll();
    e.api.fake.setCreateSplit('ok');
    const tab = e.api.fake.addTab({ url: 'http://localhost:3000/a', active: true });
    const r = await value('dev.compare', { id: staging.id });
    expect(r.mode).toBe('split');
    const split = await e.api.tabs.get(tab.id);
    expect(split.splitViewId).toBeDefined();
  });

  it('unknown environment is not-found; a non-http page is refused', async () => {
    expect(await call('dev.compare', { id: 'nope' })).toEqual(missing);
    const { env } = await seedAll();
    e.api.fake.addTab({ url: 'chrome://version', active: true });
    const r = await value('dev.compare', { id: env.id });
    expect(r.mode).toBe('refused');
    expect(await call('dev.compare', {})).toEqual(bad);
  });
});

describe('who may call dev.*', () => {
  it('works from the popup and is rejected for a foreign sender', async () => {
    const { staging } = await seedAll();
    const tab = e.api.fake.addTab({ url: 'http://localhost:3000/x', active: true });
    const r = await value('dev.run', { kind: 'environment', id: staging.id }, popup);
    expect(r.outcome).toBe('switched');
    expect((await e.api.tabs.get(tab.id)).pendingUrl).toContain('staging.test');

    const foreign = await call('dev.list', { filter: '' }, { ...fullTab, id: 'not-our-extension' });
    expect(foreign).toEqual({ ok: false, error: 'rejected' });
    const noFrame = await call(
      'dev.run',
      { kind: 'environment', id: staging.id },
      {
        ...fullTab,
        frameId: 3,
      }
    );
    expect(noFrame).toEqual({ ok: false, error: 'rejected' });
  });

  it('from the popover the target is the host tab', async () => {
    const { staging } = await seedAll();
    const host = e.api.fake.addTab({ url: 'http://localhost:3000/host', active: true });
    const popover = {
      id: ID,
      origin: ORIGIN,
      url: `${ORIGIN}/popover.html#cap`,
      frameId: 2,
      tab: { id: host.id },
    };
    // The capability check needs a live popover grant; without one the op is rejected.
    const rejected = await call('dev.run', { kind: 'environment', id: staging.id }, popover);
    expect(rejected).toEqual({ ok: false, error: 'rejected' });
  });
});

describe('dev.profiles.save / dev.profiles.delete (Settings card)', () => {
  it('saves, updates and deletes a profile from the full tab only', async () => {
    const saved = await value('dev.profiles.save', {
      name: 'admin',
      pattern: 'http://localhost/*',
      localStorage: { theme: 'dark' },
    });
    expect(saved.profile).toMatchObject({ name: 'admin', pattern: 'http://localhost/*' });
    const id = saved.profile.id as string;

    const dup = await value('dev.profiles.save', { name: 'ADMIN', pattern: 'http://127.0.0.1/*' });
    expect(dup.profile).toBeUndefined();
    expect(String(dup.error)).toContain('already exists');

    const updated = await value('dev.profiles.save', {
      id,
      name: 'admin',
      pattern: 'http://127.0.0.1/*',
    });
    expect(updated.profile).toMatchObject({ id, pattern: 'http://127.0.0.1/*' });

    expect(await call('dev.profiles.delete', { id })).toEqual({
      ok: true,
      value: { deleted: true },
    });
    expect(await call('dev.profiles.delete', { id })).toEqual({
      ok: true,
      value: { deleted: false },
    });

    // Not callable from the popup: the settings surface lives in the full tab (§7.9).
    expect(
      await call('dev.profiles.save', { name: 'x', pattern: 'http://localhost/*' }, popup)
    ).toEqual(bad);
  });

  it('rejects bad shapes and reports validation errors as messages', async () => {
    expect(await call('dev.profiles.save', {})).toEqual(bad);
    expect(await call('dev.profiles.save', { name: 'x' })).toEqual(bad);
    expect(
      await call('dev.profiles.save', { name: 'x', pattern: 'http://localhost:3000/*' })
    ).toEqual({ ok: true, value: { error: expect.stringContaining('port') } });
    expect(await call('dev.profiles.delete', {})).toEqual(bad);
    expect(await call('dev.profiles.delete', { id: 7 })).toEqual(bad);
  });
});

describe('#dev in palette.query (§3.8)', () => {
  it('includes pages on a stored environment origin, tagged or not', async () => {
    await seedAll();
    e.api.fake.addTab({ url: 'http://localhost:3000/a', title: 'on dev' });
    e.api.fake.addTab({ url: 'https://news.example/b', title: 'elsewhere' });
    const { results } = await value('palette.query', { input: '#dev ' });
    expect(results.map((r: any) => r.tab.title)).toEqual(['on dev']);
  });
});

describe('dev.environments / dev.presets save and delete (Settings card)', () => {
  it('saves and deletes an environment and a preset from the full tab only', async () => {
    const env = await value('dev.environments.save', {
      label: 'qa',
      origin: 'https://qa.test/',
    });
    expect(env.environment).toMatchObject({ label: 'qa', origin: 'https://qa.test' });
    const preset = await value('dev.presets.save', { name: 'on', params: { preview: '1' } });
    expect(preset.preset).toMatchObject({ name: 'on', params: { preview: '1' } });
    expect((await value('dev.list', { filter: '' })).items).toHaveLength(2);
    expect(await value('dev.environments.delete', { id: env.environment.id })).toEqual({
      deleted: true,
    });
    expect(await value('dev.presets.delete', { id: preset.preset.id })).toEqual({ deleted: true });
    expect((await value('dev.list', { filter: '' })).items).toEqual([]);
    expect(
      await call('dev.environments.save', { label: 'x', origin: 'https://x.test' }, popup)
    ).toEqual(bad);
    expect(await call('dev.presets.save', { name: 'x', params: { a: '1' } }, popup)).toEqual(bad);
    expect(await call('dev.environments.delete', { id: 'x' }, popup)).toEqual(bad);
    expect(await call('dev.presets.delete', { id: 'x' }, popup)).toEqual(bad);
  });

  it('rejects bad shapes and reports validation errors as messages', async () => {
    expect(await call('dev.environments.save', { label: 'x' })).toEqual(bad);
    expect(await call('dev.presets.save', { name: 'x', params: 'a=1' })).toEqual(bad);
    expect(await call('dev.environments.delete', { id: 7 })).toEqual(bad);
    expect((await value('dev.environments.save', { label: 'x', origin: 'ftp://x' })).error).toMatch(
      /http/
    );
    expect((await value('dev.presets.save', { name: 'x', params: {} })).error).toMatch(
      /at least one/
    );
  });
});

describe('dev.run: profile outcomes', () => {
  async function seeded() {
    const profile = await saveProfile(
      e.db,
      {
        name: 'login',
        pattern: 'http://localhost/*',
        localStorage: { token: 'SECRET-A' },
        cookies: [
          { name: 'x', value: 'SECRET-B' },
          { name: 'y', value: 'SECRET-C' },
        ],
      },
      () => 1
    );
    e.api.fake.setPermission('http://localhost/*', true);
    e.api.fake.setPermission('cookies', true);
    fakePages(e);
    e.api.fake.addTab({ url: 'http://localhost:3000/', active: true });
    return profile;
  }

  it('says what was applied and which item failed, never a value', async () => {
    const profile = await seeded();
    const set = e.api.cookies.set;
    e.api.cookies.set = (p) =>
      p.name === 'x' ? Promise.reject(new Error(`bad ${p.value}`)) : set(p);
    const r = await value('dev.run', { kind: 'profile', id: profile.id });
    expect(r.outcome).toBe('partial');
    expect(r.summary).toContain('2 of 3 applied: cookie `x` failed');
    expect(JSON.stringify(r)).not.toContain('SECRET');
  });

  it('says the page changed', async () => {
    const profile = await seeded();
    const [tab] = await e.api.tabs.query({ active: true, lastFocusedWindow: true });
    await e.api.tabs.update(tab?.id as number, { url: 'http://localhost:4000/' });
    const r = await value('dev.run', { kind: 'profile', id: profile.id });
    expect(r).toMatchObject({ outcome: 'page-changed' });
    expect(r.summary).toMatch(/page changed/);
  });
});

describe('dev.* in private windows', () => {
  it('refuses every dev action on an incognito tab and opens and writes nothing', async () => {
    const { staging, preset, profile } = await seedAll();
    const pages = fakePages(e);
    e.api.fake.setPermission('http://localhost/*', true);
    const tab = e.api.fake.addTab({ url: 'http://localhost:3000/secret?q=1', active: true });
    e.api.fake.setIncognito(tab.id, true);
    const windows = (await e.api.windows.getAll()).length;
    const tabs = (await e.api.tabs.query({})).length;
    for (const [op, args] of [
      ['dev.run', { kind: 'environment', id: staging.id }],
      ['dev.run', { kind: 'preset', id: preset.id }],
      ['dev.run', { kind: 'profile', id: profile.id }],
      ['dev.compare', { id: staging.id }],
    ] as const) {
      // Asked from the popup: the full tab never sees a private tab to act on.
      const r = await value(op, args, popup);
      expect(r.summary, op).toMatch(/private window/);
      expect(r.outcome ?? r.mode).toBe('refused');
    }
    expect((await e.api.tabs.get(tab.id)).pendingUrl ?? '').toBe('');
    expect((await e.api.windows.getAll()).length).toBe(windows);
    expect((await e.api.tabs.query({})).length).toBe(tabs);
    expect(pages.storage('http://localhost:3000')).toEqual({});
  });
});

describe('dev.* from the in-page popover', () => {
  async function popoverOver(url: string) {
    const host = await e.api.tabs.create({ url, active: true });
    const src = await mintPopoverUrl(e.api, host.id, 'palette', (p) => `${ORIGIN}${p}`);
    return { id: ID, url: src, frameId: 2, tab: host };
  }

  it('lists no profiles and refuses apply, save and delete', async () => {
    const { profile, env } = await seedAll();
    const pages = fakePages(e);
    e.api.fake.setPermission('http://localhost/*', true);
    const popover = await popoverOver('http://localhost:3000/');
    const { items } = await value('dev.list', { filter: '' }, popover);
    expect(items.map((i: any) => i.kind)).toEqual(['environment', 'environment', 'preset']);

    const r = await value('dev.run', { kind: 'profile', id: profile.id }, popover);
    expect(r.outcome).toBe('refused');
    expect(pages.calls).toBe(0);
    expect(e.api.fake.scriptingCalls).toHaveLength(0);
    expect(
      await call('dev.profiles.save', { name: 'x', pattern: 'http://localhost/*' }, popover)
    ).toEqual(bad);
    expect(await call('dev.profiles.delete', { id: profile.id }, popover)).toEqual(bad);
    // Other kinds still work from there.
    expect((await value('dev.run', { kind: 'environment', id: env.id }, popover)).outcome).toBe(
      'switched'
    );
  });

  it('applies from the popup', async () => {
    const { profile } = await seedAll();
    fakePages(e);
    e.api.fake.setPermission('http://localhost/*', true);
    e.api.fake.addTab({ url: 'http://localhost:3000/', active: true });
    expect((await value('dev.run', { kind: 'profile', id: profile.id }, popup)).outcome).toBe(
      'applied'
    );
  });
});

describe('profile values never leave the worker, except by reveal', () => {
  const input = {
    name: 'login',
    pattern: 'http://localhost/*',
    port: 3000,
    localStorage: { token: 'SECRET-A' },
    cookies: [{ name: 'sid', value: 'SECRET-B', secure: true }],
  };

  it('save, list and get reply without values', async () => {
    const saved = await value('dev.profiles.save', input);
    const id = saved.profile.id;
    const got = await value('dev.profiles.get', { id });
    expect(got.profile).toEqual({
      id,
      name: 'login',
      pattern: 'http://localhost/*',
      port: 3000,
      localStorage: ['token'],
      cookies: [{ name: 'sid', secure: true }],
    });
    const list = await value('dev.list', { filter: '' });
    expect(list.items[0].detail).toBe('http://localhost/* (port 3000)');
    expect(JSON.stringify([saved, got, list])).not.toContain('SECRET');
  });

  it('keeps the values on an edit that does not replace them', async () => {
    const id = (await value('dev.profiles.save', input)).profile.id;
    await value('dev.profiles.save', {
      id,
      name: 'renamed',
      pattern: input.pattern,
      localStorage: { token: null },
      cookies: [{ name: 'sid' }],
    });
    const row = await e.db.authProfiles.get(id);
    expect(row?.localStorage).toEqual({ token: 'SECRET-A' });
    expect(row?.cookies?.[0]?.value).toBe('SECRET-B');
  });

  it('reveals one value, to the full tab only', async () => {
    const id = (await value('dev.profiles.save', input)).profile.id;
    expect(await value('dev.profiles.reveal', { id, kind: 'localStorage', key: 'token' })).toEqual({
      value: 'SECRET-A',
    });
    expect(await value('dev.profiles.reveal', { id, kind: 'cookie', key: 'sid' })).toEqual({
      value: 'SECRET-B',
    });
    const args = { id, kind: 'cookie', key: 'sid' };
    expect(await call('dev.profiles.reveal', args, popup)).toEqual(bad);
    expect(await call('dev.profiles.get', { id }, popup)).toEqual(bad);
    const host = await e.api.tabs.create({ url: 'https://host.example/', active: true });
    const src = await mintPopoverUrl(e.api, host.id, 'palette', (p) => `${ORIGIN}${p}`);
    const popover = { id: ID, url: src, frameId: 2, tab: host };
    expect(await call('dev.profiles.reveal', args, popover)).toEqual(bad);
    expect(await call('dev.profiles.get', { id }, popover)).toEqual(bad);
    expect(await call('dev.profiles.reveal', { ...args, key: 'nope' })).toEqual(missing);
    expect(await call('dev.profiles.reveal', { ...args, key: 'toString' })).toEqual(missing);
    expect(await call('dev.profiles.reveal', { ...args, kind: 'x' })).toEqual(bad);
  });

  it('delete is refused from the popup', async () => {
    const id = (await value('dev.profiles.save', input)).profile.id;
    expect(await call('dev.profiles.delete', { id }, popup)).toEqual(bad);
    expect(await e.db.authProfiles.count()).toBe(1);
  });
});

describe('editing environments and presets', () => {
  it('saves over an existing row by id', async () => {
    const { env, preset } = await seedAll();
    const a = await value('dev.environments.save', {
      id: env.id,
      label: 'local2',
      origin: 'http://localhost:5000',
    });
    expect(a.environment).toMatchObject({ id: env.id, origin: 'http://localhost:5000' });
    const b = await value('dev.presets.save', { id: preset.id, name: 'd', params: { a: 'x y&' } });
    expect(b.preset).toMatchObject({ id: preset.id, name: 'd' });
    const { items } = await value('dev.list', { filter: '' });
    expect(items.find((i: any) => i.id === preset.id).detail).toBe('a=x+y%26');
    expect(await call('dev.presets.save', { id: 7, name: 'd', params: { a: '1' } })).toEqual(bad);
  });
});

describe('dev.run: preset toggle restores what was there', () => {
  const run = async (id: string) => {
    await value('dev.run', { kind: 'preset', id });
    const [tab] = await e.api.tabs.query({ active: true, lastFocusedWindow: true });
    return tab?.pendingUrl || tab?.url;
  };

  it('puts the replaced values back when toggled off', async () => {
    const { preset } = await seedAll();
    const start = 'http://localhost:3000/x?debug=0&sig=%2F&debug=2';
    e.api.fake.addTab({ url: start, active: true });
    expect(await run(preset.id)).toBe('http://localhost:3000/x?debug=1&sig=%2F');
    expect(await run(preset.id)).toBe(start);
  });

  it('never restores one origin’s query onto another', async () => {
    const { preset } = await seedAll();
    const tab = e.api.fake.addTab({ url: 'http://localhost:3000/x?debug=token', active: true });
    await run(preset.id);
    await e.api.tabs.update(tab.id, { url: 'http://localhost:4000/x?debug=1' });
    expect(await run(preset.id)).toBe('http://localhost:4000/x');
  });
});

describe('unknown cookie fields', () => {
  const base = { name: 'admin', pattern: 'http://localhost/*' };

  it('are refused by name, never echoing a value; the old profile stays', async () => {
    const saved = await value('dev.profiles.save', {
      ...base,
      cookies: [{ name: 's', value: 'OLDSECRET' }],
    });
    const before = await e.db.authProfiles.toArray();
    const r = await value('dev.profiles.save', {
      ...base,
      id: saved.profile.id,
      cookies: [{ name: 's', Value: 'NEWSECRET' }],
    });
    expect(r).toEqual({ error: 'Cookie "s": unknown field "Value".' });
    expect(await e.db.authProfiles.toArray()).toEqual(before);
  });

  it('already stored are never returned', async () => {
    await e.db.authProfiles.put({
      id: 'p',
      ...base,
      cookies: [{ name: 's', value: 'v', Value: 'NEWSECRET' } as never],
      createdAt: 1,
    });
    const r = await value('dev.profiles.get', { id: 'p' });
    expect(r.profile.cookies).toEqual([{ name: 's' }]);
  });
});

describe('preset session memory', () => {
  const toggle = (id: string) => value('dev.run', { kind: 'preset', id });
  const url = async () => {
    const [tab] = await e.api.tabs.query({ active: true, lastFocusedWindow: true });
    return tab?.pendingUrl || tab?.url;
  };
  const memory = async () =>
    Object.keys(await e.api.storage.session.get()).filter((k) => k.startsWith('devPreset:'));
  const remember = async () => {
    const { preset } = await seedAll();
    const tab = e.api.fake.addTab({ url: 'http://localhost:3000/x?debug=0#one', active: true });
    await toggle(preset.id);
    expect(await memory()).toHaveLength(1);
    return { preset, tab };
  };

  it('ignores the hash when restoring', async () => {
    const { preset, tab } = await remember();
    await e.api.tabs.update(tab.id, { url: 'http://localhost:3000/x?debug=1#two' });
    await toggle(preset.id);
    expect(await url()).toBe('http://localhost:3000/x?debug=0#two');
  });

  it('is cleared when the preset is deleted', async () => {
    const { preset } = await remember();
    await value('dev.presets.delete', { id: preset.id });
    expect(await memory()).toEqual([]);
  });

  it('is cleared when the preset is edited, so toggling off cannot restore the old query', async () => {
    const { preset } = await remember();
    await value('dev.presets.save', { id: preset.id, name: 'debug', params: { debug: '2' } });
    expect(await memory()).toEqual([]);
  });

  it('survives a rejected edit', async () => {
    const { preset } = await remember();
    await value('dev.presets.save', { id: preset.id, name: '', params: { debug: '1' } });
    expect(await memory()).toHaveLength(1);
  });

  it('is cleared by Reset', async () => {
    await remember();
    await value('data.reset', { confirm: 'reset' });
    expect(await memory()).toEqual([]);
  });
});
