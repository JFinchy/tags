import { describe, expect, it, vi } from 'vitest';
import { assertReadOnly, GITHUB_API, githubQuery, MAX_WAIT_MS, MIN_WAIT_MS } from './client';
import { buildBatch, VIEWER_QUERY } from './query';

const TOKEN = `github_pat_${'A1b2'.repeat(10)}`;
const NOW = 1_700_000_000_000;

const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });
const run = (fetch: (url: string, init: RequestInit) => Promise<Response>, token = TOKEN) =>
  githubQuery({ fetch, now: () => NOW }, token, VIEWER_QUERY);
const answering = (status: number, body: unknown, headers?: Record<string, string>) =>
  run(async () => reply(status, body, headers));

describe('what is sent', () => {
  it('posts one query to api.github.com with redirects and cookies refused', async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => reply(200, { data: {} }));
    await run(fetch);
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(GITHUB_API);
    expect(new URL(url).origin).toBe('https://api.github.com');
    expect(init).toMatchObject({
      method: 'POST',
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    expect(String(init.body)).not.toContain(TOKEN);
  });

  it('never sends anything but a read', async () => {
    const fetch = vi.fn();
    for (const query of [
      'mutation { addStar(input: {}) { clientMutationId } }',
      'query A { viewer { login } } mutation B { x }',
      'subscription { x }',
      '{ viewer { login } }',
    ]) {
      expect(() => assertReadOnly(query)).toThrow();
      await expect(githubQuery({ fetch, now: () => NOW }, TOKEN, query)).rejects.toThrow();
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps what came from a URL in variables, never in the document', () => {
    const { query, variables } = buildBatch(
      [{ key: 'k', url: 'u', repo: 'mutation/evil', number: 1 }],
      true
    );
    expect(query).not.toContain('evil');
    expect(variables).toMatchObject({ o0: 'mutation', n0: 'evil', i0: 1 });
    expect(() => assertReadOnly(query)).not.toThrow();
  });

  it('sends nothing for a token that is not fine-grained or has stray characters', async () => {
    const fetch = vi.fn();
    for (const bad of [`ghp_${'a'.repeat(36)}`, `${TOKEN}\nx`, `${TOKEN} `, '']) {
      expect(await run(fetch, bad)).toEqual({ ok: false, problem: 'auth' });
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('what comes back', () => {
  it('names the problem and never passes an error message on', async () => {
    const thrown = await run(async () => {
      throw new TypeError(`bad header Bearer ${TOKEN}`);
    });
    expect(thrown).toEqual({ ok: false, problem: 'offline' });
    expect(await answering(401, { message: `Bad credentials ${TOKEN}` })).toEqual({
      ok: false,
      problem: 'auth',
    });
    expect(await answering(502, {})).toMatchObject({ problem: 'server' });
    expect(await answering(200, 'nonsense')).toMatchObject({ problem: 'server' });
  });

  it('treats a redirected answer as a failure', async () => {
    const res = reply(200, { data: {} });
    Object.defineProperty(res, 'redirected', { value: true });
    expect(await run(async () => res)).toMatchObject({ ok: false, problem: 'server' });
    expect(await answering(302, {})).toMatchObject({ ok: false, problem: 'server' });
  });

  it('honours retry-after, the reset time and the server clock', async () => {
    expect(await answering(403, {}, { 'retry-after': '600' })).toEqual({
      ok: false,
      problem: 'rate',
      waitMs: 600_000,
    });
    // The local clock is hours out; the server's `date` decides.
    const headers = {
      'x-ratelimit-remaining': '0',
      'x-ratelimit-reset': '10900',
      date: new Date(10_000_000).toUTCString(),
    };
    expect(await answering(403, {}, headers)).toMatchObject({ problem: 'rate', waitMs: 900_000 });
    expect(await answering(429, {}, { 'retry-after': '1' })).toMatchObject({ waitMs: MIN_WAIT_MS });
    expect(await answering(429, {}, { 'retry-after': '999999' })).toMatchObject({
      waitMs: MAX_WAIT_MS,
    });
    expect(await answering(403, { message: 'secondary rate limit' })).toMatchObject({
      problem: 'rate',
    });
    expect(await answering(403, { message: 'Forbidden' })).toMatchObject({ problem: 'denied' });
    expect(await answering(403, {}, { 'x-github-sso': 'required; url=x' })).toMatchObject({
      problem: 'sso',
    });
    expect(await answering(200, { errors: [{ type: 'RATE_LIMITED' }] })).toMatchObject({
      problem: 'rate',
    });
  });

  it('holds off while the allowance is nearly spent', async () => {
    const low = await answering(
      200,
      { data: {} },
      { 'x-ratelimit-remaining': '40', 'x-ratelimit-reset': String(NOW / 1000 + 300) }
    );
    expect(low).toMatchObject({ ok: true, holdMs: 300_000 });
    expect(await answering(200, { data: {} })).not.toHaveProperty('holdMs');
  });
});
