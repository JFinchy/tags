import { normaliseOrigin, normaliseSite } from '../dev/environments';
import { MAX_TAG_NAME_LENGTH, normaliseTagName } from '../tags/names';
import { textOf } from '../text-fields';
import { isHomePath, MAX_NAME } from './types';

/** A path on a site, saved to be opened again, on any of its addresses. */
export interface SavedPath {
  id: string;
  /** The site it belongs to: `host[:port]`, the same as an address's `site`. */
  site: string;
  name: string;
  /** `/…`, percent-encoded. */
  path: string;
  /** Set only for a path that is on one address alone. */
  origin?: string;
  params: Record<string, string>;
  /** Tag NAMES, like a workspace's; a tag rename or delete rewrites them. */
  tags: string[];
  /** The test user to switch to (a local id: test users are never exported). */
  profileId?: string;
  createdAt: number;
}

/** A saved path opens on any address of its site: private on one of them is private. */
export function isPrivatePath(
  p: SavedPath,
  environments: ReadonlyArray<{ site?: string; origin: string }>,
  isPrivate: (url: string) => boolean
): boolean {
  const origins = p.origin
    ? [p.origin]
    : [`https://${p.site}`, ...environments.filter((e) => e.site === p.site).map((e) => e.origin)];
  return isPrivate(`https://${p.site}/`) || origins.some((o) => isPrivate(`${o}${p.path}`));
}

export const MAX_SAVED_PATHS = 2_000;
const MAX_PARAMS = 32;
const MAX_PARAM_KEY = 100;
const MAX_PARAM_VALUE = 1_000;
const MAX_PATH_TAGS = 100;
const MAX_ID = 200;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function paramsOf(raw: unknown): Record<string, string> | undefined {
  if (!isRecord(raw)) return undefined;
  const entries = Object.entries(raw);
  const ok = entries.every(
    ([k, v]) =>
      k.length > 0 &&
      k.length <= MAX_PARAM_KEY &&
      typeof v === 'string' &&
      v.length <= MAX_PARAM_VALUE
  );
  return ok && entries.length <= MAX_PARAMS
    ? (Object.fromEntries(entries) as Record<string, string>)
    : undefined;
}

function tagsOf(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw) || raw.length > MAX_PATH_TAGS) return undefined;
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || item.length > MAX_TAG_NAME_LENGTH * 4) return undefined;
    const name = normaliseTagName(item);
    if (!name || name.length > MAX_TAG_NAME_LENGTH) return undefined;
    out.push(name);
  }
  return [...new Set(out)];
}

/** Whether a path pinned to one address is pinned to one of its own site's. */
export function onItsSite(
  path: Pick<SavedPath, 'site' | 'origin'>,
  addresses: ReadonlyArray<{ site?: string; origin: string }>
): boolean {
  const { site, origin } = path;
  return (
    origin === undefined ||
    new URL(origin).host === site ||
    addresses.some((a) => a.site === site && a.origin === origin)
  );
}

/** A saved path from outside, field by field; throws or returns `undefined` when unusable. */
export function parseSavedPath(raw: unknown): Omit<SavedPath, 'createdAt'> | undefined {
  if (!isRecord(raw)) return undefined;
  const id = textOf(raw.id, MAX_ID);
  const name = textOf(raw.name, MAX_NAME);
  const params = paramsOf(raw.params);
  const tags = tagsOf(raw.tags);
  if (!id || !name || !params || !tags || !isHomePath(raw.path)) return undefined;
  if (typeof raw.site !== 'string') return undefined;
  const profileId = textOf(raw.profileId, MAX_ID);
  try {
    return {
      id,
      site: normaliseSite(raw.site),
      name,
      path: raw.path,
      ...(raw.origin === undefined ? {} : { origin: normaliseOrigin(String(raw.origin)) }),
      params,
      tags,
      ...(profileId === undefined ? {} : { profileId }),
    };
  } catch {
    return undefined;
  }
}
