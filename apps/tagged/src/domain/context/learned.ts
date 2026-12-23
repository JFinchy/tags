import type { TaggedDb } from '../db';
import { sameTag } from '../tags/match';
import { fold } from '../tags/names';
import { hostOf } from '../tags/site';

/**
 * Learned rules (§4.2). The same correction twice (on two different pages) is OFFERED as a rule;
 * nothing applies until the person says yes, and a declined correction is never offered again.
 * An accepted rule only shapes suggestions: it never moves, groups or tags anything by itself.
 * Per device: not exported (it can be learned again), cleared by Reset and by a site turning private.
 */
export type LearnedKind = 'group' | 'tag';

export interface LearnedRow {
  id: string;
  kind: LearnedKind;
  host: string;
  /** `group`: the group title the person moves these pages into. `tag`: the tag they remove. */
  value: string;
  /** `tag` only: what they put there instead. */
  replacement?: string;
  status: 'counting' | 'offered' | 'accepted' | 'declined';
  count: number;
  /** The page of the last counted correction: undoing and redoing one page is not "twice". */
  lastPage?: string;
  updatedAt: number;
}

export const OFFER_AFTER = 2;
/** Group moves this close together are one gesture (several selected tabs). */
export const GESTURE_MS = 2_000;

/** One page for counting: a different query or anchor is not a second time. */
const samePage = (url: string): string => url.split(/[?#]/)[0] ?? url;

export const learnedHost = (url: string): string => (hostOf(url) ?? '').replace(/^www\./, '');

export async function recordCorrection(
  db: TaggedDb,
  c: { kind: LearnedKind; url: string; value: string; replacement?: string },
  now: number
): Promise<void> {
  const host = learnedHost(c.url);
  const value = c.value.trim();
  if (!host || !value) return;
  const id = `${c.kind}|${host}|${fold(value)}`;
  await db.transaction('rw', db.learned, async () => {
    const row = await db.learned.get(id);
    if (row && (row.status === 'accepted' || row.status === 'declined')) return;
    if (row?.lastPage && samePage(row.lastPage) === samePage(c.url)) return;
    if (row && c.kind === 'group' && now - row.updatedAt < GESTURE_MS) return;
    const count = (row?.count ?? 0) + 1;
    // A rule names a replacement only if it was the same every time.
    const next = c.replacement?.trim();
    const replacement =
      !row || (next && row.replacement && fold(next) === fold(row.replacement)) ? next : undefined;
    await db.learned.put({
      id,
      kind: c.kind,
      host,
      value,
      ...(replacement ? { replacement } : {}),
      status: count >= OFFER_AFTER ? 'offered' : 'counting',
      count,
      lastPage: c.url,
      updatedAt: now,
    });
  });
}

/** The rules to show: offers waiting for an answer, and accepted rules. */
export async function listLearned(db: TaggedDb): Promise<LearnedRow[]> {
  return (await db.learned.toArray())
    .filter((r) => r.status === 'offered' || r.status === 'accepted')
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function answerOffer(db: TaggedDb, id: string, yes: boolean, now: number) {
  return (
    (await db.learned
      .where('id')
      .equals(id)
      .and((r) => r.status === 'offered')
      .modify({ status: yes ? 'accepted' : 'declined', updatedAt: now })) > 0
  );
}

/** Edits an accepted rule's group title, or its removed tag and replacement. */
export async function editLearned(
  db: TaggedDb,
  id: string,
  edit: { value: string; replacement?: string },
  now: number
): Promise<boolean> {
  const value = edit.value.trim();
  if (!value) return false;
  return db.transaction('rw', db.learned, async () => {
    const row = await db.learned.get(id);
    if (row?.status !== 'accepted') return false;
    const nextId = `${row.kind}|${row.host}|${fold(value)}`;
    const { replacement: _old, ...rest } = row;
    const replacement = edit.replacement?.trim();
    await db.learned.delete(id);
    await db.learned.put({
      ...rest,
      id: nextId,
      value,
      ...(replacement ? { replacement } : {}),
      updatedAt: now,
    });
    return true;
  });
}

export const deleteLearned = (db: TaggedDb, id: string): Promise<void> => db.learned.delete(id);

export interface LearnedForPage {
  /** The group title an accepted rule suggests for this page. */
  group?: string;
  dropTags: string[];
  addTags: string[];
}

/**
 * What accepted rules say about a page. THE hook for Tidy ("is there a rule for this page?"):
 * only accepted rules answer, and a private page never does.
 */
export async function learnedRuleFor(
  db: TaggedDb,
  url: string,
  isPrivate: (url: string) => boolean
): Promise<LearnedForPage> {
  const out: LearnedForPage = { dropTags: [], addTags: [] };
  const host = learnedHost(url);
  if (!host || isPrivate(url)) return out;
  const rows = (await db.learned.toArray())
    .filter((r) => r.host === host && r.status === 'accepted')
    .sort((a, b) => b.updatedAt - a.updatedAt);
  for (const r of rows) {
    if (r.kind === 'group') out.group ??= r.value;
    else {
      out.dropTags.push(r.value);
      if (r.replacement) out.addTags.push(r.replacement);
    }
  }
  return out;
}

/**
 * `names` with the page's accepted tag rules applied: removed ones out, replacements in. "Drop X"
 * means exactly X, never what is under it, and applies to the incoming names only, so a rule that
 * replaces a tag (even with its own child) always leaves the replacement.
 */
export function applyTagRules(names: readonly string[], rules: LearnedForPage): string[] {
  const kept = names.filter((n) => !rules.dropTags.some((d) => sameTag(d, n)));
  const added = rules.addTags.filter((n) => !kept.some((k) => sameTag(k, n)));
  return [...kept, ...added];
}

export async function purgePrivateLearned(db: TaggedDb, isPrivate: (url: string) => boolean) {
  await db.learned
    .filter((r) => isPrivate(`https://${r.host}/`) || (!!r.lastPage && isPrivate(r.lastPage)))
    .delete();
}
