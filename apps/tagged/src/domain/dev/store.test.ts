import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Env, makeEnv } from '../../test-support/env';
import { DevInputError, type Environment } from './environments';
import type { QueryPreset } from './presets';
import type { AuthProfile } from './profiles';
import {
  deleteEnvironment,
  deletePreset,
  deleteProfile,
  listEnvironments,
  listPresets,
  listProfiles,
  saveEnvironment,
  savePreset,
  saveProfile,
} from './store';

/**
 * CRUD for the three IndexedDB v9 dev tables (§7.6 `!` mode, §3.8): environments switch a tab's
 * origin, presets toggle query params, profiles inject localStorage/cookies. Validation happens
 * here, at save time, so the palette and the worker only ever see stored rows that are usable.
 */

let e: Env;
let clock: number;
const now = () => {
  clock += 1;
  return clock;
};

beforeEach(() => {
  e = makeEnv();
  clock = 1_000;
});
afterEach(() => e.close());

describe('environments', () => {
  it('saves with a normalised origin and lists by creation order', async () => {
    const a = await saveEnvironment(
      e.db,
      { label: 'local', origin: 'http://localhost:3000/' },
      now
    );
    const b = await saveEnvironment(
      e.db,
      { label: 'staging', origin: 'https://staging.test' },
      now
    );
    expect(a.origin).toBe('http://localhost:3000');
    expect(b.origin).toBe('https://staging.test');
    const listed = await listEnvironments(e.db);
    expect(listed.map((x) => x.label)).toEqual(['local', 'staging']);
    expect(listed[0]?.id).toBe(a.id);
  });

  it('rejects a bad origin, an empty label and a duplicate label (case-insensitive)', async () => {
    await saveEnvironment(e.db, { label: 'local', origin: 'http://localhost:3000' }, now);
    await expect(
      saveEnvironment(e.db, { label: 'bad', origin: 'not-a-url' }, now)
    ).rejects.toBeInstanceOf(DevInputError);
    await expect(
      saveEnvironment(e.db, { label: 'bad', origin: 'http://localhost:3000/path' }, now)
    ).rejects.toBeInstanceOf(DevInputError);
    await expect(
      saveEnvironment(e.db, { label: '   ', origin: 'http://localhost:4000' }, now)
    ).rejects.toBeInstanceOf(DevInputError);
    await expect(
      saveEnvironment(e.db, { label: 'Local', origin: 'http://localhost:4000' }, now)
    ).rejects.toBeInstanceOf(DevInputError);
    expect(await listEnvironments(e.db)).toHaveLength(1);
  });

  it('updates by id without moving createdAt, and delete reports whether it existed', async () => {
    const a = await saveEnvironment(e.db, { label: 'local', origin: 'http://localhost:3000' }, now);
    const updated = await saveEnvironment(
      e.db,
      { id: a.id, label: 'dev', origin: 'http://127.0.0.1:3000' },
      now
    );
    expect(updated.createdAt).toBe(a.createdAt);
    expect(updated.label).toBe('dev');
    // The old label is free again once this row no longer holds it.
    await saveEnvironment(e.db, { label: 'local', origin: 'http://localhost:9000' }, now);
    expect(await listEnvironments(e.db)).toHaveLength(2);
    expect(await deleteEnvironment(e.db, a.id)).toBe(true);
    expect(await deleteEnvironment(e.db, 'missing')).toBe(false);
  });

  it('updating a row that does not exist throws', async () => {
    await expect(
      saveEnvironment(e.db, { id: 'nope', label: 'x', origin: 'http://localhost:1' }, now)
    ).rejects.toBeInstanceOf(DevInputError);
  });
});

describe('presets', () => {
  it('saves params and lists them', async () => {
    const p = await savePreset(e.db, { name: 'debug', params: { debug: '1' } }, now);
    expect(p.params).toEqual({ debug: '1' });
    expect((await listPresets(e.db)).map((x) => x.name)).toEqual(['debug']);
  });

  it('rejects an empty name, a duplicate name and non-string params', async () => {
    await savePreset(e.db, { name: 'debug', params: { debug: '1' } }, now);
    await expect(savePreset(e.db, { name: ' ', params: { a: '1' } }, now)).rejects.toBeInstanceOf(
      DevInputError
    );
    await expect(
      savePreset(e.db, { name: 'DEBUG', params: { debug: '2' } }, now)
    ).rejects.toBeInstanceOf(DevInputError);
    await expect(
      savePreset(e.db, { name: 'x', params: { debug: 1 as unknown as string } }, now)
    ).rejects.toBeInstanceOf(DevInputError);
    await expect(savePreset(e.db, { name: 'x', params: { '': '1' } }, now)).rejects.toBeInstanceOf(
      DevInputError
    );
    expect(await listPresets(e.db)).toHaveLength(1);
  });

  it('updates by id and delete works', async () => {
    const p = await savePreset(e.db, { name: 'debug', params: { debug: '1' } }, now);
    const updated = await savePreset(
      e.db,
      { id: p.id, name: 'debug', params: { debug: '1', verbose: 'on' } },
      now
    );
    expect(Object.keys(updated.params).sort()).toEqual(['debug', 'verbose']);
    expect(await deletePreset(e.db, p.id)).toBe(true);
    expect(await deletePreset(e.db, p.id)).toBe(false);
    expect(await listPresets(e.db)).toHaveLength(0);
  });

  it('updating a row that does not exist throws', async () => {
    await expect(
      savePreset(e.db, { id: 'nope', name: 'x', params: { a: '1' } }, now)
    ).rejects.toBeInstanceOf(DevInputError);
  });
});

describe('profiles', () => {
  it('saves a valid profile and lists it', async () => {
    const p = await saveProfile(
      e.db,
      {
        name: 'admin',
        pattern: 'http://localhost/*',
        localStorage: { theme: 'dark' },
        cookies: [{ name: 'session', value: 'abc' }],
      },
      now
    );
    expect(p.pattern).toBe('http://localhost/*');
    const listed = await listProfiles(e.db);
    expect(listed).toHaveLength(1);
    expect(listed[0]?.localStorage).toEqual({ theme: 'dark' });
    expect(listed[0]?.cookies).toEqual([{ name: 'session', value: 'abc' }]);
  });

  it('rejects an invalid pattern, a duplicate name and malformed values', async () => {
    await saveProfile(e.db, { name: 'admin', pattern: 'http://localhost/*' }, now);
    await expect(
      saveProfile(e.db, { name: 'bad', pattern: 'http://localhost:3000/*' }, now)
    ).rejects.toBeInstanceOf(DevInputError);
    await expect(
      saveProfile(e.db, { name: 'Admin', pattern: 'http://127.0.0.1/*' }, now)
    ).rejects.toBeInstanceOf(DevInputError);
    await expect(
      saveProfile(
        e.db,
        { name: 'bad', pattern: 'http://localhost/*', localStorage: { a: 1 as unknown as string } },
        now
      )
    ).rejects.toBeInstanceOf(DevInputError);
    await expect(
      saveProfile(
        e.db,
        { name: 'bad', pattern: 'http://localhost/*', cookies: [{ name: '', value: 'x' }] },
        now
      )
    ).rejects.toBeInstanceOf(DevInputError);
    expect(await listProfiles(e.db)).toHaveLength(1);
  });

  it('updates by id and delete works', async () => {
    const p = await saveProfile(e.db, { name: 'admin', pattern: 'http://localhost/*' }, now);
    const updated = await saveProfile(
      e.db,
      { id: p.id, name: 'admin', pattern: 'http://127.0.0.1/*' },
      now
    );
    expect(updated.pattern).toBe('http://127.0.0.1/*');
    expect(updated.createdAt).toBe(p.createdAt);
    expect(await deleteProfile(e.db, p.id)).toBe(true);
    expect(await deleteProfile(e.db, p.id)).toBe(false);
  });

  it('updating a row that does not exist throws', async () => {
    await expect(
      saveProfile(e.db, { id: 'nope', name: 'x', pattern: 'http://localhost/*' }, now)
    ).rejects.toBeInstanceOf(DevInputError);
  });
});

describe('the three kinds never collide', () => {
  it('one name may exist as an environment, a preset and a profile', async () => {
    await saveEnvironment(e.db, { label: 'admin', origin: 'http://localhost:1' }, now);
    await savePreset(e.db, { name: 'admin', params: { a: '1' } }, now);
    await saveProfile(e.db, { name: 'admin', pattern: 'http://localhost/*' }, now);
    expect(await listEnvironments(e.db)).toHaveLength(1);
    expect(await listPresets(e.db)).toHaveLength(1);
    expect(await listProfiles(e.db)).toHaveLength(1);
  });
});

// Type-level smoke: the listed rows carry the stored shapes the palette reads.
const _shapes: (env: Environment, preset: QueryPreset, profile: AuthProfile) => void = (
  env,
  preset,
  profile
) => {
  void env.origin;
  void preset.params;
  void profile.pattern;
};
void _shapes;

describe('profile limits and fields', () => {
  const base = { name: 'p', pattern: 'http://localhost/*' };

  it('takes a long token in localStorage, up to 16 KB', async () => {
    await saveProfile(e.db, { ...base, localStorage: { token: 'x'.repeat(16_384) } }, now);
    await expect(
      saveProfile(e.db, { ...base, name: 'q', localStorage: { token: 'x'.repeat(16_385) } }, now)
    ).rejects.toThrow(/16 KB/);
  });

  it('keeps Chrome’s 4 KB limit for a cookie’s name and value, without echoing it', async () => {
    await saveProfile(e.db, { ...base, cookies: [{ name: 's', value: 'x'.repeat(4095) }] }, now);
    const over = saveProfile(
      e.db,
      { ...base, name: 'q', cookies: [{ name: 's', value: 'y'.repeat(4096) }] },
      now
    );
    await expect(over).rejects.toThrow(/4 KB/);
    await expect(over).rejects.not.toThrow(/yyy/);
  });

  it('stores a port and cookie flags, and rejects bad ones', async () => {
    const cookie = { name: 's', value: 'v', sameSite: 'strict' as const, httpOnly: false };
    const p = await saveProfile(e.db, { ...base, port: 3000, cookies: [cookie] }, now);
    expect(p).toMatchObject({ port: 3000, cookies: [cookie] });
    const bad = (extra: object) =>
      saveProfile(e.db, { ...base, name: 'q', ...extra } as never, now);
    for (const port of [0, 65_536, 1.5, '3000'])
      await expect(bad({ port })).rejects.toThrow(/port/i);
    const c = (flags: object) => bad({ cookies: [{ name: 's', value: 'v', ...flags }] });
    await expect(c({ sameSite: 'no_restriction' })).rejects.toThrow(/Secure/);
    await expect(c({ sameSite: 'bogus' })).rejects.toThrow(/SameSite/);
    await expect(c({ path: 'app' })).rejects.toThrow(/path/i);
    await expect(c({ path: '/*/admin' })).rejects.toThrow(/path/i);
    await expect(c({ expiresInDays: -1 })).rejects.toThrow(/expir/i);
    await expect(c({ secure: 'yes' })).rejects.toThrow(/Secure/);
  });

  it('an update keeps a value given as null/absent, and needs one for a new key', async () => {
    const p = await saveProfile(
      e.db,
      { ...base, localStorage: { a: 'A', b: 'B' }, cookies: [{ name: 's', value: 'S' }] },
      now
    );
    const u = await saveProfile(
      e.db,
      {
        ...base,
        id: p.id,
        localStorage: { a: null, c: 'C' },
        cookies: [{ name: 's', secure: true }],
      },
      now
    );
    expect(u.localStorage).toEqual({ a: 'A', c: 'C' });
    expect(u.cookies).toEqual([{ name: 's', value: 'S', secure: true }]);
    await expect(
      saveProfile(e.db, { ...base, id: p.id, localStorage: { zz: null } }, now)
    ).rejects.toThrow(/needs a value/);
    await expect(
      saveProfile(e.db, { ...base, id: p.id, cookies: [{ name: 'new' }] }, now)
    ).rejects.toThrow(/needs a value/);
  });
});

describe('editing a profile without retyping a cookie', () => {
  it('keeps the value and every flag', async () => {
    const env = makeEnv();
    const cookie = {
      name: 'sid',
      value: 'v',
      secure: true,
      httpOnly: false,
      sameSite: 'strict' as const,
      expiresInDays: 7,
      path: '/app',
    };
    const input = { name: 'admin', pattern: 'http://localhost/*' };
    const first = await saveProfile(env.db, { ...input, cookies: [cookie] }, () => 1);
    const next = await saveProfile(
      env.db,
      { ...input, id: first.id, cookies: [{ name: 'sid' }] },
      () => 2
    );
    expect(next.cookies).toEqual([cookie]);
    await env.close();
  });
});
