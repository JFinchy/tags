import type { ChromeApi } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import type { PageMeta, TaggedDb } from '../db';
import { isHttpUrl } from '../url-key';

/**
 * The dead-link check (§7.13 archive health). It only REPORTS: nothing is ever changed or deleted.
 *  - the all-sites grant and the site's private status are checked again right before every request;
 *  - never a private site, and never localhost or a private network address;
 *  - one request at a time, spaced, a batch per click, with Cancel; no cookies, no referrer, and
 *    redirects are not followed (the target could be a private site);
 *  - HEAD; GET where HEAD is not supported, and to confirm a 404 or 410 (some servers answer HEAD
 *    wrongly); a 429 leaves that host alone for a while;
 *  - an address that looks like it acts when opened (a token, sign-out, unsubscribe, confirm,
 *    delete) is not visited, and is listed as not checked;
 *  - only a GET answering 404 or 410 is "dead". A timeout, being offline, 401, 403, 429,
 *    a server error or anything else is "unknown".
 */
export const LINK_BATCH = 20;
export const LINK_DELAY_MS = 1_000;
export const LINK_TIMEOUT_MS = 8_000;
const ALL = { origins: ['<all_urls>'] };
/** Hosts that answered 429, with the time each may be asked again. */
export const LINK_HOLDS_KEY = 'tagged.linkHosts';
const HOLD_DEFAULT_MS = 10 * 60_000;
const HOLD_MAX_MS = 24 * 60 * 60_000;
export const LINKS_LOCK = 'tagged-links';

export type FetchLike = (
  url: string,
  init: RequestInit
) => Promise<{ status: number; headers?: { get(name: string): string | null } }>;

export interface LinkDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  isPrivate: (url: string) => boolean;
  fetch: FetchLike;
  online: () => boolean;
  delayMs?: number;
  timeoutMs?: number;
}

/** Hosts on this machine or a private network: never requested. */
export function isLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  if (h.startsWith('[')) return /^\[(::1?|f[cd]|fe[89ab]|::ffff:)/.test(h);
  if (
    !h.includes('.') ||
    /\.(local|localhost|internal|intranet|corp|lan|home|home\.arpa|test)$/.test(h)
  ) {
    return true;
  }
  const ip = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h);
  if (!ip) return false;
  const [a, b] = [Number(ip[1]), Number(ip[2])];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

export type Verdict = 'ok' | 'dead' | 'unknown' | 'limited';

const DEAD = new Set([404, 410]);
const SECRET_PARAM =
  /token|secret|signature|passw|session|^(sig|key|apikey|api_key|auth|code|otp|ticket|sid|jwt|hash|nonce|pwd)$/i;
const ACTION_WORD = /^(log|sign)[-_]?(out|off)$|^(unsubscribe|opt[-_]?out|confirm|delete)$/i;
const ACTION_SEGMENT =
  /^(log|sign)[-_]?(out|off)$|^(unsubscribe|opt[-_]?out)([-_].*)?$|^(confirm|delete|deactivate|revoke)([-_](account|email|subscription|user|me|token))?$|^(email|account)[-_](confirm(ation)?|delete|deletion)$/i;
/** A long run of letters AND digits: a magic link or a one-time key, whatever it is called. */
const looksRandom = (v: string) =>
  v.length >= 24 && /^[\w.~=-]+$/.test(v) && /\d/.test(v) && /[a-z]/i.test(v);

/** Whether merely opening this address may DO something. */
export function isRiskyLink(url: URL): boolean {
  for (const [name, value] of url.searchParams) {
    if (SECRET_PARAM.test(name) || ACTION_WORD.test(value) || looksRandom(value)) return true;
  }
  return url.pathname
    .split('/')
    .some((part) => ACTION_SEGMENT.test(part.replace(/\.[a-z0-9]{1,5}$/i, '')));
}

type StopReason = 'no-access' | 'offline' | 'cancelled' | 'private';
class Stop extends Error {
  constructor(readonly why: StopReason) {
    super(why);
  }
}

type Page = Pick<PageMeta, 'url' | 'key'>;

/** Everything that must still hold at the moment of a request. */
async function mayAsk(deps: LinkDeps, page: Page, cancel?: AbortSignal): Promise<void> {
  const granted = await deps.api.permissions.contains(ALL);
  if (cancel?.aborted) throw new Stop('cancelled');
  if (!granted) throw new Stop('no-access');
  if (deps.isPrivate(page.url) || deps.isPrivate(page.key)) throw new Stop('private');
  if (!deps.online()) throw new Stop('offline');
}

async function request(
  deps: LinkDeps,
  page: Page,
  url: string,
  method: 'HEAD' | 'GET',
  cancel?: AbortSignal
) {
  await mayAsk(deps, page, cancel);
  const controller = new AbortController();
  const abort = () => controller.abort();
  cancel?.addEventListener('abort', abort);
  const timer = setTimeout(abort, deps.timeoutMs ?? LINK_TIMEOUT_MS);
  try {
    return await deps.fetch(url, {
      method,
      signal: controller.signal,
      redirect: 'manual',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
  } finally {
    clearTimeout(timer);
    cancel?.removeEventListener('abort', abort);
    // Only the status was wanted: stop any body still downloading.
    controller.abort();
  }
}

/** `Retry-After` is seconds or a date; without a usable one the host waits ten minutes. */
function holdMs(value: string | null | undefined, now: number): number {
  const seconds = Number(value);
  const ms = value && Number.isFinite(seconds) ? seconds * 1_000 : Date.parse(value ?? '') - now;
  return Math.min(Number.isFinite(ms) && ms > 0 ? ms : HOLD_DEFAULT_MS, HOLD_MAX_MS);
}

async function checkOne(
  deps: LinkDeps,
  page: Page,
  url: string,
  cancel?: AbortSignal
): Promise<{ verdict: Verdict; retryAfter?: string | null }> {
  try {
    let res = await request(deps, page, url, 'HEAD', cancel);
    if (res.status === 405 || res.status === 501 || DEAD.has(res.status)) {
      res = await request(deps, page, url, 'GET', cancel);
    }
    const { status } = res;
    if (status === 429) return { verdict: 'limited', retryAfter: res.headers?.get('retry-after') };
    if (DEAD.has(status)) return { verdict: 'dead' };
    // 0 is an opaque redirect: the page answered.
    return { verdict: status === 0 || (status >= 200 && status < 400) ? 'ok' : 'unknown' };
  } catch (e) {
    if (e instanceof Stop) throw e;
    if (cancel?.aborted) throw new Stop('cancelled');
    return { verdict: 'unknown' };
  }
}

const pause = (ms: number, cancel?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      cancel?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    cancel?.addEventListener('abort', done);
    if (cancel?.aborted) done();
  });

interface Link {
  url: string;
  title: string;
}

export interface LinkReport {
  status: 'done' | 'no-access' | 'offline' | 'cancelled';
  checked: number;
  unknown: number;
  dead: Link[];
  /** Saved pages that were deliberately not asked about. */
  notChecked: Link[];
  /** Where the next batch starts; absent when every saved page has been checked. */
  next?: number;
  total: number;
}

export function checkLinks(
  deps: LinkDeps,
  offset: number,
  cancel?: AbortSignal
): Promise<LinkReport> {
  // One run at a time, so no host ever has two requests from us at once.
  return deps.locks.request(LINKS_LOCK, () => run(deps, offset, cancel));
}

async function run(deps: LinkDeps, offset: number, cancel?: AbortSignal): Promise<LinkReport> {
  const pages = (await deps.db.pages.orderBy('key').toArray()).filter((p) => {
    if (!isHttpUrl(p.url) || deps.isPrivate(p.url) || deps.isPrivate(p.key)) return false;
    return !isLocalHost(new URL(p.url).hostname);
  });
  const report: LinkReport = {
    status: 'done',
    checked: 0,
    unknown: 0,
    dead: [],
    notChecked: [],
    total: pages.length,
  };
  const stored = (await deps.api.storage.session.get(LINK_HOLDS_KEY))[LINK_HOLDS_KEY];
  const held = (stored ?? {}) as Record<string, number>;
  let at = offset;
  for (; at < pages.length && report.checked < LINK_BATCH; at += 1) {
    const page = pages[at] as PageMeta;
    const link = { url: page.url, title: page.title };
    const url = new URL(page.url);
    url.hash = '';
    if (isRiskyLink(url) || (held[url.host] ?? 0) > deps.now()) {
      report.notChecked.push(link);
      continue;
    }
    if (report.checked > 0) await pause(deps.delayMs ?? LINK_DELAY_MS, cancel);
    try {
      const { verdict, retryAfter } = await checkOne(deps, page, url.href, cancel);
      report.checked += 1;
      if (verdict === 'dead') report.dead.push(link);
      else if (verdict !== 'ok') report.unknown += 1;
      if (verdict === 'limited') {
        held[url.host] = deps.now() + holdMs(retryAfter, deps.now());
        await deps.api.storage.session.set({ [LINK_HOLDS_KEY]: held });
      }
    } catch (e) {
      if (!(e instanceof Stop)) throw e;
      if (e.why === 'private') continue;
      report.status = e.why;
      break;
    }
  }
  if (at < pages.length) report.next = at;
  return report;
}

/** The "wait before asking again" times are kept by host: private hosts go. */
export async function purgePrivateLinkHolds(api: ChromeApi, isPrivate: (url: string) => boolean) {
  const raw = (await api.storage.session.get(LINK_HOLDS_KEY))[LINK_HOLDS_KEY];
  if (!raw || typeof raw !== 'object') return;
  const kept = Object.entries(raw).filter(
    ([host]) => !(isPrivate(`https://${host}/`) || isPrivate(`http://${host}/`))
  );
  if (kept.length === Object.keys(raw).length) return;
  await api.storage.session.set({ [LINK_HOLDS_KEY]: Object.fromEntries(kept) });
}
