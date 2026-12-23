import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeEnv } from '../../test-support/env';
import { PRIVATE_STORES, SOURCE_ALIASES } from './private-stores';
import { purgePrivateState } from './purge';

// Every place Tagged stores something is either purged when a site turns private, or says why not.
const SRC = join(__dirname, '../..');
const ROOTS = [SRC, join(SRC, '../entrypoints')];
const files = ROOTS.flatMap((root) =>
  (readdirSync(root, { recursive: true }) as string[])
    .filter(
      (f) => /\.tsx?$/.test(f) && !/\.test\.|\.contract\.|\.fake\.|test-support|testing/.test(f)
    )
    .map((f) => join(root, f))
);
const sources = files.map((f) => [relative(SRC, f), readFileSync(f, 'utf8')] as const);
const constants = new Map(
  sources.flatMap(([, text]) =>
    [...text.matchAll(/const (\w+(?:_KEY|_PREFIX))\s*=\s*'([^']+)'/g)].map(
      (m) => [m[1] as string, m[2] as string] as const
    )
  )
);

/** The text between a call's parentheses. */
function argumentAt(text: string, open: number): string {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')' && --depth === 0) return text.slice(open + 1, i).trim();
  }
  throw new Error('unbalanced call');
}

/** The computed keys of an object literal itself, not of the values inside it. */
function topKeys(literal: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let previous = '';
  for (let i = 0; i < literal.length; i += 1) {
    const c = literal[i] as string;
    if (depth === 1 && c === '[' && (previous === '{' || previous === ',')) {
      const close = literal.indexOf(']:', i);
      out.push(literal.slice(i + 1, close));
      i = close;
    } else if ('{(['.includes(c)) depth += 1;
    else if ('})]'.includes(c)) depth -= 1;
    if (!/\s/.test(c)) previous = c;
  }
  return out;
}

/** Every write to extension storage or the `meta` table, as `area:token`. */
function writes() {
  const out: Array<{ file: string; area: string; token: string }> = [];
  for (const [file, text] of sources) {
    for (const m of text.matchAll(
      /(?:storage\.(local|session|sync)\.set|\.(meta)\.(?:put|add|bulkPut|bulkAdd))\(/g
    )) {
      const area = (m[1] ?? m[2]) as string;
      const arg = argumentAt(text, m.index + m[0].length - 1);
      const row = /^\{\s*key:\s*([^,}]+?)\s*[,}]/.exec(arg)?.[1];
      const found = area === 'meta' ? (row ? [row] : []) : topKeys(arg);
      const tokens = found.length > 0 ? found : [arg];
      for (const token of tokens) out.push({ file, area, token });
    }
  }
  return out;
}

describe('every store is registered for the private purge', () => {
  it('each database table', () => {
    const env = makeEnv();
    try {
      for (const table of env.db.tables) {
        expect(Object.keys(PRIVATE_STORES)).toContain(`db:${table.name}`);
      }
    } finally {
      env.close();
    }
  });

  it('each storage key and meta row the source writes', () => {
    const all = writes();
    expect(all.length).toBeGreaterThan(40);
    const missing = all.flatMap(({ file, area, token }) => {
      const value = constants.get(token);
      const id = value === undefined ? SOURCE_ALIASES[`${file}#${token}`] : `${area}:${value}`;
      return id !== undefined && id in PRIVATE_STORES ? [] : [`${file}: ${area} ${token}`];
    });
    expect(missing).toEqual([]);
  });

  it('each exemption gives a reason', () => {
    for (const [id, store] of Object.entries(PRIVATE_STORES)) {
      if ('exempt' in store) expect(store.exempt.length, id).toBeGreaterThan(15);
    }
  });
});

describe('a site that turns private leaves the stores it was in', () => {
  let env: ReturnType<typeof makeEnv>;
  afterEach(() => env.close());
  const P = 'https://secret.example/doc';
  const OK = 'https://public.example/a';
  const purge = () =>
    purgePrivateState({
      api: env.api,
      sites: env.sites,
      mru: env.mru,
      db: env.db,
      locks: env.locks,
    });
  const setup = async () => {
    env = makeEnv();
    await env.sites.ready();
  };
  const goPrivate = async () => {
    await env.sites.create({ pattern: 'secret.example', private: true });
    await purge();
  };
  const page = (url: string, note: string) => ({
    key: url,
    url,
    title: `title of ${url}`,
    note,
    tagIds: [`tag-${new URL(url).hostname}`],
    createdAt: 1,
    updatedAt: 1,
    retrievals: 0,
  });
  const meta = async (key: string) => (await env.db.meta.get(key))?.value;

  it('the Tidy Undo record loses its pages, their tags and the groups holding them', async () => {
    await setup();
    const made = (url: string) => ({
      key: url,
      before: page(url, 'before note'),
      after: page(url, 'after note'),
      bookmark: { id: url, title: url, url },
    });
    const group = (id: string, keys: string[]) => ({
      id,
      title: id,
      color: 'blue',
      pageKeys: keys,
      stashedAt: 1,
    });
    const tag = (host: string) => ({ id: `tag-${host}`, name: host, key: host });
    await env.db.meta.put({
      key: 'tagged.tidy.undo',
      value: {
        id: 'u',
        sessionId: 's',
        at: 1,
        pages: [made(P), made(OK)],
        tags: [tag('secret.example'), tag('public.example')],
        groups: [group('Mixed secrets', [P, OK]), group('Fine', [OK])],
      },
    });
    await goPrivate();
    const left = JSON.stringify(await meta('tagged.tidy.undo'));
    expect(left).not.toContain('secret');
    expect(left).toContain('public.example');
    expect(left).toContain('Fine');
    await env.sites.create({ pattern: 'public.example', private: true });
    await purge();
    expect(await meta('tagged.tidy.undo')).toBeUndefined();
  });

  const entry = (id: string, url: string, extra = {}) => ({
    id,
    sessionId: 's',
    url,
    title: `title ${url}`,
    bookmarkId: id,
    windowId: 1,
    index: 0,
    shelvedAt: 1,
    ...extra,
  });
  const shelved = (id: string, urls: string[]) => ({
    id,
    title: `group ${id}`,
    color: 'blue' as const,
    pageKeys: urls,
    stashedAt: 1,
    shelf: {
      sessionId: 's',
      windowId: 1,
      folderId: 'f',
      tabs: urls.map((url, i) => ({
        url,
        title: `title ${url}`,
        index: i,
        bookmarkId: `${id}${i}`,
      })),
    },
  });

  it('the Shelf Undo list and a shelved group lose its tabs; saved pages and groups stay', async () => {
    await setup();
    await env.db.shelfLog.bulkPut([
      entry('one', P),
      entry('two', OK),
      entry('g', P, { groupStashId: 'mixed', tabCount: 2, title: 'group mixed' }),
      entry('h', P, { groupStashId: 'all', tabCount: 1, title: 'group all' }),
    ]);
    await env.db.stashedGroups.bulkPut([shelved('mixed', [P, OK]), shelved('all', [P])]);
    await goPrivate();
    const log = await env.db.shelfLog.toArray();
    expect(log.map((l) => l.id).sort()).toEqual(['g', 'two']);
    expect(JSON.stringify(log)).not.toContain('secret');
    expect(log.find((l) => l.id === 'g')).toMatchObject({ url: OK, tabCount: 1 });
    const mixed = await env.db.stashedGroups.get('mixed');
    expect(mixed?.shelf?.tabs.map((t) => t.url)).toEqual([OK]);
    // What the person saved is not an Undo record: it is hidden while private, not deleted.
    expect(mixed?.pageKeys).toEqual([P, OK]);
    const all = await env.db.stashedGroups.get('all');
    expect(all?.shelf).toBeUndefined();
    expect(all?.pageKeys).toEqual([P]);
  });

  it('finished snoozes lose its pages; a snooze still to wake keeps them', async () => {
    await setup();
    const snooze = (id: string, status: 'sleeping' | 'woken' | 'cancelled', urls: string[]) => ({
      id,
      status,
      wakeAt: 1,
      createdAt: 1,
      sessionId: 's',
      items: urls.map((url, i) => ({ url, title: url, pinned: false, index: i })),
    });
    await env.db.snoozes.bulkPut([
      snooze('due', 'sleeping', [P]),
      snooze('done', 'woken', [P, OK]),
      snooze('off', 'cancelled', [P]),
    ]);
    await goPrivate();
    expect((await env.db.snoozes.get('due'))?.items).toHaveLength(1);
    expect((await env.db.snoozes.get('done'))?.items.map((i) => i.url)).toEqual([OK]);
    expect(await env.db.snoozes.get('off')).toBeUndefined();
  });

  it('recent retrievals, failed indexing, link holds and saved text', async () => {
    await setup();
    await env.db.pages.put(page(P, 'n'));
    await env.db.excerpts.put({ key: P, text: 'x', capturedAt: 1 });
    await env.db.summaries.put({ key: P, text: 'x', hash: 'h', createdAt: 1 });
    await env.db.meta.put({
      key: 'retrievals.weekly',
      value: { v: 1, weeks: { '2026-12-21': 2 }, recent: { [P]: 1, [OK]: 2 } },
    });
    await env.db.meta.put({
      key: 'tagged.meaning.failed',
      value: { [P]: { hash: 'h', attempts: 1 }, [OK]: { hash: 'h', attempts: 1 } },
    });
    await env.api.storage.session.set({
      'tagged.linkHosts': { 'secret.example': 9, 'public.example': 9 },
    });
    await goPrivate();
    expect(await meta('retrievals.weekly')).toEqual({
      v: 1,
      weeks: { '2026-12-21': 2 },
      recent: { [OK]: 2 },
    });
    expect(Object.keys((await meta('tagged.meaning.failed')) as object)).not.toContain(P);
    expect(await env.db.excerpts.count()).toBe(0);
    expect(await env.db.summaries.count()).toBe(0);
    expect(await env.api.storage.session.get('tagged.linkHosts')).toEqual({
      'tagged.linkHosts': { 'public.example': 9 },
    });
  });

  it('the closed duplicate, pending opens and preset memory', async () => {
    await setup();
    await env.api.storage.session.set({
      'tagged.dup.closed': { id: '1', url: P, title: 'secret title' },
      'tagged.dup.opening': { [P]: { count: 1, expiresAt: 9 }, [OK]: { count: 1, expiresAt: 9 } },
      'devPreset:a': [
        { at: P, before: 'q=secret' },
        { at: OK, before: 'q=1' },
      ],
      'devPreset:b': [{ at: P, before: 'q=secret' }],
    });
    await goPrivate();
    const left = await env.api.storage.session.get();
    expect(JSON.stringify(left)).not.toContain('secret');
    expect(left['tagged.dup.opening']).toEqual({ [OK]: { count: 1, expiresAt: 9 } });
    expect(left['devPreset:a']).toEqual([{ at: OK, before: 'q=1' }]);
    expect(left).not.toHaveProperty('devPreset:b');
    expect(left).not.toHaveProperty('tagged.dup.closed');
  });

  it('one store that fails does not stop the others', async () => {
    await setup();
    await env.api.storage.session.set({ 'tagged.dup.closed': { url: P } });
    env.db.snapshots.orderBy = () => {
      throw new Error('broken');
    };
    await goPrivate();
    expect(await env.api.storage.session.get('tagged.dup.closed')).toEqual({});
  });
});
