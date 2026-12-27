import type { Environment } from '../dev/environments';
import type { SavedPath } from './saved-paths';

const hostOf = (origin: string) => new URL(origin).host;

/**
 * The site a host belongs to, and that site's other addresses. A host that is one of a site's
 * addresses belongs to it (`staging.test` to `localhost:3000`). Addresses saved before sites had
 * them are one shared group: they count for a site only when it is one of them.
 */
export function addressesOf(host: string, all: readonly Environment[]) {
  const site = all.find((e) => e.site !== undefined && hostOf(e.origin) === host)?.site ?? host;
  const shared = all.filter((e) => e.site === undefined);
  const inShared = shared.some((e) => hostOf(e.origin) === site);
  return {
    site,
    addresses: all.filter((e) => (e.site === undefined ? inShared : e.site === site)),
  };
}

/** The link a saved path opens on `base`, or on its own address when it is on that one alone. */
export function linkOf(path: Pick<SavedPath, 'path' | 'params' | 'origin'>, base: string): string {
  const u = new URL(path.path, path.origin ?? base);
  // Added to the text itself: what the path already has keeps its exact spelling and its repeats.
  const more = new URLSearchParams(path.params).toString();
  if (more) u.search = u.search ? `${u.search}&${more}` : more;
  return u.href;
}

/**
 * What was typed or pasted for a path. Options that stand there once become link options; one
 * that is repeated (`?tag=a&tag=b`) stays in the path, where none of it is lost.
 */
export function readPath(typed: string, base: string) {
  const text = typed.trim();
  let u: URL;
  try {
    const whole = /^[a-z][a-z0-9+.-]*:/i.test(text);
    u = new URL(whole || text.startsWith('/') ? text : `/${text}`, base);
  } catch {
    return undefined;
  }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) return undefined;
  const pairs = [...u.searchParams];
  const repeated = pairs.some(([k], i) => k === '' || pairs.findIndex(([x]) => x === k) !== i);
  return {
    origin: u.origin,
    path: `${u.pathname}${repeated ? u.search : ''}${u.hash}`,
    params: repeated ? {} : Object.fromEntries(pairs),
  };
}
