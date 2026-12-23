import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyProfile } from '../domain/dev/profiles';
import { type Env, makeEnv } from '../test-support/env';
import { fakePages } from '../test-support/pages';
import { devPermissionsPort } from './DeveloperCard';

/** Request, grant, denial and revoke of profile access (§7.2), against the fake browser. */

let e: Env;
beforeEach(() => {
  e = makeEnv();
  fakePages(e);
});
afterEach(() => e.close());

const profile = {
  id: 'p',
  name: 'admin',
  pattern: 'http://localhost/*',
  cookies: [{ name: 'sid', value: 'v' }],
  createdAt: 1,
};
const apply = async () => {
  const tab = e.api.fake.addTab({ url: 'http://localhost:3000/' });
  return (await applyProfile(e.api, profile, tab)).status;
};

describe('profile access permission', () => {
  it('asks for cookies and both loopback hosts, and a grant lets a profile run', async () => {
    const asked: unknown[] = [];
    const port = devPermissionsPort({
      ...e.api.permissions,
      request: (r) => {
        asked.push(r);
        return e.api.permissions.request(r);
      },
    });
    expect(await port.contains()).toBe(false);
    expect(await apply()).toBe('denied');
    expect(await port.request()).toBe(true);
    expect(asked).toEqual([
      { permissions: ['cookies'], origins: ['http://localhost/*', 'http://127.0.0.1/*'] },
    ]);
    expect(await port.contains()).toBe(true);
    expect(await apply()).toBe('applied');
  });

  it('a denial grants nothing', async () => {
    const port = devPermissionsPort(e.api.permissions);
    e.api.fake.setPermissionAnswer(false);
    expect(await port.request()).toBe(false);
    expect(await port.contains()).toBe(false);
    expect(await apply()).toBe('denied');
  });

  it('revoke takes it away again', async () => {
    const port = devPermissionsPort(e.api.permissions);
    await port.request();
    expect(await port.remove()).toBe(true);
    expect(await port.contains()).toBe(false);
    expect(await apply()).toBe('denied');
  });
});
