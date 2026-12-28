import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Env, makeEnv } from '../../test-support/env';
import { normalisedKey } from '../url-key';
import { buildTrail, type TrailDeps, trailUrl } from './trail';

const A = 'https://a.example/';
const B = 'https://b.example/';
const C = 'https://c.example/';
const D = 'https://d.example/';
let env: Env;
let secret: string[];
let deps: TrailDeps;

beforeEach(() => {
  env = makeEnv();
  secret = [];
  deps = { api: env.api, db: env.db, now: () => 1000, isPrivate: (u) => secret.includes(u) };
});
afterEach(() => env.close());

const wrote = (url: string, ...from: (string | undefined)[]) =>
  env.db.openings.put({
    key: normalisedKey(url),
    url,
    entries: from.map((f, i) => ({
      at: i + 1,
      ...(f ? { openerUrl: f, openerKey: normalisedKey(f) } : {}),
    })),
  });
const tab = (url: string, title: string, more: object = {}) =>
  env.api.fake.addTab({ url, title, active: false, ...more });
const lines = async (url: string, tabId?: number) => {
  const t = await buildTrail(deps, { url, ...(tabId ? { tabId } : {}) });
  return t?.rows.map((r) => `${r.depth} ${r.title} ${r.state}${r.me ? ' me' : ''}`);
};

describe('why a page is open (tags-te99)', () => {
  it('lists what led here and what it led to, also after a restart opened everything again', async () => {
    tab(A, 'A');
    tab(B, 'B');
    tab(C, 'C');
    await wrote(A, undefined);
    await wrote(B, A, undefined);
    await wrote(C, B, undefined);
    expect(await lines(B)).toEqual(['0 A open', '1 B open me', '2 C open']);
    const t = await buildTrail(deps, { url: B });
    expect(t).toMatchObject({ from: { title: 'A' }, start: 'unknown', times: [2, 1] });
  });

  it('takes Chrome’s word for a tab from before Tagged was installed', async () => {
    const a = tab(A, 'A');
    tab(B, 'B', { openerTabId: a.id });
    expect(await lines(B)).toEqual(['0 A open', '1 B open me']);
    expect((await buildTrail(deps, { url: B }))?.times).toEqual([]);
  });

  it('keeps an opener that is closed, and says when nothing is known', async () => {
    tab(B, 'B');
    await wrote(B, A);
    expect(await lines(B)).toEqual(['0 a.example closed', '1 B open me']);
    expect(await buildTrail(deps, { url: C })).toMatchObject({ from: 'unknown', start: 'unknown' });
  });

  it('ends when pages opened each other, or themselves', async () => {
    for (const [u, t] of [
      [A, 'A'],
      [B, 'B'],
      [C, 'C'],
    ] as const)
      tab(u, t);
    await wrote(A, C);
    await wrote(B, A);
    await wrote(C, B);
    expect(await lines(B)).toEqual(['0 C open', '1 A open', '2 B open me']);
    await wrote(D, D);
    expect(await buildTrail(deps, { url: D })).toMatchObject({ from: 'unknown' });
  });

  it('never names a private page, and does not pass through one', async () => {
    const [a, b] = [tab(A, 'A'), tab(B, 'Secret B')];
    tab(C, 'C', { openerTabId: b.id });
    await wrote(B, A);
    await wrote(C, B);
    await wrote(D, C);
    tab(D, 'D');
    secret = [B];
    const t = await buildTrail(deps, { url: C });
    expect(t).toMatchObject({ from: 'hidden', start: 'hidden' });
    expect(JSON.stringify(t)).not.toMatch(/Secret|b\.example/);
    expect(await lines(A, a.id)).toEqual(['0 A open me']);
    expect(await buildTrail(deps, { url: B })).toBeNull();
    expect(await trailUrl(deps, normalisedKey(B))).toBeUndefined();
  });

  it('leaves private windows out', async () => {
    const hidden = tab(A, 'Hidden A');
    env.api.fake.setIncognito(hidden.id, true);
    tab(B, 'B', { openerTabId: hidden.id });
    expect(await buildTrail(deps, { url: A, tabId: hidden.id })).toBeNull();
    expect(JSON.stringify(await buildTrail(deps, { url: B }))).not.toContain('Hidden');
  });

  it('goes through a page that was closed, without listing it', async () => {
    tab(A, 'A');
    tab(C, 'C');
    await wrote(B, A);
    await wrote(C, B);
    expect(await lines(A)).toEqual(['0 A open me', '1 C open']);
  });
});
