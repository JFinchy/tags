import type { ChromeApi } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import { syncTitlesForPages } from '../bookmarks/title-sync';
import { TAG_OFFERS_KEY } from '../context/group-watch';
import { DATA_LOCK } from '../data/import';
import type { Tag, TaggedDb } from '../db';
import type { SiteRegistry } from '../sites/registry';
import {
  InvalidSiteRuleError,
  MAX_RULE_BYTES,
  ruleItemBytes,
  type SiteRule,
  validateSiteRuleInput,
} from '../sites/types';
import { colorForName, tagKey } from './names';
import {
  PENDING_KEY,
  pageHash,
  planRules,
  planTags,
  planWorkspaces,
  type RuleTags,
  readPending,
  readUndoRecord,
  type TagChange,
  undoChange,
} from './subtree';

/** The half of a tag change that cannot sit in the Dexie transaction, and the one-time note. */
export interface FinishDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  sites: Pick<SiteRegistry, 'ready' | 'rules'> & {
    update(id: string, rule: unknown): Promise<unknown>;
  };
}

export const NOTE_KEY = 'tags.nestedNote';

export const ruleTags = (sites: Pick<SiteRegistry, 'rules'>): RuleTags[] =>
  sites.rules().map((r) => ({ id: r.id, tags: [...(r.defaultTags ?? [])] }));

/** The longest term `validateWorkspaceInput` takes. */
const MAX_WORKSPACE_TERM = 200;

function ruleProblem(rule: SiteRule, defaultTags: string[]): string | undefined {
  try {
    const next = { ...rule, defaultTags };
    validateSiteRuleInput(next);
    if (ruleItemBytes(next) > MAX_RULE_BYTES) return 'The rule would be too large to sync.';
  } catch (e) {
    if (e instanceof InvalidSiteRuleError) return e.message;
    throw e;
  }
  return undefined;
}

/**
 * Why a change (its names already checked) cannot be stored whole: it would push a site rule or a
 * workspace past a limit. Asked before anything is written.
 */
export async function pastLimit(
  deps: Pick<FinishDeps, 'db' | 'sites'>,
  change: TagChange
): Promise<string | undefined> {
  const tags = await deps.db.tags.toArray();
  const { moved } = planTags(tags, change);
  for (const edit of planRules(ruleTags(deps.sites), change, moved)) {
    const rule = deps.sites.rules().find((r) => r.id === edit.id);
    const problem = rule && ruleProblem(rule, edit.after);
    if (problem) {
      return `The site rule for ${rule.pattern} cannot take that name. ${problem} Nothing was changed.`;
    }
  }
  const workspaces = await deps.db.workspaces.toArray();
  for (const { row, after } of planWorkspaces(workspaces, change, tags, moved)) {
    if ([...after.include, ...after.exclude].some((t) => t.length > MAX_WORKSPACE_TERM)) {
      return `That name is too long for workspace @${row.name}. Nothing was changed.`;
    }
  }
  return undefined;
}

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((n, i) => n === b[i]);

/**
 * Applies the pending site-rule edits and title rewrites. Safe to repeat: a rule is written only
 * while it still says what it said before the change. What fails stays pending for next time.
 */
export async function finishTagChange(deps: FinishDeps): Promise<void> {
  const pending = await readPending(deps.db);
  if (!pending) return;
  await deps.sites.ready();
  const failed: typeof pending.rules = [];
  const impossible: typeof pending.rules = [];
  for (const edit of pending.rules) {
    const rule = deps.sites.rules().find((r) => r.id === edit.id);
    if (!rule || !same(rule.defaultTags ?? [], edit.before)) continue;
    try {
      await deps.sites.update(rule.id, { ...rule, defaultTags: edit.after });
    } catch (e) {
      console.error('[tagged] could not update a site rule after a tag change', e);
      // A rule that is not valid never will be; anything else is tried again.
      (e instanceof InvalidSiteRuleError ? impossible : failed).push(edit);
    }
  }
  let titles = pending.titles;
  try {
    const wanted = new Set(titles);
    const keys = ((await deps.db.pages.toCollection().primaryKeys()) as string[]).filter((k) =>
      wanted.has(pageHash(k))
    );
    await syncTitlesForPages(deps, keys, pending.former);
    titles = [];
  } catch (e) {
    console.error('[tagged] could not rewrite titles after a tag change', e);
  }
  // A tag offer holds names; one from before the change could bring an old name back.
  await deps.api.storage.session.remove(TAG_OFFERS_KEY);
  if (failed.length === 0 && titles.length === 0) await deps.db.meta.delete(PENDING_KEY);
  else
    await deps.db.meta.put({
      key: PENDING_KEY,
      value: { rules: failed, titles, former: pending.former },
    });
  if (impossible.length > 0) await rollBack(deps, impossible);
}

/**
 * A change that can never be finished is taken back whole. Edits left by an Undo have no record to
 * go back to: they are dropped, and the rule keeps its words.
 */
async function rollBack(deps: FinishDeps, impossible: ReadonlyArray<{ id: string }>) {
  const record = await readUndoRecord(deps.db);
  if (!record?.rules.some((r) => impossible.some((i) => i.id === r.id))) return;
  await undoChange(deps.db, Date.now(), ruleTags(deps.sites));
  // Not under the History lock: whoever undoes a step holds it while it waits for this.
  if (record.id) await deps.db.history.delete(record.id);
  await finishTagChange(deps);
}

/**
 * A page must never hold a tag id with no record: the tag would disappear from view with nothing
 * to say so. Each such id gets a record again, under the name the last change remembers for it,
 * or as `recovered/<id>` so the person can see it and rename or delete it. Returns how many.
 */
export async function repairDanglingTags(db: TaggedDb, now: number): Promise<number> {
  return db.transaction('rw', db.tags, db.pages, db.meta, async () => {
    const known = new Set((await db.tags.toCollection().primaryKeys()) as string[]);
    const lost = new Set<string>();
    await db.pages.each((page) => {
      for (const id of page.tagIds) if (!known.has(id)) lost.add(id);
    });
    if (lost.size === 0) return 0;
    const remembered = new Map(
      ((await readUndoRecord(db))?.tags ?? []).map((m) => [m.before.id, m.before])
    );
    const merged = new Map<string, string>();
    for (const id of lost) {
      const was: Tag | undefined = remembered.get(id);
      if (was) {
        const existing = await db.tags.where('key').equals(was.key).first();
        if (existing) merged.set(id, existing.id);
        else await db.tags.add(was);
        continue;
      }
      let name = `recovered/${id.slice(0, 8)}`;
      if (await db.tags.where('key').equals(tagKey(name)).first()) name = `recovered/${id}`;
      await db.tags.add({
        id,
        name,
        key: tagKey(name),
        color: colorForName(name),
        createdAt: now,
      });
    }
    if (merged.size > 0) {
      await db.pages
        .filter((p) => p.tagIds.some((id) => merged.has(id)))
        .modify((p) => {
          p.tagIds = [...new Set(p.tagIds.map((id) => merged.get(id) ?? id))];
        });
    }
    console.warn(`[tagged] repaired ${lost.size} tag(s) that pages held without a record`);
    return lost.size;
  });
}

/**
 * Decided once, the first time this version runs: whether there are tags with `/` from before
 * nesting (nothing about them changes; they are only shown under a parent).
 */
export async function decideNestedNote(db: TaggedDb): Promise<void> {
  if (await db.meta.get(NOTE_KEY)) return;
  const show = (await db.tags.filter((t) => t.name.includes('/')).count()) > 0;
  await db.meta.put({ key: NOTE_KEY, value: { show } });
}

export async function nestedNote(db: TaggedDb): Promise<boolean> {
  return ((await db.meta.get(NOTE_KEY))?.value as { show?: boolean } | undefined)?.show === true;
}

export const dismissNestedNote = (db: TaggedDb) =>
  db.meta.put({ key: NOTE_KEY, value: { show: false } });

/**
 * At worker start: give any tag id without a record one again, decide the one-time note, and
 * finish what a crash cut off.
 */
export function startTagChanges(deps: FinishDeps & { now: () => number }): Promise<void> {
  return deps.locks
    .request(DATA_LOCK, async () => {
      await repairDanglingTags(deps.db, deps.now());
      await decideNestedNote(deps.db);
      await finishTagChange(deps);
    })
    .catch((e) => console.error('[tagged] could not finish a tag change', e));
}
