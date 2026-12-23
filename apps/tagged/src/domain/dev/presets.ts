import type { ChromeApi } from '../../platform/chrome-api';
/**
 * Query-param presets (§3.8, §7.10: "A query preset adds or removes only its own parameters;
 * everything else in the query stays"). The query is edited as raw `&` segments, never
 * reserialised, so other params keep their bytes (signed URLs). Pure: no storage, no API.
 */

import { DevInputError } from './environments';

/** A named patch of query params, e.g. `{ debug: '1' }`. Stored in IndexedDB v9. */
export interface QueryPreset {
  id: string;
  /** Shown in the palette, e.g. `debug`. Matched case-insensitively as typed. */
  name: string;
  params: Record<string, string>;
  createdAt: number;
}

/** The query of `url` as a plain map (last value of a repeated key wins). */
export function paramsOf(url: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of new URL(url).searchParams) out[k] = v;
  return out;
}

const isHttp = (url: string): boolean => {
  try {
    const p = new URL(url).protocol;
    return p === 'http:' || p === 'https:';
  } catch {
    return false;
  }
};

/** The decoded pair of one raw segment (`undefined` for an empty one). */
const decode = (segment: string): [string, string] | undefined =>
  [...new URLSearchParams(`&${segment}`)][0];

const isKey = (segment: string, key: string) => decode(segment)?.[0] === key;
const isPair = (segment: string, key: string, value: string) => {
  const pair = decode(segment);
  return pair?.[0] === key && pair[1] === value;
};

/** `url` cut into what is before the `?`, the raw query and the `#…`. */
export function splitQuery(url: string): { base: string; query: string; hash: string } {
  const h = url.indexOf('#');
  const head = h < 0 ? url : url.slice(0, h);
  const q = head.indexOf('?');
  return {
    base: q < 0 ? head : head.slice(0, q),
    query: q < 0 ? '' : head.slice(q + 1),
    hash: h < 0 ? '' : url.slice(h),
  };
}

/** Sets `key=value` where the key first stood, dropping its other repeats; else appends it. */
function setPair(segments: string[], key: string, value: string): string[] {
  if (segments.some((s) => isPair(s, key, value))) return segments;
  const added = new URLSearchParams([[key, value]]).toString();
  const at = segments.findIndex((s) => isKey(s, key));
  if (at < 0) return [...segments, added];
  return segments.flatMap((s, i) => (i === at ? [added] : isKey(s, key) ? [] : [s]));
}

/**
 * Toggles `params` on `url`'s query.
 *  - Every pair present → off. With `previous` (the query before it was turned on) that query
 *    comes back; without it only one matching segment per pair goes: what the preset added.
 *  - Otherwise → on, and `before` is the query to pass back as `previous`.
 * Path and hash are untouched. An empty preset is a no-op (`applied: false`).
 */
export function togglePreset(
  url: string,
  params: Record<string, string>,
  previous?: string
): { url: string; applied: boolean; before?: string } {
  if (!isHttp(url)) throw new DevInputError(`Not an http(s) page URL: ${url}`);
  const pairs = Object.entries(params);
  if (pairs.length === 0) return { url, applied: false };
  const { base, query, hash } = splitQuery(url);
  let segments = query === '' ? [] : query.split('&');
  const join = (q: string) => `${base}${q === '' ? '' : `?${q}`}${hash}`;
  if (pairs.every(([k, v]) => segments.some((s) => isPair(s, k, v)))) {
    if (previous !== undefined) return { url: join(previous), applied: false };
    for (const [k, v] of pairs) {
      const at = segments.map((s) => isPair(s, k, v)).lastIndexOf(true);
      segments.splice(at, 1);
    }
    return { url: join(segments.join('&')), applied: false };
  }
  for (const [k, v] of pairs) segments = setPair(segments, k, v);
  return { url: join(segments.join('&')), applied: true, before: query };
}

/** Session-storage keys holding the query each preset replaced (they may hold tokens). */
export const PRESET_MEMORY_PREFIX = 'devPreset:';
export const presetMemoryKey = (id: string) => `${PRESET_MEMORY_PREFIX}${id}`;

/** The remembered queries are keyed by page URL: private pages go. */
export async function purgePrivatePresetMemory(
  api: ChromeApi,
  isPrivate: (url: string) => boolean
) {
  for (const [key, raw] of Object.entries(await api.storage.session.get())) {
    if (!key.startsWith(PRESET_MEMORY_PREFIX) || !Array.isArray(raw)) continue;
    const kept = raw.filter((m: { at?: unknown }) => typeof m.at === 'string' && !isPrivate(m.at));
    if (kept.length === raw.length) continue;
    if (kept.length === 0) await api.storage.session.remove(key);
    else await api.storage.session.set({ [key]: kept });
  }
}
