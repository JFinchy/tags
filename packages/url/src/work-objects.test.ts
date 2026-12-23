import { describe, expect, it } from 'vitest';
import {
  recogniseWorkObject,
  workObjectBaseUrl,
  workObjectBaseUrls,
  workObjectMatchKey,
} from './work-objects.js';

/**
 * Table tests for the §7.17 provider patterns. The spec's formats are "from memory, verify each
 * with a table test": every row pins a URL shape and the key Tagged derives from it, and every
 * negative pins a host/path that must NOT be recognised (lookalikes, reserved GitHub routes,
 * non-provider paths).
 */

type Row = [
  /** What the row proves. */
  name: string,
  url: string,
  expectedKey: string | undefined,
  provider?: string,
  kind?: string,
];

const gh = (name: string, path: string, key: string, kind: string): Row => [
  name,
  `https://github.com${path}`,
  key,
  'github',
  kind,
];

describe('recogniseWorkObject: GitHub', () => {
  const rows: Row[] = [
    gh('PR', '/ledger/ledger/pull/482', 'gh:ledger/ledger#482', 'pr'),
    gh('PR /files sub-page', '/ledger/ledger/pull/482/files', 'gh:ledger/ledger#482', 'pr'),
    gh('PR /commits sub-page', '/ledger/ledger/pull/482/commits', 'gh:ledger/ledger#482', 'pr'),
    gh('PR /checks sub-page', '/ledger/ledger/pull/482/checks', 'gh:ledger/ledger#482', 'pr'),
    gh(
      'PR conversation sub-page',
      '/ledger/ledger/pull/482/conversation',
      'gh:ledger/ledger#482',
      'pr'
    ),
    gh('issue', '/ledger/ledger/issues/99', 'gh:ledger/ledger#99', 'issue'),
    gh(
      'issue with trailing sub-page',
      '/ledger/ledger/issues/99/activity',
      'gh:ledger/ledger#99',
      'issue'
    ),
    gh('actions run', '/ledger/ledger/actions/runs/1234567890', '1234567890', 'run'),
    gh(
      'actions run attempt sub-page',
      '/ledger/ledger/actions/runs/1234567890/attempts/2',
      '1234567890',
      'run'
    ),
    gh(
      'commit',
      '/ledger/ledger/commit/abcdef1234567890abcdef1234567890abcdef12',
      'abcdef1',
      'commit'
    ),
    gh('compare', '/ledger/ledger/compare/main...feature', 'main...feature', 'compare'),
    gh('compare two-dot range', '/ledger/ledger/compare/main..feature', 'main..feature', 'compare'),
    gh('repo home', '/ledger/ledger', 'gh:ledger/ledger', 'repo'),
    gh('repo home with query', '/ledger/ledger?tab=readme', 'gh:ledger/ledger', 'repo'),
  ];

  it.each(rows)('%s', (_name, url, key, provider, kind) => {
    const got = recogniseWorkObject(url);
    expect(got?.key).toBe(key);
    if (provider !== undefined) expect(got?.provider).toBe(provider);
    if (kind !== undefined) expect(got?.kind).toBe(kind);
  });

  it('shortens a commit sha to the 7 characters GitHub shows', () => {
    const got = recogniseWorkObject('https://github.com/a/b/commit/abcdef1234567890');
    expect(got?.key).toBe('abcdef1');
    expect(got?.displayKey).toBe('Commit abcdef1');
  });

  it('labels a PR chip the way the mockup does', () => {
    const got = recogniseWorkObject('https://github.com/tags-app/tags/pull/482/files');
    expect(got?.displayKey).toBe('PR #482 · tags');
    expect(got?.repo).toBe('tags-app/tags');
    expect(got?.number).toBe(482);
    expect(got?.subPage).toBe('files');
  });

  it('PRs and issues share one number space (same key format)', () => {
    const pr = recogniseWorkObject('https://github.com/a/b/pull/7');
    const issue = recogniseWorkObject('https://github.com/a/b/issues/7');
    expect(pr?.key).toBe(issue?.key);
  });

  const negatives: [string, string][] = [
    ['settings route', 'https://github.com/settings/profile'],
    ['two-segment reserved route', 'https://github.com/topics/typescript'],
    ['one-segment route', 'https://github.com/features'],
    ['pulls list', 'https://github.com/pulls'],
    ['org route', 'https://github.com/orgs/ledger'],
    ['search route', 'https://github.com/search?q=tagged'],
    ['single-segment profile', 'https://github.com/ledger'],
    ['GitHub Pages', 'https://user.github.io/repo/'],
    ['GitHub Pages two segments', 'https://user.github.io/blog/post'],
    ['gist', 'https://gist.github.com/ledger/abc123'],
    ['docs site', 'https://docs.github.com/en/rest'],
    ['lookalike suffix host', 'https://evilgithub.com/ledger/ledger/pull/482'],
    ['lookalike dotted host', 'https://github.com.evil.io/ledger/ledger/pull/482'],
    ['lookalike repo home', 'https://evilgithub.com/ledger/ledger'],
    ['non-provider path', 'https://github.com/ledger/ledger/releases/tag/v1'],
    ['not a pull path', 'https://github.com/ledger/ledger/blob/main/README.md'],
  ];

  it.each(negatives)('%s is not a work object', (_name, url) => {
    expect(recogniseWorkObject(url)).toBeUndefined();
  });
});

describe('recogniseWorkObject: GitHub Enterprise hosts', () => {
  const rows: Row[] = [
    [
      'GHE PR',
      'https://ghe.example.com/ledger/ledger/pull/12',
      'gh:ledger/ledger#12',
      'github',
      'pr',
    ],
    [
      'GHE PR sub-page',
      'https://ghe.example.com/ledger/ledger/pull/12/files',
      'gh:ledger/ledger#12',
      'github',
      'pr',
    ],
    [
      'github.<domain> host',
      'https://github.acme-corp.dev/ledger/ledger/pull/3',
      'gh:ledger/ledger#3',
      'github',
      'pr',
    ],
    [
      'GHE repo home',
      'https://ghe.example.com/ledger/ledger',
      'gh:ledger/ledger',
      'github',
      'repo',
    ],
    [
      'GHE issue',
      'https://ghe.example.com/ledger/ledger/issues/8',
      'gh:ledger/ledger#8',
      'github',
      'issue',
    ],
    [
      'ghe label host',
      'https://ghe.corp.example/ledger/ledger/pull/9',
      'gh:ledger/ledger#9',
      'github',
      'pr',
    ],
  ];

  it.each(rows)('%s', (_name, url, key, provider, kind) => {
    const got = recogniseWorkObject(url);
    expect(got?.key).toBe(key);
    expect(got?.provider).toBe(provider);
    expect(got?.kind).toBe(kind);
  });

  it('a GHE host carries its host into the match key, so two instances never collide', () => {
    const a = workObjectMatchKey('https://ghe.example.com/ledger/ledger/pull/12');
    const b = workObjectMatchKey('https://ghe.other.io/ledger/ledger/pull/12');
    expect(a).toBeDefined();
    expect(a).not.toBe(b);
    expect(workObjectMatchKey('https://github.com/ledger/ledger/pull/12')).not.toBe(a);
  });
});

describe('recogniseWorkObject: GitLab', () => {
  const rows: Row[] = [
    [
      'merge request',
      'https://gitlab.com/group/project/-/merge_requests/482',
      'gl:group/project!482',
      'gitlab',
      'mr',
    ],
    [
      'merge request in a subgroup',
      'https://gitlab.com/group/subgroup/project/-/merge_requests/482',
      'gl:group/subgroup/project!482',
      'gitlab',
      'mr',
    ],
    [
      'merge request in a deep subgroup with trailing sub-page',
      'https://gitlab.com/group/sub/deep/project/-/merge_requests/482/diffs',
      'gl:group/sub/deep/project!482',
      'gitlab',
      'mr',
    ],
    [
      'issue',
      'https://gitlab.com/group/project/-/issues/99',
      'gl:group/project#99',
      'gitlab',
      'issue',
    ],
    [
      'issue trailing sub-page',
      'https://gitlab.com/group/subgroup/project/-/issues/99/activity',
      'gl:group/subgroup/project#99',
      'gitlab',
      'issue',
    ],
    [
      'self-hosted with a gitlab label host',
      'https://gitlab.example.com/group/project/-/merge_requests/7',
      'gl:group/project!7',
      'gitlab',
      'mr',
    ],
    [
      'merge request with query and hash',
      'https://gitlab.com/group/project/-/merge_requests/482?diff=split#note_1',
      'gl:group/project!482',
      'gitlab',
      'mr',
    ],
  ];

  it.each(rows)('%s', (_name, url, key, provider, kind) => {
    const got = recogniseWorkObject(url);
    expect(got?.key).toBe(key);
    expect(got?.provider).toBe(provider);
    expect(got?.kind).toBe(kind);
  });

  it('sub-pages of the same merge request share one match key', () => {
    const base = 'https://gitlab.com/group/project/-/merge_requests/482';
    expect(workObjectMatchKey(`${base}/diffs`)).toBe(workObjectMatchKey(base));
    expect(workObjectMatchKey(base)).not.toBe(
      workObjectMatchKey('https://gitlab.com/group/project/-/merge_requests/483')
    );
  });

  const negatives: [string, string][] = [
    ['GitLab Pages host', 'https://group.gitlab.io/project/'],
    ['lookalike label host', 'https://notgitlab.example.com/group/project/-/merge_requests/1'],
    ['missing the - namespace', 'https://gitlab.com/group/project/merge_requests/482'],
    ['one-segment path', 'https://gitlab.com/dashboard'],
  ];

  it.each(negatives)('%s is not a work object', (_name, url) => {
    expect(recogniseWorkObject(url)).toBeUndefined();
  });
});

describe('recogniseWorkObject: Bitbucket', () => {
  const rows: Row[] = [
    [
      'pull request',
      'https://bitbucket.org/acme/widgets/pull-requests/482',
      'bb:acme/widgets#482',
      'bitbucket',
      'pr',
    ],
    [
      'pull request diff sub-page',
      'https://bitbucket.org/acme/widgets/pull-requests/482/diff',
      'bb:acme/widgets#482',
      'bitbucket',
      'pr',
    ],
    [
      'pull request commits sub-page',
      'https://bitbucket.org/acme/widgets/pull-requests/482/commits',
      'bb:acme/widgets#482',
      'bitbucket',
      'pr',
    ],
    [
      'self-hosted Bitbucket Server',
      'https://bitbucket.example.com/acme/widgets/pull-requests/7',
      'bb:acme/widgets#7',
      'bitbucket',
      'pr',
    ],
  ];

  it.each(rows)('%s', (_name, url, key, provider, kind) => {
    const got = recogniseWorkObject(url);
    expect(got?.key).toBe(key);
    expect(got?.provider).toBe(provider);
    expect(got?.kind).toBe(kind);
  });

  it('sub-pages of the same pull request share one match key', () => {
    const base = 'https://bitbucket.org/acme/widgets/pull-requests/482';
    expect(workObjectMatchKey(`${base}/diff`)).toBe(workObjectMatchKey(base));
  });

  it('a Bitbucket Pages host is not a pull request', () => {
    expect(recogniseWorkObject('https://acme.bitbucket.io/pull-requests/1')).toBeUndefined();
  });
});

describe('recogniseWorkObject: Jira', () => {
  const rows: Row[] = [
    ['browse URL', 'https://acme.atlassian.net/browse/ENG-142', 'ENG-142', 'jira', 'ticket'],
    [
      'browse URL with a filter query',
      'https://acme.atlassian.net/browse/ENG-142?filter=123',
      'ENG-142',
      'jira',
      'ticket',
    ],
    [
      'selectedIssue on a board',
      'https://acme.atlassian.net/jira/software/projects/ENG/boards/1?selectedIssue=ENG-142',
      'ENG-142',
      'jira',
      'ticket',
    ],
    [
      'selectedIssue on a backlog',
      'https://acme.atlassian.net/jira/workshops/backlog?selectedIssue=OPS-7',
      'OPS-7',
      'jira',
      'ticket',
    ],
  ];

  it.each(rows)('%s', (_name, url, key, provider, kind) => {
    const got = recogniseWorkObject(url);
    expect(got?.key).toBe(key);
    expect(got?.provider).toBe(provider);
    expect(got?.kind).toBe(kind);
    expect(got?.ticketKey).toBe(key);
    expect(got?.displayKey).toBe(key);
  });

  const negatives: [string, string][] = [
    ['not an atlassian host', 'https://example.com/browse/ENG-142'],
    ['atlassian marketing site', 'https://www.atlassian.com/browse/ENG-142'],
    ['not a key shape', 'https://acme.atlassian.net/browse/page'],
    ['missing number', 'https://acme.atlassian.net/browse/ENG-'],
  ];

  it.each(negatives)('%s is not a Jira ticket', (_name, url) => {
    expect(recogniseWorkObject(url)?.provider).not.toBe('jira');
  });
});

describe('recogniseWorkObject: Linear', () => {
  const rows: Row[] = [
    [
      'issue with slug',
      'https://linear.app/acme/issue/ENG-142/stash-journal-loses-tabs',
      'ENG-142',
      'linear',
      'ticket',
    ],
    ['issue without slug', 'https://linear.app/acme/issue/ENG-142', 'ENG-142', 'linear', 'ticket'],
    [
      'sub-issue path',
      'https://linear.app/acme/issue/ENG-142/sub-issue-path',
      'ENG-142',
      'linear',
      'ticket',
    ],
  ];

  it.each(rows)('%s', (_name, url, key, provider, kind) => {
    const got = recogniseWorkObject(url);
    expect(got?.key).toBe(key);
    expect(got?.provider).toBe(provider);
    expect(got?.kind).toBe(kind);
  });

  it('a non-linear.app host is not Linear', () => {
    expect(
      recogniseWorkObject('https://linear.example.com/acme/issue/ENG-142/x')?.provider
    ).not.toBe('linear');
  });
});

describe('recogniseWorkObject: Shortcut and Asana', () => {
  it('a Shortcut story keys on the provider id', () => {
    const got = recogniseWorkObject('https://app.shortcut.com/acme/story/12345/fix-the-thing');
    expect(got).toMatchObject({
      provider: 'shortcut',
      kind: 'story',
      key: 'shortcut:12345',
      displayKey: '12345',
    });
  });

  it('an Asana task keys on the task id', () => {
    const got = recogniseWorkObject('https://app.asana.com/0/1201234567890/1209876543210');
    expect(got).toMatchObject({
      provider: 'asana',
      kind: 'task',
      key: 'asana:1209876543210',
      displayKey: '1209876543210',
    });
  });

  it('the 0/0/ form of an Asana task URL', () => {
    const got = recogniseWorkObject('https://app.asana.com/0/0/1209876543210');
    expect(got?.key).toBe('asana:1209876543210');
  });

  it('an Asana project board is not a task', () => {
    expect(recogniseWorkObject('https://app.asana.com/0/1201234567890')).toBeUndefined();
  });
});

describe('recogniseWorkObject: Sentry', () => {
  it('keys an org-hosted issue as sentry:{id}', () => {
    const got = recogniseWorkObject('https://ledger.sentry.io/issues/5521');
    expect(got).toMatchObject({
      provider: 'sentry',
      kind: 'sentry-issue',
      key: 'sentry:5521',
      displayKey: 'sentry:5521',
    });
  });

  it('keeps the numeric id verbatim', () => {
    expect(recogniseWorkObject('https://acme.sentry.io/issues/1234567890')?.key).toBe(
      'sentry:1234567890'
    );
  });

  it('a self-hosted Sentry at a plain domain is not recognised (Tier 0 limit)', () => {
    expect(recogniseWorkObject('https://sentry.example.com/issues/5521')).toBeUndefined();
  });
});

describe('recogniseWorkObject: Vercel and Netlify previews', () => {
  it('Netlify encodes the PR number in the deploy-preview host', () => {
    const got = recogniseWorkObject('https://deploy-preview-482--tags-site.netlify.app/');
    expect(got).toMatchObject({
      provider: 'netlify',
      kind: 'preview',
      previewOfPr: 482,
      number: 482,
      key: 'netlify:tags-site#482',
    });
  });

  it('a Netlify production host is not a preview', () => {
    expect(recogniseWorkObject('https://tags-site.netlify.app/')).toBeUndefined();
  });

  it('a Netlify branch deploy is not a preview', () => {
    expect(recogniseWorkObject('https://feature-x--tags-site.netlify.app/')).toBeUndefined();
  });

  it('a Vercel deploy host with a hash segment is a preview without a PR number', () => {
    const got = recogniseWorkObject('https://tags-abc123def-team.vercel.app/');
    expect(got).toMatchObject({
      provider: 'vercel',
      kind: 'preview',
      key: 'vercel:tags-abc123def-team.vercel.app',
    });
    expect(got?.previewOfPr).toBeUndefined();
  });

  it('a two-segment Vercel production host is not a preview', () => {
    expect(recogniseWorkObject('https://tags-team.vercel.app/')).toBeUndefined();
  });
});

describe('recogniseWorkObject: custom tickets from titles and URLs', () => {
  const prefixes = ['ENG', 'OPS'];

  it('finds an allowlisted key in the title when the URL is not a provider page', () => {
    const got = recogniseWorkObject('http://localhost:3000/invoices/482', 'ENG-142: fix stash', {
      prefixes,
    });
    expect(got).toMatchObject({
      provider: 'custom',
      kind: 'ticket',
      key: 'ENG-142',
      ticketKey: 'ENG-142',
      source: 'title',
    });
  });

  it('finds an allowlisted key in the URL path when there is no title', () => {
    const got = recogniseWorkObject('https://example.com/tasks/OPS-77', undefined, { prefixes });
    expect(got).toMatchObject({ provider: 'custom', key: 'OPS-77', source: 'url' });
  });

  it('the title key wins over a key in the URL', () => {
    const got = recogniseWorkObject('https://example.com/tasks/OPS-77', 'ENG-142: fix', {
      prefixes,
    });
    expect(got?.key).toBe('ENG-142');
  });

  it('a provider URL beats a ticket key in the title', () => {
    const got = recogniseWorkObject(
      'https://acme.atlassian.net/browse/ENG-142',
      'OPS-9: unrelated',
      { prefixes }
    );
    expect(got).toMatchObject({ provider: 'jira', key: 'ENG-142' });
  });

  it('without prefixes nothing custom is recognised', () => {
    expect(recogniseWorkObject('http://localhost:3000/', 'ENG-142: fix stash')).toBeUndefined();
    expect(recogniseWorkObject('https://example.com/tasks/OPS-77')).toBeUndefined();
  });

  it('a false-positive-looking word is not a ticket without its prefix', () => {
    expect(
      recogniseWorkObject('https://example.com/', 'UTF-8 and ISO-9001 and COVID-19', {
        prefixes,
      })
    ).toBeUndefined();
  });

  it('the custom provider can be switched off like any other', () => {
    expect(
      recogniseWorkObject('http://localhost:3000/', 'ENG-142: fix', {
        prefixes,
        providers: { custom: false },
      })
    ).toBeUndefined();
  });
});

describe('recogniseWorkObject: provider switches', () => {
  it('a disabled provider is not recognised', () => {
    expect(
      recogniseWorkObject('https://github.com/a/b/pull/1', undefined, {
        providers: { github: false },
      })
    ).toBeUndefined();
  });

  it('an enabled provider still is', () => {
    expect(
      recogniseWorkObject('https://github.com/a/b/pull/1', undefined, {
        providers: { github: true },
      })?.key
    ).toBe('gh:a/b#1');
  });

  it('an absent provider flag means on', () => {
    expect(
      recogniseWorkObject('https://github.com/a/b/pull/1', undefined, { providers: {} })?.key
    ).toBe('gh:a/b#1');
  });
});

describe('workObjectMatchKey: one PR = one page', () => {
  const pr = 'https://github.com/ledger/ledger/pull/482';

  it('collapses the PR sub-pages onto the base page', () => {
    const base = workObjectMatchKey(pr);
    expect(base).toBeDefined();
    expect(workObjectMatchKey(`${pr}/files`)).toBe(base);
    expect(workObjectMatchKey(`${pr}/commits`)).toBe(base);
    expect(workObjectMatchKey(`${pr}/checks`)).toBe(base);
  });

  it('different PRs never collide', () => {
    expect(workObjectMatchKey(`${pr}/files`)).not.toBe(
      workObjectMatchKey('https://github.com/ledger/ledger/pull/483')
    );
    expect(workObjectMatchKey(pr)).not.toBe(
      workObjectMatchKey('https://github.com/other/repo/pull/482')
    );
  });

  it('is host-qualified, so two GitHub Enterprise instances never collide', () => {
    expect(workObjectMatchKey('https://ghe.a.io/x/y/pull/1')).not.toBe(
      workObjectMatchKey('https://ghe.b.io/x/y/pull/1')
    );
  });

  it('issues share the number space with PRs (they are the same object)', () => {
    expect(workObjectMatchKey('https://github.com/ledger/ledger/issues/482')).toBe(
      workObjectMatchKey(pr)
    );
  });

  it('non-work URLs have no match key', () => {
    expect(workObjectMatchKey('https://example.com/page')).toBeUndefined();
    expect(workObjectMatchKey('https://github.com/ledger/ledger/actions/runs/1')).toBeUndefined();
    expect(workObjectMatchKey('https://github.com/ledger/ledger/commit/abcdef1')).toBeUndefined();
    expect(workObjectMatchKey('not a url')).toBeUndefined();
  });

  it('a match key can never be mistaken for a normalised URL', () => {
    const key = workObjectMatchKey(pr);
    expect(key?.startsWith('work:')).toBe(true);
    expect(key?.startsWith('http')).toBe(false);
  });
});

describe('workObjectMatchKey: scheme and port stay part of the identity (§7.16 rule 7)', () => {
  const pr = 'https://github.com/ledger/ledger/pull/482';

  it('http and https PR pages are different pages, like strict keys say', () => {
    expect(workObjectMatchKey('http://github.com/ledger/ledger/pull/482')).not.toBe(
      workObjectMatchKey(pr)
    );
  });

  it('a non-default port makes a different instance, like strict keys say', () => {
    expect(workObjectMatchKey('https://ghe.example.com:8443/x/y/pull/1')).not.toBe(
      workObjectMatchKey('https://ghe.example.com/x/y/pull/1')
    );
    expect(workObjectMatchKey('https://ghe.example.com:8443/x/y/pull/1')).not.toBe(
      workObjectMatchKey('http://ghe.example.com/x/y/pull/1')
    );
  });

  it('the default port of a scheme does not split the page', () => {
    expect(workObjectMatchKey('https://github.com:443/ledger/ledger/pull/482')).toBe(
      workObjectMatchKey(pr)
    );
  });

  it('sub-pages of one scheme still collapse', () => {
    expect(workObjectMatchKey('http://github.com/ledger/ledger/pull/482/files')).toBe(
      workObjectMatchKey('http://github.com/ledger/ledger/pull/482')
    );
  });
});

describe('lookalike hosts: a deny-listed name counts anywhere in the host (review nit #8)', () => {
  it('a github.io label in the middle of the host is still a lookalike', () => {
    expect(recogniseWorkObject('https://sub.github.io.evil.com/a/b/pull/1')).toBeUndefined();
    expect(recogniseWorkObject('https://github.io.evil.com/a/b/pull/1')).toBeUndefined();
    expect(recogniseWorkObject('https://pages.gitlab.io.acme.dev/g/p/-/merge_requests/1')).toBe(
      undefined
    );
  });

  it('the documented forge-label trade-off is unchanged', () => {
    // A host whose labels contain an exact `github`/`ghe` label IS a self-hosted forge —
    // including on a domain the label-owner controls (documented at the top of work-objects.ts).
    expect(recogniseWorkObject('https://attacker.github.evil.com/a/b/pull/1')?.kind).toBe('pr');
    expect(recogniseWorkObject('https://github.example.com/a/b/pull/1')?.kind).toBe('pr');
    expect(recogniseWorkObject('https://mygithub.example.com/a/b/pull/1')).toBeUndefined();
  });

  it('the four brief-mandated negatives stay rejected', () => {
    expect(recogniseWorkObject('https://evilgithub.com/a/b/pull/1')).toBeUndefined();
    expect(recogniseWorkObject('https://github.com.evil.io/a/b/pull/1')).toBeUndefined();
    expect(recogniseWorkObject('https://gist.github.com/a/b/pull/1')).toBeUndefined();
    expect(recogniseWorkObject('https://foo.github.io/a/b/pull/1')).toBeUndefined();
  });
});

describe('work-object numbers beyond 2^53 are not recognised (review nit #9)', () => {
  it('two huge PR numbers that round to the same float do not share a key', () => {
    const a = recogniseWorkObject('https://github.com/a/b/pull/99999999999999999999');
    const b = recogniseWorkObject('https://github.com/a/b/pull/100000000000000000000');
    expect(a).toBeUndefined();
    expect(b).toBeUndefined();
  });

  it('the largest safe integer is still a PR', () => {
    expect(recogniseWorkObject('https://github.com/a/b/pull/9007199254740991')?.number).toBe(
      9007199254740991
    );
    expect(recogniseWorkObject('https://github.com/a/b/pull/9007199254740993')).toBeUndefined();
  });

  it('the same guard holds for GitLab, Bitbucket and Netlify previews', () => {
    expect(
      recogniseWorkObject('https://gitlab.com/g/p/-/merge_requests/99999999999999999999')
    ).toBeUndefined();
    expect(
      recogniseWorkObject('https://bitbucket.org/ws/repo/pull-requests/100000000000000000000')
    ).toBeUndefined();
    expect(
      recogniseWorkObject('https://deploy-preview-99999999999999999999--site.netlify.app/')
    ).toBeUndefined();
  });

  it('an ordinary Netlify preview still recognises', () => {
    expect(recogniseWorkObject('https://deploy-preview-42--site.netlify.app/')?.previewOfPr).toBe(
      42
    );
  });
});

describe('workObjectBaseUrl: the reverse lookup for records stored under strict keys', () => {
  const pr = 'https://github.com/ledger/ledger/pull/482';

  it('a GitHub PR sub-page points at the PR base page', () => {
    expect(workObjectBaseUrl(`${pr}/files`)).toBe(pr);
    expect(workObjectBaseUrl(`${pr}/commits/abc1234`)).toBe(pr);
    expect(workObjectBaseUrl('http://github.com/ledger/ledger/pull/482/files')).toBe(
      'http://github.com/ledger/ledger/pull/482'
    );
    expect(workObjectBaseUrl('https://ghe.example.com:8443/x/y/pull/9/files')).toBe(
      'https://ghe.example.com:8443/x/y/pull/9'
    );
  });

  it('the base page maps to itself (the lookup then finds its own record)', () => {
    expect(workObjectBaseUrl(pr)).toBe(pr);
    expect(workObjectBaseUrl(`${pr}?diff=split`)).toBe(pr);
  });

  it('GitLab and Bitbucket sub-pages point at their base pages', () => {
    expect(workObjectBaseUrl('https://gitlab.com/g/sub/p/-/merge_requests/482/diffs')).toBe(
      'https://gitlab.com/g/sub/p/-/merge_requests/482'
    );
    expect(workObjectBaseUrl('https://bitbucket.org/ws/repo/pull-requests/7/commits')).toBe(
      'https://bitbucket.org/ws/repo/pull-requests/7'
    );
  });

  it('issues and non-collapsible work objects have no sub-page base to reconstruct', () => {
    // An issue URL has no sub-page collapse: its strict key IS the identity.
    expect(workObjectBaseUrl('https://github.com/ledger/ledger/issues/9')).toBe(
      'https://github.com/ledger/ledger/issues/9'
    );
    expect(workObjectBaseUrl('https://github.com/ledger/ledger/actions/runs/1')).toBeUndefined();
    expect(workObjectBaseUrl('https://example.com/page')).toBeUndefined();
    expect(workObjectBaseUrl('not a url')).toBeUndefined();
  });

  it('honours the provider switches (§7.9): a switched-off provider has no identity', () => {
    expect(workObjectBaseUrl(`${pr}/files`, { providers: { github: false } })).toBeUndefined();
    expect(workObjectBaseUrl(`${pr}/files`, { providers: { github: true } })).toBe(pr);
  });
});

describe('workObjectBaseUrls: every base sharing a matchKey (review R2 issue↔PR nit)', () => {
  const pr = 'https://github.com/ledger/ledger/pull/482';
  const issue = 'https://github.com/ledger/ledger/issues/482';

  it('GitHub issues and PRs of one number share BOTH bases, like the engine’s matchKey', () => {
    // The engine collapses `/issues/482` and `/pull/482` to one matchKey (shared number
    // space), so the read side must answer for either form from either URL.
    expect(workObjectMatchKey(issue)).toBe(workObjectMatchKey(pr));
    expect(workObjectBaseUrls(pr)).toEqual([pr, issue]);
    expect(workObjectBaseUrls(issue)).toEqual([issue, pr]);
    expect(workObjectBaseUrls(`${pr}/files`)).toEqual([pr, issue]);
    expect(workObjectBaseUrls(`${issue}?focused-notice=true`)).toEqual([issue, pr]);
    expect([...workObjectBaseUrls(issue)].sort()).toEqual([...workObjectBaseUrls(pr)].sort());
  });

  it('keeps scheme and port (strict-key parity) in both bases', () => {
    expect(workObjectBaseUrls('http://github.com/ledger/ledger/pull/482/files')).toEqual([
      'http://github.com/ledger/ledger/pull/482',
      'http://github.com/ledger/ledger/issues/482',
    ]);
    expect(workObjectBaseUrls('https://ghe.example.com:8443/x/y/pull/9/files')).toEqual([
      'https://ghe.example.com:8443/x/y/pull/9',
      'https://ghe.example.com:8443/x/y/issues/9',
    ]);
  });

  it('single-number-space providers yield exactly their own base', () => {
    expect(workObjectBaseUrls('https://gitlab.com/g/sub/p/-/merge_requests/482/diffs')).toEqual([
      'https://gitlab.com/g/sub/p/-/merge_requests/482',
    ]);
    // GitLab issues and MRs have separate number spaces (`#` vs `!` keys): no cross-lookup.
    expect(workObjectBaseUrls('https://gitlab.com/g/p/-/issues/482')).toEqual([
      'https://gitlab.com/g/p/-/issues/482',
    ]);
    expect(workObjectBaseUrls('https://bitbucket.org/ws/repo/pull-requests/7/commits')).toEqual([
      'https://bitbucket.org/ws/repo/pull-requests/7',
    ]);
  });

  it('non-collapsible URLs and switched-off providers have no bases', () => {
    expect(workObjectBaseUrls('https://github.com/ledger/ledger/actions/runs/1')).toEqual([]);
    expect(workObjectBaseUrls('https://example.com/page')).toEqual([]);
    expect(workObjectBaseUrls('not a url')).toEqual([]);
    expect(workObjectBaseUrls(`${pr}/files`, { providers: { github: false } })).toEqual([]);
    expect(workObjectBaseUrls(`${pr}/files`, { providers: { github: true } })).toEqual([pr, issue]);
  });
});

describe('workObjectMatchKey: provider switches (§7.9, review finding #3)', () => {
  it('a switched-off provider has no match key, so its sub-pages never collapse', () => {
    expect(
      workObjectMatchKey('https://github.com/a/b/pull/1/files', { providers: { github: false } })
    ).toBeUndefined();
    expect(
      workObjectMatchKey('https://gitlab.com/g/p/-/merge_requests/1/diffs', {
        providers: { github: false },
      })
    ).toBeDefined(); // other providers are unaffected
  });

  it('absent or true means on', () => {
    expect(workObjectMatchKey('https://github.com/a/b/pull/1', {})).toBeDefined();
    expect(workObjectMatchKey('https://github.com/a/b/pull/1')).toBeDefined();
  });
});
