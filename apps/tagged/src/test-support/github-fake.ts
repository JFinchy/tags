/**
 * A recorded-style stand-in for api.github.com/graphql. The shapes follow GitHub's published
 * GraphQL schema and error format; no real account or repository was read.
 */
export interface FakePr {
  state?: 'OPEN' | 'MERGED' | 'CLOSED';
  isDraft?: boolean;
  mergedAt?: string;
  closedAt?: string;
  title?: string;
  body?: string;
  headRefName?: string;
  headRefOid?: string;
  /** The commit the list shows; differs from `headRefOid` just after a force-push. */
  commitOid?: string;
  checks?: 'SUCCESS' | 'FAILURE' | 'PENDING' | null;
  previews?: Array<{ state: string; environmentUrl: string }>;
  /** `owner/name` GitHub now answers with (renamed or transferred). */
  movedTo?: string;
  issue?: boolean;
}

export interface FakeRequest {
  url: string;
  init: RequestInit;
  query: string;
  variables: Record<string, unknown>;
  /** `owner/repo#n` for each item asked. */
  asked: string[];
}

export interface FakeReply {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

const prNode = (pr: FakePr, repo: string, number: number) => {
  const head = pr.headRefOid ?? 'aaa';
  if (pr.issue) {
    return {
      __typename: 'Issue',
      issueTitle: pr.title ?? `${repo}#${number}`,
      issueState: pr.state ?? 'OPEN',
      closedAt: pr.closedAt ?? null,
    };
  }
  return {
    __typename: 'PullRequest',
    title: pr.title ?? `${repo}#${number}`,
    state: pr.state ?? 'OPEN',
    isDraft: pr.isDraft ?? false,
    mergedAt: pr.mergedAt ?? null,
    closedAt: pr.closedAt ?? null,
    headRefName: pr.headRefName ?? 'feature',
    headRefOid: head,
    body: pr.body ?? '',
    commits: {
      nodes: [
        {
          commit: {
            oid: pr.commitOid ?? head,
            statusCheckRollup: pr.checks ? { state: pr.checks } : null,
            deployments: { nodes: (pr.previews ?? []).map((latestStatus) => ({ latestStatus })) },
          },
        },
      ],
    },
  };
};

export function fakeGithub() {
  const requests: FakeRequest[] = [];
  const prs = new Map<string, FakePr>();
  const queue: Array<{ repo: string; number: number; title: string }> = [];
  let next: Array<FakeReply | 'offline' | 'redirect'> = [];
  let extraErrors: unknown[] = [];
  let hold: Promise<void> | undefined;
  let deaf = false;

  const answer = (query: string, variables: Record<string, unknown>) => {
    if (query.startsWith('query TaggedViewer')) return { data: { viewer: { login: 'octo' } } };
    const data: Record<string, unknown> = {};
    const errors: unknown[] = [];
    const asked: string[] = [];
    for (let i = 0; `o${i}` in variables; i += 1) {
      const repo = `${variables[`o${i}`]}/${variables[`n${i}`]}`;
      const number = variables[`i${i}`] as number;
      const pr = prs.get(`${repo}#${number}`.toLowerCase());
      asked.push(`${repo}#${number}`.toLowerCase());
      if (!pr) {
        data[`r${i}`] = null;
        errors.push({ type: 'NOT_FOUND', path: [`r${i}`], message: 'Could not resolve.' });
      } else {
        data[`r${i}`] = { nameWithOwner: pr.movedTo ?? repo, item: prNode(pr, repo, number) };
      }
    }
    if ('queue' in variables) {
      data.queue = {
        nodes: queue.map((q) => ({
          number: q.number,
          title: q.title,
          isDraft: false,
          repository: { nameWithOwner: q.repo },
        })),
      };
    }
    errors.push(...extraErrors);
    return { data, ...(errors.length > 0 ? { errors } : {}) };
  };

  const fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const { query, variables } = JSON.parse(String(init.body));
    const asked: string[] = [];
    for (let i = 0; `o${i}` in variables; i += 1) {
      asked.push(`${variables[`o${i}`]}/${variables[`n${i}`]}#${variables[`i${i}`]}`.toLowerCase());
    }
    // As the real fetch: an aborted request is never sent, and one aborted on the way rejects.
    const signal = deaf ? undefined : init.signal;
    signal?.throwIfAborted();
    requests.push({ url, init, query, variables, asked });
    if (hold) {
      const aborted = new Promise<never>((_, reject) =>
        signal?.addEventListener('abort', () => reject(signal.reason))
      );
      await Promise.race([hold, aborted]);
    }
    const planned = next.shift();
    if (planned === 'offline') throw new TypeError('Failed to fetch');
    if (planned === 'redirect') throw new TypeError('unexpected redirect');
    return new Response(JSON.stringify(planned?.body ?? answer(query, variables)), {
      status: planned?.status ?? 200,
      headers: { 'x-ratelimit-remaining': '4999', ...(planned?.headers ?? {}) },
    });
  };

  return {
    fetch,
    requests,
    /** Key is `owner/repo#n`, lower-case. */
    set: (key: string, pr: FakePr = {}) => prs.set(key, pr),
    remove: (key: string) => prs.delete(key),
    queue,
    /** What the next requests get instead of an answer. */
    plan: (...replies: typeof next) => {
      next = replies;
    },
    errors: (errors: unknown[]) => {
      extraErrors = errors;
    },
    /**
     * Answers wait until the returned function is called. `ignoreAbort` stands for an answer that
     * had already arrived when the request was aborted.
     */
    block: (ignoreAbort = false) => {
      let release = () => {};
      deaf = ignoreAbort;
      hold = new Promise((r) => {
        release = r;
      });
      return () => {
        hold = undefined;
        release();
      };
    },
    /** Later requests are answered at once; the ones already waiting go on waiting. */
    pass: () => {
      hold = undefined;
    },
  };
}
