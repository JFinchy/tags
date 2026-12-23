import { recogniseWorkObject, type WorkObject } from '@tag-manager/url';
import { afterEach, describe, expect, it } from 'vitest';
import { type Env, makeEnv } from '../../test-support/env';
import { updateDeveloperSettings } from '../settings';
import { stashTabs } from '../stash/stash';
import { tagKey } from '../tags/names';
import { normalisedKey } from '../url-key';
import { autoTagNames, createDefaultTagsFor, repoTagName } from './auto-tags';
import { AUTO_TAGS_RULE_ID } from './builtins';
import { siteStashOptions } from './stash-options';

/**
 * Auto-tags (§7.17): stashing a PR adds `#pr` and `#repo/{owner}/{repo}`; a ticket adds its key
 * (`#ENG-142`). The tags are computed by the recogniser and gated three ways — the built-in
 * Sites rule pack (`autoTags` on the rule, §7.10 field-by-field), the Developer settings
 * master switch and the auto-tags toggle (§7.9, both on by default) — and merged with whatever
 * static `defaultTags` a site rule carries.
 */

const PR = 'https://github.com/ledger/ledger/pull/482';

describe('autoTagNames', () => {
  const object = (
    url: string,
    title?: string,
    options?: Parameters<typeof recogniseWorkObject>[2]
  ): WorkObject => {
    const got = recogniseWorkObject(url, title, options);
    expect(got).toBeDefined();
    return got as WorkObject;
  };

  it('a pull request becomes #pr and #repo/{owner}/{repo}', () => {
    expect(autoTagNames(object(PR))).toEqual(['pr', 'repo/ledger/ledger']);
  });

  it('a merge request is a PR for tagging purposes too', () => {
    expect(autoTagNames(object('https://gitlab.com/group/project/-/merge_requests/482'))).toEqual([
      'pr',
      'repo/group/project',
    ]);
  });

  it('a ticket becomes its key', () => {
    expect(autoTagNames(object('https://acme.atlassian.net/browse/ENG-142'))).toEqual(['ENG-142']);
    expect(autoTagNames(object('https://linear.app/acme/issue/OPS-7/x'))).toEqual(['OPS-7']);
    expect(
      autoTagNames(object('http://localhost:3000/', 'ENG-142: fix stash', { prefixes: ['ENG'] }))
    ).toEqual(['ENG-142']);
  });

  it.each([
    ['a GitHub issue', 'https://github.com/ledger/ledger/issues/9'],
    ['an actions run', 'https://github.com/ledger/ledger/actions/runs/1'],
    ['a commit', 'https://github.com/ledger/ledger/commit/abcdef1'],
    ['a compare', 'https://github.com/ledger/ledger/compare/main...dev'],
    ['a repo home', 'https://github.com/ledger/ledger'],
    ['a Sentry issue', 'https://ledger.sentry.io/issues/5521'],
    ['a Netlify preview', 'https://deploy-preview-1--x.netlify.app/'],
  ])('%s gets no auto-tags at Tier 0 (the spec names PRs and tickets only)', (_name, url) => {
    expect(autoTagNames(object(url))).toEqual([]);
  });

  it('a page that is not a work object contributes nothing (there is no object to tag)', () => {
    expect(recogniseWorkObject('https://example.com/page')).toBeUndefined();
  });
});

describe('repoTagName: #repo/{owner}/{repo} as a legal tag name', () => {
  it('keeps the owner/repo shape', () => {
    expect(repoTagName('ledger/ledger')).toBe('repo/ledger/ledger');
    expect(repoTagName('group/sub/project')).toBe('repo/group/sub/project');
  });

  it('keeps case for display and folds it for identity (M1 tag hygiene)', () => {
    expect(repoTagName('Acme/Widgets')).toBe('repo/Acme/Widgets');
    expect(tagKey('repo/Acme/Widgets')).toBe(tagKey('repo/acme/widgets'));
  });

  it('drops a repo that would be an illegal or over-long tag name', () => {
    expect(repoTagName('')).toBeUndefined();
    expect(repoTagName('   ')).toBeUndefined();
    expect(repoTagName('x'.repeat(250))).toBeUndefined(); // repo/ + 250 > MAX_TAG_NAME_LENGTH
    // …but a long one that still fits is kept.
    expect(repoTagName('x'.repeat(180))).toBe(`repo/${'x'.repeat(180)}`);
  });
});

describe('createDefaultTagsFor: the three gates', () => {
  let env: Env;
  afterEach(() => env?.close());

  const tagsFor = (url: string, title?: string) => createDefaultTagsFor(env)(url, title);

  it('applies the pack by default: a PR stashes with #pr and the repo tag', async () => {
    env = makeEnv();
    await env.sites.ready();
    expect(await tagsFor(PR)).toEqual(['pr', 'repo/ledger/ledger']);
  });

  it('honours the auto-tags toggle (§7.9, M3-3’s Developer section)', async () => {
    env = makeEnv();
    await env.sites.ready();
    await updateDeveloperSettings(env.api, { autoTags: false });
    expect(await tagsFor(PR)).toEqual([]);
  });

  it('honours the master switch', async () => {
    env = makeEnv();
    await env.sites.ready();
    await updateDeveloperSettings(env.api, { enabled: false });
    expect(await tagsFor(PR)).toEqual([]);
  });

  it('honours an edit of the built-in rule (editable, §7.17)', async () => {
    env = makeEnv();
    await env.sites.ready();
    await env.sites.update(AUTO_TAGS_RULE_ID, { pattern: '*.*', autoTags: false });
    expect(await tagsFor(PR)).toEqual([]);
    // …and a user rule can opt just one site out.
    await env.sites.update(AUTO_TAGS_RULE_ID, { pattern: '*.*', autoTags: true });
    await env.sites.create({ pattern: 'github.com/ledger', autoTags: false });
    expect(await tagsFor(PR)).toEqual([]);
    expect(await tagsFor('https://github.com/other/repo/pull/1')).toEqual([
      'pr',
      'repo/other/repo',
    ]);
  });

  it('merges with a site rule’s static defaultTags', async () => {
    env = makeEnv();
    await env.sites.ready();
    await env.sites.create({ pattern: 'github.com', defaultTags: ['review'] });
    expect(await tagsFor(PR)).toEqual(['review', 'pr', 'repo/ledger/ledger']);
  });

  it('honours a provider switch', async () => {
    env = makeEnv();
    await env.sites.ready();
    await updateDeveloperSettings(env.api, { providers: { github: false } });
    expect(await tagsFor(PR)).toEqual([]);
    expect(await tagsFor('https://gitlab.com/g/p/-/merge_requests/1')).toEqual(['pr', 'repo/g/p']);
  });

  it('learns a ticket key from the title when its prefix is listed', async () => {
    env = makeEnv();
    await env.sites.ready();
    expect(await tagsFor('http://localhost:3000/invoices/482', 'ENG-142: fix stash')).toEqual([]);
    await updateDeveloperSettings(env.api, { prefixes: ['ENG'] });
    expect(await tagsFor('http://localhost:3000/invoices/482', 'ENG-142: fix stash')).toEqual([
      'ENG-142',
    ]);
  });

  it('never tags a private site', async () => {
    env = makeEnv();
    await env.sites.ready();
    await env.sites.create({ pattern: 'github.com', private: true });
    expect(await tagsFor(PR)).toEqual([]);
  });

  it('a host with no work object gets nothing', async () => {
    env = makeEnv();
    await env.sites.ready();
    expect(await tagsFor('http://localhost:3000/')).toEqual([]);
  });
});

describe('stash applies the auto-tags (the §7.17 acceptance path)', () => {
  let env: Env;
  afterEach(() => env?.close());

  const stashOne = async (url: string, title: string) => {
    const tab = env.api.fake.addTab({ url, title });
    return stashTabs(env.api, env.db, [tab], {
      now: env.now,
      locks: env.locks,
      ...siteStashOptions(env.sites, env.api),
    });
  };

  const tagNamesOn = async (url: string) => {
    const page = await env.db.pages.get(normalisedKey(url));
    if (!page) return undefined;
    const tags = await env.db.tags.bulkGet(page.tagIds);
    return tags.flatMap((t) => (t ? [t.name] : [])).sort();
  };

  it('stashing a PR applies #pr and #repo/{owner}/{repo}', async () => {
    env = makeEnv();
    await env.sites.ready();
    const result = await stashOne(PR, 'ENG-142: fix stash journal');
    expect(result).toMatchObject({ stashed: 1, failed: 0 });
    expect(await tagNamesOn(PR)).toEqual(['pr', 'repo/ledger/ledger']);
  });

  it('with the auto-tags toggle off, the same stash applies nothing', async () => {
    env = makeEnv();
    await env.sites.ready();
    await updateDeveloperSettings(env.api, { autoTags: false });
    await stashOne(PR, 'ENG-142: fix stash journal');
    expect(await tagNamesOn(PR)).toEqual([]);
  });

  it('stashing a ticket page applies its key', async () => {
    env = makeEnv();
    await env.sites.ready();
    const url = 'https://acme.atlassian.net/browse/ENG-142';
    await stashOne(url, 'ENG-142: the thing');
    expect(await tagNamesOn(url)).toEqual(['ENG-142']);
  });
});
