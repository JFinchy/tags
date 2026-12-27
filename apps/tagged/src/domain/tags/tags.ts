import type { RecogniseOptions } from '@tag-manager/url';
import { type PageMeta, TAG_COLORS, type Tag, type TagColor, type TaggedDb } from '../db';
import { matchKeyOf, normalisedKey, pageIdentityKeys } from '../url-key';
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

import { segmentPrefix, tagCovers } from './match';
import {
  colorForName,
  fold,
  MAX_NEW_LEVELS,
  MAX_TAG_NAME_LENGTH,
  naturalCompare,
  normaliseTagName,
  tagKey,
} from './names';
import { applyChange } from './subtree';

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
 *    (`untagPage`, `setColor`, `renameTag` report `missing`).
 *  - `pagesForTags`: every `include` tag must be on the page, no `exclude` tag may be, and
 *    exclude wins when a name is in both. An unknown include tag matches nothing; an unknown
 *    exclude tag excludes nothing.
 *  - `tagIds` can reference a tag that no longer exists (a deleted tag synced from another
 *    device). Readers must skip unknown ids; deleting a tag (subtree.ts) cleans up locally.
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
  /** A chosen colour (a Chrome group's), used only when creating a tag that does not exist yet. */
  initialColor?: TagColor;
  /** The names were typed by the person: a NEW tag follows the nesting rules (see `newTagName`). */
  typed?: boolean;
  /** Developer work-object recognition options: when set, sub-pages share one record via `matchKey`. */
  work?: RecogniseOptions;
  /** Hears the page as it was, inside the same transaction, when there was one. */
  onExisting?: (was: PageMeta) => void;
}

/** A typed name for a new tag: no empty segments, no leading or trailing slash, at most 3 levels. */
export function newTagName(raw: string): string {
  const parts = normaliseTagName(raw).split('/').filter(Boolean);
  if (parts.length === 0 || parts.length > MAX_NEW_LEVELS) throw new InvalidTagNameError(raw);
  return validName(parts.join('/'));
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

/** The record of a tag that does not exist yet. The caller stores it. */
export function newTag(raw: string, now: number, initialColor?: TagColor): Tag {
  const name = validName(raw);
  const chosen = initialColor !== undefined && TAG_COLORS.includes(initialColor);
  return {
    id: crypto.randomUUID(),
    name,
    key: tagKey(name),
    color: chosen ? initialColor : colorForName(name),
    ...(chosen ? { colorSet: true } : { inherits: true }),
    createdAt: now,
  };
}

/** Finds a tag by name (any case), or creates it with `initialColor` or the hash-derived colour. Needs a `rw` transaction on tags. */
async function ensureTag(
  db: TaggedDb,
  raw: string,
  now: number,
  initialColor?: TagColor,
  typed?: boolean
): Promise<Tag> {
  let name = validName(raw);
  let existing = await tagByName(db, name);
  if (existing) return existing;
  if (typed) {
    name = newTagName(name);
    existing = await tagByName(db, name);
    if (existing) return existing;
  }
  const tag = newTag(name, now, initialColor);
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
    const matchKey = matchKeyOf(cleanUrl, clock.work);
    const tags: Tag[] = [];
    for (const name of names) {
      tags.push(await ensureTag(db, name, now, clock.initialColor, clock.typed));
    }
    let existing = await db.pages.get(key);
    if (!existing && matchKey !== undefined) {
      existing = await db.pages.where('matchKey').equals(matchKey).first();
    }
    if (!existing && clock.work !== undefined) {
      for (const altKey of pageIdentityKeys(cleanUrl, clock.work)) {
        if (altKey === key) continue;
        existing = await db.pages.get(altKey);
        if (existing) break;
      }
    }
    if (existing) clock.onExisting?.(existing);
    const tagIds = [...new Set([...(existing?.tagIds ?? []), ...tags.map((t) => t.id)])];
    const next: PageMeta = existing
      ? {
          ...existing,
          title: page.title ?? existing.title,
          bookmarkId: page.bookmarkId ?? existing.bookmarkId,
          tagIds,
          updatedAt: now,
          ...(matchKey !== undefined && existing.matchKey === undefined ? { matchKey } : {}),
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
          ...(matchKey !== undefined ? { matchKey } : {}),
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
  clock: Clock & { work?: RecogniseOptions }
): Promise<boolean> {
  return db.transaction('rw', db.tags, db.pages, async () => {
    const tag = await tagByName(db, tagName);
    if (!tag) return false;
    const cleanUrl = stripCredentials(url);
    const key = normalisedKey(cleanUrl);
    const matchKey = matchKeyOf(cleanUrl, clock.work);
    let page = await db.pages.get(key);
    if (!page && matchKey !== undefined) {
      page = await db.pages.where('matchKey').equals(matchKey).first();
    }
    if (!page && clock.work !== undefined) {
      for (const altKey of pageIdentityKeys(cleanUrl, clock.work)) {
        if (altKey === key) continue;
        page = await db.pages.get(altKey);
        if (page) break;
      }
    }
    if (!page?.tagIds.includes(tag.id)) return false;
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
 * Renames a tag and everything under it (subtree.ts). A new name that matches a different existing
 * tag (case-insensitively) merges into that tag, which keeps its own spelling and colour. A
 * case-only change of the same tag ("auth" to "Auth") is a plain rename. The colour of a renamed
 * tag is kept, so a rename never recolours your chips. `tag` is what `from` itself became.
 */
export async function renameTag(
  db: TaggedDb,
  from: string,
  to: string,
  clock: Clock
): Promise<RenameResult> {
  const newName = validName(to);
  return db.transaction(
    'rw',
    [db.tags, db.pages, db.workspaces, db.learned, db.meta, db.reading, db.savedPaths],
    async () => {
      const done = await applyChange(
        db,
        { op: 'rename', name: normaliseTagName(from), to: newName },
        clock.now()
      );
      if (!done) return { status: 'missing' } as const;
      const first = done.moved[0]!;
      const tag = (await db.tags.get(first.finalId as string)) as Tag;
      return first.finalId === first.before.id
        ? ({ status: 'renamed', tag } as const)
        : ({ status: 'merged', tag, pagesChanged: done.pagesChanged } as const);
    }
  );
}

export async function setColor(db: TaggedDb, name: string, color: TagColor): Promise<boolean> {
  if (!TAG_COLORS.includes(color)) throw new Error(`Not a Chrome tab-group colour: ${color}`);
  const tag = await tagByName(db, name);
  if (!tag) return false;
  await db.tags.put({ ...tag, color, colorSet: true });
  return true;
}

/**
 * Pages matching every `include` term and no `exclude` term (exclude wins). A name covers its
 * subtree, `=#name` the tag alone (match.ts). Uses the multi-entry `tagIds` index for the first
 * include term, so the cost follows that subtree's size; with no includes it scans once.
 */
export async function pagesForTags(
  db: TaggedDb,
  include: string[],
  exclude: string[] = []
): Promise<PageMeta[]> {
  const tags = await db.tags.toArray();
  const idsOf = (term: string) => tags.filter((t) => tagCovers(term, t.name)).map((t) => t.id);
  const terms = (names: string[]) => [...new Set(names.map(tagKey).filter(Boolean))];
  const inc = terms(include).map(idsOf);
  const excludeIds = new Set(terms(exclude).flatMap(idsOf));
  // An include term that covers no tag matches nothing.
  if (inc.some((ids) => ids.length === 0)) return [];
  const first = inc[0];
  const candidates =
    first === undefined
      ? await db.pages.toArray()
      : first.length === 1
        ? // One tag (the common case) needs no de-duplication.
          await db.pages
            .where('tagIds')
            .equals(first[0] as string)
            .toArray()
        : await db.pages.where('tagIds').anyOf(first).distinct().toArray();
  return candidates
    .filter(
      (p) =>
        inc.every((ids) => ids.some((id) => p.tagIds.includes(id))) &&
        !p.tagIds.some((id) => excludeIds.has(id))
    )
    .sort((a, b) => b.updatedAt - a.updatedAt || a.key.localeCompare(b.key));
}

export interface TagSuggestion {
  tag: Tag;
  /** Pages carrying the tag. */
  count: number;
}

/**
 * Tags with a segment that starts with `prefix` (case-insensitive, a leading `#` ignored), most used
 * first, then by name. With `isPrivate`, pages of private sites are not counted.
 */
export async function suggestTags(
  db: TaggedDb,
  prefix: string,
  limit = 8,
  isPrivate?: (url: string) => boolean
): Promise<TagSuggestion[]> {
  const p = fold(prefix.trim().replace(/^=?#+/, ''));
  const matches = (await db.tags.toArray()).filter((t) => segmentPrefix(t.key, p));
  const counted = await Promise.all(
    matches.map(async (tag) => {
      const pages = db.pages.where('tagIds').equals(tag.id);
      // A page's primary key is its normalised URL, so no page needs reading.
      const count = isPrivate
        ? ((await pages.primaryKeys()) as string[]).filter((key) => !isPrivate(key)).length
        : await pages.count();
      return { tag, count };
    })
  );
  return (
    counted
      // The tag typed exactly leads, so the limit cannot cut it off behind more used ones.
      .sort(
        (a, b) =>
          Number(b.tag.key === p) - Number(a.tag.key === p) ||
          b.count - a.count ||
          naturalCompare(a.tag.key, b.tag.key)
      )
      .slice(0, limit)
  );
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
  limit = 5,
  isPrivate: (url: string) => boolean = () => false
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
    if (page.key === ownKey || page.tagIds.length === 0 || isPrivate(page.url)) return;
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
