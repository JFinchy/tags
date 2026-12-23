import { extractTicketKeys } from './ticket-key.js';

/**
 * Work-object recognition (reset proposal §7.17, Tier 0): URL and title only, no sign-in, no
 * extra permission. Every provider pattern below is pinned by a table test in
 * `work-objects.test.ts` — the spec's formats are "from memory, verify each with a table test".
 *
 * Host matching is deliberately strict, because lookalike hosts are the attack surface:
 *
 *  - the public host itself and its subdomains (`github.com`, `*.atlassian.net`);
 *  - for the self-hostable forges (GitHub, GitLab, Bitbucket), a host whose DNS labels contain
 *    an exact `github`/`ghe`, `gitlab` or `bitbucket` label (`ghe.example.com`,
 *    `gitlab.acme.dev`), which is how GitHub Enterprise and GitLab self-hosting show up;
 *  - public lookalikes are denied outright (`*.github.io`, `*.githubusercontent.com`,
 *    `*.gitlab.io`, `*.bitbucket.io`), as is a host that merely STARTS with a public host
 *    (`github.com.evil.io`), and known non-project subdomains of github.com (`gist.`, `docs.`,
 *    `api.`, …). `evilgithub.com` never matches because no label equals `github`.
 *
 * Limits (documented, Tier 1 fixes some): a self-hosted Sentry at a plain domain is not
 * recognised; Vercel previews have no PR number in the URL; a GHE host such as `git.acme.com`
 * with no `github`/`ghe` label needs a Sites rule with `autoTags` instead.
 */

export type WorkProvider =
  | 'github'
  | 'gitlab'
  | 'bitbucket'
  | 'jira'
  | 'linear'
  | 'shortcut'
  | 'asana'
  | 'sentry'
  | 'vercel'
  | 'netlify'
  | 'custom';

export type WorkKind =
  | 'pr'
  | 'issue'
  | 'mr'
  | 'run'
  | 'commit'
  | 'compare'
  | 'repo'
  | 'ticket'
  | 'story'
  | 'task'
  | 'sentry-issue'
  | 'preview';

export interface WorkObject {
  provider: WorkProvider;
  kind: WorkKind;
  /**
   * The derived key (§7.17): `gh:{owner}/{repo}#{n}` (PRs and issues share one number space),
   * `gl:{project}!{n}`, `bb:{ws}/{repo}#{n}`, `KEY-123`, `sentry:{id}`, the run id, the short
   * sha, the compare range, `gh:{owner}/{repo}` for a repo home, `shortcut:{id}` / `asana:{id}`,
   * `netlify:{site}#{n}`, `vercel:{hostname}`.
   */
  key: string;
  /** Chip label: `PR #482 · tags`, `ENG-142`, `Run 1234567890`, … (mockup format). */
  displayKey: string;
  /** The host the object was recognised on (carried into `matchKey`, so two GHE instances differ). */
  host: string;
  /**
   * "One PR = one page" identity (§7.17): equal for every sub-page of the same object, and
   * never equal to a normalised URL. `undefined` when the object has no sub-page collapse
   * (runs, commits, repos, previews, tickets).
   */
  matchKey?: string;
  /**
   * The base page URL the `matchKey` stands for (`…/pull/482/files` → `…/pull/482`), scheme
   * and port kept: the reverse lookup for page records stored under strict keys (§7.17
   * first-cut; see `workObjectBaseUrl`). Set whenever `matchKey` is.
   */
  baseUrl?: string;
  /**
   * A second base page sharing this object's `matchKey` — GitHub numbers issues and PRs in one
   * space, so `/issues/N` and `/pull/N` are one page and both bases answer for either URL
   * (review R2). `undefined` when `baseUrl` is the only base (every other provider).
   */
  altBaseUrl?: string;
  /** `owner/repo` (GitHub, Bitbucket `ws/repo`), full path including subgroups (GitLab). */
  repo?: string;
  /** PR / MR / issue / preview number. */
  number?: number;
  /** The ticket key for tickets (also `key`). */
  ticketKey?: string;
  /** The PR a Netlify preview deploys (`deploy-preview-{n}--…`); Vercel cannot say at Tier 0. */
  previewOfPr?: number;
  /** Path after the object's base page (`files`, `commits/abc`, …); the badge on a chip. */
  subPage?: string;
  /** Where a custom ticket key came from. */
  source?: 'url' | 'title';
}

export interface RecogniseOptions {
  /** Allowlisted prefixes for custom ticket keys (`ENG`, `OPS`). Empty = no custom tickets. */
  prefixes?: readonly string[];
  /** Per-provider switches (§7.9). A provider absent from the record defaults to on. */
  providers?: Partial<Record<WorkProvider, boolean>>;
}

const isOn = (options: RecogniseOptions | undefined, provider: WorkProvider): boolean =>
  options?.providers?.[provider] !== false;

const parseHttpUrl = (url: string): URL | undefined => {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u : undefined;
  } catch {
    return undefined;
  }
};

const segmentsOf = (pathname: string): string[] => pathname.split('/').filter((s) => s.length > 0);

/**
 * The "one PR = one page" identity: scheme and (non-default) port included, exactly as the
 * strict keys in `normalizeUrlForMatch` keep them (§7.16 rule 7) — so `http://` vs `https://`
 * and `:8443` vs plain stay distinct pages whatever the collapse does. The `work:` prefix
 * means the key can never equal a normalised URL.
 */
const workMatchKey = (u: URL, key: string): string => `work:${u.protocol}//${u.host}|${key}`;

const isDigits = (s: string | undefined): boolean => s !== undefined && /^\d+$/.test(s);

/** GitHub owner: letters, digits and hyphens (`.github` the org is a documented miss). */
const isOwner = (s: string): boolean => /^[A-Za-z0-9][A-Za-z0-9-]*$/.test(s);
/** Repo names may also carry dots and underscores. */
const isRepoName = (s: string): boolean => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(s);

/**
 * First path segments GitHub reserves, so `/settings/profile` and `/topics/typescript` are not
 * mistaken for `{owner}/{repo}`. A segment here can never be an owner.
 */
const GITHUB_RESERVED = new Set([
  'about',
  'account',
  'actions',
  'apps',
  'assets',
  'blog',
  'blob',
  'branches',
  'check',
  'checks',
  'codespaces',
  'collections',
  'commit',
  'commits',
  'compare',
  'contact',
  'customer-stories',
  'dashboard',
  'education',
  'enterprise',
  'events',
  'explore',
  'features',
  'files',
  'gist',
  'gists',
  'git-guides',
  'graphs',
  'issues',
  'join',
  'leadership',
  'login',
  'market',
  'marketplace',
  'mobile',
  'network',
  'new',
  'notifications',
  'orgs',
  'organizations',
  'premium',
  'pricing',
  'pull',
  'pulls',
  'pulse',
  'raw',
  'readme',
  'releases',
  'runs',
  'search',
  'security',
  'sessions',
  'settings',
  'site',
  'sites',
  'sponsor',
  'sponsors',
  'stars',
  'student',
  'tags',
  'teams',
  'topics',
  'tree',
  'trending',
  'users',
  'wiki',
]);

/** Subdomains of github.com that are content hosts, not project hosts. */
const GITHUB_SUBDOMAIN_DENY = [
  'api.github.com',
  'classroom.github.com',
  'docs.github.com',
  'education.github.com',
  'gist.github.com',
  'marketplace.github.com',
  'partner.github.com',
  'resources.github.com',
  'support.github.com',
];

/** Public hosts a lookalike may not pretend to be (matched at a label boundary). */
const LOOKALIKE_DENY = [
  'github.io',
  'githubusercontent.com',
  'github.blog',
  'gitlab.io',
  'bitbucket.io',
];

/** Whether `hostname` is the real provider host, a subdomain of it, or a self-hosted forge. */
function hostMatches(
  hostname: string,
  publicHost: string,
  /** DNS labels that mark a self-hosted instance (`ghe.example.com` counts as GitHub). */
  forgeLabels: readonly string[] = []
): boolean {
  const host = hostname.toLowerCase();
  if (host === publicHost || host.endsWith(`.${publicHost}`)) {
    if (publicHost === 'github.com' && GITHUB_SUBDOMAIN_DENY.includes(host)) return false;
    return true;
  }
  for (const deny of LOOKALIKE_DENY) {
    // Anywhere at a label boundary — `github.io.evil.com` and `sub.github.io.evil.com` are
    // lookalikes just like `*.github.io`, and must never reach the forge-label check below.
    if (
      host === deny ||
      host.endsWith(`.${deny}`) ||
      host.startsWith(`${deny}.`) ||
      host.includes(`.${deny}.`)
    ) {
      return false;
    }
  }
  // `github.com.evil.io` starts with the public host plus a dot: never the real thing.
  if (host.startsWith(`${publicHost}.`)) return false;
  const labels = host.split('.');
  return forgeLabels.some((label) => labels.includes(label));
}

const ticketKeyShape = (s: string): string | undefined => {
  const m = /^([A-Za-z][A-Za-z0-9]{0,15})-(\d+)$/.exec(s);
  if (!m) return undefined;
  return `${m[1].toUpperCase()}-${m[2]}`;
};

/** The `{owner}/{repo}` base of a GitHub path, when both segments are plausible. */
function githubRepoPath(s: readonly string[]): string | undefined {
  if (s.length < 2 || !isOwner(s[0]) || !isRepoName(s[1])) return undefined;
  return `${s[0]}/${s[1]}`;
}

/** A numbered GitHub object (PR, issue): the number space they share (§7.17). */
function githubNumbered(
  u: URL,
  s: readonly string[],
  repoPath: string,
  kind: 'pr' | 'issue',
  pathSegment: string
): WorkObject | undefined {
  if (s.length < 4 || s[2] !== pathSegment || !isDigits(s[3])) return undefined;
  const number = Number(s[3]);
  // Beyond 2^53 distinct numbers round to one float: a forged URL must never share a key.
  if (!Number.isSafeInteger(number)) return undefined;
  const sub = s.slice(4).join('/');
  const key = `gh:${repoPath}#${number}`;
  const label = kind === 'pr' ? `PR #${number}` : `Issue #${number}`;
  return {
    provider: 'github',
    kind,
    key,
    displayKey: `${label} · ${s[1]}`,
    host: u.hostname,
    matchKey: workMatchKey(u, key),
    baseUrl: `${u.origin}/${s.slice(0, 4).join('/')}`,
    // One number space for issues and PRs: the other form's base shares the matchKey, so the
    // read side must answer for it too (review R2 issue↔PR nit).
    altBaseUrl: `${u.origin}/${s[0]}/${s[1]}/${kind === 'pr' ? 'issues' : 'pull'}/${s[3]}`,
    repo: repoPath,
    number,
    ...(sub ? { subPage: sub } : {}),
  };
}

function githubRun(u: URL, s: readonly string[], repoPath: string): WorkObject | undefined {
  if (s.length < 5 || s[2] !== 'actions' || s[3] !== 'runs' || !isDigits(s[4])) return undefined;
  const sub = s.slice(5).join('/');
  return {
    provider: 'github',
    kind: 'run',
    key: s[4],
    displayKey: `Run ${s[4]}`,
    host: u.hostname,
    repo: repoPath,
    ...(sub ? { subPage: sub } : {}),
  };
}

function githubCommit(u: URL, s: readonly string[], repoPath: string): WorkObject | undefined {
  if (s.length !== 4 || s[2] !== 'commit' || !/^[0-9a-fA-F]{7,40}$/.test(s[3])) return undefined;
  const short = s[3].slice(0, 7).toLowerCase();
  return {
    provider: 'github',
    kind: 'commit',
    key: short,
    displayKey: `Commit ${short}`,
    host: u.hostname,
    repo: repoPath,
  };
}

function githubCompare(u: URL, s: readonly string[], repoPath: string): WorkObject | undefined {
  if (s.length !== 4 || s[2] !== 'compare') return undefined;
  const range = s[3];
  if (!(/^(.+)\.\.\.(.+)$/.test(range) || /^(.+)\.\.(.+)$/.test(range))) return undefined;
  return {
    provider: 'github',
    kind: 'compare',
    key: range,
    displayKey: `Compare ${range}`,
    host: u.hostname,
    repo: repoPath,
  };
}

function githubRepoHome(u: URL, s: readonly string[], repoPath: string): WorkObject | undefined {
  // `/{owner}/{repo}` exactly (a reserved first segment was already rejected in matchGithub).
  if (s.length !== 2) return undefined;
  return {
    provider: 'github',
    kind: 'repo',
    key: `gh:${repoPath}`,
    displayKey: repoPath,
    host: u.hostname,
    repo: repoPath,
  };
}

function matchGithub(u: URL, options: RecogniseOptions | undefined): WorkObject | undefined {
  if (!isOn(options, 'github')) return undefined;
  if (!hostMatches(u.hostname, 'github.com', ['github', 'ghe'])) return undefined;
  const s = segmentsOf(u.pathname);
  // A reserved first segment is a github.com route (`/settings/profile`, `/topics/x`), never an
  // owner, so it can be neither a repo home nor anything under one.
  if (s.length > 0 && GITHUB_RESERVED.has(s[0].toLowerCase())) return undefined;
  const repoPath = githubRepoPath(s);
  if (repoPath === undefined) return undefined;
  if (s.length === 2) return githubRepoHome(u, s, repoPath);
  return (
    githubNumbered(u, s, repoPath, 'pr', 'pull') ??
    githubNumbered(u, s, repoPath, 'issue', 'issues') ??
    githubRun(u, s, repoPath) ??
    githubCommit(u, s, repoPath) ??
    githubCompare(u, s, repoPath)
  );
}

function matchGitlab(u: URL, options: RecogniseOptions | undefined): WorkObject | undefined {
  if (!isOn(options, 'gitlab')) return undefined;
  if (!hostMatches(u.hostname, 'gitlab.com', ['gitlab'])) return undefined;
  const s = segmentsOf(u.pathname);
  // The `/-/` namespace separator is one path segment (`-`); a group name can never be `-`.
  const dash = s.indexOf('-');
  if (dash < 1) return undefined;
  const project = s.slice(0, dash).join('/');
  const rest = s.slice(dash + 1);
  if (rest.length < 2 || !isDigits(rest[1])) return undefined;
  const number = Number(rest[1]);
  if (!Number.isSafeInteger(number)) return undefined; // 2^53 precision: never a shared key
  const sub = rest.slice(2).join('/');
  const name = rest[0];
  if (name === 'merge_requests') {
    return {
      provider: 'gitlab',
      kind: 'mr',
      key: `gl:${project}!${number}`,
      displayKey: `MR !${number} · ${project.split('/').pop() ?? project}`,
      host: u.hostname,
      matchKey: workMatchKey(u, `gl:${project}!${number}`),
      baseUrl: `${u.origin}/${project}/-/merge_requests/${number}`,
      repo: project,
      number,
      ...(sub ? { subPage: sub } : {}),
    };
  }
  if (name === 'issues') {
    return {
      provider: 'gitlab',
      kind: 'issue',
      key: `gl:${project}#${number}`,
      displayKey: `Issue #${number} · ${project.split('/').pop() ?? project}`,
      host: u.hostname,
      matchKey: workMatchKey(u, `gl:${project}#${number}`),
      baseUrl: `${u.origin}/${project}/-/issues/${number}`,
      repo: project,
      number,
      ...(sub ? { subPage: sub } : {}),
    };
  }
  return undefined;
}

function matchBitbucket(u: URL, options: RecogniseOptions | undefined): WorkObject | undefined {
  if (!isOn(options, 'bitbucket')) return undefined;
  if (!hostMatches(u.hostname, 'bitbucket.org', ['bitbucket'])) return undefined;
  const s = segmentsOf(u.pathname);
  if (
    s.length < 4 ||
    s[2] !== 'pull-requests' ||
    !isDigits(s[3]) ||
    !isOwner(s[0]) ||
    !isRepoName(s[1])
  ) {
    return undefined;
  }
  const number = Number(s[3]);
  if (!Number.isSafeInteger(number)) return undefined; // 2^53 precision: never a shared key
  const sub = s.slice(4).join('/');
  const repoPath = `${s[0]}/${s[1]}`;
  return {
    provider: 'bitbucket',
    kind: 'pr',
    key: `bb:${repoPath}#${number}`,
    displayKey: `PR #${number} · ${s[1]}`,
    host: u.hostname,
    matchKey: workMatchKey(u, `bb:${repoPath}#${number}`),
    baseUrl: `${u.origin}/${repoPath}/pull-requests/${number}`,
    repo: repoPath,
    number,
    ...(sub ? { subPage: sub } : {}),
  };
}

function matchJira(u: URL, options: RecogniseOptions | undefined): WorkObject | undefined {
  if (!isOn(options, 'jira')) return undefined;
  if (!u.hostname.toLowerCase().endsWith('.atlassian.net')) return undefined;
  const s = segmentsOf(u.pathname);
  let key: string | undefined;
  if (s[0] === 'browse' && s[1] !== undefined) key = ticketKeyShape(s[1]);
  key ??= ticketKeyShape(u.searchParams.get('selectedIssue') ?? '');
  if (key === undefined) return undefined;
  return {
    provider: 'jira',
    kind: 'ticket',
    key,
    displayKey: key,
    host: u.hostname,
    ticketKey: key,
    ...(s[0] === 'browse' && s.slice(2).length > 0 ? { subPage: s.slice(2).join('/') } : {}),
  };
}

function matchLinear(u: URL, options: RecogniseOptions | undefined): WorkObject | undefined {
  if (!isOn(options, 'linear')) return undefined;
  const host = u.hostname.toLowerCase();
  if (host !== 'linear.app' && !host.endsWith('.linear.app')) return undefined;
  const s = segmentsOf(u.pathname);
  if (s.length < 3 || s[1] !== 'issue') return undefined;
  const key = ticketKeyShape(s[2]);
  if (key === undefined) return undefined;
  const sub = s.slice(3).join('/');
  return {
    provider: 'linear',
    kind: 'ticket',
    key,
    displayKey: key,
    host: u.hostname,
    ticketKey: key,
    ...(sub ? { subPage: sub } : {}),
  };
}

function matchShortcut(u: URL, options: RecogniseOptions | undefined): WorkObject | undefined {
  if (!isOn(options, 'shortcut')) return undefined;
  const host = u.hostname.toLowerCase();
  if (host !== 'app.shortcut.com' && !host.endsWith('.app.shortcut.com')) return undefined;
  const s = segmentsOf(u.pathname);
  if (s.length < 3 || s[1] !== 'story' || !isDigits(s[2])) return undefined;
  const sub = s.slice(3).join('/');
  return {
    provider: 'shortcut',
    kind: 'story',
    key: `shortcut:${s[2]}`,
    displayKey: s[2],
    host: u.hostname,
    ...(sub ? { subPage: sub } : {}),
  };
}

function matchAsana(u: URL, options: RecogniseOptions | undefined): WorkObject | undefined {
  if (!isOn(options, 'asana')) return undefined;
  const host = u.hostname.toLowerCase();
  if (host !== 'app.asana.com' && !host.endsWith('.app.asana.com')) return undefined;
  const s = segmentsOf(u.pathname);
  // Task URLs are `app.asana.com/0/{project}/{task}` or `/0/0/{task}`; `/0/{project}` is a
  // project board and is deliberately not a task.
  if (s.length !== 3 || s[0] !== '0' || !isDigits(s[1]) || !isDigits(s[2])) return undefined;
  return {
    provider: 'asana',
    kind: 'task',
    key: `asana:${s[2]}`,
    displayKey: s[2],
    host: u.hostname,
  };
}

function matchSentry(u: URL, options: RecogniseOptions | undefined): WorkObject | undefined {
  if (!isOn(options, 'sentry')) return undefined;
  const host = u.hostname.toLowerCase();
  if (!host.endsWith('.sentry.io')) return undefined;
  const s = segmentsOf(u.pathname);
  if (s[0] !== 'issues' || !isDigits(s[1])) return undefined;
  return {
    provider: 'sentry',
    kind: 'sentry-issue',
    key: `sentry:${s[1]}`,
    displayKey: `sentry:${s[1]}`,
    host: u.hostname,
  };
}

function matchNetlify(u: URL, options: RecogniseOptions | undefined): WorkObject | undefined {
  if (!isOn(options, 'netlify')) return undefined;
  const host = u.hostname.toLowerCase();
  if (!host.endsWith('.netlify.app')) return undefined;
  const m = /^deploy-preview-(\d+)--(.+)$/.exec(host.slice(0, -'.netlify.app'.length));
  if (!m) return undefined;
  const number = Number(m[1]);
  if (!Number.isSafeInteger(number)) return undefined; // 2^53 precision: never a shared key
  return {
    provider: 'netlify',
    kind: 'preview',
    key: `netlify:${m[2]}#${number}`,
    displayKey: `Netlify preview · PR #${number}`,
    host: u.hostname,
    number,
    previewOfPr: number,
  };
}

function matchVercel(u: URL, options: RecogniseOptions | undefined): WorkObject | undefined {
  if (!isOn(options, 'vercel')) return undefined;
  const host = u.hostname.toLowerCase();
  if (!host.endsWith('.vercel.app')) return undefined;
  const base = host.slice(0, -'.vercel.app'.length);
  // Production hosts are `{project}` or `{project}-{team}` (one or two dash segments); previews
  // carry a deployment hash, so three or more segments read as a preview. A team slug with its
  // own dash can therefore read as a preview — a documented Tier 0 limit (the Tier 1
  // deployments API settles it). The PR number is not in the URL at all.
  if (base.length === 0 || base.split('-').length < 3) return undefined;
  return {
    provider: 'vercel',
    kind: 'preview',
    key: `vercel:${host}`,
    displayKey: 'Vercel preview',
    host: u.hostname,
  };
}

const URL_MATCHERS = [
  matchGithub,
  matchGitlab,
  matchBitbucket,
  matchJira,
  matchLinear,
  matchShortcut,
  matchAsana,
  matchSentry,
  matchNetlify,
  matchVercel,
];

/**
 * The work object a page is (§7.17): the URL first — a provider page wins over any key in the
 * title — then an allowlisted ticket key in the title, then one in the URL. `undefined` when
 * the page is not a work object. `options.providers` switches providers off; `options.prefixes`
 * is the learned/manual prefix allowlist for custom keys (§7.9 "Ticket key prefixes").
 */
export function recogniseWorkObject(
  url: string,
  title?: string,
  options?: RecogniseOptions
): WorkObject | undefined {
  const u = parseHttpUrl(url);
  if (u) {
    for (const matcher of URL_MATCHERS) {
      const hit = matcher(u, options);
      if (hit) return hit;
    }
  }
  if (!isOn(options, 'custom') || options?.prefixes === undefined) return undefined;
  const prefixes = options.prefixes;
  const fromTitle = title !== undefined ? extractTicketKeys(title, prefixes)[0] : undefined;
  const key = fromTitle ?? (u ? extractTicketKeys(u.href, prefixes)[0] : undefined);
  if (key === undefined) return undefined;
  return {
    provider: 'custom',
    kind: 'ticket',
    key,
    displayKey: key,
    host: u?.hostname ?? '',
    ticketKey: key,
    source: fromTitle !== undefined ? 'title' : 'url',
  };
}

/**
 * The "one PR = one page" key (§7.17): every sub-page of the same provider object yields the
 * same string, so duplicates, Shelf and "jump to open" can treat `/pull/482`,
 * `/pull/482/files` and `/pull/482/commits` as one page. `undefined` when the URL is not a
 * collapsible work object — callers then fall back to `normalizeUrlForMatch`, so hash routes
 * and significant queries keep their §7.16 rule 7 identity. `options.providers` switches
 * providers off (§7.9): a collapsed-off provider has no key, so its sub-pages stay distinct.
 * The `work:` prefix means the key can never equal a normalised URL.
 */
export function workObjectMatchKey(url: string, options?: RecogniseOptions): string | undefined {
  const u = parseHttpUrl(url);
  if (!u) return undefined;
  for (const matcher of URL_MATCHERS) {
    const hit = matcher(u, options);
    if (hit?.matchKey !== undefined) return hit.matchKey;
  }
  return undefined;
}

/**
 * The reverse of `workObjectMatchKey` (§7.17 first-cut, "one PR = one page"): the base page
 * URL a collapsible work object belongs to — `…/pull/482/files` → `…/pull/482` — with scheme
 * and port kept, so `normalisedKey` of the result is a strict key pages are stored under. The
 * base URL itself maps to itself; a non-collapsible URL (runs, commits, plain pages) has no
 * base to reconstruct and yields `undefined`. This maps a URL to ITS OWN form's base: identity
 * lookups that must span the shared issue/PR number space use `workObjectBaseUrls`.
 * `options.providers` switches providers off (§7.9): a switched-off provider has no identity
 * to look up.
 */
export function workObjectBaseUrl(url: string, options?: RecogniseOptions): string | undefined {
  const u = parseHttpUrl(url);
  if (!u) return undefined;
  for (const matcher of URL_MATCHERS) {
    const hit = matcher(u, options);
    if (hit?.matchKey !== undefined) return hit.baseUrl;
  }
  return undefined;
}

/**
 * EVERY base page URL that shares `url`'s `workObjectMatchKey` — the read side's reverse of
 * the collapse (§7.17), which `pageIdentityKeys` keys page records by. Usually one base (the
 * object's own); GitHub's shared issue/PR number space has two, because the engine collapses
 * `/issues/N` and `/pull/N` to one matchKey and the read side must not split them apart
 * (review R2). Own base first, then the alternate, both with scheme and port kept.
 * `[]` when the URL has no collapsible identity or its provider is switched off (§7.9).
 */
export function workObjectBaseUrls(url: string, options?: RecogniseOptions): string[] {
  const u = parseHttpUrl(url);
  if (!u) return [];
  for (const matcher of URL_MATCHERS) {
    const hit = matcher(u, options);
    if (hit?.matchKey !== undefined) {
      return [hit.baseUrl, hit.altBaseUrl].filter((b): b is string => b !== undefined);
    }
  }
  return [];
}
