/**
 * What may be handed to a model about a page: the host and path, never a query, a hash or
 * credentials, and nothing in the title that repeats them.
 */
import { siteOf } from '../tags/site';
import type { PublicPage } from './tasks';

const HIDDEN = '…';
const RANDOM_FROM = 16;
/** A word a person would write; anything else in a long path part looks like a token. */
const READABLE = /^(\d{1,8}|\p{Lu}?\p{Ll}{1,20}|\p{Lu}{1,8}|\p{Lo}{1,20}|[A-Za-z]{1,10}\d{1,4})$/u;

/** Percent escapes decoded where they can be; a broken one stays as it is. */
function decode(text: string): string {
  return text.replace(/(%[0-9a-f]{2})+/gi, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
}

const looksRandom = (part: string): boolean =>
  part.length >= RANDOM_FROM &&
  !decode(part)
    .split(/[-_.~+, ]+/)
    .every((word) => word === '' || READABLE.test(word));

/** `host` or `scheme://…`, `www.…`, `name.tld/…`: a title that is really an address. */
const ADDRESS = /^\s*([a-z][a-z0-9+.-]*:\/\/|www\.\S|[^\s/]+\.[a-z]{2,}(:\d+)?\/)/i;

const urlLike = (word: string): boolean =>
  /[?#=]/.test(word) &&
  (word.includes('/') ||
    /[\p{L}\p{N}_%.-]=\S/u.test(word) ||
    /^[?#&][^?#&]{3,}/.test(word) ||
    /\.[a-z]{2,4}[?#]\S/i.test(word));

function repeatsAddress(title: string, u: URL): boolean {
  const shown = decode(title).trim().toLowerCase();
  const bare = (s: string) => s.replace(/^[a-z]+:\/\//, '').replace(/^www\./, '');
  const host = bare(u.host.toLowerCase());
  const path = decode(u.pathname).toLowerCase();
  if (shown === '' || ADDRESS.test(shown)) return true;
  const start = bare(shown);
  if (start === host || start === u.hostname || start.startsWith(`${host}/`)) return true;
  return path.length > 1 && shown.includes(`${host}${path}`);
}

export function publicPage(title: string, url: string): PublicPage | undefined {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return undefined;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined;

  const hidden: string[] = [];
  const path = u.pathname
    .split('/')
    .map((segment) => {
      const part = segment.split(';')[0] as string;
      if (!looksRandom(part)) return part;
      hidden.push(part, decode(part));
      return HIDDEN;
    })
    .join('/');

  let shown: string;
  if (repeatsAddress(title, u)) shown = siteOf(url) ?? u.hostname;
  else {
    shown = title;
    for (const part of hidden) shown = shown.replaceAll(part, HIDDEN);
    if (/[?#=]/.test(decode(shown))) {
      shown = shown
        .split(/\s+/)
        .filter((word) => !urlLike(word) && !urlLike(decode(word)))
        .join(' ');
    }
    shown ||= siteOf(url) ?? u.hostname;
  }
  return { title: shown, url: `${u.protocol}//${u.host}${path}` };
}
