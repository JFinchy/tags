/**
 * Storage/auth profiles (§3.8 "inject localStorage/cookies per URL pattern"; §7.2 optional
 * `cookies` plus scoped hosts, requested only when the feature is enabled; §7.8 M3 acceptance:
 * an auth profile can't run on an origin without granted access, and the injected function is
 * fixed — no `new Function`, no dynamic code, MV3 CSP).
 *
 * A profile's `pattern` is a Chrome match pattern WITHOUT a port (`http://localhost/*`): Chrome's
 * match-pattern host forbids ports, and the optional host permissions are written the same way,
 * so one pattern is both "where this profile applies" and "the permission that must be held".
 * Permission REQUESTS never happen here — the worker only checks `permissions.contains` and
 * fails with a clear message; the prompt lives in the Settings card's click handler (§7.2).
 */

import type { ChromeApi, Tab } from '../../platform/chrome-api';
import { isValidMatchPattern, matchesMatchPattern } from '../../platform/match-pattern';
import { DevInputError } from './environments';

export const SAME_SITE = ['lax', 'strict', 'no_restriction'] as const;

/** One cookie a profile sets. Unset flags take the safe defaults in `cookiePropsFor`. */
export interface ProfileCookie {
  name: string;
  value: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: (typeof SAME_SITE)[number];
  /** Absent: a session cookie. */
  expiresInDays?: number;
  /** Absent: `/`. */
  path?: string;
}

/** Every field a cookie may have; anything else is refused at save and never sent back. */
export const COOKIE_FIELDS = [
  'name',
  'value',
  'secure',
  'httpOnly',
  'sameSite',
  'expiresInDays',
  'path',
] as const;

export function pickCookieFields(c: ProfileCookie): ProfileCookie {
  return Object.fromEntries(
    COOKIE_FIELDS.filter((k) => k in c).map((k) => [k, c[k]])
  ) as unknown as ProfileCookie;
}

/** A stored profile (IndexedDB v9). */
export interface AuthProfile {
  id: string;
  /** Shown in the palette, e.g. `admin`. */
  name: string;
  /** Chrome match pattern, no port: `http://localhost/*`. */
  pattern: string;
  /** Only this port. Absent: any port. */
  port?: number;
  localStorage?: Record<string, string>;
  cookies?: ProfileCookie[];
  createdAt: number;
  /** What this test user is for (UI-0). */
  about?: string;
  /** Apply by itself when a matching page opens (UI-0). Absent: off. */
  auto?: boolean;
}

const LOCAL_PATTERN = /^http:\/\/(localhost|127\.0\.0\.1)\/.*$/;
/** One exact https host (no wildcard, no port, no userinfo): the grant covers that origin only. */
const HTTPS_PATTERN = /^https:\/\/([a-z0-9._-]+|\[[0-9a-f:.]+\])\/.*$/;

/** Whether `pattern` names a single https host, written the way a URL would spell it. */
function isOneHttpsHost(pattern: string): boolean {
  const host = HTTPS_PATTERN.exec(pattern)?.[1];
  if (host === undefined) return false;
  try {
    return new URL(`https://${host}/`).hostname === host;
  } catch {
    return false;
  }
}

/** The host permission a valid profile pattern needs: its scheme and host, nothing wider. */
export function profileOrigin(pattern: string): string {
  return `${pattern.split('/').slice(0, 3).join('/')}/*`;
}

/** Validates a profile pattern where it is saved (and again before use, cheaply). */
export function validateProfilePattern(pattern: string): void {
  if (LOCAL_PATTERN.test(pattern) || isOneHttpsHost(pattern)) return;
  if (/^[^:]+:\/\/[^/]*:\d+\//.test(pattern)) {
    throw new DevInputError(
      `A profile pattern cannot include a port: ${pattern}. Put it in the Port field.`
    );
  }
  if (!isValidMatchPattern(pattern)) throw new DevInputError(`Not a match pattern: ${pattern}`);
  throw new DevInputError(
    `A profile needs one https host (https://staging.example.com/*), http://localhost or http://127.0.0.1: ${pattern}`
  );
}

/** Does `url` fall under `pattern`? Throws on an unusable pattern. */
export function profileMatches(pattern: string, url: string): boolean {
  validateProfilePattern(pattern);
  return matchesMatchPattern(pattern, url);
}

/** What `cookies.set` is called with for one profile cookie. */
export interface CookieProp {
  url: string;
  name: string;
  value: string;
  path: string;
  sameSite: (typeof SAME_SITE)[number];
  httpOnly: boolean;
  secure: boolean;
  expirationDate?: number;
}

/**
 * One `cookies.set` prop per cookie. No `domain`, so the cookie is host-only. Defaults: session
 * cookie, path `/`, SameSite Lax, HttpOnly, and Secure on https (the loopback pages are plain http).
 */
export function cookiePropsFor(
  url: string,
  cookies: readonly ProfileCookie[],
  nowMs: number
): CookieProp[] {
  return cookies.map((c) => ({
    url,
    name: c.name,
    value: c.value,
    path: c.path ?? '/',
    sameSite: c.sameSite ?? 'lax',
    httpOnly: c.httpOnly ?? true,
    secure: c.secure ?? url.startsWith('https:'),
    ...(c.expiresInDays === undefined
      ? {}
      : { expirationDate: Math.floor(nowMs / 1000) + c.expiresInDays * 86_400 }),
  }));
}

export interface InjectionReport {
  /** The document is not on the expected origin: nothing was written. */
  pageChanged: boolean;
  /** Keys whose write threw. Never values. */
  failed: string[];
}

/**
 * THE fixed injected function (§3.8 "fixed injected function"): a plain declaration the
 * `scripting` API serialises into the page. It references only its arguments and `window` —
 * never `eval`, never the `Function` constructor, never source text built at runtime. It checks
 * the origin in the same task as the writes, so a navigation cannot come between them.
 */
export function applyLocalStorage(
  expectedOrigin: string,
  values: Record<string, string>
): InjectionReport {
  if (window.location.origin !== expectedOrigin) return { pageChanged: true, failed: [] };
  const failed: string[] = [];
  for (const key of Object.keys(values)) {
    try {
      window.localStorage.setItem(key, values[key] as string);
    } catch {
      failed.push(key);
    }
  }
  return { pageChanged: false, failed };
}

export type ProfileApplyResult =
  | {
      status: 'applied' | 'partial' | 'failed';
      origin: string;
      /** How many of each were written. */
      localStorage: number;
      cookies: number;
      total: number;
      /** `localStorage \`key\`` / `cookie \`name\``. Never values. */
      failures: string[];
    }
  | { status: 'no-match' }
  | { status: 'page-changed' }
  /** The optional permission for `missing` is not held: nothing was injected (§7.2). */
  | { status: 'denied'; missing: 'host' | 'cookies' };

/** The document now in the tab when it is at `origin`; undefined when it is not, or is closed to us. */
export async function documentAt(
  api: ChromeApi,
  tabId: number,
  origin: string
): Promise<string | undefined> {
  const at = await inject(api, { tabId }, origin, {});
  return at && !at.report.pageChanged ? at.documentId : undefined;
}

export const portOf = (url: URL) => Number(url.port || (url.protocol === 'https:' ? 443 : 80));

const ANSWER_MS = 5_000;

function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('the page did not answer')), ANSWER_MS);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** One injection. `undefined` when it threw or gave no report: the caller counts that a failure. */
async function inject(
  api: ChromeApi,
  target: { tabId: number; documentIds?: string[] },
  origin: string,
  values: Record<string, string>
): Promise<{ report: InjectionReport; documentId?: string } | undefined> {
  try {
    const work = api.scripting.executeScript({
      target,
      func: applyLocalStorage,
      args: [origin, values],
    });
    // The first look writes nothing, so a page that hangs (a dialog, a debugger) can be left.
    const [frame] = Object.keys(values).length === 0 ? await inTime(work) : await work;
    const report = frame?.result;
    if (!report) return undefined;
    return { report, documentId: frame.documentId };
  } catch {
    return undefined;
  }
}

/**
 * Checks the document's origin, then writes localStorage into that same document (top frame).
 * Returns the keys that failed, `page-changed`, or `failed` (no report: write nothing more).
 */
async function writeStorage(
  api: ChromeApi,
  tabId: number,
  origin: string,
  values: Record<string, string>
): Promise<string[] | 'page-changed' | 'failed'> {
  const checked = await inject(api, { tabId }, origin, {});
  if (!checked) return 'failed';
  if (checked.report.pageChanged) return 'page-changed';
  if (Object.keys(values).length === 0) return [];
  const { documentId } = checked;
  const written = await inject(
    api,
    { tabId, ...(documentId === undefined ? {} : { documentIds: [documentId] }) },
    origin,
    values
  );
  if (!written) return 'failed';
  return written.report.pageChanged ? 'page-changed' : written.report.failed;
}

/** Sets each cookie; returns the names that failed. Chrome's messages may hold values: dropped. */
async function writeCookies(api: ChromeApi, props: CookieProp[]): Promise<string[]> {
  const failed: string[] = [];
  for (const p of props) {
    try {
      await api.cookies.set(p);
    } catch {
      failed.push(p.name);
    }
  }
  return failed;
}

/**
 * Applies `profile` to `tab`. Before anything runs: the tab is not mid-navigation, the pattern and
 * port cover its URL, and the permissions are held. The page's own origin is then checked before
 * the first write, and cookies are set only after that check passed.
 */
export async function applyProfile(
  api: ChromeApi,
  profile: AuthProfile,
  tab: Tab,
  nowMs: number = Date.now()
): Promise<ProfileApplyResult> {
  if (tab.pendingUrl && tab.pendingUrl !== tab.url) return { status: 'page-changed' };
  const url = tab.url || '';
  if (!profileMatches(profile.pattern, url)) return { status: 'no-match' };
  const page = new URL(url);
  if (profile.port !== undefined && portOf(page) !== profile.port) return { status: 'no-match' };
  if (!(await api.permissions.contains({ origins: [profileOrigin(profile.pattern)] }))) {
    return { status: 'denied', missing: 'host' };
  }
  const cookieList = profile.cookies ?? [];
  if (cookieList.length > 0 && !(await api.permissions.contains({ permissions: ['cookies'] }))) {
    return { status: 'denied', missing: 'cookies' };
  }
  const values = profile.localStorage ?? {};
  const keys = Object.keys(values);
  const total = keys.length + cookieList.length;
  const stored = await writeStorage(api, tab.id, page.origin, values);
  if (stored === 'page-changed') return { status: 'page-changed' };
  if (stored === 'failed') {
    const failures = [
      ...keys.map((k) => `localStorage \`${k}\``),
      ...cookieList.map((c) => `cookie \`${c.name}\``),
    ];
    return {
      status: 'failed',
      origin: page.origin,
      localStorage: 0,
      cookies: 0,
      total,
      failures: failures.length > 0 ? failures : ['the page check'],
    };
  }
  const refused = await writeCookies(api, cookiePropsFor(url, cookieList, nowMs));
  const failures = [
    ...stored.map((k) => `localStorage \`${k}\``),
    ...refused.map((n) => `cookie \`${n}\``),
  ];
  const storageCount = keys.length - stored.length;
  const cookieCount = cookieList.length - refused.length;
  const status =
    failures.length === 0 ? 'applied' : storageCount + cookieCount === 0 ? 'failed' : 'partial';
  return {
    status,
    origin: page.origin,
    localStorage: storageCount,
    cookies: cookieCount,
    total,
    failures,
  };
}
