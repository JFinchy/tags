import { afterEach, describe, expect, it } from 'vitest';
import { makeEnv } from '../../test-support/env';
import { suggestTagsForUrl, tagPage } from './index';
import { applyChange } from './subtree';

let env: ReturnType<typeof makeEnv>;
afterEach(() => env?.close());

let clock = 1_000;
const tag = (url: string, names: string[], at = ++clock) =>
  tagPage(env.db, { url, title: url }, names, { now: () => at });
const names = async (url: string, existing: string[] = [], limit?: number) => {
  const ids = (await env.db.tags.toArray())
    .filter((t) => existing.includes(t.name))
    .map((t) => t.id);
  return (await suggestTagsForUrl(env.db, url, ids, limit)).map(
    (s) => `${s.tag.name}:${s.scope}:${s.count}`
  );
};

describe('suggestTagsForUrl', () => {
  it('ranks the exact host first, then the same registrable domain', async () => {
    env = makeEnv();
    await tag('https://docs.example.com/a', ['docs']);
    await tag('https://docs.example.com/b', ['docs']);
    await tag('https://blog.example.com/x', ['blog', 'writing']);
    await tag('https://blog.example.com/y', ['blog']);
    await tag('https://other.test/z', ['elsewhere']);
    // For a new docs page: host tag `docs` (2 pages) first, then the domain's tags by frequency.
    expect(await names('https://docs.example.com/new')).toEqual([
      'docs:host:2',
      'blog:domain:2',
      'writing:domain:1',
    ]);
  });

  it('a tag on both tiers ranks in the first, once', async () => {
    env = makeEnv();
    await tag('https://docs.example.com/a', ['shared']);
    await tag('https://blog.example.com/a', ['shared', 'shared2']);
    await tag('https://blog.example.com/b', ['shared2']);
    expect(await names('https://docs.example.com/new')).toEqual([
      'shared:host:1',
      'shared2:domain:2',
    ]);
  });

  it('frequency decides, and recency breaks the tie', async () => {
    env = makeEnv();
    await tag('https://example.com/1', ['old'], 100);
    await tag('https://example.com/2', ['new'], 200);
    await tag('https://example.com/3', ['popular'], 50);
    await tag('https://example.com/4', ['popular'], 60);
    expect(await names('https://example.com/x')).toEqual([
      'popular:host:2',
      'new:host:1',
      'old:host:1',
    ]);
  });

  it('does not merge different sites on a shared-hosting suffix or a multi-part TLD', async () => {
    env = makeEnv();
    await tag('https://foo.github.io/a', ['foo-site']);
    await tag('https://bar.github.io/a', ['bar-site']);
    await tag('https://a.co.uk/x', ['a-uk']);
    await tag('https://b.co.uk/x', ['b-uk']);
    await tag('https://www.foo.github.io/m', ['foo-www']);
    expect(await names('https://foo.github.io/new')).toEqual([
      'foo-site:host:1',
      'foo-www:domain:1',
    ]);
    expect(await names('https://bar.github.io/new')).toEqual(['bar-site:host:1']);
    expect(await names('https://a.co.uk/new')).toEqual(['a-uk:host:1']);
    expect(await names('https://shop.b.co.uk/new')).toEqual(['b-uk:domain:1']);
  });

  it('IPs, localhost and single-label hosts match their exact host only', async () => {
    env = makeEnv();
    await tag('http://127.0.0.1:3000/a', ['local']);
    await tag('http://127.0.0.2/a', ['other-ip']);
    await tag('http://localhost:3000/a', ['dev']);
    await tag('http://localhost:4000/b', ['dev2']);
    await tag('http://intranet/a', ['wiki']);
    await tag('http://intranet2/a', ['wiki2']);
    expect(await names('http://127.0.0.1:9/new')).toEqual(['local:host:1']);
    expect(await names('http://localhost/new')).toEqual(['dev2:host:1', 'dev:host:1']); // ports are ignored; the newer page first
    expect(await names('http://intranet/new')).toEqual(['wiki:host:1']);
  });

  it('never suggests a tag back from the page’s own record, even when the caller’s tag list is stale', async () => {
    env = makeEnv();
    await tag('https://example.com/self', ['only-on-self']);
    await tag('https://example.com/other', ['sibling']);
    // The caller passes no existing ids (the editor has not loaded them yet).
    expect(await names('https://example.com/self')).toEqual(['sibling:host:1']);
  });

  it('excludes the page’s own tags, deleted tags, and the page itself', async () => {
    env = makeEnv();
    await tag('https://example.com/a', ['mine', 'keep', 'gone']);
    await tag('https://example.com/b', ['gone']);
    await applyChange(env.db, { op: 'delete', name: 'gone', scope: 'only' }, 1);
    await tag('https://example.com/self', ['mine', 'only-on-self']);
    // `mine` is already on the page; `gone` was deleted; `only-on-self` is on the page's own record.
    expect(await names('https://example.com/self', ['mine', 'only-on-self'])).toEqual([
      'keep:host:1',
    ]);
  });

  it('a tag id with no tag row (deleted elsewhere) is skipped, not crashed on', async () => {
    env = makeEnv();
    await tag('https://example.com/a', ['real']);
    await env.db.pages.put({
      key: 'https://example.com/ghost',
      url: 'https://example.com/ghost',
      title: 'g',
      tagIds: ['no-such-tag'],
      createdAt: 1,
      updatedAt: 9_999,
      retrievals: 0,
    });
    expect(await names('https://example.com/new')).toEqual(['real:host:1']);
  });

  it('ignores non-http(s) URLs, unparseable URLs, and limits', async () => {
    env = makeEnv();
    for (let i = 0; i < 8; i += 1) await tag(`https://example.com/${i}`, [`t${i}`]);
    for (const bad of ['chrome://newtab/', 'file:///x', 'about:blank', 'not a url', '']) {
      expect(await names(bad), bad).toEqual([]);
    }
    expect(await names('https://example.com/new')).toHaveLength(5);
    expect(await names('https://example.com/new', [], 2)).toHaveLength(2);
    expect(await names('https://example.com/new', [], 0)).toEqual([]);
  });

  it('does not merge a lookalike host that merely ends with the domain', async () => {
    env = makeEnv();
    await tag('https://notexample.com/a', ['lookalike']);
    await tag('https://example.com.evil.test/a', ['evil']);
    await tag('https://sub.example.com/a', ['real']);
    expect(await names('https://example.com/new')).toEqual(['real:domain:1']);
  });
});
