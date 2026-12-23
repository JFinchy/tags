import { describe, expect, it } from 'vitest';
import type { PageMeta, Tag } from '../db';
import { normalisedKey } from '../url-key';
import {
  ArchiveIndex,
  type OpenTab,
  parse,
  type RankedResult,
  type RankInput,
  rank,
  resolveArchive,
} from './index';

/**
 * The `#dev` membership rule (§3.8 "Saved dev paths — Just tagged pages plus a `#dev` view").
 * A page is in `#dev` when it carries the tag `dev` OR its origin is one of the stored dev
 * environments (`devOrigins`, passed by the caller from IndexedDB v9). No second index: the
 * normal tag machinery still runs, `devOrigins` only widens membership of the one tag.
 */

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

let seq = 0;
const tags = new Map<string, Tag>();
function tag(name: string): Tag {
  let t = tags.get(name);
  if (!t) {
    seq += 1;
    t = { id: `id-${seq}`, name, key: name, color: 'blue', createdAt: 0 };
    tags.set(name, t);
  }
  return t;
}
function page(url: string, tagNames: string[] = []): PageMeta {
  return {
    key: normalisedKey(url),
    url,
    title: url,
    tagIds: tagNames.map((n) => tag(n).id),
    bookmarkId: 'bm',
    createdAt: NOW - 10 * DAY,
    updatedAt: NOW - DAY,
    retrievals: 0,
  };
}
const tabOf = (id: number, url: string): OpenTab => ({
  id,
  windowId: 1,
  index: id,
  url,
  title: url,
});

function run(q: string, o: Partial<RankInput> & { pages?: PageMeta[] } = {}): RankedResult[] {
  const { pages, ...rest } = o;
  return rank({
    query: parse(q),
    openTabs: [],
    mruOrder: [],
    archive: new ArchiveIndex(resolveArchive(pages ?? [], [...tags.values()])),
    now: NOW,
    ...rest,
  });
}
const urls = (r: RankedResult[]) =>
  r.flatMap((x) => (x.kind === 'tab' ? [x.tab.url] : x.kind === 'archive' ? [x.page.url] : []));

describe('#dev membership', () => {
  const DEV = new Set(['http://localhost:3000']);

  it('lists archive pages on a dev-environment origin even without the tag', () => {
    const r = run('#dev', {
      pages: [page('http://localhost:3000/invoices'), page('https://prod.test/x')],
      devOrigins: DEV,
    });
    expect(urls(r)).toEqual(['http://localhost:3000/invoices']);
  });

  it('lists pages tagged `dev` on any origin', () => {
    const r = run('#dev', {
      pages: [page('https://docs.test/setup', ['dev']), page('https://prod.test/x')],
      devOrigins: DEV,
    });
    expect(urls(r)).toEqual(['https://docs.test/setup']);
  });

  it('without devOrigins the tag alone decides (behaviour before M3 is unchanged)', () => {
    const r = run('#dev', {
      pages: [page('http://localhost:3000/invoices'), page('https://docs.test/setup', ['dev'])],
    });
    expect(urls(r)).toEqual(['https://docs.test/setup']);
  });

  it('open tabs on a dev origin are in the view too, and a plain page stays out', () => {
    const r = run('#dev', {
      openTabs: [tabOf(1, 'http://localhost:3000/invoices/482'), tabOf(2, 'https://prod.test/')],
      mruOrder: [2, 1],
      pages: [page('http://localhost:3000/archived'), page('https://prod.test/')],
      devOrigins: DEV,
    });
    expect(urls(r)).toEqual([
      'http://localhost:3000/invoices/482',
      'http://localhost:3000/archived',
    ]);
  });

  it('`-#dev` excludes a dev-origin page: the widened membership applies both ways', () => {
    const r = run('-#dev', {
      pages: [page('http://localhost:3000/invoices'), page('https://prod.test/x')],
      devOrigins: DEV,
    });
    expect(urls(r)).toEqual(['https://prod.test/x']);
  });

  it('other filters still apply: `#dev docs` needs dev membership AND the term', () => {
    const r = run('#dev docs', {
      pages: [
        page('http://localhost:3000/invoices'),
        page('http://localhost:3000/docs'),
        page('https://docs.test/x'),
      ],
      devOrigins: DEV,
    });
    expect(urls(r)).toEqual(['http://localhost:3000/docs']);
  });

  it('a different environment origin does not leak membership', () => {
    const r = run('#dev', {
      pages: [page('http://localhost:4000/invoices'), page('http://localhost:3000/x')],
      devOrigins: DEV,
    });
    expect(urls(r)).toEqual(['http://localhost:3000/x']);
  });

  it('when a `dev` tag exists (knownTags), `#dev` is a complete include and still widened', () => {
    // The production parse passes knownTags: `#dev` then commits as an include, not a prefix.
    const r = rank({
      query: parse('#dev', { knownTags: new Set(['dev']) }),
      openTabs: [],
      mruOrder: [],
      archive: new ArchiveIndex(
        resolveArchive(
          [page('http://localhost:3000/invoices'), page('https://prod.test/x')],
          [...tags.values()]
        )
      ),
      now: NOW,
      devOrigins: DEV,
    });
    expect(urls(r)).toEqual(['http://localhost:3000/invoices']);
  });
});
