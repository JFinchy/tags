import { matchesRulePattern } from '@tag-manager/url';

/**
 * Site-rule patterns (reset proposal §7.10). ONE syntax, the simple one No Twins already uses:
 *
 *     [http(s)://]host[:port][/path]
 *
 *  - `example.com`            the host AND its subdomains (any port);
 *  - `example.com/docs`       exactly that host, the path `/docs` and everything under it
 *                             (at a segment boundary: `/docsx` is not under `/docs`);
 *  - `localhost:3000`         a port; an omitted port means any port;
 *  - `*` is a wildcard that matches anything (also across dots and slashes):
 *    `*.example.com` (subdomains only, not the bare host), `example.com/docs/*`, `example.com/x/*\/edit`.
 *
 * A query (`?`), fragment (`#`) or userinfo (`@`) is not allowed. The host is case-insensitive and
 * may be Unicode; the path is case-sensitive, except a GitHub owner and repo. The scheme is ignored.
 *
 * Without a `*` the match is exactly `matchesRulePattern` (the code No Twins runs). With a `*` a
 * linear-time glob matcher decides (no regex, no `URLPattern`: both can backtrack catastrophically
 * on a hostile pattern). Patterns are capped at 512 characters and 8 wildcards. The URL's host is
 * normalised first (lower case, punycode, no trailing dot).
 */

export const MAX_PATTERN_LENGTH = 512;
export const MAX_PATTERN_WILDCARDS = 8;

export class SitePatternError extends Error {}

export interface ParsedSitePattern {
  /** Lower-case, punycoded host; may contain `*`. */
  host: string;
  port: string | null;
  /** Starts with `/`, no trailing slash; `null` when the pattern has no path. */
  path: string | null;
  /** host[:port][path]: the form the pattern is compared and ranked in. */
  canonical: string;
  wildcards: number;
}

/**
 * A stand-in for `*` while `URL` normalises a host or path. It must not occur in the text itself, or
 * a literal `zzwildzz.com` would turn into `*.com`: grow it until it is absent (case-insensitively,
 * and after Unicode compatibility folding, which `URL` applies to hosts).
 */
function placeholderFor(text: string): string {
  const hay = `${text}\n${text.toLowerCase().normalize('NFKC')}`.toLowerCase();
  let candidate = 'zzwildzz';
  while (hay.includes(candidate)) candidate += 'q';
  return candidate;
}

function canonicalHost(host: string): string {
  const PLACEHOLDER = placeholderFor(host);
  const masked = host.replace(/\*/g, PLACEHOLDER);
  let parsed: string;
  try {
    parsed = new URL(`http://${masked}`).hostname;
  } catch {
    throw new SitePatternError('The host is not valid.');
  }
  // A fully-qualified trailing dot (`secret.test.`) names the same site as `secret.test`, and the
  // URL's host is normalised without it: a pattern that kept it would never match anything, which
  // for a private rule means the site silently stays public.
  // A label with other alphabets is stored as punycode (`xn--…`), where a `*` inside it no longer
  // stands for any characters of the name. Such a rule would match nothing: refuse it.
  const encoded = (label: string) => label.startsWith('xn--') && label.includes(PLACEHOLDER);
  if (parsed.split('.').some(encoded) && !/(^|\.)xn--[^.]*\*/i.test(host)) {
    throw new SitePatternError(
      'A * cannot share a name part with letters like ü. Write that part in full, or use * for all of it.'
    );
  }
  return parsed.split(PLACEHOLDER).join('*').replace(/\.+$/, '');
}

export function parseSitePattern(raw: string, enforceCaps = true): ParsedSitePattern {
  if (typeof raw !== 'string') throw new SitePatternError('A pattern is required.');
  const trimmed = raw
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  if (trimmed === '') throw new SitePatternError('A pattern is required.');
  if (enforceCaps && raw.length > MAX_PATTERN_LENGTH) {
    throw new SitePatternError(
      `The pattern is too long (at most ${MAX_PATTERN_LENGTH} characters).`
    );
  }
  if (enforceCaps && (trimmed.match(/\*/g) ?? []).length > MAX_PATTERN_WILDCARDS) {
    throw new SitePatternError(`Use at most ${MAX_PATTERN_WILDCARDS} wildcards (*) in a pattern.`);
  }
  if (/\s/.test(trimmed)) throw new SitePatternError('A pattern cannot contain spaces.');
  if (/[?#@]/.test(trimmed)) {
    throw new SitePatternError('A pattern cannot contain ?, # or @. Use host/path.');
  }
  const slash = trimmed.indexOf('/');
  const authority = slash === -1 ? trimmed : trimmed.slice(0, slash);
  const rawPath = slash === -1 ? null : trimmed.slice(slash);
  const m = /^(\[[0-9a-f:.]+\]|[^:[\]]+)(?::(\d{1,5}))?$/i.exec(authority);
  if (!m?.[1]) throw new SitePatternError('The host is not valid.');
  const host = canonicalHost(m[1]);
  if (host === '' || host === '*') throw new SitePatternError('Name a site, not just *.');
  const port = m[2] === undefined ? null : String(Number(m[2]));
  if (port !== null && Number(port) > 65535) throw new SitePatternError('The port is not valid.');
  let path: string | null = null;
  if (rawPath !== null) {
    try {
      // Percent-encode the way a page's path is encoded; keep `*`.
      const placeholder = placeholderFor(rawPath);
      const masked = rawPath.replace(/\*/g, placeholder);
      path = new URL(`http://x${masked}`).pathname.split(placeholder).join('*');
    } catch {
      throw new SitePatternError('The path is not valid.');
    }
    path = path.replace(/\/+$/, '');
    if (path === '') path = null;
  }
  const canonical = `${host}${port === null ? '' : `:${port}`}${path ?? ''}`;
  return { host, port, path, canonical, wildcards: (canonical.match(/\*/g) ?? []).length };
}

/**
 * Linear-time glob match: `*` matches any run of characters, everything else is literal. Two
 * pointers with a single remembered star: O(text * pattern) worst case and no backtracking blow-up,
 * so a hostile pattern such as `a*a*a*a*a*b` cannot wedge the service worker.
 */
export function globMatch(pattern: string, text: string): boolean {
  let p = 0;
  let t = 0;
  let star = -1;
  let mark = 0;
  while (t < text.length) {
    if (p < pattern.length && pattern[p] === '*') {
      star = p++;
      mark = t;
    } else if (p < pattern.length && pattern[p] === text[t]) {
      p++;
      t++;
    } else if (star !== -1) {
      p = star + 1;
      t = ++mark;
    } else {
      return false;
    }
  }
  while (p < pattern.length && pattern[p] === '*') p++;
  return p === pattern.length;
}

/**
 * The URL with a fully-qualified trailing dot (`example.com.`) removed from its host, or `null` for
 * anything that is not an http(s) URL. Chrome loads `https://example.com./` as the same site, so a
 * rule for `example.com` must match it. `URL` already lower-cases and punycodes the host.
 */
export function normaliseUrlForRules(url: string): URL | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  const host = u.hostname.replace(/\.+$/, '');
  if (host !== u.hostname && host !== '') u.hostname = host;
  return u;
}

/**
 * A path as many servers read it: unreserved characters decoded and repeated slashes joined. For
 * private rules, where matching a page too many is the safe mistake.
 */
const loosePath = (path: string) =>
  path
    .replace(/%[0-9a-f]{2}/gi, (encoded) => {
      const char = String.fromCharCode(Number.parseInt(encoded.slice(1), 16));
      return /[A-Za-z0-9\-._~]/.test(char) ? char : encoded.toUpperCase();
    })
    .replace(/\/{2,}/g, '/');

const GITHUB_HOST = /^(www\.)?github\.com$/;

/** GitHub reads owner and repo without regard to case, so a rule for them must too. */
const foldRepo = (path: string) => path.replace(/^(\/[^/]*){1,2}/, (s) => s.toLowerCase());

function globMatcher(p: ParsedSitePattern): (u: URL) => boolean {
  const base = p.path === null ? null : p.path.endsWith('/*') ? p.path.slice(0, -2) : p.path;
  return (u) => {
    const github = GITHUB_HOST.test(u.hostname);
    const pathBase = base !== null && github ? foldRepo(base) : base;
    const pathname = github ? foldRepo(u.pathname) : u.pathname;
    if (!globMatch(p.host, u.hostname)) return false;
    // A URL reports its scheme's default port as the empty string: `:443` means https only and
    // `:80` http only, as for a pattern without a wildcard (`matchesRulePattern`).
    if (p.port !== null && (u.port || (u.protocol === 'https:' ? '443' : '80')) !== p.port) {
      return false;
    }
    if (pathBase === null) return true;
    // `base` itself or anything under it, at a segment boundary.
    return globMatch(pathBase, pathname) || globMatch(`${pathBase}/*`, pathname);
  };
}

export interface SitePatternMatcher {
  canonical: string;
  /** Length of the literal text before the first `*` (the whole pattern when it has none). */
  literalPrefix: number;
  wildcards: number;
  test(url: string): boolean;
}

export interface CompileOptions {
  /**
   * Apply the length and wildcard caps. Default true. A rule that is already stored (it may have
   * arrived over sync) is compiled with `false`: it is still matched, by the linear matcher.
   */
  enforceCaps?: boolean;
  /** Read the pattern's path and the URL's through `loosePath`. For private rules. */
  loosePaths?: boolean;
}

/** Compiles a pattern for matching. Throws `SitePatternError` when it is not valid. */
export function compileSitePattern(raw: string, options: CompileOptions = {}): SitePatternMatcher {
  const parsed = parseSitePattern(raw, options.enforceCaps ?? true);
  const loose = options.loosePaths === true;
  if (loose && parsed.path !== null) {
    const path = loosePath(parsed.path).replace(/\/+$/, '') || null;
    parsed.canonical = parsed.canonical.slice(0, -parsed.path.length) + (path ?? '');
    parsed.path = path;
  }
  const read = (url: string): URL | null => {
    const u = normaliseUrlForRules(url);
    if (u !== null && loose) u.pathname = loosePath(u.pathname);
    return u;
  };
  const base = {
    canonical: parsed.canonical,
    literalPrefix: parsed.canonical.includes('*')
      ? parsed.canonical.indexOf('*')
      : parsed.canonical.length,
    wildcards: parsed.wildcards,
  };
  if (parsed.wildcards === 0) {
    // The exact code No Twins runs, so the two extensions can never disagree about a plain pattern.
    // `matchesRulePattern` does not look at the scheme; site rules apply to web pages only.
    return {
      ...base,
      test: (url) => {
        const u = read(url);
        if (u === null) return false;
        if (!GITHUB_HOST.test(u.hostname) || parsed.path === null) {
          return matchesRulePattern(u.href, parsed.canonical);
        }
        u.pathname = foldRepo(u.pathname);
        const folded = parsed.canonical.slice(0, -parsed.path.length) + foldRepo(parsed.path);
        return matchesRulePattern(u.href, folded);
      },
    };
  }
  const test = globMatcher(parsed);
  return {
    ...base,
    test: (url) => {
      const u = read(url);
      return u !== null && test(u);
    },
  };
}

/** Whether `raw` is a pattern Tagged accepts, and why not. */
export function validateSitePattern(raw: string): { ok: true } | { ok: false; error: string } {
  try {
    compileSitePattern(raw);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof SitePatternError ? e.message : 'Invalid pattern.' };
  }
}
