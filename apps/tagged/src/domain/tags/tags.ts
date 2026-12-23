import { type PageMeta, TAG_COLORS, type Tag, type TagColor, type TaggedDb } from '../db';
import { normalisedKey } from '../url-key';
import { hostOf, registrableDomain } from './site';

/** The URL to store: no username or password (they would end up in exports and sync). */
function stripCredentials(url: string): string {
  try {
    const u = new URL(url);
    if (!u.username && !u.password) return url;
    u.username = '';
    u.password = '';
    return u.href;
  } catch {
    return url;
  }
}

import { renameWorkspaceTag } from '../workspaces/store';
import {
  colorForName,
  MAX_TAG_NAME_LENGTH,
  naturalCompare,
  normaliseTagName,
  tagKey,
} from './names';

/**
 * The tags model (reset proposal §5.2): tags, and page metadata keyed by STRICT normalised URL.
 *
 * Decisions:
 *  - Identity: a tag is unique by its case-folded name ("Auth" and "auth" are one tag; the first
 *    spelling is kept for display). The `id` is random and survives renames.
 *  - A page whose URL changes normalisation class (http to https, another query or hash) is a
 *    NEW key. The old record is not migrated or merged; the stash/bookmark layer decides what to
 *    do about the old page. This is deliberate (§7.16 rule 7: never conflate different pages).
 *  - Tag operations on a name that does not exist create it (`tagPage`), or do nothing
 *    (`untagPage`, `setColor`, `deleteTag`, `renameTag` report `missing`).
 *  - `pagesForTags`: every `include` tag must be on the page, no `exclude` tag may be, and
 *    exclude wins when a name is in both. An unknown include tag matches nothing; an unknown
 *    exclude tag excludes nothing.
 *  - `tagIds` can reference a tag that no longer exists (a deleted tag synced from another
 *    device). Readers must skip unknown ids; `deleteTag` itself cleans up locally.
 */

export class InvalidTagNameError extends Error {
  constructor(raw: string) {
    super(`Not a valid tag name: ${JSON.stringify(raw)}`);
    this.name = 'InvalidTagNameError';
  }
}

export interface Clock {
  now: () => number;
}

export interface TagPageOptions extends Clock {
  /** Colour used only when creating a tag that does not exist yet. */
  initialColor?: TagColor;
}

function validName(raw: string): string {
  const name = normaliseTagName(raw);
  if (!name || name.length > MAX_TAG_NAME_LENGTH) throw new InvalidTagNameError(raw);
  return name;
}

async function tagByName(db: TaggedDb, raw: string): Promise<Tag | undefined> {
  const key = tagKey(raw);
  return key ? db.tags.where('key').equals(key).first() : undefined;
}

/** Finds a tag by name (any case), or creates it with `initialColor` or the hash-derived colour. Needs a `rw` transaction on tags. */
async function ensureTag(
  db: TaggedDb,
  raw: string,
  now: number,
  initialColor?: TagColor
): Promise<Tag> {
  const name = validName(raw);
  const existing = await tagByName(db, name);
  if (existing) return existing;
  const color =
    initialColor && TAG_COLORS.includes(initialColor) ? initialColor : colorForName(name);
  const tag: Tag = {
    id: crypto.randomUUID(),
    name,
    key: tagKey(name),
    color,
    createdAt: now,
  };
  await db.tags.add(tag);
  return tag;
}

export async function getTag(db: TaggedDb, name: string): Promise<Tag | undefined> {
  return tagByName(db, name);
}

export async function listTags(db: TaggedDb): Promise<Tag[]> {
  return (await db.tags.toArray()).sort((a, b) => naturalCompare(a.key, b.key));
}

export interface TagPageInput {
  url: string;
  title?: string;
  /** This device's bookmark for the page. */
  bookmarkId?: string;
}

/** Adds tags (created if new) to a page, creating its record if needed. Idempotent. */
export async function tagPage(
  db: TaggedDb,
  page: TagPageInput,
  tagNames: string[],
  clock: TagPageOptions
): Promise<PageMeta> {
  const names = tagNames.map(validName);
  return db.transaction('rw', db.tags, db.pages, async () => {
    const now = clock.now();
    const cleanUrl = stripCredentials(page.url);
    const key = normalisedKey(cleanUrl);
    const tags: Tag[] = [];
    for (const name of names) tags.push(await ensureTag(db, name, now, clock.initialColor));
    const existing = await db.pages.get(key);
    const tagIds = [...new Set([...(existing?.tagIds ?? []), ...tags.map((t) => t.id)])];
    const next: PageMeta = existing
      ? {
          ...existing,
          title: page.title ?? existing.title,
          bookmarkId: page.bookmarkId ?? existing.bookmarkId,
          tagIds,
          updatedAt: now,
        }
      : {
          key,
          url: cleanUrl,
          title: page.title ?? cleanUrl,
          tagIds,
          bookmarkId: page.bookmarkId,
          createdAt: now,
          updatedAt: now,
          retrievals: 0,
        };
    await db.pages.put(next);
    return next;
  });
}

/**
 * Makes the page's tags exactly `names` (created if new, never deleted from the tag list), except
 * that tags for which `keep` is true stay on the page whatever `names` says. Used by the `#tags`
 * parse-back: tags that cannot be written in a title must not vanish because the title lacks them.
 * Returns the page, or undefined when there is no record for `key`. Writes only when something
 * changed, so calling it twice is the same as calling it once.
 */
export async function setPageTags(
  db: TaggedDb,
  key: string,
  names: string[],
  clock: Clock,
  keep: (tag: Tag) => boolean = () => false
): Promise<PageMeta | undefined> {
  const wanted = names.map(validName);
  return db.transaction('rw', db.tags, db.pages, async () => {
    const page = await db.pages.get(key);
    if (!page) return undefined;
    const now = clock.now();
    const current = (await db.tags.bulkGet(page.tagIds)).flatMap((t) => (t ? [t] : []));
    const kept = current.filter(keep);
    const created: Tag[] = [];
    for (const name of wanted) created.push(await ensureTag(db, name, now));
    const ids = [...new Set([...kept.map((t) => t.id), ...created.map((t) => t.id)])];
    // Ids that no longer resolve to a tag are dropped (they could not be shown anyway).
    const same = ids.length === page.tagIds.length && ids.every((id) => page.tagIds.includes(id));
    if (same) return page;
    const next = { ...page, tagIds: ids, updatedAt: now };
    await db.pages.put(next);
    return next;
  });
}

/** Removes a tag from a page. Returns false when the page or the tag did not apply. The tag itself stays. */
export async function untagPage(
  db: TaggedDb,
  url: string,
  tagName: string,
  clock: Clock
): Promise<boolean> {
  return db.transaction('rw', db.tags, db.pages, async () => {
    const tag = await tagByName(db, tagName);
    const page = await db.pages.get(normalisedKey(url));
    if (!tag || !page?.tagIds.includes(tag.id)) return false;
    await db.pages.put({
      ...page,
      tagIds: page.tagIds.filter((id) => id !== tag.id),
      updatedAt: clock.now(),
    });
    return true;
  });
}

export type RenameResult =
  | { status: 'renamed'; tag: Tag }
  /** The new name belongs to another tag: pages moved onto it, `tagIds` deduped, the old tag deleted. */
  | { status: 'merged'; tag: Tag; pagesChanged: number }
  | { status: 'missing' };

/**
 * Renames a tag. A new name that matches a different existing tag (case-insensitively) merges
 * into that tag, which keeps its own spelling and colour. A case-only change of the same tag
 * ("auth" to "Auth") is a plain rename. The colour of a renamed tag is kept (it does not follow
 * the new name's hash), so a rename never recolours your chips.
 */
export async function renameTag(
  db: TaggedDb,
  from: string,
  to: string,
  clock: Clock
): Promise<RenameResult> {
  const newName = validName(to);
  return db.transaction('rw', db.tags, db.pages, db.workspaces, async () => {
    const source = await tagByName(db, from);
    if (!source) return { status: 'missing' } as const;
    const target = await tagByName(db, newName);
    if (!target || target.id === source.id) {
      const tag: Tag = { ...source, name: newName, key: tagKey(newName) };
      await db.tags.put(tag);
      await renameWorkspaceTag(db, source.key, tag.name, clock.now());
      return { status: 'renamed', tag } as const;
    }
    const now = clock.now();
    const affected = await db.pages.where('tagIds').equals(source.id).toArray();
    for (const page of affected) {
      const tagIds = [...new Set(page.tagIds.map((id) => (id === source.id ? target.id : id)))];
      await db.pages.put({ ...page, tagIds, updatedAt: now });
    }
    await db.tags.delete(source.id);
    await renameWorkspaceTag(db, source.key, target.name, now);
    return { status: 'merged', tag: target, pagesChanged: affected.length } as const;
  });
}

/** Deletes a tag and removes it from every page that referenced it. Returns the pages changed, or -1 if missing. */
export async function deleteTag(db: TaggedDb, name: string, clock: Clock): Promise<number> {
  return db.transaction('rw', db.tags, db.pages, async () => {
    const tag = await tagByName(db, name);
    if (!tag) return -1;
    const affected = await db.pages.where('tagIds').equals(tag.id).toArray();
    const now = clock.now();
    for (const page of affected) {
      await db.pages.put({
        ...page,
        tagIds: page.tagIds.filter((id) => id !== tag.id),
        updatedAt: now,
      });
    }
    await db.tags.delete(tag.id);
    return affected.length;
  });
}

export async function setColor(db: TaggedDb, name: string, color: TagColor): Promise<boolean> {
  if (!TAG_COLORS.includes(color)) throw new Error(`Not a Chrome tab-group colour: ${color}`);
  const tag = await tagByName(db, name);
  if (!tag) return false;
  await db.tags.put({ ...tag, color });
  return true;
}

/**
 * Pages carrying every `include` tag and none of the `exclude` tags (exclude wins). Names are
 * matched case-insensitively. Uses the multi-entry `tagIds` index for the first include tag, so
 * the cost follows that tag's size, not the page count; with no includes it scans once.
 */
export async function pagesForTags(
  db: TaggedDb,
  include: string[],
  exclude: string[] = []
): Promise<PageMeta[]> {
  const resolve = async (names: string[]) => {
    const keys = [...new Set(names.map(tagKey).filter(Boolean))];
    const tags = keys.length ? await db.tags.where('key').anyOf(keys).toArray() : [];
    return { keys, tags };
  };
  const inc = await resolve(include);
  const exc = await resolve(exclude);
  const excludeIds = new Set(exc.tags.map((t) => t.id));
  // Exclude wins: a tag named in both lists can never match.
  if (inc.tags.some((t) => excludeIds.has(t.id))) return [];
  // An include tag that does not exist matches nothing.
  if (inc.tags.length < inc.keys.length) return [];
  const includeIds = inc.tags.map((t) => t.id);
  const first = includeIds[0];
  const candidates =
    first === undefined
      ? await db.pages.toArray()
      : await db.pages.where('tagIds').equals(first).toArray();
  return candidates
    .filter(
      (p) =>
        includeIds.every((id) => p.tagIds.includes(id)) &&
        !p.tagIds.some((id) => excludeIds.has(id))
    )
    .sort((a, b) => b.updatedAt - a.updatedAt || a.key.localeCompare(b.key));
}

export interface TagSuggestion {
  tag: Tag;
  /** Pages carrying the tag. */
  count: number;
}

/** Tags whose name starts with `prefix` (case-insensitive, a leading `#` ignored), most used first, then by name. */
export async function suggestTags(
  db: TaggedDb,
  prefix: string,
  limit = 8
): Promise<TagSuggestion[]> {
  const p = prefix.normalize('NFC').trim().replace(/^#+/, '').toLowerCase();
  const matches = p ? await db.tags.where('key').startsWith(p).toArray() : await db.tags.toArray();
  const counted = await Promise.all(
    matches.map(async (tag) => ({
      tag,
      count: await db.pages.where('tagIds').equals(tag.id).count(),
    }))
  );
  return counted
    .sort((a, b) => b.count - a.count || naturalCompare(a.tag.key, b.tag.key))
    .slice(0, limit);
}

export interface DomainTagSuggestion {
  tag: Tag;
  /** Other pages carrying the tag within `scope`. */
  count: number;
  /** `host`: the same exact host. `domain`: the same registrable domain (see site.ts). */
  scope: 'host' | 'domain';
}

/**
 * Tags to offer for `url`, learned from OTHER pages of the same site (reset proposal §3.8 domain
 * tag suggestions). Heuristic, local, no network.
 *
 *  - Candidates are the tags on other pages with the same exact host, then (as a second tier) on
 *    other pages with the same registrable domain (eTLD+1 approximation, see site.ts: `foo.github.io`
 *    and `bar.github.io`, or `a.co.uk` and `b.co.uk`, are different sites). A tag seen on both tiers
 *    ranks in the first.
 *  - Within a tier: more pages carrying it first, then the more recently updated page, then name.
 *  - Never offered: tags the page already has (`existingTagIds`), tags that no longer exist, tags on
 *    the page's own record, and anything for a non-http(s) URL.
 *  - IP addresses, `localhost` and single-label hosts match their exact host only.
 */
export async function suggestTagsForUrl(
  db: TaggedDb,
  url: string,
  existingTagIds: readonly string[],
  limit = 5
): Promise<DomainTagSuggestion[]> {
  const host = hostOf(url);
  if (!host || limit < 1) return [];
  const domain = registrableDomain(host);
  const ownKey = normalisedKey(stripCredentials(url));
  const have = new Set(existingTagIds);

  interface Tally {
    pages: number;
    newest: number;
  }
  const hostTally = new Map<string, Tally>();
  const domainTally = new Map<string, Tally>();
  const bump = (map: Map<string, Tally>, tagId: string, updatedAt: number) => {
    const t = map.get(tagId);
    if (t) {
      t.pages += 1;
      t.newest = Math.max(t.newest, updatedAt);
    } else map.set(tagId, { pages: 1, newest: updatedAt });
  };

  await db.pages.each((page) => {
    if (page.key === ownKey || page.tagIds.length === 0) return;
    const pageHost = hostOf(page.url);
    if (!pageHost) return;
    const sameHost = pageHost === host;
    const sameDomain = !sameHost && domain !== undefined && registrableDomain(pageHost) === domain;
    if (!sameHost && !sameDomain) return;
    for (const tagId of new Set(page.tagIds)) {
      if (have.has(tagId)) continue;
      bump(sameHost ? hostTally : domainTally, tagId, page.updatedAt);
    }
  });

  const ids = [...new Set([...hostTally.keys(), ...domainTally.keys()])];
  if (ids.length === 0) return [];
  const live = new Map<string, Tag>();
  for (const tag of await db.tags.bulkGet(ids)) if (tag) live.set(tag.id, tag);

  const ranked = (tally: Map<string, Tally>, scope: DomainTagSuggestion['scope']) =>
    [...tally]
      .flatMap(([id, t]) => {
        const tag = live.get(id);
        return tag ? [{ tag, count: t.pages, newest: t.newest, scope }] : [];
      })
      .sort(
        (a, b) => b.count - a.count || b.newest - a.newest || naturalCompare(a.tag.key, b.tag.key)
      );
  const first = ranked(hostTally, 'host');
  const taken = new Set(first.map((s) => s.tag.id));
  const second = ranked(domainTally, 'domain').filter((s) => !taken.has(s.tag.id));
  return [...first, ...second]
    .slice(0, limit)
    .map(({ tag, count, scope }): DomainTagSuggestion => ({ tag, count, scope }));
}
