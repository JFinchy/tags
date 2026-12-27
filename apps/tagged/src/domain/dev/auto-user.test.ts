import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Env, makeEnv } from '../../test-support/env';
import { fakePages } from '../../test-support/pages';
import { AUTO_USERS_KEY, applyAutoUser, autoUserFor, registerAutoUsers } from './auto-user';
import type { AuthProfile } from './profiles';
import { saveProfile } from './store';

const LOCAL = 'http://localhost:3000';
let e: Env;
let pages: ReturnType<typeof fakePages>;
let stop: () => void;
beforeEach(() => {
  e = makeEnv();
  pages = fakePages(e);
  stop = registerAutoUsers(e);
});
afterEach(() => {
  stop();
  e.close();
});

const user = (name: string, more = {}) =>
  saveProfile(
    e.db,
    {
      name,
      pattern: 'http://localhost/*',
      port: 3000,
      localStorage: { who: name },
      auto: true,
      ...more,
    },
    e.now
  );
const allow = async (origin = 'http://localhost/*') => {
  e.api.fake.setPermissionAnswer(true);
  await e.api.permissions.request({ origins: [origin] });
};
const reloads = () => e.api.fake.log.filter((l) => l.op === 'tabs.reload').length;
/** Everything queued by tab events has run. */
const settle = async () => {
  for (let i = 0; i < 6; i += 1) {
    await new Promise((done) => setTimeout(done, 0));
    await e.locks.request('auto-users', async () => undefined);
    for (const t of await e.api.tabs.query({})) e.api.fake.completeLoad(t.id);
  }
};
const visit = async (url = `${LOCAL}/x`) => {
  const tab = await e.api.tabs.create({ url, active: true });
  e.api.fake.completeLoad(tab.id);
  await settle();
  return tab.id;
};

describe('a test user that applies by itself', () => {
  it('writes its values, loads the page once more, and then only writes', async () => {
    await user('Admin');
    await allow();
    const id = await visit();
    expect(pages.storage(LOCAL)).toEqual({ who: 'Admin' });
    expect(reloads()).toBe(1);
    pages.fill(LOCAL, {});
    await e.api.tabs.update(id, { url: `${LOCAL}/y` });
    await settle();
    expect(pages.storage(LOCAL)).toEqual({ who: 'Admin' });
    expect(reloads()).toBe(1);
  });

  it('writes once per page load: what the page changes afterwards stays', async () => {
    await user('Admin');
    await allow();
    const id = await visit();
    pages.fill(LOCAL, { who: 'the page' });
    await applyAutoUser(e, id);
    expect(pages.storage(LOCAL)).toEqual({ who: 'the page' });
  });

  it.each([
    ['off', { auto: false }, `${LOCAL}/x`],
    ['another port', {}, 'http://localhost:4000/x'],
    ['no port given and an unusual one open', { port: undefined }, `${LOCAL}/x`],
    ['another path', { pattern: 'http://localhost/admin*' }, `${LOCAL}/x`],
    ['another host', {}, 'http://127.0.0.1:3000/x'],
  ])('does nothing: %s', async (_name, more, url) => {
    await user('Admin', more);
    await allow();
    await allow('http://127.0.0.1/*');
    await visit(url);
    expect(pages.storage(new URL(url).origin)).toEqual({});
    expect(reloads()).toBe(0);
  });

  it('never asks for access, and does nothing without it', async () => {
    await user('Admin');
    const asked = vi.spyOn(e.api.permissions, 'request');
    await visit();
    expect(pages.storage(LOCAL)).toEqual({});
    expect(asked).not.toHaveBeenCalled();
  });

  it('leaves private sites and private windows alone', async () => {
    await user('Admin');
    await allow();
    const tab = await e.api.tabs.create({ url: `${LOCAL}/x`, active: true });
    e.api.fake.setIncognito(tab.id, true);
    e.api.fake.completeLoad(tab.id);
    await settle();
    expect(pages.storage(LOCAL)).toEqual({});
    await e.sites.create({ pattern: 'localhost', private: true });
    await visit();
    expect(pages.calls).toBe(0);
  });

  it('does not reload when the site refuses every value', async () => {
    await user('Admin');
    await allow();
    pages.failKeys.add('who');
    await visit();
    expect(reloads()).toBe(0);
  });

  it('two that send the page back and forth reload it once each', async () => {
    await user('A', { pattern: 'http://localhost/a*' });
    await user('B', { pattern: 'http://localhost/b*' });
    await allow();
    const id = await visit(`${LOCAL}/a`);
    for (const path of ['/b', '/a', '/b', '/a']) {
      await e.api.tabs.update(id, { url: LOCAL + path });
      await settle();
    }
    expect(reloads()).toBe(2);
  });

  it('forgets a closed tab', async () => {
    await user('Admin');
    await allow();
    const id = await visit();
    await e.api.tabs.remove(id);
    await settle();
    expect((await e.api.storage.session.get(AUTO_USERS_KEY))[AUTO_USERS_KEY]).toEqual({});
  });
});

describe('two that both match', () => {
  const p = (id: string, pattern: string, createdAt = 1): AuthProfile => ({
    id,
    name: id,
    pattern,
    port: 3000,
    auto: true,
    createdAt,
  });
  it('the more exact address wins, then the older; a broken one is passed over', () => {
    const wide = p('wide', 'http://localhost/*');
    const admin = p('admin', 'http://localhost/admin*', 5);
    const later = p('later', 'http://localhost/admin*', 9);
    const one = p('one', 'http://localhost/admin', 9);
    const broken = p('broken', 'nonsense');
    const pick = (list: AuthProfile[]) => autoUserFor(list, `${LOCAL}/admin`)?.id;
    expect(pick([broken, wide, later, admin])).toBe('admin');
    expect(pick([admin, one])).toBe('one');
    expect(autoUserFor([admin], `${LOCAL}/shop`)).toBeUndefined();
  });
});
