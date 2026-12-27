import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Tab } from '../../platform/chrome-api';
import { type Env, makeEnv } from '../../test-support/env';
import { fakePages } from '../../test-support/pages';
import type { AuthProfile } from './profiles';
import {
  applyLocalStorage,
  applyProfile,
  cookiePropsFor,
  profileMatches,
  profileOrigin,
  validateProfilePattern,
} from './profiles';

/**
 * Storage/auth profiles (§3.8, §7.2 optional `cookies` + scoped hosts, §7.8 M3 acceptance:
 * "An auth profile can't run on an origin without granted access").
 *
 * Profile patterns are Chrome match patterns WITHOUT ports (`http://localhost/*` covers every
 * port): Chrome's match-pattern host forbids a port, and the optional host permissions are
 * written the same way.
 */

const URL_LOCAL = 'http://localhost:3000/invoices/482?tab=lines';

function profile(o: Partial<AuthProfile> = {}): AuthProfile {
  return {
    id: 'p1',
    name: 'admin',
    pattern: 'http://localhost/*',
    createdAt: 1,
    ...o,
  };
}

describe('validateProfilePattern', () => {
  it('accepts http on localhost and 127.0.0.1', () => {
    expect(() => validateProfilePattern('http://localhost/*')).not.toThrow();
    expect(() => validateProfilePattern('http://127.0.0.1/*')).not.toThrow();
    expect(() => validateProfilePattern('http://localhost/app/*')).not.toThrow();
  });

  it('accepts one exact https host', () => {
    for (const p of [
      'https://staging.example.com/*',
      'https://localhost/*',
      'https://[::1]/*',
      'https://10.0.0.5/app/*',
    ]) {
      expect(() => validateProfilePattern(p), p).not.toThrow();
    }
  });

  it.each([
    ['*://localhost/*', /one https host/],
    ['https://*/*', /one https host/],
    ['https://0x7f.1/*', /one https host/],
    ['https://*.example.com/*', /one https host/],
    ['http://staging.example.com/*', /one https host/],
    ['https://user@staging.example.com/*', /one https host/],
    ['https://Staging.example.com/*', /one https host|match pattern/],
    ['https://staging.example.com:8443/*', /port/i],
    ['http://*.localhost/*', /one https host/],
    ['http://*/*', /one https host/],
    ['http://localhost.evil.test/*', /one https host/],
    ['http://localhost:3000/*', /port/i],
    ['http://localhost', /match pattern/i],
    ['chrome://settings/*', /match pattern|one https host/i],
    ['<all_urls>', /one https host|match pattern/i],
    ['', /match pattern/i],
  ])('rejects %j with the reason', (bad, reason) => {
    expect(() => validateProfilePattern(bad)).toThrow(reason);
  });
});

describe('profileOrigin', () => {
  it('is the scheme and host of the pattern, whatever its path', () => {
    expect(profileOrigin('https://staging.example.com/app/*')).toBe(
      'https://staging.example.com/*'
    );
    expect(profileOrigin('http://localhost/*')).toBe('http://localhost/*');
  });
});

describe('profileMatches', () => {
  it('matches any port on the pattern host (match patterns ignore the port)', () => {
    expect(profileMatches('http://localhost/*', URL_LOCAL)).toBe(true);
    expect(profileMatches('http://localhost/*', 'http://localhost:4000/other')).toBe(true);
    expect(profileMatches('http://127.0.0.1/*', 'http://127.0.0.1:8123/y')).toBe(true);
  });

  it('respects scheme, host and path', () => {
    expect(profileMatches('http://localhost/*', 'https://localhost/x')).toBe(false);
    expect(profileMatches('http://localhost/*', 'http://127.0.0.1/x')).toBe(false);
    expect(profileMatches('http://localhost/app/*', 'http://localhost/other')).toBe(false);
    expect(profileMatches('http://localhost/app/*', 'http://localhost/app/page')).toBe(true);
  });

  it('never matches a non-http page, and throws on an invalid stored pattern', () => {
    expect(profileMatches('http://localhost/*', 'chrome://extensions')).toBe(false);
    expect(() => profileMatches('nonsense', URL_LOCAL)).toThrow();
  });
});

describe('cookiePropsFor', () => {
  it('defaults to a host-only session cookie: path /, Lax, HttpOnly, not Secure', () => {
    expect(cookiePropsFor(URL_LOCAL, [{ name: 'sid', value: 'abc' }], 0)).toEqual([
      {
        url: URL_LOCAL,
        name: 'sid',
        value: 'abc',
        path: '/',
        sameSite: 'lax',
        httpOnly: true,
        secure: false,
      },
    ]);
  });

  it('takes the optional flags, path and expiry', () => {
    const [p] = cookiePropsFor(
      URL_LOCAL,
      [
        {
          name: 'sid',
          value: 'abc',
          path: '/app',
          sameSite: 'strict',
          httpOnly: false,
          secure: true,
          expiresInDays: 2,
        },
      ],
      1_000_000
    );
    expect(p).toMatchObject({
      path: '/app',
      sameSite: 'strict',
      httpOnly: false,
      secure: true,
      expirationDate: 1_000 + 2 * 86_400,
    });
  });
});

describe('applyProfile against the fake browser', () => {
  let e: Env;
  let tab: Tab;
  let pages: ReturnType<typeof fakePages>;
  const ORIGIN = 'http://localhost:3000';
  const grant = () => {
    e.api.fake.setPermission('http://localhost/*', true);
    e.api.fake.setPermission('cookies', true);
  };
  const both = profile({
    localStorage: { theme: 'dark', token: 'SECRET' },
    cookies: [
      { name: 'x', value: 'SECRET1' },
      { name: 'y', value: 'SECRET2' },
    ],
  });
  beforeEach(() => {
    e = makeEnv();
    pages = fakePages(e);
    tab = e.api.fake.addTab({ url: URL_LOCAL });
  });
  afterEach(() => e.close());

  const calls = () => e.api.fake.scriptingCalls;

  it('no-match: the pattern does not cover the tab URL and nothing is touched', async () => {
    e.api.fake.setPermission('http://localhost/*', true);
    e.api.fake.setPermission('cookies', true);
    const r = await applyProfile(e.api, profile({ pattern: 'http://127.0.0.1/*' }), tab);
    expect(r).toEqual({ status: 'no-match' });
    expect(calls()).toHaveLength(0);
    expect(e.api.fake.cookies.all()).toHaveLength(0);
  });

  it('denied (host): without the optional host permission nothing is injected', async () => {
    e.api.fake.setPermission('cookies', true); // cookies alone must not be enough
    const r = await applyProfile(e.api, profile(), tab);
    expect(r).toEqual({ status: 'denied', missing: 'host' });
    expect(calls()).toHaveLength(0);
    expect(e.api.fake.cookies.all()).toHaveLength(0);
  });

  it('denied (cookies): host granted but the optional cookies permission missing', async () => {
    e.api.fake.setPermission('http://localhost/*', true);
    const r = await applyProfile(
      e.api,
      profile({ cookies: [{ name: 'session', value: 'abc' }] }),
      tab
    );
    expect(r).toEqual({ status: 'denied', missing: 'cookies' });
    // Checked BEFORE any injection: a half-applied profile is worse than none.
    expect(calls()).toHaveLength(0);
    expect(e.api.fake.cookies.all()).toHaveLength(0);
  });

  it('applied: localStorage goes through the fixed function, cookies through the cookies API', async () => {
    grant();
    const r = await applyProfile(
      e.api,
      profile({ localStorage: { theme: 'dark' }, cookies: [{ name: 'session', value: 'abc' }] }),
      tab
    );
    expect(r).toEqual({
      status: 'applied',
      origin: ORIGIN,
      localStorage: 1,
      cookies: 1,
      total: 2,
      failures: [],
    });
    // The injection is THE fixed function, never source text (§7.2, MV3 CSP).
    expect(calls().every((c) => c.func === applyLocalStorage)).toBe(true);
    expect(calls().at(-1)?.args).toEqual([ORIGIN, { theme: 'dark' }]);
    expect(pages.storage(ORIGIN)).toEqual({ theme: 'dark' });
    expect(e.api.fake.cookies.all()).toMatchObject([
      { url: URL_LOCAL, name: 'session', value: 'abc' },
    ]);
  });

  it('targets the document whose origin was checked', async () => {
    grant();
    const seen: unknown[] = [];
    const run = e.api.scripting.executeScript;
    e.api.scripting.executeScript = (i) => {
      seen.push(i.target);
      return run(i);
    };
    await applyProfile(e.api, profile({ localStorage: { a: '1' } }), tab);
    expect(seen).toEqual([
      { tabId: tab.id },
      { tabId: tab.id, documentIds: [`${tab.id}:${URL_LOCAL}`] },
    ]);
  });

  it('a localStorage-only profile needs no cookies permission', async () => {
    e.api.fake.setPermission('http://localhost/*', true);
    const r = await applyProfile(e.api, profile({ localStorage: { theme: 'dark' } }), tab);
    expect(r.status).toBe('applied');
    expect(e.api.fake.cookies.all()).toHaveLength(0);
  });

  it('page changed: a navigation to another port in flight is refused', async () => {
    grant();
    const moving = { ...tab, pendingUrl: 'http://localhost:4000/' };
    expect(await applyProfile(e.api, both, moving)).toEqual({ status: 'page-changed' });
    expect(calls()).toHaveLength(0);
    expect(e.api.fake.cookies.all()).toHaveLength(0);
  });

  it.each([1, 2])('page changed before injection %i: nothing is written anywhere', async (at) => {
    grant();
    pages.before = (n) => {
      if (n === at) void e.api.tabs.update(tab.id, { url: 'http://localhost:4000/' });
    };
    const r = await applyProfile(e.api, both, tab);
    expect(['page-changed', 'failed']).toContain(r.status);
    expect(pages.storage('http://localhost:4000')).toEqual({});
    expect(pages.storage(ORIGIN)).toEqual({});
    expect(e.api.fake.cookies.all()).toHaveLength(0);
  });

  it('page changed, no documentId: the second injection’s own check stops the cookies', async () => {
    grant();
    const run = e.api.scripting.executeScript;
    e.api.scripting.executeScript = async (i) => (await run(i)).map((f) => ({ result: f.result }));
    pages.before = (n) => {
      if (n === 2) void e.api.tabs.update(tab.id, { url: 'http://localhost:4000/' });
    };
    expect(await applyProfile(e.api, both, tab)).toEqual({ status: 'page-changed' });
    expect(pages.storage('http://localhost:4000')).toEqual({});
    expect(e.api.fake.cookies.all()).toHaveLength(0);
  });

  it('the port scope: another port does not match; no port means any', async () => {
    grant();
    expect(await applyProfile(e.api, profile({ port: 4000 }), tab)).toEqual({ status: 'no-match' });
    expect((await applyProfile(e.api, profile({ port: 3000 }), tab)).status).toBe('applied');
    expect((await applyProfile(e.api, profile(), tab)).status).toBe('applied');
  });

  it('partial: a failing cookie is named and the rest are reported, without values', async () => {
    grant();
    const set = e.api.cookies.set;
    e.api.cookies.set = (p) =>
      p.name === 'x' ? Promise.reject(new Error(`bad ${p.value}`)) : set(p);
    const r = await applyProfile(e.api, both, tab);
    expect(r).toMatchObject({
      status: 'partial',
      localStorage: 2,
      cookies: 1,
      total: 4,
      failures: ['cookie `x`'],
    });
    expect(JSON.stringify(r)).not.toContain('SECRET');
  });

  it('partial: a localStorage key the page refuses is named', async () => {
    grant();
    pages.failKeys.add('token');
    const r = await applyProfile(e.api, both, tab);
    expect(r).toMatchObject({ status: 'partial', failures: ['localStorage `token`'] });
    expect(JSON.stringify(r)).not.toContain('SECRET');
  });

  it.each([1, 2])('injection %i with an empty result is a failure, and no cookies', async (at) => {
    grant();
    pages.empty.add(at);
    const r = await applyProfile(e.api, both, tab);
    expect(r).toMatchObject({ status: 'failed', localStorage: 0, cookies: 0, total: 4 });
    expect(e.api.fake.cookies.all()).toHaveLength(0);
  });

  it('a rejected injection is a failure, not a throw', async () => {
    grant();
    e.api.fake.failNext('scripting.executeScript', new Error('SECRET'));
    const r = await applyProfile(e.api, both, tab);
    expect(r).toMatchObject({ status: 'failed', total: 4 });
    expect(JSON.stringify(r)).not.toContain('SECRET');
  });
});

describe('https profiles', () => {
  const prod = profile({ pattern: 'https://staging.example.com/app/*' });
  const cookies = [{ name: 'sid', value: 'v' }];

  it('marks cookies Secure by default, and only on https', () => {
    expect(cookiePropsFor('https://staging.example.com/', cookies, 0)[0]?.secure).toBe(true);
    expect(cookiePropsFor('http://localhost/', cookies, 0)[0]?.secure).toBe(false);
    const off = [{ name: 'sid', value: 'v', secure: false }];
    expect(cookiePropsFor('https://staging.example.com/', off, 0)[0]?.secure).toBe(false);
  });

  it('applies only while exactly that origin is granted, checked at each apply', async () => {
    const e = makeEnv();
    try {
      fakePages(e);
      const tab = e.api.fake.addTab({ url: 'https://staging.example.com/app/x' });
      const stored = { ...prod, localStorage: { a: 'b' } };
      expect((await applyProfile(e.api, stored, tab)).status).toBe('denied');
      await e.api.permissions.request({ origins: ['https://staging.example.com/*'] });
      expect((await applyProfile(e.api, stored, tab)).status).toBe('applied');
      await e.api.permissions.remove({ origins: ['https://staging.example.com/*'] });
      expect((await applyProfile(e.api, stored, tab)).status).toBe('denied');
    } finally {
      e.close();
    }
  });
});
