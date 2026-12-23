import { recogniseWorkObject } from '@tag-manager/url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Tab } from '../../platform/chrome-api';
import { type Env, makeEnv } from '../../test-support/env';
import { listTicketPrefixes, updateDeveloperSettings } from '../settings/developer-settings';
import { chipOf, tidyTitle } from './chip';
import { chatLink } from './copy';
import { learnFromTab } from './learn';
import { mentions, parseRef, refName, repoIs, resolveRef, type ThreadRef } from './ref';
import { planReview } from './review';
import { githubRepos, recentFirst, usableTabs } from './tabs';

const PR = 'https://github.com/tags-app/tags/pull/482';
const PR_TITLE = 'ENG-142: fix stash journal replay by jake · Pull Request #482 · tags-app/tags';
const options = { prefixes: ['ENG'] };

describe('chips', () => {
  it('names a pull request and drops the boilerplate from its title', () => {
    expect(chipOf(`${PR}/files`, PR_TITLE, options)).toEqual({
      provider: 'github',
      kind: 'pr',
      label: 'PR #482 · tags',
      title: 'ENG-142: fix stash journal replay',
      sub: 'files',
    });
  });

  it('works with no ticket system at all', () => {
    const issue = chipOf('https://github.com/a/b/issues/7', 'Crash on start · Issue #7 · a/b', {
      prefixes: [],
    });
    expect(issue).toMatchObject({ label: 'Issue #7 · b', title: 'Crash on start' });
  });

  it.each([
    ['https://linear.app/x/issue/ENG-142/slug', 'ENG-142 Stash loses tabs', 'Stash loses tabs'],
    ['https://x.atlassian.net/browse/ENG-142', '[ENG-142] Stash loses - Jira', 'Stash loses'],
  ])('tidies the ticket title of %s', (url, title, tidy) => {
    const object = recogniseWorkObject(url, title, options);
    expect(object && tidyTitle(object, title)).toBe(tidy);
  });

  it('leaves a plain page alone', () => {
    expect(chipOf('https://news.example/', 'News', options)).toBeUndefined();
  });

  it('keeps "by" in a title that has no GitHub suffix', () => {
    const object = recogniseWorkObject(PR);
    expect(object && tidyTitle(object, 'Sort rows by name')).toBe('Sort rows by name');
  });
});

describe('thread refs', () => {
  it('reads GitHub numbers and ticket keys', () => {
    expect(parseRef('#482')).toEqual({ type: 'gh', number: 482 });
    expect(parseRef('tags#482')).toEqual({ type: 'gh', repo: 'tags', number: 482 });
    expect(parseRef('a/b#1')).toEqual({ type: 'gh', repo: 'a/b', number: 1 });
    expect(parseRef('eng-142')).toEqual({ type: 'ticket', key: 'ENG-142' });
    for (const no of ['482', 'work', 'ENG-', '#', 'a b#1', '']) {
      expect(parseRef(no), no).toBeUndefined();
    }
  });

  it('takes the current repo when none is typed, and never guesses one', () => {
    const repos = ['tags-app/tags', 'other/ledger'];
    expect(resolveRef({ type: 'gh', number: 1 }, repos)).toMatchObject({ repo: 'tags-app/tags' });
    expect(resolveRef({ type: 'gh', repo: 'ledger', number: 1 }, repos)).toMatchObject({
      repo: 'other/ledger',
    });
    expect(resolveRef({ type: 'gh', number: 1 }, [])).toBeUndefined();
    expect(resolveRef({ type: 'gh', repo: 'nope', number: 1 }, repos)).toBeUndefined();
    expect(repoIs('a/tags', 'gs')).toBe(false);
  });

  const gh: ThreadRef = { type: 'gh', repo: 'tags-app/tags', number: 12 };
  const page = (url: string, title = '', tagNames: string[] = []) => ({ url, title, tagNames });

  it.each([
    page('https://github.com/tags-app/tags/issues/12'),
    page('https://github.com/tags-app/tags/pull/12/files'),
    page('https://github.com/tags-app/tags/pull/40', 'Fix (#12) by x · Pull Request #40 · t/t'),
    page('https://news.example/', 'Notes on tags#12'),
    page('https://news.example/', 'Notes', ['tags-app/tags#12']),
    page('https://deploy-preview-12--tags.netlify.app/'),
  ])('keeps $url $title $tagNames in the thread of tags#12', (p) => {
    expect(mentions(p, gh, options)).toBe(true);
  });

  it.each([
    page('https://github.com/tags-app/tags/pull/120'),
    page('https://github.com/other/ledger/pull/12'),
    page('https://github.com/other/ledger/pull/3', 'Fix (#12)'),
    page('https://news.example/', 'Issue #12 of a magazine'),
    page('https://news.example/', 'mytags#12'),
    page('https://news.example/', 'tags#123'),
    page('https://deploy-preview-12--ledger.netlify.app/'),
  ])('leaves $url $title out', (p) => {
    expect(mentions(p, gh, options)).toBe(false);
  });

  it('finds a ticket key in the URL, the title or a tag', () => {
    const ticket: ThreadRef = { type: 'ticket', key: 'ENG-142' };
    expect(mentions(page('http://localhost:3000/eng-142'), ticket, options)).toBe(true);
    expect(mentions(page('https://a.example/', 'ENG-142: fix'), ticket, options)).toBe(true);
    expect(mentions(page('https://a.example/', '', ['ENG-142']), ticket, options)).toBe(true);
    expect(mentions(page('https://a.example/', 'ENG-1420'), ticket, options)).toBe(false);
    expect(refName(ticket)).toBe('ENG-142');
    expect(refName(gh)).toBe('tags#12');
  });
});

describe('copy for chat', () => {
  it('names the repo and number of a pull request and links its base page', () => {
    expect(chatLink(`${PR}/files?w=1`, PR_TITLE, options)).toBe(
      `[tags#482: ENG-142: fix stash journal replay](${PR})`
    );
  });

  it('names a ticket by its key, and ignores other pages', () => {
    const url = 'https://linear.app/x/issue/ENG-142/slug';
    expect(chatLink(url, 'ENG-142 Stash [loses] tabs', options)).toBe(
      `[ENG-142: Stash \\[loses\\] tabs](${url})`
    );
    expect(chatLink('https://news.example/', 'News', options)).toBeUndefined();
    expect(chatLink('https://github.com/a/b', 'a/b', options)).toBeUndefined();
  });
});

const tab = (id: number, url: string, over: Partial<Tab> = {}) =>
  ({ id, url, title: '', windowId: 1, index: id, ...over }) as Tab;

describe('tabs', () => {
  it('drops private windows and private sites, and orders by recency', () => {
    const tabs = [
      tab(1, 'https://a.example/'),
      tab(2, 'https://bank.example/'),
      tab(3, 'https://b.example/', { incognito: true }),
      tab(4, 'chrome://settings'),
    ];
    const got = usableTabs(tabs, (u) => u.includes('bank'));
    expect(got.map((t) => t.id)).toEqual([1]);
    expect(
      recentFirst(tabs, [3, 2])
        .map((t) => t.id)
        .slice(0, 2)
    ).toEqual([3, 2]);
  });

  it('lists repos of open tabs before saved pages', () => {
    const repos = githubRepos(
      [tab(1, 'https://ghe.acme.dev/a/b/pull/1')],
      ['https://github.com/c/d/issues/2', 'https://news.example/'],
      options
    );
    expect(repos).toEqual([
      { repo: 'a/b', origin: 'https://ghe.acme.dev' },
      { repo: 'c/d', origin: 'https://github.com' },
    ]);
  });
});

describe('review plan', () => {
  const local = tab(2, 'http://localhost:3000/x');

  it('puts the Files page beside the most recent dev page', () => {
    const plan = planReview([tab(1, PR), tab(3, 'https://news.example/'), local], options);
    expect(plan).toMatchObject({ filesUrl: `${PR}/files`, page: { id: 2 } });
  });

  it('prefers this pull request preview, and never another one', () => {
    const own = tab(4, 'https://deploy-preview-482--tags.netlify.app/');
    const other = tab(5, 'https://deploy-preview-1--tags.netlify.app/');
    expect(planReview([tab(1, PR), local, own], options)?.page?.id).toBe(4);
    expect(planReview([tab(1, PR), other], options)?.page).toBeUndefined();
  });

  it('takes a preview only when it is clearly tied to this pull request', () => {
    const vercel = (id: number, host: string, title = 'x') =>
      tab(id, `https://${host}/`, { title });
    const pick = (...tabs: ReturnType<typeof tab>[]) =>
      planReview([tab(1, PR), ...tabs], options)?.page?.id;
    const other = tab(5, 'https://deploy-preview-482--othersite.netlify.app/');
    const shop = vercel(6, 'my-cool-app.vercel.app');
    const own = vercel(7, 'tags-git-fix-jake.vercel.app');
    const titled = vercel(8, 'abc-def-ghi.vercel.app', 'Preview of tags#482');
    expect(pick(other, shop, local)).toBe(local.id);
    expect(pick(other, shop)).toBeUndefined();
    expect(pick(local, own)).toBe(own.id);
    expect(pick(local, titled)).toBe(titled.id);
  });

  it('takes the preview the person is on when nothing else says which', () => {
    const shop = tab(6, 'https://my-cool-app.vercel.app/');
    expect(planReview([shop, tab(1, PR)], options)?.page?.id).toBe(shop.id);
    expect(planReview([tab(1, PR), shop], options)).toMatchObject({ unsure: true });
  });

  it('needs a pull request: an issue is not one', () => {
    expect(planReview([tab(1, 'https://github.com/a/b/issues/1'), local], options)).toBeUndefined();
  });
});

describe('learning ticket prefixes', () => {
  let e: Env;
  beforeEach(() => {
    e = makeEnv();
  });
  afterEach(() => e.close());
  const learn = (url: string, over: Partial<Tab> = {}) =>
    learnFromTab({ api: e.api, locks: e.locks, sites: e.sites }, tab(1, url, over));
  const LINEAR = 'https://linear.app/x/issue/OPS-3/slug';

  it('learns from a ticket page, never from a title or a GitHub page', async () => {
    await learn('https://news.example/OPS-3', { title: 'ABC-1' });
    await learn(PR, { title: 'ENG-1' });
    expect(await listTicketPrefixes(e.api)).toEqual([]);
    await learn(LINEAR);
    expect(await listTicketPrefixes(e.api)).toEqual(['OPS']);
  });

  it('does not learn in a private window, on a private site, or when switched off', async () => {
    await learn(LINEAR, { incognito: true });
    await learnFromTab(
      {
        api: e.api,
        locks: e.locks,
        sites: { ready: async () => undefined, isPrivateUrl: () => true },
      },
      tab(1, LINEAR)
    );
    await updateDeveloperSettings(e.api, { enabled: false });
    await learn(LINEAR);
    expect(await listTicketPrefixes(e.api)).toEqual([]);
  });
});

describe('review and threads with a connected GitHub account', () => {
  const tab = (id: number, url: string) => ({ id, url, title: '' }) as never;
  const pr = tab(1, 'https://github.com/acme/tags/pull/1');
  const PREVIEW = 'https://tags-abc.vercel.app/';

  it('puts the deployment’s tab beside the files, over any guess', () => {
    const tabs = [pr, tab(2, 'https://tags-other.vercel.app/'), tab(3, `${PREVIEW}deep`)];
    expect(planReview(tabs, {}, () => PREVIEW)?.page?.id).toBe(3);
  });

  it('asks for the deployment when no tab holds it, rather than a preview that is not it', () => {
    const plan = planReview([pr, tab(2, 'https://tags-other.vercel.app/')], {}, () => PREVIEW);
    expect(plan).toMatchObject({ previewUrl: PREVIEW });
    expect(plan?.page).toBeUndefined();
    expect(plan?.unsure).toBeUndefined();
  });

  it('lists a page under the ticket its branch names, unless GitHub is switched off', () => {
    const page = { url: 'https://github.com/acme/tags/pull/1', title: 't', tagNames: [] };
    const ref = { type: 'ticket', key: 'ENG-142' } as const;
    expect(mentions({ ...page, tickets: ['ENG-142'] }, ref, {})).toBe(true);
    expect(mentions(page, ref, {})).toBe(false);
    expect(mentions({ ...page, tickets: ['ENG-142'] }, ref, { providers: { github: false } })).toBe(
      false
    );
  });
});
