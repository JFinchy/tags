/**
 * Which URL pieces factor into duplicate comparison. Each flag independently
 * "ignores" (drops) that piece before comparing — e.g. ignorePath treats
 * every path on a domain as the same page; ignoreQueryString treats
 * ?a=1 and ?a=2 as the same page. Hostname is always compared.
 */
export interface UrlMatchStrategy {
  ignorePath: boolean;
  ignoreQueryString: boolean;
  ignoreHash: boolean;
  /**
   * "One PR = one page" (§7.17): when present, a work-object URL's identity is whatever this
   * returns (`/pull/482` = `/pull/482/files`), everything else by the normal rules. The key is
   * injected — rather than this module importing `workObjectMatchKey` — so packages that never
   * collapse (No Twins) never bundle the recogniser. Absent = off, so No Twins, the journal
   * keys and every existing table are untouched; Tagged's duplicates engine passes the
   * provider-aware key when "Treat PR sub-pages as one page" is on (§7.9).
   */
  workObjectKey?: (url: string) => string | undefined;
}

/**
 * Reduces a URL to the string used to compare it against other open tabs,
 * per the given match strategy. Two tabs are "duplicates" when their
 * normalized keys are equal.
 */
export function normalizeUrlForMatch(url: string, strategy: UrlMatchStrategy): string {
  if (strategy.workObjectKey) {
    const workKey = strategy.workObjectKey(url);
    // The work key is the whole identity of a PR sub-page set: query and hash are dropped on
    // purpose (a PR is one page whatever the tab shows), and the `work:` prefix means it can
    // never equal a normalised URL, so non-work keys are unaffected.
    if (workKey !== undefined) return workKey;
  }
  try {
    const u = new URL(url);
    // `host` (not `hostname`) keeps a non-default port: localhost:3000 and
    // localhost:3001 are different pages, while :443 on https is dropped.
    let result = `${u.protocol}//${u.host}`;

    if (!strategy.ignorePath) {
      result += u.pathname.replace(/\/$/, '');
    }
    if (!strategy.ignoreQueryString && u.search) result += u.search;
    if (!strategy.ignoreHash && u.hash) result += u.hash;

    return result;
  } catch {
    return url;
  }
}

const DEFAULT_PORTS: Record<string, string> = {
  'http:': '80',
  'https:': '443',
  'ws:': '80',
  'wss:': '443',
  'ftp:': '21',
};

/** Splits "host[:port]" (host may be a bracketed IPv6 literal). */
function splitHostPort(authority: string): { host: string; port: string | null } {
  const m = /^(.*?)(?::(\d+))?$/.exec(authority);
  const host = m?.[1] ?? authority;
  const port = m?.[2] ?? null;
  return { host, port: port === null ? null : String(Number(port)) };
}

/** Lower-cases and punycodes a pattern host; falls back to lower-case when it isn't a valid host. */
function canonicalPatternHost(host: string): string {
  try {
    return new URL(`http://${host}`).hostname;
  } catch {
    return host.toLowerCase();
  }
}

/** Percent-encodes a pattern path the way the URL parser encodes a page's path. */
function canonicalPatternPath(path: string): string {
  try {
    return new URL(`http://x${path}`).pathname;
  } catch {
    return path;
  }
}

/**
 * Matches a URL against a rule pattern, which is either a bare hostname
 * (e.g. "mail.google.com", also matching its subdomains) or a
 * hostname+path prefix (e.g. "docs.google.com/document", exact host only).
 * A leading "http://" or "https://" is ignored.
 *
 * The host part is case-insensitive and may be given as Unicode (it is
 * canonicalised like a URL host); the path part is case-sensitive. A
 * pattern with a port ("localhost:3000", "[::1]:8080/admin") only matches
 * URLs on that port (an omitted port counts as the scheme's default);
 * a pattern without a port matches any port.
 */
export function matchesRulePattern(url: string, pattern: string): boolean {
  try {
    const u = new URL(url);
    // A leading http(s):// is tolerated (people paste URLs) and ignored; the
    // scheme of the page is not constrained. Other schemes never match.
    const trimmed = pattern
      .trim()
      .replace(/^https?:\/\//i, '')
      .replace(/\/$/, '');
    const slash = trimmed.indexOf('/');
    const authority = slash === -1 ? trimmed : trimmed.slice(0, slash);
    // A query, fragment or userinfo in the host part can't be honoured, and
    // must not be silently swallowed into a looser match.
    if (/[?#]/.test(trimmed) || authority.includes('@')) return false;
    const patternPath = slash === -1 ? null : canonicalPatternPath(trimmed.slice(slash));

    const { host: rawHost, port } = splitHostPort(authority);
    const host = canonicalPatternHost(rawHost);

    if (port !== null && (u.port || DEFAULT_PORTS[u.protocol] || '') !== port) return false;

    if (patternPath !== null) {
      if (u.hostname !== host) return false;
      const path = u.pathname.replace(/\/$/, '');
      return path === patternPath || path.startsWith(`${patternPath}/`);
    }

    return u.hostname === host || u.hostname.endsWith(`.${host}`);
  } catch {
    return false;
  }
}

/** Hostname of a URL, or '' when it does not parse. */
export function extractDomain(url: string): string {
  try {
    const urlObj = new URL(url);
    return urlObj.hostname;
  } catch {
    return '';
  }
}

/** The most specific rule (longest pattern) matching a URL, if any. */
export function findRuleForUrl<R extends { pattern: string }>(
  rules: readonly R[],
  url: string
): R | undefined {
  return rules
    .filter((rule) => matchesRulePattern(url, rule.pattern))
    .sort((a, b) => b.pattern.length - a.pattern.length)[0];
}
