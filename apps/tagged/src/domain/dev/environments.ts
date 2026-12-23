/**
 * Dev environments and origin switching (§7.6 `!staging`, §7.10 "the origin swapped and the
 * path and query kept", §3.8 "Env switching (localhost ↔ staging ↔ prod, same path)").
 *
 * An environment is a label plus a bare origin (`scheme://host[:port]`). Switching a tab keeps
 * its path, query and hash and swaps only that origin — a real navigation, so Back undoes it
 * (§7.10). Pure: no clock, no storage, no API.
 */

/** Thrown for anything that is not a usable http(s) origin or page URL. */
export class DevInputError extends Error {}

/** An environment as stored (IndexedDB v9). `origin` is always the `normaliseOrigin` form. */
export interface Environment {
  id: string;
  /** Shown in the palette, e.g. `local`, `staging`, `prod`. */
  label: string;
  /** `scheme://host[:port]`, no path, query, hash or credentials, default port dropped. */
  origin: string;
  createdAt: number;
}

const HTTP = /^https?:$/;

function parseHttp(value: string, what: string): URL {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    throw new DevInputError(`${what} is not a URL: ${value}`);
  }
  if (!HTTP.test(u.protocol)) throw new DevInputError(`${what} must be http(s): ${value}`);
  if (u.username !== '' || u.password !== '') {
    // Never echo the value: it holds the password.
    throw new DevInputError(`${what} must not carry credentials.`);
  }
  return u;
}

/**
 * A bare origin. Drops the default port (80/443), rejects paths, queries, hashes, credentials
 * and non-http schemes. `http://localhost:3000/` is accepted: the trailing slash is the root.
 */
export function normaliseOrigin(input: string): string {
  const u = parseHttp(input, 'An environment origin');
  if ((u.pathname !== '/' && u.pathname !== '') || u.search !== '' || u.hash !== '') {
    throw new DevInputError(`An environment origin has no path: ${input}`);
  }
  return u.origin;
}

/** The origin of an http(s) page URL (`normaliseOrigin` rules), or `undefined`. */
export function pageOrigin(url: string): string | undefined {
  try {
    const u = parseHttp(url, 'A page URL');
    return u.origin;
  } catch {
    return undefined;
  }
}

/**
 * The page URL on `targetOrigin`: same path, query and hash, only the origin swapped.
 * `targetOrigin` is normalised first, so `https://staging.test:443` and `https://staging.test`
 * are the same target. Throws `DevInputError` for a non-http page or a bad target.
 */
export function swapOrigin(url: string, targetOrigin: string): string {
  const page = parseHttp(url, 'A page URL');
  const target = new URL(normaliseOrigin(targetOrigin));
  // Set the parts on a URL already on the target. Never join strings: a path such as
  // `//other.host/x` would be read as a new authority.
  const next = new URL(target.origin);
  next.pathname = page.pathname;
  next.search = page.search;
  next.hash = page.hash;
  if (next.origin !== target.origin) {
    throw new DevInputError(`Switching was refused: the result would leave ${target.origin}.`);
  }
  return next.href;
}
