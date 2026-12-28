import type { MergeUndo } from '../context/duplicates';
import type { LearnedRow } from '../context/learned';
import { MERGE_UNDO_KEY } from '../context/merge-undo-key';
import type { PageMeta, Tag, TaggedDb } from '../db';
import type { ReadingUndo } from '../reading/store';
import { READING_UNDO_KEY, type ReadingRow } from '../reading/types';
import { cyrb53 } from '../snapshots/capture';
import { movedName, sameTag, tagCovers } from './match';
import { fold, MAX_NEW_LEVELS, MAX_TAG_NAME_LENGTH, normaliseTagName, tagKey } from './names';

/**
 * Renaming, merging and deleting a tag with everything under it (M4-4). The Dexie half is one
 * transaction: tags, pages, workspaces, learned rules and the Undo record. Site rules live in
 * `storage.sync` and bookmark titles in Chrome, so what is left to do there is written into the
 * same transaction (`PENDING_KEY`) and finished afterwards, again at worker start after a crash.
 *
 * Neither record holds a URL: a page is named by the hash of its key, so private pages can be put
 * back by Undo without their address being copied anywhere.
 */
export const UNDO_KEY = 'tags.undo';
export const PENDING_KEY = 'tags.pending';

export type TagChange =
  | { op: 'rename'; name: string; to: string }
  | { op: 'delete'; name: string; scope: 'only' | 'all' };

export class TagMoveError extends Error {}

export interface RuleTags {
  id: string;
  tags: string[];
}

export interface RuleEdit {
  id: string;
  before: string[];
  after: string[];
}

export interface Pending {
  rules: RuleEdit[];
  /** Hashes of the pages whose bookmark titles may be stale. */
  titles: string[];
  /** The names those titles may still carry, so they are taken off rather than kept as text. */
  former: string[];
}

interface MovedTag {
  before: Tag;
  /** The tag its pages end up on; absent for a delete. */
  finalId?: string;
  finalName?: string;
}

interface PageUndo {
  h: string;
  /** The changed tags the page carried. */
  had: string[];
  /** Target tags the page already carried, which Undo leaves. */
  kept: string[];
  /** Taken from a page folded away at the time, not from a live one. */
  folded?: true;
}

type Offer = NonNullable<ReadingRow['suggested']>[number];

/** Suggestions on one article that a change rewrote, by their place in the list. */
interface OfferUndo {
  h: string;
  moves: Array<{ at: number; from: Offer; to: Offer }>;
}

interface Lists {
  include: string[];
  exclude: string[];
}

type Words = { value: string; replacement?: string };

/** A surviving tag that took a merged tag's chosen colour: what it was, and what it became. */
interface Recoloured {
  id: string;
  color: Tag['color'];
  after: Tag['color'];
}

export interface UndoRecord {
  /** Its step in History. Records from before 2026-12-27 have none. */
  id?: string;
  change: TagChange;
  summary: string;
  at: number;
  tags: MovedTag[];
  pages: PageUndo[];
  /** The page records that other Undos held (merge, Reading), each under a name of its own. */
  snapshots?: PageUndo[];
  offers?: OfferUndo[];
  workspaces: Array<{ id: string; before: Lists; after: Lists }>;
  rules: RuleEdit[];
  learned: Array<{ h: string; before: Words; after: Words }>;
  recoloured?: Recoloured[];
  /** What merge targets took over from the tags merged into them. */
  given?: Given[];
  /** Saved paths whose tag names the change rewrote. */
  paths?: Array<{ id: string; before: string[]; after: string[] }>;
}

export const pageHash = (key: string): string => cyrb53(key);

const unique = (names: readonly string[]): string[] => [
  ...new Map(names.map((n) => [tagKey(n), n])).values(),
];
const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((n, i) => n === b[i]);

/** The new name, checked: what the person typed for a rename target. */
export function moveTarget(tags: readonly Tag[], from: string, raw: string): string {
  let to = normaliseTagName(raw);
  if (!tags.some((t) => sameTag(t.name, to))) to = to.split('/').filter(Boolean).join('/');
  if (!to) throw new TagMoveError('That is not a tag name.');
  if (!sameTag(from, to) && tagCovers(from, to)) {
    throw new TagMoveError('A tag cannot be moved inside itself.');
  }
  for (const t of tags) {
    const moved = movedName(t.name, from, to);
    if (moved === undefined) continue;
    const exists = tags.some((o) => sameTag(o.name, moved));
    const depth = moved.split('/').length;
    if (moved.length > MAX_TAG_NAME_LENGTH) throw new TagMoveError('That name is too long.');
    if (!exists && depth > Math.max(MAX_NEW_LEVELS, t.name.split('/').length)) {
      throw new TagMoveError(
        `Tags go at most ${MAX_NEW_LEVELS} levels deep: #${moved} is too deep.`
      );
    }
  }
  return to;
}

interface Plan {
  moved: MovedTag[];
  /** Renamed tags to write (keyed by the id they keep). */
  writes: Tag[];
  /** Tags that stay where they are and take a merged tag's chosen colour. */
  recolour: Tag[];
  recoloured: Recoloured[];
  given: Given[];
  merges: number;
}

const OWN = ['emoji', 'about', 'slot'] as const;
type Personal = Pick<Tag, (typeof OWN)[number]>;
interface Given {
  id: string;
  fields: Personal;
}

/** What `from` has of the person's own that `to` lacks. */
const gapsOf = (to: Tag, from: Tag): Personal =>
  Object.fromEntries(
    OWN.flatMap((k) => (to[k] === undefined && from[k] !== undefined ? [[k, from[k]]] : []))
  );

/** What a change does to the tag rows. `to` is already checked. */
export function planTags(tags: readonly Tag[], change: TagChange): Plan {
  if (change.op === 'delete') {
    const gone = tags.filter((t) =>
      change.scope === 'all' ? tagCovers(change.name, t.name) : sameTag(change.name, t.name)
    );
    const moved = gone.map((before) => ({ before }));
    return { moved, writes: [], recolour: [], recoloured: [], given: [], merges: 0 };
  }
  const sources = tags
    .filter((t) => tagCovers(change.name, t.name))
    .sort((a, b) => a.name.length - b.name.length || (a.key < b.key ? -1 : 1));
  const moving = new Set(sources.map((t) => t.id));
  const finals = new Map(tags.filter((t) => !moving.has(t.id)).map((t) => [t.key, t]));
  const writes: Tag[] = [];
  const recolour = new Map<string, Tag>();
  const recoloured: Recoloured[] = [];
  const given: Given[] = [];
  let merges = 0;
  const moved = sources.map((before): MovedTag => {
    const name = movedName(before.name, change.name, change.to) as string;
    const key = tagKey(name);
    let final = finals.get(key);
    if (final) {
      merges += 1;
      // The target's chosen colour stays; an automatic target takes the source's chosen one.
      // It also takes the emoji, description and number key it lacks.
      const fields = gapsOf(final, before);
      const colour = !final.colorSet && before.colorSet;
      if (colour) recoloured.push({ id: final.id, color: final.color, after: before.color });
      if (Object.keys(fields).length > 0) given.push({ id: final.id, fields });
      if (colour || Object.keys(fields).length > 0) {
        const chosen: Tag = {
          ...final,
          ...fields,
          ...(colour ? { color: before.color, colorSet: true } : {}),
        };
        finals.set(key, chosen);
        const at = writes.indexOf(final);
        if (at < 0) recolour.set(chosen.id, chosen);
        else writes[at] = chosen;
        final = chosen;
      }
    } else {
      final = { ...before, name, key };
      finals.set(key, final);
      writes.push(final);
    }
    return { before, finalId: final.id, finalName: final.name };
  });
  return { moved, writes, recolour: [...recolour.values()], recoloured, given, merges };
}

/** Site-rule default tags after the change (only the rules that change). */
export function planRules(
  rules: readonly RuleTags[],
  change: TagChange,
  gone: readonly MovedTag[]
): RuleEdit[] {
  return rules.flatMap(({ id, tags }) => {
    const after =
      change.op === 'rename'
        ? unique(tags.map((n) => movedName(n, change.name, change.to) ?? n))
        : tags.filter((n) =>
            change.scope === 'all'
              ? !tagCovers(change.name, n)
              : !gone.some((g) => sameTag(g.before.name, n))
          );
    return sameList(after, tags) ? [] : [{ id, before: [...tags], after }];
  });
}

/**
 * Workspaces that change. A rename rewrites their terms. A delete takes out each term that
 * covered a deleted tag and now covers nothing, so no exclude is left pointing at nothing.
 */
export function planWorkspaces<W extends Lists>(
  all: readonly W[],
  change: TagChange,
  tags: readonly Tag[],
  gone: readonly MovedTag[]
) {
  let map: (list: readonly string[]) => string[];
  if (change.op === 'rename') {
    map = (list) => unique(list.map((n) => movedName(n, change.name, change.to) ?? n));
  } else {
    const ids = new Set(gone.map((g) => g.before.id));
    const left = tags.filter((t) => !ids.has(t.id));
    const lost = (term: string) =>
      gone.some((g) => tagCovers(term, g.before.name)) &&
      !left.some((t) => tagCovers(term, t.name));
    map = (list) => list.filter((term) => !lost(term));
  }
  return all.flatMap((w) => {
    const after = { include: map(w.include), exclude: map(w.exclude) };
    if (sameList(after.include, w.include) && sameList(after.exclude, w.exclude)) return [];
    return [{ row: w, before: { include: w.include, exclude: w.exclude }, after }];
  });
}

const learnedId = (row: LearnedRow, value: string) => `${row.kind}|${row.host}|${fold(value)}`;

export function planLearned(
  rows: readonly LearnedRow[],
  change: TagChange,
  gone: readonly MovedTag[]
) {
  const taken = new Set(rows.map((r) => r.id));
  return rows.flatMap((row) => {
    // A `group` rule's value is a group title, not a tag.
    if (row.kind !== 'tag') return [];
    let { value, replacement } = row;
    if (change.op === 'rename') {
      const next = movedName(value, change.name, change.to) ?? value;
      const id = learnedId(row, next);
      // Another rule already sits there: this one keeps its old words rather than replace it.
      if (id === row.id || !taken.has(id)) {
        value = next;
        taken.add(id);
      }
      if (replacement !== undefined) {
        replacement = movedName(replacement, change.name, change.to) ?? replacement;
      }
    } else if (replacement !== undefined) {
      const lost = replacement;
      if (gone.some((g) => sameTag(g.before.name, lost))) replacement = undefined;
    }
    if (value === row.value && replacement === row.replacement) return [];
    return [
      {
        row,
        before: { value: row.value, replacement: row.replacement },
        after: { value, replacement },
      },
    ];
  });
}

async function writeLearned(db: TaggedDb, row: LearnedRow, words: Words): Promise<string> {
  const { replacement: _old, ...rest } = row;
  const id = learnedId(row, words.value);
  if (id !== row.id) await db.learned.delete(row.id);
  await db.learned.put({
    ...rest,
    id,
    value: words.value,
    ...(words.replacement ? { replacement: words.replacement } : {}),
  });
  return id;
}

/**
 * Tags offered on Reading follow the rename or merge. A deleted one keeps its old id, so it is
 * not shown, and comes back if the delete is undone.
 */
const followOffers =
  (moved: readonly MovedTag[]) =>
  (row: ReadingRow): ReadingRow =>
    row.suggested
      ? {
          ...row,
          suggested: row.suggested.map((s) => {
            const m = moved.find((m) =>
              s.id === undefined ? sameTag(s.name, m.before.name) : s.id === m.before.id
            );
            return m ? { name: m.finalName ?? m.before.name, id: m.finalId ?? m.before.id } : s;
          }),
        }
      : row;

const sameOffer = (a: Offer, b: Offer) => a.id === b.id && a.name === b.name;

/** `follow`, noting what it rewrote, the first time each article is seen. */
function noting(follow: (row: ReadingRow) => ReadingRow, into: Map<string, OfferUndo['moves']>) {
  return (row: ReadingRow): ReadingRow => {
    const next = follow(row);
    const moves = (row.suggested ?? []).flatMap((from, at) => {
      const to = next.suggested?.[at] as Offer;
      return sameOffer(from, to) ? [] : [{ at, from, to }];
    });
    const h = pageHash(row.key);
    if (moves.length > 0 && !into.has(h)) into.set(h, moves);
    return next;
  };
}

/** Suggestions the change rewrote, as they were. `restore` says where each old tag id lives now. */
function unfollowOffers(record: UndoRecord, restore: ReadonlyMap<string, string>) {
  const byHash = new Map((record.offers ?? []).map((o) => [o.h, o.moves]));
  return (row: ReadingRow): ReadingRow => {
    const moves = byHash.get(pageHash(row.key));
    if (!moves || !row.suggested) return row;
    const suggested = [...row.suggested];
    const done = new Set<number>();
    for (const { at, from, to } of moves) {
      const is = (s: Offer | undefined, i: number) => !done.has(i) && !!s && sameOffer(s, to);
      const i = is(suggested[at], at) ? at : suggested.findIndex(is);
      if (i < 0) continue;
      const id = from.id === undefined ? undefined : (restore.get(from.id) ?? from.id);
      suggested[i] = { name: from.name, ...(id === undefined ? {} : { id }) };
      done.add(i);
    }
    return { ...row, suggested };
  };
}

/**
 * The Undo of a duplicate merge, or of removing from Reading, writes page records and queue rows
 * back, so a tag change reaches them too. `rewrite` gets each page with a name that stays its own;
 * `folded` marks a page that is not live by itself.
 */
async function rewriteHeldByUndos(
  db: TaggedDb,
  rewrite: (page: PageMeta, slot: string, folded: boolean) => PageMeta,
  offers: (row: ReadingRow) => ReadingRow = (row) => row
): Promise<void> {
  const merges = (await db.meta.get(MERGE_UNDO_KEY))?.value as MergeUndo[] | undefined;
  if (merges) {
    const value = merges.map((u) => ({
      ...u,
      keeperBefore: rewrite(u.keeperBefore, pageHash(`${u.id} keeper`), false),
      merged: rewrite(u.merged, pageHash(`${u.id} merged`), false),
      losers: u.losers.map((p) => rewrite(p, pageHash(`${u.id} ${p.key}`), true)),
      ...(u.reading
        ? {
            reading: {
              gone: u.reading.gone.map(offers),
              ...(u.reading.given ? { given: offers(u.reading.given) } : {}),
            },
          }
        : {}),
    }));
    await db.meta.put({ key: MERGE_UNDO_KEY, value });
  }
  const held = (await db.meta.get(READING_UNDO_KEY))?.value as ReadingUndo | undefined;
  if (!held) return;
  await db.meta.put({
    key: READING_UNDO_KEY,
    value: {
      ...held,
      removed: held.removed.map((p) => rewrite(p, pageHash(`${held.id} ${p.key}`), true)),
      rows: held.rows.map(([key, row]) => [key, row && offers(row)]),
    },
  });
}

/** Addresses of the pages that a merge or removing from Reading can still put back. */
async function foldedKeys(db: TaggedDb): Promise<Set<string>> {
  const merges = (await db.meta.get(MERGE_UNDO_KEY))?.value as MergeUndo[] | undefined;
  const held = (await db.meta.get(READING_UNDO_KEY))?.value as ReadingUndo | undefined;
  // A merge whose Undo stopped halfway has its pages back already.
  const losers = (merges ?? []).filter((u) => !u.recordsDone).flatMap((u) => u.losers);
  return new Set([...losers, ...(held?.removed ?? [])].map((p) => p.key));
}

const TABLES = (db: TaggedDb) => [
  db.tags,
  db.pages,
  db.workspaces,
  db.learned,
  db.meta,
  db.reading,
  db.savedPaths,
];

export interface Applied {
  moved: MovedTag[];
  merges: number;
  pagesChanged: number;
  /** A rename to the name it already has: nothing was written, the last Undo stays. */
  unchanged?: true;
}

/** What the Undo record and the pending titles are built from, and the summary counts. */
export interface Recording {
  rules: readonly RuleTags[];
  isPrivate?: (url: string) => boolean;
}

/**
 * Applies a change in one transaction. `rules` is read synchronously by the caller. Undefined
 * when the change names no tag. The Undo and pending records are written only with `record`.
 */
export async function applyChange(
  db: TaggedDb,
  change: TagChange,
  now: number,
  record?: Recording
): Promise<Applied | undefined> {
  return db.transaction('rw', TABLES(db), async () => {
    const tags = await db.tags.toArray();
    const checked: TagChange =
      change.op === 'rename' ? { ...change, to: moveTarget(tags, change.name, change.to) } : change;
    const plan = planTags(tags, checked);
    if (plan.moved.length === 0) return undefined;
    const same = (m: MovedTag) => m.finalId === m.before.id && m.finalName === m.before.name;
    if (checked.op === 'rename' && plan.moved.every(same)) {
      return { moved: [], merges: 0, pagesChanged: 0, unchanged: true as const };
    }

    const ids = plan.moved.map((m) => m.before.id);
    const finalOf = new Map(plan.moved.map((m) => [m.before.id, m.finalId]));
    // One pass: cheaper than an index lookup per tag when a large subtree moves.
    const pages = await db.pages.filter((p) => p.tagIds.some((id) => finalOf.has(id))).toArray();
    const move = (page: PageMeta, h: string) => {
      const had = page.tagIds.filter((id) => finalOf.has(id));
      const finals = had.map((id) => finalOf.get(id));
      const undo: PageUndo = {
        h,
        had,
        kept: page.tagIds.filter((id) => !finalOf.has(id) && finals.includes(id)),
      };
      const tagIds = [
        ...new Set(
          page.tagIds.flatMap((id) => {
            if (!finalOf.has(id)) return [id];
            const next = finalOf.get(id);
            return next === undefined ? [] : [next];
          })
        ),
      ];
      return { tagIds, undo };
    };
    const undoPages: PageUndo[] = [];
    const writes = pages.flatMap((page) => {
      const { tagIds, undo } = move(page, pageHash(page.key));
      undoPages.push(undo);
      // A rename in place keeps the ids, so most pages are not written at all.
      return sameList(tagIds, page.tagIds) ? [] : [{ ...page, tagIds, updatedAt: now }];
    });
    // Delete first, then write: a new name may be the old name of another tag being moved.
    await db.tags.bulkDelete(ids);
    await db.tags.bulkAdd(plan.writes);
    await db.tags.bulkPut(plan.recolour);
    await db.pages.bulkPut(writes);
    const offerMoves = new Map<string, OfferUndo['moves']>();
    const offers = noting(followOffers(plan.moved), offerMoves);
    await db.reading.toCollection().modify((row) => {
      Object.assign(row, offers(row));
    });

    // Pages that hold a target tag in their own right, by the hash of their address.
    const targets = new Set(plan.moved.map((m) => m.finalId));
    const own = new Map(
      (await db.pages.filter((p) => p.tagIds.some((id) => targets.has(id))).toArray()).map((p) => [
        pageHash(p.key),
        p.tagIds.filter((id) => targets.has(id)),
      ])
    );
    const snapshots: PageUndo[] = [];
    const recorded = new Set(undoPages.map((p) => p.h));
    await rewriteHeldByUndos(
      db,
      (page, slot, folded) => {
        const { tagIds, undo } = move(page, slot);
        snapshots.push(undo);
        // Should that Undo run first, this page is live again when the change is taken back.
        const h = pageHash(page.key);
        if (folded && undo.had.length > 0 && !recorded.has(h)) {
          recorded.add(h);
          // The same address may have been saved again since: what that page has stays.
          const kept = [...new Set([...undo.kept, ...(own.get(h) ?? [])])];
          undoPages.push({ ...undo, h, kept, folded: true });
        }
        return { ...page, tagIds };
      },
      offers
    );

    const workspaces = planWorkspaces(await db.workspaces.toArray(), checked, tags, plan.moved);
    for (const w of workspaces) await db.workspaces.put({ ...w.row, ...w.after, updatedAt: now });

    // A saved path names tags as a workspace's include list does.
    const paths = planWorkspaces(
      (await db.savedPaths.toArray()).map((row) => ({ row, include: row.tags, exclude: [] })),
      checked,
      tags,
      plan.moved
    );
    for (const p of paths) await db.savedPaths.put({ ...p.row.row, tags: p.after.include });

    const learned: UndoRecord['learned'] = [];
    for (const l of planLearned(await db.learned.toArray(), checked, plan.moved)) {
      const id = await writeLearned(db, l.row, l.after);
      learned.push({ h: cyrb53(id), before: l.before, after: l.after });
    }

    if (record) {
      const rules = planRules(record.rules, checked, plan.moved);
      const undo: UndoRecord = {
        id: crypto.randomUUID(),
        change: checked,
        summary: summarise(
          checked,
          plan.moved.length,
          pages.filter((p) => !record.isPrivate?.(p.url)).length
        ),
        at: now,
        tags: plan.moved,
        pages: undoPages,
        snapshots,
        offers: [...offerMoves].map(([h, moves]) => ({ h, moves })),
        workspaces: workspaces.map((w) => ({ id: w.row.id, before: w.before, after: w.after })),
        rules,
        learned,
        recoloured: plan.recoloured,
        given: plan.given,
        paths: paths.map((p) => ({
          id: p.row.row.id,
          before: p.before.include,
          after: p.after.include,
        })),
      };
      await db.meta.put({ key: UNDO_KEY, value: undo });
      await addPending(db, {
        rules,
        titles: undoPages.map((p) => p.h),
        former: plan.moved.map((m) => m.before.name),
      });
    }
    return { moved: plan.moved, merges: plan.merges, pagesChanged: writes.length };
  });
}

function summarise(change: TagChange, tags: number, pages: number): string {
  const what = `${tags} ${tags === 1 ? 'tag' : 'tags'}, ${pages} ${pages === 1 ? 'page' : 'pages'}`;
  return change.op === 'rename'
    ? `Renamed #${change.name} to #${change.to} (${what})`
    : `Deleted #${change.name}${change.scope === 'all' ? ' and everything under it' : ''} (${what})`;
}

export async function readPending(db: TaggedDb): Promise<Pending | undefined> {
  return (await db.meta.get(PENDING_KEY))?.value as Pending | undefined;
}

async function addPending(
  db: TaggedDb,
  next: Pending,
  /** Undo rolls back rule edits that were never written, rather than queue behind them. */
  { replaceRules = false } = {}
): Promise<void> {
  const old = await readPending(db);
  await db.meta.put({
    key: PENDING_KEY,
    value: {
      rules: [...(replaceRules ? [] : (old?.rules ?? [])), ...next.rules],
      titles: [...new Set([...(old?.titles ?? []), ...next.titles])],
      former: [...new Set([...(old?.former ?? []), ...next.former])],
    } satisfies Pending,
  });
}

export async function readUndoRecord(db: TaggedDb): Promise<UndoRecord | undefined> {
  return (await db.meta.get(UNDO_KEY))?.value as UndoRecord | undefined;
}

/** `current` with the change taken back, keeping what was added or removed since. */
export function undoList(
  current: readonly string[],
  { before, after }: { before: readonly string[]; after: readonly string[] },
  change: TagChange
): string[] {
  if (change.op === 'delete') {
    const lost = before.filter((n) => !after.includes(n) && !current.some((c) => sameTag(c, n)));
    return [...current, ...lost];
  }
  return unique(
    current.flatMap((c) => {
      const olds = before.filter((o) => sameTag(movedName(o, change.name, change.to) ?? o, c));
      return olds.length > 0 ? olds : [c];
    })
  );
}

/**
 * A rename's Undo takes a name away. A reference made since (so not in the record) follows the
 * tag back: one that named something before and would name nothing now gets the old name.
 */
function follower(change: TagChange, before: readonly Tag[], after: readonly Tag[]) {
  if (change.op !== 'rename') return (term: string) => term;
  const names = (tags: readonly Tag[], term: string) => tags.some((t) => tagCovers(term, t.name));
  return (term: string): string =>
    names(before, term) && !names(after, term)
      ? (movedName(term, change.to, change.name) ?? term)
      : term;
}

const slotTaken = async (db: TaggedDb, slot: number) =>
  (await db.tags.filter((t) => t.slot === slot).count()) > 0;

/** The tag rows as they were. Returns where each old id lives now, and the ids that went away. */
async function restoreTags(db: TaggedDb, record: UndoRecord) {
  // Colours taken in a merge go back, unless another has been chosen since.
  for (const r of record.recoloured ?? []) {
    const row = await db.tags.get(r.id);
    if (!row?.colorSet || row.color !== r.after) continue;
    const { colorSet: _taken, ...rest } = row;
    await db.tags.put({ ...rest, color: r.color });
  }
  // So does what they took over, unless edited since.
  for (const g of record.given ?? []) {
    const row = await db.tags.get(g.id);
    if (!row) continue;
    for (const k of OWN) if (g.fields[k] !== undefined && row[k] === g.fields[k]) delete row[k];
    await db.tags.put(row);
  }
  const restore = new Map<string, string>();
  const takenOut = new Map<string, Tag>();
  const renamedAgain = new Set<string>();
  // Renamed tags come out first, so their old names are free.
  for (const m of record.tags) {
    if (m.finalId !== m.before.id) continue;
    const current = await db.tags.get(m.before.id);
    if (current && current.name === m.finalName) {
      takenOut.set(current.id, current);
      await db.tags.delete(current.id);
    } else renamedAgain.add(m.before.id);
  }
  for (const m of record.tags) {
    if (renamedAgain.has(m.before.id)) continue;
    // A colour chosen (or given up) since the rename stays.
    const renamed = takenOut.get(m.before.id);
    const existing = await db.tags.where('key').equals(m.before.key).first();
    if (existing) {
      // The old name was made again: merge into that tag.
      restore.set(m.before.id, existing.id);
      const mine = renamed ?? m.before;
      // What it had and the tag made since lacks: colour, emoji, description and number key.
      const colour = !existing.colorSet && mine.colorSet;
      const fields = gapsOf(existing, mine);
      if (fields.slot !== undefined && (await slotTaken(db, fields.slot))) delete fields.slot;
      if (colour || Object.keys(fields).length > 0) {
        await db.tags.put({
          ...existing,
          ...fields,
          ...(colour ? { color: mine.color, colorSet: true } : {}),
        });
      }
      continue;
    }
    const id = (await db.tags.get(m.before.id)) ? crypto.randomUUID() : m.before.id;
    const back: Tag = renamed
      ? { ...renamed, name: m.before.name, key: m.before.key }
      : { ...m.before, id };
    if (back.slot !== undefined && (await slotTaken(db, back.slot))) {
      delete back.slot;
    }
    await db.tags.add(back);
    restore.set(m.before.id, id);
  }
  // Ids that left with no row of their own: whatever holds them must move to the merged tag.
  const dead = new Map(
    [...takenOut.keys()].flatMap((id) => {
      const next = restore.get(id) as string;
      return next === id ? [] : [[id, next] as const];
    })
  );
  return { restore, dead };
}

async function restorePages(
  db: TaggedDb,
  record: UndoRecord,
  { restore, dead }: Awaited<ReturnType<typeof restoreTags>>,
  now: number
): Promise<void> {
  const finalOf = new Map(record.tags.map((m) => [m.before.id, m.finalId]));
  const byHash = new Map(record.pages.map((p) => [p.h, p]));
  const restored = (page: PageMeta, was: PageUndo | undefined) => {
    let tagIds = page.tagIds;
    if (was) {
      // A tag the person has since taken off the page stays off.
      const back = was.had.filter((id) => {
        const final = finalOf.get(id);
        return restore.has(id) && (final === undefined || page.tagIds.includes(final));
      });
      if (back.length > 0) {
        const drop = new Set(back.map((id) => finalOf.get(id)));
        for (const id of was.kept) drop.delete(id);
        tagIds = [
          ...tagIds.filter((id) => !drop.has(id)),
          ...back.map((id) => restore.get(id) as string),
        ];
      }
    }
    // Pages tagged since the change are not in the record, and still must not lose the tag.
    return [...new Set(tagIds.map((id) => dead.get(id) ?? id))];
  };
  // While a page is still folded away, a live one at its address is another page.
  const folded = await foldedKeys(db);
  const writes = (await db.pages.toArray()).flatMap((page) => {
    const was = byHash.get(pageHash(page.key));
    const tagIds = restored(page, was?.folded && folded.has(page.key) ? undefined : was);
    const unchanged =
      tagIds.length === page.tagIds.length && tagIds.every((id) => page.tagIds.includes(id));
    return unchanged ? [] : [{ ...page, tagIds, updatedAt: now }];
  });
  await db.pages.bulkPut(writes);
  const offers = unfollowOffers(record, restore);
  await db.reading.toCollection().modify((row) => {
    Object.assign(row, offers(row));
  });

  const bySlot = new Map((record.snapshots ?? []).map((p) => [p.h, p]));
  await rewriteHeldByUndos(
    db,
    (page, slot) => ({
      ...page,
      // A merge made since the change holds the page as the change left it.
      tagIds: restored(page, bySlot.get(slot) ?? byHash.get(pageHash(page.key))),
    }),
    offers
  );
}

async function restoreWorkspaces(
  db: TaggedDb,
  record: UndoRecord,
  follow: (term: string) => string,
  now: number
): Promise<void> {
  const byId = new Map(record.workspaces.map((w) => [w.id, w]));
  for (const row of await db.workspaces.toArray()) {
    const was = byId.get(row.id);
    const list = (current: readonly string[], side: keyof Lists) =>
      unique(
        (was
          ? undoList(current, { before: was.before[side], after: was.after[side] }, record.change)
          : current
        ).map(follow)
      );
    const include = list(row.include, 'include');
    const exclude = list(row.exclude, 'exclude');
    if (sameList(include, row.include) && sameList(exclude, row.exclude)) continue;
    await db.workspaces.put({ ...row, include, exclude, updatedAt: now });
  }
}

async function restorePaths(
  db: TaggedDb,
  record: UndoRecord,
  follow: (term: string) => string
): Promise<void> {
  const byId = new Map((record.paths ?? []).map((p) => [p.id, p]));
  for (const row of await db.savedPaths.toArray()) {
    const was = byId.get(row.id);
    const tags = unique((was ? undoList(row.tags, was, record.change) : row.tags).map(follow));
    if (!sameList(tags, row.tags)) await db.savedPaths.put({ ...row, tags });
  }
}

async function restoreLearned(
  db: TaggedDb,
  record: UndoRecord,
  follow: (term: string) => string
): Promise<void> {
  const learned = await db.learned.toArray();
  const recorded = new Set<string>();
  for (const l of record.learned) {
    const row = learned.find((r) => cyrb53(r.id) === l.h);
    // Edited since: the person's words stay.
    if (row?.value !== l.after.value || row.replacement !== l.after.replacement) continue;
    const id = learnedId(row, l.before.value);
    const free = id === row.id || !(await db.learned.get(id));
    await writeLearned(db, row, free ? l.before : { ...l.before, value: row.value });
    recorded.add(row.id);
  }
  for (const row of learned) {
    if (recorded.has(row.id) || !row.replacement) continue;
    const replacement = follow(row.replacement);
    if (replacement !== row.replacement) await db.learned.put({ ...row, replacement });
  }
}

/**
 * Puts the last change back, keeping edits made since. Undefined when there is nothing to undo.
 * `given`: a record History kept; no newer change may still stand.
 */
export async function undoChange(
  db: TaggedDb,
  now: number,
  rules: readonly RuleTags[],
  given?: UndoRecord
): Promise<UndoRecord | undefined> {
  return db.transaction('rw', TABLES(db), async () => {
    const record = given ?? (await readUndoRecord(db));
    if (!record) return undefined;
    const { change } = record;
    // Live rows, read inside the transaction: tags may have been made or removed since.
    const tagsBefore = await db.tags.toArray();
    const restored = await restoreTags(db, record);
    const follow = follower(change, tagsBefore, await db.tags.toArray());

    await restorePages(db, record, restored, now);
    await restoreWorkspaces(db, record, follow, now);
    await restorePaths(db, record, follow);
    await restoreLearned(db, record, follow);

    const recorded = new Map(record.rules.map((edit) => [edit.id, edit]));
    // A rule removed since is not in `rules`, so it stays removed.
    const edits = rules.flatMap(({ id, tags }) => {
      const edit = recorded.get(id);
      const after = unique((edit ? undoList(tags, edit, change) : tags).map(follow));
      return sameList(after, tags) ? [] : [{ id, before: [...tags], after }];
    });
    await addPending(
      db,
      {
        rules: edits,
        titles: record.pages.map((p) => p.h),
        former: record.tags.flatMap((m) => (m.finalName === undefined ? [] : [m.finalName])),
      },
      { replaceRules: true }
    );
    await db.meta.delete(UNDO_KEY);
    return record;
  });
}
