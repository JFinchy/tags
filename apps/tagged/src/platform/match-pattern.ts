/**
 * Chrome extension match patterns (`<all_urls>`, `https://*.example.com/a/*`), as used by
 * `tabs.query({ url })`. Used by the in-memory fake so its query semantics follow Chrome's.
 */

const SCHEMES_FOR_WILDCARD = new Set(['http:', 'https:']);

function globToRegExp(glob: string): RegExp {
  const escaped = glob.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`);
}

export function isValidMatchPattern(pattern: string): boolean {
  if (pattern === '<all_urls>') return true;
  return /^(\*|https?|file|ftp|wss?|chrome-extension):\/\/(\*|\*\.[^/*]+|[^/*]*)\/.*$/.test(
    pattern
  );
}

/** Does `url` match the match pattern? Throws on an invalid pattern, as Chrome does. */
export function matchesMatchPattern(pattern: string, url: string): boolean {
  if (!isValidMatchPattern(pattern)) throw new Error(`Invalid url pattern '${pattern}'`);
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (pattern === '<all_urls>') {
    return ['http:', 'https:', 'file:', 'ftp:', 'ws:', 'wss:'].includes(u.protocol);
  }
  const m = /^(\*|[a-z-]+):\/\/([^/]*)(\/.*)$/.exec(pattern);
  if (!m) return false;
  const [, scheme, host, path] = m as unknown as [string, string, string, string];

  if (scheme === '*') {
    if (!SCHEMES_FOR_WILDCARD.has(u.protocol)) return false;
  } else if (`${scheme}:` !== u.protocol) {
    return false;
  }

  if (host !== '*' && u.protocol !== 'file:') {
    if (host.startsWith('*.')) {
      const base = host.slice(2).toLowerCase();
      if (u.hostname !== base && !u.hostname.endsWith(`.${base}`)) return false;
    } else if (u.hostname !== host.toLowerCase()) {
      return false;
    }
  }

  return globToRegExp(path).test(`${u.pathname}${u.search}`);
}
