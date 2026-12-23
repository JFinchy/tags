/**
 * The only code that talks to GitHub (§7.17 Tier 1). One URL, POST only, GraphQL queries only,
 * redirects refused, and no result ever carries the token or an exception message.
 */
export const GITHUB_API = 'https://api.github.com/graphql';
export const GITHUB_ORIGIN = 'https://api.github.com/*';
/** Fine-grained tokens only: a classic token cannot be limited to reading. */
export const TOKEN_SHAPE = /^github_pat_[A-Za-z0-9_]{20,255}$/;

export const MIN_WAIT_MS = 60_000;
export const MAX_WAIT_MS = 65 * 60_000;
const TIMEOUT_MS = 15_000;

export type GithubFetch = (url: string, init: RequestInit) => Promise<Response>;

/** Why GitHub cannot be read now. */
export type Problem = 'auth' | 'sso' | 'denied' | 'rate' | 'offline' | 'server' | 'permission';

export interface GraphqlError {
  type?: string;
  message?: string;
  path?: Array<string | number>;
}

export type Reply =
  | {
      ok: true;
      data: Record<string, unknown>;
      errors: GraphqlError[];
      /** Some organisation withheld results until the token is authorised for SSO. */
      sso: boolean;
      /** Set when the hourly allowance is nearly spent: wait this long. */
      holdMs?: number;
    }
  | { ok: false; problem: Problem; waitMs?: number };

/** Points left below which Tagged stops until the window resets, so the person's tools keep some. */
export const RATE_RESERVE = 100;

export const clampWait = (ms: number) => Math.min(MAX_WAIT_MS, Math.max(MIN_WAIT_MS, ms));

export function assertReadOnly(query: string): void {
  if (!/^query\b/.test(query) || /\b(mutation|subscription)\b/i.test(query)) {
    throw new Error('Tagged only reads from GitHub.');
  }
}

/** Milliseconds until the window resets, by the server's own clock where it says. */
function untilReset(headers: Headers, now: number): number | undefined {
  const reset = Number(headers.get('x-ratelimit-reset') ?? Number.NaN);
  if (!Number.isFinite(reset)) return undefined;
  const server = Date.parse(headers.get('date') ?? '');
  return clampWait(reset * 1000 - (Number.isFinite(server) ? server : now));
}

function refusal(res: Response, message: string, now: number): Reply {
  const { headers, status } = res;
  if (status === 401) return { ok: false, problem: 'auth' };
  if (status !== 403 && status !== 429) return { ok: false, problem: 'server' };
  const after = Number(headers.get('retry-after') ?? Number.NaN);
  if (Number.isFinite(after)) {
    return { ok: false, problem: 'rate', waitMs: clampWait(after * 1000) };
  }
  if (headers.get('x-ratelimit-remaining') === '0') {
    return { ok: false, problem: 'rate', waitMs: untilReset(headers, now) };
  }
  if (headers.get('x-github-sso')) return { ok: false, problem: 'sso' };
  if (status === 429 || /rate limit/i.test(message)) return { ok: false, problem: 'rate' };
  return { ok: false, problem: 'denied' };
}

export async function githubQuery(
  deps: { fetch: GithubFetch; now: () => number },
  token: string,
  query: string,
  variables: Record<string, unknown> = {},
  /** Aborted when the connection this request belongs to ends. */
  session?: AbortSignal
): Promise<Reply> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  assertReadOnly(query);
  // Checked again here: a header with a stray character makes fetch quote it in its error.
  if (!TOKEN_SHAPE.test(token)) return { ok: false, problem: 'auth' };
  let res: Response;
  try {
    res = await deps.fetch(GITHUB_API, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables }),
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal: session ? AbortSignal.any([session, timeout]) : timeout,
    });
  } catch {
    return { ok: false, problem: 'offline' };
  }
  if (res.redirected || (res.status >= 300 && res.status < 400)) {
    return { ok: false, problem: 'server' };
  }
  const body = (await res.json().catch(() => undefined)) as
    | { data?: unknown; errors?: unknown; message?: unknown }
    | undefined;
  if (!res.ok) return refusal(res, String(body?.message ?? ''), deps.now());
  const errors = Array.isArray(body?.errors) ? (body.errors as GraphqlError[]) : [];
  const remaining = Number(res.headers.get('x-ratelimit-remaining') ?? Number.NaN);
  if (errors.some((e) => e?.type === 'RATE_LIMITED')) {
    const waitMs = remaining === 0 ? untilReset(res.headers, deps.now()) : undefined;
    return { ok: false, problem: 'rate', waitMs };
  }
  // An error that names nothing may have emptied anything: none of this reply can be believed.
  if (errors.some((e) => !e?.path?.length)) {
    return { ok: false, problem: res.headers.get('x-github-sso') ? 'sso' : 'server' };
  }
  const data = body?.data;
  if (typeof data !== 'object' || data === null) return { ok: false, problem: 'server' };
  const holdMs = remaining < RATE_RESERVE ? untilReset(res.headers, deps.now()) : undefined;
  return {
    ok: true,
    data: data as Record<string, unknown>,
    errors,
    sso: res.headers.get('x-github-sso') !== null,
    ...(holdMs === undefined ? {} : { holdMs }),
  };
}
