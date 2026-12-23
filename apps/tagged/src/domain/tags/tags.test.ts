import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Env, makeEnv } from '../../test-support/env';
import { TAG_COLORS } from '../db';
import { normalisedKey } from '../url-key';
import {
  colorForName,
  deleteTag,
  getTag,
  InvalidTagNameError,
  listTags,
  normaliseTagName,
  pagesForTags,
  renameTag,
  setColor,
  suggestTags,
  tagKey,
  tagPage,
  untagPage,
} from './index';

let env: Env;
beforeEach(() => {
  env = makeEnv();
});
afterEach(() => env.close());

const clock = () => ({ now: env.now });
const A = 'https://example.com/a';
const B = 'https://example.com/b';
const C = 'https://example.com/c';

describe('normaliseTagName', () => {
  it.each([
    ['auth', 'auth'],
    ['  auth  ', 'auth'],
    ['#auth', 'auth'],
    ['##auth', 'auth'],
    ['# auth', 'auth'],
    ['my tag', 'my-tag'],
    ['my   \t tag', 'my-tag'],
    ['a:b', 'a:b'],
    ['日本語', '日本語'],
    ['🔥 hot', '🔥-hot'],
    ['#', ''],
    ['\u200b', ''],
    ['\u200b\u200d\ufeff', ''],
    ['au\u200bth', 'auth'],
    ['a\u0000b\u0007', 'ab'],
    ['a\u200f b', 'a-b'],
    ['   ', ''],
    ['', ''],
  ])('%j becomes %j', (raw, expected) => {
    expect(normaliseTagName(raw)).toBe(expected);
  });

  it('composes unicode to NFC, so the same word typed two ways is one tag', () => {
    expect(normaliseTagName('café')).toBe('café');
    expect(tagKey('Café')).toBe(tagKey('CAFÉ'));
  });
});

describe('colorForName', () => {
  it('is deterministic, case-insensitive, and always one of the nine Chrome colours', () => {
    expect(colorForName('auth')).toBe(colorForName('auth'));
    expect(colorForName('Auth')).toBe(colorForName('auth'));
    for (const n of ['a', 'b', '🔥', '日本語', 'x:y'])
      expect(TAG_COLORS).toContain(colorForName(n));
  });

  it('pins a few values so a change to the hash (and so every device colour) is noticed', () => {
    expect(['auth', 'bug', 'react', 'docs', 'ops'].map(colorForName)).toMatchInlineSnapshot(`
      [
        "grey",
        "blue",
        "cyan",
        "purple",
        "blue",
      ]
    `);
  });

  it('spreads across all nine colours', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 300; i += 1) seen.add(colorForName(`tag-${i}`));
    expect(seen.size).toBe(9);
  });
});

describe('tagPage', () => {
  it('creates the page and its tags, with hash colours', async () => {
    const page = await tagPage(env.db, { url: A, title: 'A page' }, ['Auth', '#bug'], clock());
    expect(page.key).toBe(normalisedKey(A));
    expect(page.tagIds).toHaveLength(2);
    const tags = await listTags(env.db);
    expect(tags.map((t) => t.name)).toEqual(['Auth', 'bug']);
    expect(tags[0]?.color).toBe(colorForName('auth'));
  });

  it('is idempotent and keeps the page record, bookmark id and retrievals', async () => {
    await tagPage(env.db, { url: A, title: 'A', bookmarkId: '42' }, ['x'], clock());
    await env.db.pages.update(normalisedKey(A), { retrievals: 3, note: 'n' });
    const again = await tagPage(env.db, { url: A }, ['x', 'y'], clock());
    expect(again.tagIds).toHaveLength(2);
    expect(again).toMatchObject({ bookmarkId: '42', retrievals: 3, note: 'n', title: 'A' });
  });

  it('rejects an empty name and writes nothing', async () => {
    await expect(tagPage(env.db, { url: A }, ['ok', '#'], clock())).rejects.toBeInstanceOf(
      InvalidTagNameError
    );
    expect(await env.db.tags.count()).toBe(0);
    expect(await env.db.pages.count()).toBe(0);
  });

  it('treats "Auth" and "auth" as one tag and keeps the first spelling', async () => {
    await tagPage(env.db, { url: A }, ['Auth'], clock());
    await tagPage(env.db, { url: B }, ['auth'], clock());
    expect(await env.db.tags.count()).toBe(1);
    expect((await listTags(env.db))[0]?.name).toBe('Auth');
    expect(await pagesForTags(env.db, ['AUTH'])).toHaveLength(2);
  });

  it('handles unicode and emoji names', async () => {
    await tagPage(env.db, { url: A }, ['日本語', '🔥 hot', 'a:b'], clock());
    expect((await pagesForTags(env.db, ['日本語', '🔥-hot', 'A:B'])).map((p) => p.url)).toEqual([
      A,
    ]);
  });

  it('http and https of the same page are two keys: documented, not merged', async () => {
    await tagPage(env.db, { url: 'http://example.com/p' }, ['x'], clock());
    await tagPage(env.db, { url: 'https://example.com/p' }, ['y'], clock());
    expect(await env.db.pages.count()).toBe(2);
    expect((await pagesForTags(env.db, ['x']))[0]?.url).toBe('http://example.com/p');
  });

  it('two URLs that normalise alike share one record', async () => {
    await tagPage(env.db, { url: 'https://Example.com/a' }, ['x'], clock());
    await tagPage(env.db, { url: 'https://example.com/a' }, ['y'], clock());
    expect(await env.db.pages.count()).toBe(1);
  });
});

describe('tag name limits and invisible characters', () => {
  it('rejects a zero-width-only name and a name over 200 characters in the domain', async () => {
    await expect(tagPage(env.db, { url: A }, ['\u200b'], clock())).rejects.toBeInstanceOf(
      InvalidTagNameError
    );
    await expect(tagPage(env.db, { url: A }, ['x'.repeat(201)], clock())).rejects.toBeInstanceOf(
      InvalidTagNameError
    );
    await expect(renameTag(env.db, 'x', 'y'.repeat(201), clock())).rejects.toBeInstanceOf(
      InvalidTagNameError
    );
    await tagPage(env.db, { url: A }, ['x'.repeat(200)], clock());
    expect(await env.db.tags.count()).toBe(1);
  });

  it('a name with a hidden character is the same tag as the plain name', async () => {
    await tagPage(env.db, { url: A }, ['auth'], clock());
    await tagPage(env.db, { url: B }, ['au\u200bth'], clock());
    expect(await env.db.tags.count()).toBe(1);
  });
});

describe('credentials in URLs', () => {
  it('are not stored in the url, title fallback or key', async () => {
    const page = await tagPage(
      env.db,
      { url: 'https://user:secret@example.com/p?q=1' },
      ['x'],
      clock()
    );
    expect(page.url).toBe('https://example.com/p?q=1');
    expect(page.title).toBe('https://example.com/p?q=1');
    expect(JSON.stringify(await env.db.pages.toArray())).not.toContain('secret');
    expect(JSON.stringify(await env.db.pages.toArray())).not.toContain('user');
  });
});

describe('re-tagging a page', () => {
  it('updates the title when given one, keeps it when not, preserves createdAt, bumps updatedAt', async () => {
    const first = await tagPage(env.db, { url: A, title: 'Old title' }, ['x'], clock());
    const renamed = await tagPage(env.db, { url: A, title: 'New title' }, ['y'], clock());
    expect(renamed.title).toBe('New title');
    expect(renamed.createdAt).toBe(first.createdAt);
    expect(renamed.updatedAt).toBeGreaterThan(first.updatedAt);
    const untitled = await tagPage(env.db, { url: A }, ['z'], clock());
    expect(untitled.title).toBe('New title');
    expect(untitled.createdAt).toBe(first.createdAt);
    expect((await env.db.pages.get(first.key))?.title).toBe('New title');
  });

  it('records the bookmark id on a later tag and keeps an earlier one when none is given', async () => {
    await tagPage(env.db, { url: A }, ['x'], clock());
    expect((await tagPage(env.db, { url: A, bookmarkId: '7' }, ['x'], clock())).bookmarkId).toBe(
      '7'
    );
    expect((await tagPage(env.db, { url: A }, ['x'], clock())).bookmarkId).toBe('7');
  });
});

describe('untagPage', () => {
  it('removes the tag from the page only, keeping the tag and the page', async () => {
    await tagPage(env.db, { url: A }, ['x', 'y'], clock());
    const before = await env.db.pages.get(normalisedKey(A));
    expect(await untagPage(env.db, A, 'X', clock())).toBe(true);
    const after = await env.db.pages.get(normalisedKey(A));
    expect(after?.updatedAt).toBeGreaterThan(before?.updatedAt ?? 0);
    expect(after?.createdAt).toBe(before?.createdAt);
    expect(await untagPage(env.db, A, 'x', clock())).toBe(false);
    expect(await untagPage(env.db, 'https://nope.example/', 'x', clock())).toBe(false);
    expect(await pagesForTags(env.db, ['x'])).toHaveLength(0);
    expect(await pagesForTags(env.db, ['y'])).toHaveLength(1);
    expect(await getTag(env.db, 'x')).toBeDefined();
  });
});

describe('renameTag', () => {
  it('renames in place; pages follow because they hold the id', async () => {
    await tagPage(env.db, { url: A }, ['old'], clock());
    const before = await getTag(env.db, 'old');
    const r = await renameTag(env.db, 'old', 'New Name', clock());
    expect(r.status).toBe('renamed');
    const after = await getTag(env.db, 'new-name');
    expect(after).toMatchObject({ id: before?.id, name: 'New-Name', color: before?.color });
    expect(await getTag(env.db, 'old')).toBeUndefined();
    expect(await pagesForTags(env.db, ['new-name'])).toHaveLength(1);
  });

  it('allows a case-only rename of the same tag', async () => {
    await tagPage(env.db, { url: A }, ['auth'], clock());
    const r = await renameTag(env.db, 'auth', 'Auth', clock());
    expect(r.status).toBe('renamed');
    expect((await listTags(env.db)).map((t) => t.name)).toEqual(['Auth']);
  });

  it('merges into an existing tag, moving pages and deduping tagIds', async () => {
    await tagPage(env.db, { url: A }, ['api', 'rest'], clock()); // has both
    await tagPage(env.db, { url: B }, ['api'], clock());
    await tagPage(env.db, { url: C }, ['rest'], clock());
    const target = await getTag(env.db, 'rest');
    const r = await renameTag(env.db, 'api', 'REST', clock());
    expect(r).toMatchObject({ status: 'merged', pagesChanged: 2 });
    if (r.status !== 'merged') throw new Error('expected a merge');
    expect(r.tag).toEqual(target);
    expect(r.tag.name).toBe('rest');
    expect(await getTag(env.db, 'api')).toBeUndefined();
    expect((await getTag(env.db, 'rest'))?.id).toBe(target?.id);
    const pageA = await env.db.pages.get(normalisedKey(A));
    expect(pageA?.tagIds).toEqual([target?.id]);
    expect(await pagesForTags(env.db, ['rest'])).toHaveLength(3);
    expect(await env.db.tags.count()).toBe(1);
  });

  it('reports a missing source and rejects an invalid new name', async () => {
    expect((await renameTag(env.db, 'nope', 'x', clock())).status).toBe('missing');
    await tagPage(env.db, { url: A }, ['x'], clock());
    await expect(renameTag(env.db, 'x', '#', clock())).rejects.toBeInstanceOf(InvalidTagNameError);
  });
});

describe('deleteTag', () => {
  it('removes the tag from pages that reference it, leaving the pages', async () => {
    await tagPage(env.db, { url: A }, ['gone', 'stay'], clock());
    await tagPage(env.db, { url: B }, ['gone'], clock());
    expect(await deleteTag(env.db, 'GONE', clock())).toBe(2);
    expect(await getTag(env.db, 'gone')).toBeUndefined();
    const pageB = await env.db.pages.get(normalisedKey(B));
    expect(pageB).toBeDefined();
    expect(pageB?.tagIds).toEqual([]);
    const stay = await getTag(env.db, 'stay');
    expect((await env.db.pages.get(normalisedKey(A)))?.tagIds).toEqual([stay?.id]);
    expect(await deleteTag(env.db, 'gone', clock())).toBe(-1);
  });

  it('a name can be reused after deletion and starts clean', async () => {
    await tagPage(env.db, { url: A }, ['t'], clock());
    await deleteTag(env.db, 't', clock());
    await tagPage(env.db, { url: B }, ['t'], clock());
    expect((await pagesForTags(env.db, ['t'])).map((p) => p.url)).toEqual([B]);
  });
});

describe('setColor', () => {
  it('sets one of the nine colours, rejects others, reports a missing tag', async () => {
    await tagPage(env.db, { url: A }, ['x'], clock());
    expect(await setColor(env.db, 'X', 'pink')).toBe(true);
    expect((await getTag(env.db, 'x'))?.color).toBe('pink');
    await expect(setColor(env.db, 'x', 'magenta' as never)).rejects.toThrow(/colour/);
    expect(await setColor(env.db, 'missing', 'red')).toBe(false);
  });
});

describe('pagesForTags', () => {
  beforeEach(async () => {
    await tagPage(env.db, { url: A }, ['react', 'old'], clock());
    await tagPage(env.db, { url: B }, ['react', 'new'], clock());
    await tagPage(env.db, { url: C }, ['vue'], clock());
  });

  it('requires every include tag', async () => {
    expect((await pagesForTags(env.db, ['react', 'new'])).map((p) => p.url)).toEqual([B]);
  });

  it('exclude removes pages', async () => {
    expect((await pagesForTags(env.db, ['react'], ['old'])).map((p) => p.url)).toEqual([B]);
  });

  it('exclude wins when a tag is in both lists', async () => {
    expect(await pagesForTags(env.db, ['react'], ['React'])).toEqual([]);
    expect(await pagesForTags(env.db, ['react', 'old'], ['old'])).toEqual([]);
  });

  it('exclude-only returns everything else', async () => {
    expect((await pagesForTags(env.db, [], ['react'])).map((p) => p.url)).toEqual([C]);
  });

  it('an unknown include matches nothing; an unknown exclude excludes nothing', async () => {
    expect(await pagesForTags(env.db, ['nope'])).toEqual([]);
    expect(await pagesForTags(env.db, ['react', 'nope'])).toEqual([]);
    expect(await pagesForTags(env.db, ['vue'], ['nope'])).toHaveLength(1);
  });

  it('no filters returns all pages, newest update first', async () => {
    expect((await pagesForTags(env.db, [])).map((p) => p.url)).toEqual([C, B, A]);
  });
});

describe('suggestTags', () => {
  it('matches a case-insensitive prefix, ignores a leading #, ranks by use then name', async () => {
    await tagPage(env.db, { url: A }, ['auth', 'api'], clock());
    await tagPage(env.db, { url: B }, ['api', 'Archive'], clock());
    await tagPage(env.db, { url: C }, ['bug'], clock());
    expect((await suggestTags(env.db, 'a')).map((s) => s.tag.name)).toEqual([
      'api',
      'Archive',
      'auth',
    ]);
    expect((await suggestTags(env.db, '#AU')).map((s) => s.tag.name)).toEqual(['auth']);
    expect((await suggestTags(env.db, 'a', 2)).map((s) => s.count)).toEqual([2, 1]);
    expect((await suggestTags(env.db, '')).length).toBe(4);
    expect(await suggestTags(env.db, 'zzz')).toEqual([]);
  });

  it('ranks by use before name', async () => {
    // Use beats name: 'zeta' (3 pages) comes before 'alpha' (1).
    for (const u of [A, B, C]) await tagPage(env.db, { url: u }, ['zeta'], clock());
    await tagPage(env.db, { url: A }, ['alpha'], clock());
    const byUse = (await suggestTags(env.db, '')).map((s) => s.tag.name);
    expect(byUse.indexOf('zeta')).toBeLessThan(byUse.indexOf('alpha'));
    expect(byUse[0]).toBe('zeta');
  });

  it('does not treat regex characters or colons specially', async () => {
    await tagPage(env.db, { url: A }, ['a:b', 'a.c'], clock());
    expect((await suggestTags(env.db, 'a:')).map((s) => s.tag.name)).toEqual(['a:b']);
    expect((await suggestTags(env.db, 'a.')).map((s) => s.tag.name)).toEqual(['a.c']);
  });
});

describe('scale', () => {
  // The 50 ms budget is for the algorithm, not a loaded CI runner; retain a 3x margin like rank.test.ts.
  const BUDGET_MS = 50;
  const CI_MARGIN = 3;

  it(`pagesForTags over 10k pages stays under ${BUDGET_MS * CI_MARGIN} ms (catches an O(n^2))`, async () => {
    const tags = await Promise.all(
      ['t0', 't1', 't2', 't3'].map(async (n) => {
        await tagPage(env.db, { url: `https://seed.example/${n}` }, [n], clock());
        return getTag(env.db, n);
      })
    );
    const ids = tags.map((t) => t?.id ?? '');
    const rows = Array.from({ length: 10_000 }, (_, i) => ({
      key: `https://p.example/${i}`,
      url: `https://p.example/${i}`,
      title: `Page ${i}`,
      tagIds: [ids[i % 4] as string, ...(i % 3 === 0 ? [ids[(i + 1) % 4] as string] : [])],
      createdAt: i,
      updatedAt: i,
      retrievals: 0,
    }));
    await env.db.pages.bulkPut(rows);
    // Warm the connection and the index, then measure the best of a few runs.
    await pagesForTags(env.db, ['t0']);
    let best = Number.POSITIVE_INFINITY;
    let count = 0;
    for (let i = 0; i < 3; i += 1) {
      const t0 = performance.now();
      count = (await pagesForTags(env.db, ['t0', 't1'], ['t3'])).length;
      best = Math.min(best, performance.now() - t0);
    }
    expect(count).toBeGreaterThan(0);
    expect(best).toBeLessThan(BUDGET_MS * CI_MARGIN);
  });
});

it('suggestTags leads with the exact tag, inside the limit', async () => {
  const env = makeEnv();
  try {
    for (const n of [1, 2]) {
      await tagPage(env.db, { url: `https://a.example/${n}`, title: 't' }, ['api-gateway'], {
        now: env.now,
      });
    }
    await tagPage(env.db, { url: 'https://a.example/3', title: 't' }, ['api'], { now: env.now });
    expect((await suggestTags(env.db, 'api', 1)).map((s) => s.tag.name)).toEqual(['api']);
  } finally {
    env.close();
  }
});
