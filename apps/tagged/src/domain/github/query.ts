import { extractTicketKeys } from '@tag-manager/url';
import type { GraphqlError, Reply } from './client';
import { itemKey, itemUrl, privateItem, validRepo } from './ref';
import type { ChecksState, GithubItem, ItemRef, ItemState } from './types';

/** Items per batch: each costs a few nodes, far below GitHub's 500,000 limit. */
export const MAX_BATCH = 40;
export const MAX_QUEUE = 20;
const QUEUE_SEARCH = 'is:open is:pr review-requested:@me archived:false';

export const VIEWER_QUERY = 'query TaggedViewer { viewer { login } }';

const fields = `__typename
  ... on PullRequest {
    title state isDraft mergedAt closedAt headRefName headRefOid body
    commits(last: 1) { nodes { commit {
      oid
      statusCheckRollup { state }
      deployments(last: 5) { nodes { latestStatus { state environmentUrl } } }
    } } }
  }
  ... on Issue { issueTitle: title issueState: state closedAt }`;

/** One document for the whole batch. Every user-derived string travels as a variable. */
export function buildBatch(
  refs: readonly ItemRef[],
  queue: boolean
): { query: string; variables: Record<string, unknown> } {
  const params: string[] = [];
  const parts: string[] = [];
  const variables: Record<string, unknown> = {};
  refs.forEach((ref, i) => {
    const [owner, name] = ref.repo.split('/');
    params.push(`$o${i}: String!`, `$n${i}: String!`, `$i${i}: Int!`);
    variables[`o${i}`] = owner;
    variables[`n${i}`] = name;
    variables[`i${i}`] = ref.number;
    parts.push(`r${i}: repository(owner: $o${i}, name: $n${i}) {
  nameWithOwner
  item: issueOrPullRequest(number: $i${i}) { ${fields} }
}`);
  });
  if (queue) {
    params.push('$queue: String!');
    variables.queue = QUEUE_SEARCH;
    parts.push(`queue: search(query: $queue, type: ISSUE, first: ${MAX_QUEUE}) {
  nodes { ... on PullRequest { number title isDraft repository { nameWithOwner } } }
}`);
  }
  const head = params.length > 0 ? `(${params.join(', ')})` : '';
  return { query: `query TaggedBatch${head} {\n${parts.join('\n')}\n}`, variables };
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | undefined =>
  typeof v === 'object' && v !== null ? (v as Obj) : undefined;
const text = (v: unknown) => (typeof v === 'string' ? v : '');
const time = (v: unknown) => {
  const at = Date.parse(text(v));
  return Number.isFinite(at) ? at : undefined;
};
const list = (v: unknown): Obj[] => {
  const nodes = obj(v)?.nodes;
  return Array.isArray(nodes) ? nodes.map(obj).filter((n): n is Obj => n !== undefined) : [];
};

const CHECKS: Record<string, ChecksState> = {
  FAILURE: 'failing',
  ERROR: 'failing',
  PENDING: 'pending',
  EXPECTED: 'pending',
};

function previewOf(commit: Obj, isPrivate: (url: string) => boolean): string | undefined {
  for (const node of list(commit.deployments).reverse()) {
    const status = obj(node.latestStatus);
    if (status?.state !== 'SUCCESS') continue;
    try {
      const url = new URL(text(status.environmentUrl));
      if (url.protocol === 'https:' && !url.username && !url.password && !isPrivate(url.href)) {
        return url.href;
      }
    } catch {
      // Not an address.
    }
  }
  return undefined;
}

const MAX_LINKS = 20;
/** Written by the repository's template, not by a person: comments, and pictures. */
const NOT_SAID = /<!--[\s\S]*?-->|!\[[^\]]*\]\([^)]*\)|<img[^>]*>/g;
const CLOSES = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+$/i;

/** The pages a description links to, and which of them it says it closes. */
export function linksIn(
  body: string,
  repo: string,
  isPrivate: (url: string) => boolean
): { links: string[]; closes: string[] } {
  const said = body.replace(NOT_SAID, ' ');
  const links = new Set<string>();
  const closes = new Set<string>();
  const found =
    /https:\/\/[^\s<>()[\]"'`|]+|(?<![\w/#&])((?:[\w.-]+\/[\w.-]+)?)#(\d{1,9})(?![\w-])/g;
  for (const m of said.matchAll(found)) {
    if (links.size >= MAX_LINKS) break;
    const named = m[1] || repo;
    if (m[2] !== undefined && !validRepo(named)) continue;
    try {
      const url = new URL(
        m[2] === undefined
          ? m[0].replace(/[.,;:!?*_~]+$/, '')
          : itemUrl(named, Number(m[2]), 'issue')
      );
      // A signed address would be a secret, and a picture is not a page.
      if (url.username || url.password || /(^|\.)githubusercontent\.com$/.test(url.hostname))
        continue;
      if (/^\/user-attachments\//.test(url.pathname) || isPrivate(url.href)) continue;
      if (url.href.length > 2000) continue;
      links.add(url.href);
      if (CLOSES.test(said.slice(Math.max(0, m.index - 20), m.index))) closes.add(url.href);
    } catch {
      // Not an address.
    }
  }
  return { links: [...links], closes: [...closes] };
}

export interface ParseContext {
  now: number;
  prefixes: readonly string[];
  isPrivate: (url: string) => boolean;
}

function pullRequest(
  node: Obj,
  errors: GraphqlError[],
  c: ParseContext,
  repo: string
): Partial<GithubItem> {
  const state: ItemState =
    node.state === 'MERGED'
      ? 'merged'
      : node.state === 'CLOSED'
        ? 'closed'
        : node.isDraft === true
          ? 'draft'
          : 'open';
  const commit = obj(list(node.commits)[0]?.commit);
  // After a force-push the commit list can lag behind the head: those checks are not this code's.
  const head = commit && commit.oid === node.headRefOid ? commit : undefined;
  const refused = (field: string) =>
    errors.some((e) => e.path?.includes(field) || e.path?.at(-1) === 'commits');
  const rollup = head && !refused('statusCheckRollup') ? obj(head.statusCheckRollup) : undefined;
  const checks = CHECKS[text(rollup?.state)];
  const preview = head && !refused('deployments') ? previewOf(head, c.isPrivate) : undefined;
  // Branches are usually lower-case (`eng-142-fix`); ticket keys are not.
  const branch = text(node.headRefName).replace(/[/_]/g, ' ').toUpperCase();
  const body = text(node.body).slice(0, 20_000);
  const { links, closes } = linksIn(body, repo, c.isPrivate);
  const tickets = extractTicketKeys([branch, text(node.title), body].join('\n'), c.prefixes);
  const mergedAt = time(node.mergedAt);
  const closedAt = time(node.closedAt);
  return {
    kind: 'pr',
    state,
    ...(mergedAt === undefined ? {} : { mergedAt }),
    ...(closedAt === undefined ? {} : { closedAt }),
    ...(checks && (state === 'open' || state === 'draft') ? { checks } : {}),
    ...(preview ? { preview } : {}),
    ...(tickets.length > 0 ? { tickets: tickets.slice(0, 10) } : {}),
    ...(links.length > 0 ? { links } : {}),
    ...(closes.length > 0 ? { closes } : {}),
  };
}

/** Still possibly waiting for review: not merged, closed, moved or out of reach. */
export const canWait = (item: Partial<GithubItem>) =>
  !item.movedTo && !item.unavailable && item.state !== 'merged' && item.state !== 'closed';

/** What a row read again keeps of its place in the queue; only a search decides the rest. */
function queuedBefore(before: GithubItem | undefined, now: Partial<GithubItem>) {
  if (!before?.queue || !canWait(now)) return {};
  const { queuedAt, queueUnsure } = before;
  return { queue: true, queuedAt, queueUnsure };
}

/**
 * The rows one reply gives for `refs`. `old` supplies what a row keeps when this attempt failed for
 * that item alone; a row with no access or a new home keeps nothing that could read as current.
 */
export function parseItems(
  reply: Extract<Reply, { ok: true }>,
  refs: readonly ItemRef[],
  old: ReadonlyMap<string, GithubItem>,
  c: ParseContext
): GithubItem[] {
  return refs.map((ref, i) => {
    const alias = `r${i}`;
    const errors = reply.errors.filter((e) => e.path?.[0] === alias);
    const repo = obj(reply.data[alias]);
    const node = obj(repo?.item);
    const bare: GithubItem = { ...ref, fetchedAt: c.now };
    const moved = text(repo?.nameWithOwner);
    if (validRepo(moved) && moved.toLowerCase() !== ref.repo.toLowerCase()) {
      // A private new name is not even noted: the row then says nothing at all.
      const next = { ...bare, movedTo: moved };
      return privateItem(next, c.isPrivate) ? bare : next;
    }
    if (node?.__typename === 'PullRequest') {
      const pr = pullRequest(node, errors, c, ref.repo);
      return { ...bare, ...queuedBefore(old.get(ref.key), pr), ...pr };
    }
    if (node?.__typename === 'Issue') {
      const closedAt = time(node.closedAt);
      return {
        ...bare,
        url: itemUrl(ref.repo, ref.number, 'issue'),
        kind: 'issue',
        state: node.issueState === 'CLOSED' ? 'closed' : 'open',
        ...(closedAt === undefined ? {} : { closedAt }),
      };
    }
    // Only an error that names this item says anything about access to it.
    const named = errors.filter(
      (e) => e.path?.length === 1 || e.path?.join('.') === `${alias}.item`
    );
    if (named.length > 0) {
      if (reply.sso || named.some((e) => /SAML|SSO/.test(e.message ?? ''))) {
        return { ...bare, unavailable: 'sso' };
      }
      if (named.every((e) => e.type === 'NOT_FOUND' || e.type === 'FORBIDDEN')) {
        return { ...bare, unavailable: 'no-access' };
      }
    }
    const before = old.get(ref.key);
    return before ? { ...before, failed: true } : { ...bare, failed: true };
  });
}

/**
 * The review queue as far as GitHub answered it. An error spoils only the rows it names, so the
 * readable ones still arrive; `complete` says whether an absent row really left the queue.
 */
export function parseQueue(
  reply: Extract<Reply, { ok: true }>,
  c: ParseContext
): { items: GithubItem[]; complete: boolean } {
  const complete =
    obj(reply.data.queue) !== undefined && !reply.errors.some((e) => e.path?.[0] === 'queue');
  const items = list(reply.data.queue).flatMap((node) => {
    const repo = obj(node.repository)?.nameWithOwner;
    const number = node.number;
    if (!validRepo(repo) || !Number.isSafeInteger(number)) return [];
    const url = itemUrl(repo, number as number);
    if (c.isPrivate(url)) return [];
    return [
      {
        key: itemKey(repo, number as number),
        url,
        repo,
        number: number as number,
        kind: 'pr' as const,
        title: text(node.title).slice(0, 300),
        state: node.isDraft === true ? ('draft' as const) : ('open' as const),
        queue: true,
        queuedAt: c.now,
        fetchedAt: c.now,
      },
    ];
  });
  return { items, complete };
}
