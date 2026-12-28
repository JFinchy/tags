import { describe, expect, it } from 'vitest';
import { linksIn } from '../github/query';
import type { WorkspacePage } from '../workspaces/pages';
import { projectTags } from '../workspaces/project-tags';
import type { Workspace } from '../workspaces/types';
import { tagForName } from './keep';
import { byKind, kindOf } from './kinds';
import { relatedTo } from './related';

const page = (url: string, title = 'x') => ({ url, title });

describe('what kind of page it is', () => {
  it.each([
    ['https://github.com/acme/app/pull/482/files', 'Fix login', 'Pull requests'],
    ['https://gitlab.com/a/b/-/merge_requests/7', 'x', 'Pull requests'],
    ['https://github.com/acme/app/issues/471', 'x', 'Issues and tickets'],
    ['https://linear.app/acme/issue/ENG-1', 'x', 'Issues and tickets'],
    ['https://acme.atlassian.net/browse/ENG-1', 'x', 'Issues and tickets'],
    ['https://acme.atlassian.net/wiki/spaces/A', 'x', 'Pages'],
    ['https://github.com/acme/app/blob/main/docs/adr/0014.md', 'x', 'Decisions'],
    ['https://www.figma.com/file/1', 'x', 'Design'],
    ['http://localhost:3000/', 'x', 'Sites and dashboards'],
    ['https://pr-482.staging.example.com/', 'x', 'Sites and dashboards'],
    ['https://app.example.com/', 'x', 'Sites and dashboards'],
    // Only a word of its own counts.
    ['https://example.com/quadrant', 'The magic quadrant', 'Pages'],
    ['https://notfigma.example.com/', 'x', 'Pages'],
  ])('%s', (url, title, kind) => {
    expect(kindOf({ url, title })).toBe(kind);
  });

  it('puts a page that fits two kinds in one place, the first', () => {
    const both = page('https://github.com/acme/app/pull/9', 'Decision 14: sessions');
    expect(byKind([both])).toEqual([['Pull requests', [both]]]);
  });

  it('keeps all of 200 pages, in their order', () => {
    const all = Array.from({ length: 200 }, (_, i) =>
      page(i % 2 ? `https://a.example/${i}` : `https://github.com/a/b/pull/${i}`)
    );
    const [pulls, pages] = byKind(all);
    expect(pulls?.[1]).toEqual(all.filter((_, i) => i % 2 === 0));
    expect(pages?.[1]).toEqual(all.filter((_, i) => i % 2 === 1));
  });
});

describe('what a description links to', () => {
  const open = () => false;
  it('finds addresses and numbers, and which it closes', () => {
    const { links, closes } = linksIn(
      'Fixes #471. See [ADR 14](https://github.com/a/b/blob/main/adr/14.md), other/repo#3 and https://x.example/d.',
      'a/b',
      open
    );
    expect(links).toEqual([
      'https://github.com/a/b/issues/471',
      'https://github.com/a/b/blob/main/adr/14.md',
      'https://github.com/other/repo/issues/3',
      'https://x.example/d',
    ]);
    expect(closes).toEqual(['https://github.com/a/b/issues/471']);
  });

  it('leaves out templates, pictures, sign-ins, private sites and colors', () => {
    const body = [
      '<!-- Fixes #1 https://template.example/ -->',
      '![shot](https://shots.example/1.png)',
      'https://github.com/user-attachments/assets/1',
      'https://me:secret@x.example/',
      'https://bank.example/1',
      'http://plain.example/',
      'color #123abc',
    ].join('\n');
    expect(linksIn(body, 'a/b', (u) => u.includes('bank')).links).toEqual([]);
  });

  it('stops at 20', () => {
    const body = Array.from({ length: 50 }, (_, i) => `#${i + 1}`).join(' ');
    expect(linksIn(body, 'a/b', open).links).toHaveLength(20);
  });
});

describe('what goes with a page', () => {
  const saved = (url: string, title: string, ...tagNames: string[]): WorkspacePage => ({
    key: url,
    url,
    title,
    tagNames,
    updatedAt: 1,
  });
  const about = (me: WorkspacePage, ...others: WorkspacePage[]) =>
    relatedTo({ page: me, pages: [me, ...others], work: {}, isPrivate: (u) => u.includes('bank') });

  it('says why, and ticks only a shared tag', () => {
    const me = saved('https://a.example/redirects', 'Login redirects', 'auth');
    const found = about(
      me,
      saved('https://b.example/1', 'Redirects explained'),
      saved('https://c.example/1', 'Nothing alike', 'auth'),
      saved('https://a.example/other', 'The same website only')
    );
    expect(found.map((f) => [f.title, f.why, f.sure])).toEqual([
      ['Nothing alike', 'Also tagged #auth', true],
      ['Redirects explained', 'Similar title', false],
    ]);
  });

  it('finds pages with the same number, not a longer one with it inside', () => {
    const found = about(
      saved('https://a.example/orders/482', 'One'),
      saved('https://b.example/482', 'Two'),
      saved('https://b.example/14820', 'Three')
    );
    expect(found.map((f) => f.title)).toEqual(['Two']);
  });

  it('never lists the page itself, another part of it, or a private site', () => {
    const me = saved('https://github.com/a/b/pull/482', 'Login redirects', 'auth');
    expect(
      about(
        me,
        saved('https://github.com/a/b/pull/482/files', 'Login redirects', 'auth'),
        saved('https://bank.example/482', 'Login redirects', 'auth')
      )
    ).toEqual([]);
  });

  it('lists a page saved under http and https once', () => {
    const found = about(
      saved('https://a.example/redirects', 'Login redirects'),
      saved('https://b.example/1', 'Redirects explained'),
      saved('http://b.example/1', 'Redirects explained')
    );
    expect(found).toHaveLength(1);
  });

  it('does not call two pull requests alike for what GitHub adds to every title', () => {
    const title = (what: string, n: number) =>
      `${what} by octocat · Pull Request #${n} · acme/tags`;
    expect(
      about(
        saved('https://github.com/acme/tags/pull/1', title('Fix login', 1)),
        saved('https://github.com/acme/tags/pull/2', title('Faster build', 2))
      )
    ).toEqual([]);
  });
});

describe('the tag made from a name', () => {
  it.each([
    ['Fix login: loop', 'fix-login-loop'],
    ['  #Trip, later', 'trip'],
    ['CI/CD', 'ci-cd'],
    [' , ', ''],
    ['#', ''],
    ['日本 旅行', '日本-旅行'],
  ])('%s', (name, tag) => {
    expect(tagForName(name)).toBe(tag);
  });
});

describe('tags that hold one project together', () => {
  const ws = (
    name: string,
    include: string[],
    kinds = true,
    exclude: string[] = []
  ): Workspace => ({
    id: name,
    name,
    key: name,
    color: 'blue',
    include,
    exclude,
    kinds,
    createdAt: 1,
    updatedAt: 1,
  });
  it('are the only tag of a project, and named by no other workspace', () => {
    const found = projectTags([
      ws('one', ['Solo']),
      ws('two', ['shared']),
      ws('three', ['other'], false, ['Shared']),
      ws('four', ['a', 'b']),
      // Kept as one list: a tag of its own, like any other.
      ws('five', ['travel'], false),
    ]);
    expect([...found]).toEqual(['solo']);
  });
});
