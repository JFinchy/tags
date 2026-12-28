import { STASH_LOCK } from '../../../platform/locks';
import { getOrCreateSessionId } from '../../../platform/session';
import { same } from '../../ai/tidy-undo';
import { syncTitlesForPages } from '../../bookmarks/title-sync';
import type { ClosedTab } from '../../bulk/close';
import { type MergeUndo, undoMergeRecord } from '../../context/duplicates';
import { DATA_LOCK, type ImportMade } from '../../data/import';
import type { PageMeta, ShelfLogEntry, Tag, TagColor, TaggedDb } from '../../db';
import type { AuthProfile } from '../../dev/profiles';
import { undoImportLocked } from '../../import/job';
import { bringBackLocked, PUT_AWAY_LOCK } from '../../presenting/put-away';
import { mergeQuotes } from '../../quotes/quotes';
import { doAgain, type ReadingStep } from '../../reading/again';
import { takeBack } from '../../reading/store';
import type { ReadingRow } from '../../reading/types';
import type { ExcerptRow, SummaryRow } from '../../search/store';
import { settleUndone, shelfMode } from '../../shelf';
import { undoGroupEntry } from '../../shelf/group-undo';
import type { SiteRule } from '../../sites/types';
import { cyrb53 } from '../../snapshots/capture';
import { openKeys } from '../../snapshots/restore';
import { ensureShelfFolder } from '../../stash/folder';
import { loadFolderState, stashOne } from '../../stash/stash';
import { finishTagChange, pastLimit, ruleTags } from '../../tags/finish';
import { sameTag } from '../../tags/match';
import { fold } from '../../tags/names';
import {
  applyChange,
  planTags,
  readPending,
  readUndoRecord,
  TagMoveError,
  UNDO_KEY,
  type UndoRecord,
  undoChange,
} from '../../tags/subtree';
import { normalisedKey } from '../../url-key';
import { readPresentingState, writePresentingState } from '../../visibility/filter';
import type { Workspace } from '../../workspaces/types';
import type { HistoryAdapter, PartOutcome } from '../store';
import { tagHistoryAdapter } from '../tags-adapter';
import type { HistoryPart } from '../types';
import {
  closable,
  createStashSaveAdapter,
  type HistoryAdapterDeps,
  reopenAll,
} from './tabs-adapters';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** Tag changes, with the `#tags` in bookmark titles kept in step: a stale one would tag again. */
export function createTagsChangeAdapter(deps: HistoryAdapterDeps): HistoryAdapter {
  const titled =
    (run: HistoryAdapter['undoPart']): HistoryAdapter['undoPart'] =>
    async (part, db, now, isPrivate) => {
      const outcome = await run(part, db, now, isPrivate);
      const key = (part.payload as { pageKey?: unknown } | null)?.pageKey;
      if (outcome.status === 'ok' && typeof key === 'string') {
        await syncTitlesForPages(deps, [key]).catch(() => undefined);
      }
      return outcome;
    };
  return {
    undoPart: titled(tagHistoryAdapter.undoPart),
    redoPart: titled(tagHistoryAdapter.redoPart),
  };
}

const colorOf = ({ color, colorSet, inherits }: Tag) => ({ color, colorSet, inherits });
const metaOf = ({ color, colorSet, inherits, about, emoji }: Tag) => ({
  color,
  colorSet,
  inherits,
  about,
  emoji,
});

export interface TagsSubtreePayload {
  op: 'setColor' | 'saveMeta';
  tagId: string;
  before: Tag;
  after: Tag;
}

export interface TagsApplyPayload {
  op: 'apply';
  record: UndoRecord;
}

const isTagsApply = (v: unknown): v is TagsApplyPayload =>
  isObj(v) && v.op === 'apply' && isObj(v.record) && Array.isArray(v.record.tags);

/**
 * A rename, merge or delete of a tag and what is under it. The record holds the tags as this change
 * left them, so a newer change is undone first. The caller holds `DATA_LOCK`.
 */
function createTagsApply(deps: HistoryAdapterDeps) {
  const settled = async (): Promise<PartOutcome | undefined> => {
    await deps.sites.ready();
    await finishTagChange(deps);
    return ((await readPending(deps.db))?.rules.length ?? 0) > 0
      ? { status: 'failed', note: 'Finishing the last tag change. Try again in a moment.' }
      : undefined;
  };
  const newer = async (record: UndoRecord): Promise<string | undefined> => {
    const slot = await readUndoRecord(deps.db);
    if (slot && slot.id !== record.id && slot.at >= record.at) return slot.summary;
    const rows = await deps.db.history.where('at').aboveOrEqual(record.at).toArray();
    return rows
      .flatMap((r) => (r.kind === 'tags.subtree' ? r.parts : []))
      .flatMap((p) => (!p.undone && isTagsApply(p.payload) ? [p.payload.record] : []))
      .find((r) => r.id !== record.id && r.at >= record.at)?.summary;
  };
  return {
    async undo({ record }: TagsApplyPayload): Promise<PartOutcome> {
      const wait = await settled();
      if (wait) return wait;
      const blocker = await newer(record);
      if (blocker) return { status: 'failed', note: `Undo the newer tag change first: ${blocker}` };
      await undoChange(deps.db, deps.now(), ruleTags(deps.sites), record);
      await finishTagChange(deps);
      return { status: 'ok' };
    },
    async redo({ record }: TagsApplyPayload): Promise<PartOutcome> {
      const wait = await settled();
      if (wait) return wait;
      const { change } = record;
      const { moved, merges } = planTags(await deps.db.tags.toArray(), change);
      if (moved.length === 0) return { status: 'skipped', note: `#${change.name} is gone.` };
      const merged = record.tags.filter((m) => m.finalId && m.finalId !== m.before.id).length;
      const more = moved.some(
        (m) => !record.tags.some((t) => sameTag(t.before.name, m.before.name))
      );
      // It would do more than it did: that needs the numbers shown first.
      if (merges > merged || (change.op === 'delete' && more)) {
        return { status: 'failed', note: 'Tags changed since. Do it again from Tags.' };
      }
      const past = await pastLimit(deps, change);
      if (past) return { status: 'failed', note: past };
      try {
        await applyChange(deps.db, change, deps.now(), {
          rules: ruleTags(deps.sites),
          isPrivate: deps.isPrivate,
        });
      } catch (e) {
        if (e instanceof TagMoveError) return { status: 'failed', note: e.message };
        throw e;
      }
      const slot = await readUndoRecord(deps.db);
      const next = slot && { ...slot, id: record.id };
      // Its own Undo and History go on naming one and the same step.
      if (next) await deps.db.meta.put({ key: UNDO_KEY, value: next });
      await finishTagChange(deps);
      if (!(await readUndoRecord(deps.db))) {
        return { status: 'failed', note: 'A site rule cannot take that name.' };
      }
      return next ? { status: 'ok', payload: { op: 'apply', record: next } } : { status: 'ok' };
    },
  };
}

/** Changes colour (or colour/about/emoji for `saveMeta`), only while unchanged since the step. */
export function createTagsSubtreeAdapter(deps: HistoryAdapterDeps): HistoryAdapter {
  const whole = createTagsApply(deps);
  const apply = async (
    raw: unknown,
    db: Parameters<HistoryAdapter['undoPart']>[1],
    dir: 'undo' | 'redo'
  ): Promise<PartOutcome> => {
    if (
      !isObj(raw) ||
      (raw.op !== 'setColor' && raw.op !== 'saveMeta') ||
      !isObj(raw.before) ||
      !isObj(raw.after)
    ) {
      return { status: 'failed', note: 'This tag change cannot be undone from History.' };
    }
    const p = raw as unknown as TagsSubtreePayload;
    const [from, to] = dir === 'undo' ? [p.after, p.before] : [p.before, p.after];
    const isMeta = p.op === 'saveMeta';
    return db.transaction('rw', db.tags, async (): Promise<PartOutcome> => {
      const now = await db.tags.get(p.tagId);
      if (!now) return { status: 'skipped', note: `Left alone: #${p.after.name} was deleted.` };
      if (!same(isMeta ? metaOf(now) : colorOf(now), isMeta ? metaOf(from) : colorOf(from))) {
        return {
          status: 'skipped',
          note: `Left alone: #${now.name} was changed since.`,
        };
      }
      if (isMeta) {
        const { color: _c, colorSet: _s, inherits: _i, about: _a, emoji: _e, ...rest } = now;
        const target = metaOf(to);
        await db.tags.put({
          ...rest,
          color: target.color,
          ...(target.colorSet !== undefined ? { colorSet: target.colorSet } : {}),
          ...(target.inherits !== undefined ? { inherits: target.inherits } : {}),
          ...(target.about !== undefined ? { about: target.about } : {}),
          ...(target.emoji !== undefined ? { emoji: target.emoji } : {}),
        } as Tag);
      } else {
        const { color: _c, colorSet: _s, inherits: _i, ...rest } = now;
        await db.tags.put({ ...rest, ...colorOf(to) } as Tag);
      }
      return { status: 'ok' };
    });
  };
  return {
    locks: [DATA_LOCK],
    undoPart: ({ payload }, db) =>
      isTagsApply(payload) ? whole.undo(payload) : apply(payload, db, 'undo'),
    redoPart: ({ payload }, db) =>
      isTagsApply(payload) ? whole.redo(payload) : apply(payload, db, 'redo'),
  };
}

export interface ReadingChangePayload {
  key: string;
  url: string;
  beforeReading?: ReadingRow;
  afterReading?: ReadingRow;
  /** The page, when the step deleted it, and the text that went with it. */
  beforePage?: PageMeta;
  excerpt?: ExcerptRow;
  summary?: SummaryRow;
}

const CHANGED: PartOutcome = { status: 'skipped', note: 'Left alone: changed since.' };

/** A step either changed an article's status or took it out of Reading. Later changes stay. */
export function createReadingChangeAdapter(deps: HistoryAdapterDeps): HistoryAdapter {
  const stash = createStashSaveAdapter(deps);
  /** An add or a tagging: what it left is taken back, or put there again, as one. */
  const step = async (
    raw: ReadingStep,
    dir: 'undo' | 'redo',
    isPrivate?: (url: string) => boolean
  ): Promise<PartOutcome> => {
    const own = {
      db: deps.db,
      now: deps.now,
      isPrivate: (url: string) => isPrivate?.(url) === true || deps.isPrivate(url),
    };
    const { keys, left, any } =
      dir === 'undo'
        ? await takeBack(own, raw.undo).then((r) => ({ ...r, left: r.kept, any: r.changed }))
        : await doAgain(own, raw).then((r) => ({ ...r, any: r.keys.length > 0 }));
    await syncTitlesForPages(deps, keys).catch(() => undefined);
    if (!any) return CHANGED;
    return left > 0
      ? { status: 'skipped', note: `Left alone: ${left} opened or changed since.` }
      : { status: 'ok' };
  };
  const run = async (
    raw: unknown,
    db: Parameters<HistoryAdapter['undoPart']>[1],
    dir: 'undo' | 'redo',
    isPrivate?: (url: string) => boolean
  ): Promise<PartOutcome> => {
    if (isObj(raw) && isObj(raw.undo) && isObj(raw.after)) {
      return step(raw as unknown as ReadingStep, dir, isPrivate);
    }
    if (!isObj(raw) || typeof raw.key !== 'string' || typeof raw.url !== 'string') {
      return { status: 'failed', note: 'This reading change cannot be undone from History.' };
    }
    const p = raw as unknown as ReadingChangePayload;
    if (isPrivate?.(p.url) || deps.isPrivate(p.url)) {
      return { status: 'skipped', note: 'Left alone: site is private.' };
    }
    const { beforeReading: before, afterReading: after, beforePage } = p;
    if (!before) {
      return { status: 'failed', note: 'Reading history entry is missing before/after state.' };
    }
    return db.transaction(
      'rw',
      [db.reading, db.pages, db.excerpts, db.summaries],
      async (): Promise<PartOutcome> => {
        const now = await db.reading.get(p.key);
        if (after) {
          const [from, to] = dir === 'undo' ? [after, before] : [before, after];
          if (!now || now.status !== from.status) return CHANGED;
          // Only the status moves; what was read since stays.
          const { finishedAt: _, ...rest } = now;
          await db.reading.put({
            ...rest,
            status: to.status,
            ...(to.finishedAt === undefined ? {} : { finishedAt: to.finishedAt }),
          });
          return { status: 'ok' };
        }
        const page = await db.pages.get(p.key);
        if (dir === 'redo') {
          if (!now) return { status: 'ok' };
          if (!same(now, before) || (beforePage && page && !same(page, beforePage))) return CHANGED;
          await db.reading.delete(p.key);
          if (beforePage) {
            for (const table of [db.pages, db.excerpts, db.summaries]) await table.delete(p.key);
          }
          return { status: 'ok' };
        }
        // Saved again since: that one stays, and only gets back the tags and note it lost.
        if (beforePage) {
          await db.pages.put(
            page
              ? {
                  ...beforePage,
                  ...page,
                  tagIds: [...new Set([...beforePage.tagIds, ...page.tagIds])],
                  createdAt: Math.min(beforePage.createdAt, page.createdAt),
                  retrievals: Math.max(beforePage.retrievals, page.retrievals),
                  quotes: mergeQuotes(beforePage.quotes, page.quotes),
                }
              : beforePage
          );
          if (p.excerpt && !(await db.excerpts.get(p.key))) await db.excerpts.put(p.excerpt);
          if (p.summary && !(await db.summaries.get(p.key))) await db.summaries.put(p.summary);
        } else if (!page) {
          return { status: 'skipped', note: 'Left alone: page was removed.' };
        }
        if (!now) await db.reading.put(before);
        return { status: 'ok' };
      }
    );
  };
  const isTab = (part: HistoryPart) => isObj(part.payload) && part.payload.closed === true;
  const undoTogether: NonNullable<HistoryAdapter['undoTogether']> = async (
    parts,
    db,
    now,
    isPrivate
  ) => {
    // The article first: once its bookmark is gone, it would look changed since.
    const out = new Map<HistoryPart, PartOutcome>();
    for (const part of parts) {
      if (!isTab(part)) out.set(part, await run(part.payload, db, 'undo', isPrivate));
    }
    const tabs = parts.filter(isTab);
    const back = (await stash.undoTogether?.(tabs, db, now, isPrivate)) ?? [];
    for (const [i, part] of tabs.entries()) out.set(part, back[i] ?? CHANGED);
    return parts.map((part) => out.get(part) ?? CHANGED);
  };
  return {
    locks: [STASH_LOCK, DATA_LOCK],
    undoTogether,
    undoPart: async (part, db, now, isPrivate) =>
      (await undoTogether([part], db, now, isPrivate))[0] ?? CHANGED,
    redoPart: (part, db, now, isPrivate) =>
      isTab(part)
        ? stash.redoPart(part, db, now, isPrivate)
        : run(part.payload, db, 'redo', isPrivate),
  };
}

export interface ShelfShelvePayload {
  url: string;
  title: string;
  /** What the part closed: one tab, or all those of a group. */
  tabs: Array<ClosedTab & { sessionId?: string }>;
  group?: true;
}

const shelved = (payload: unknown): ShelfShelvePayload | undefined => {
  if (!isObj(payload) || !Array.isArray(payload.tabs) || payload.tabs.length === 0) return;
  const good = payload.tabs.every((t) => isObj(t) && typeof t.url === 'string');
  return good ? (payload as unknown as ShelfShelvePayload) : undefined;
};

/**
 * Idle tabs that were saved and closed. A part's id is its entry in the idle list, which has an
 * Undo of its own: whichever is used, the other knows. Bookmarks go only once the tab is back.
 */
export function createShelfShelveAdapter(deps: HistoryAdapterDeps): HistoryAdapter {
  const BAD: PartOutcome = { status: 'failed', note: 'Malformed idle tabs entry.' };
  const undoTogether: NonNullable<HistoryAdapter['undoTogether']> = async (
    parts,
    db,
    now,
    isPrivate
  ) => {
    const out: Array<PartOutcome | undefined> = parts.map(() => undefined);
    const lone: Array<{ at: number; tabs: ShelfShelvePayload['tabs']; entry?: ShelfLogEntry }> = [];
    for (const [at, part] of parts.entries()) {
      const p = shelved(part.payload);
      if (!p) {
        out[at] = BAD;
        continue;
      }
      const entry = await db.shelfLog.get(part.id);
      if (p.tabs.some((t) => isPrivate?.(t.url) || deps.isPrivate(t.url))) {
        out[at] = { status: 'skipped', note: 'Left alone: site is private.' };
      } else if (entry?.undoneAt !== undefined) {
        out[at] = { status: 'skipped', note: 'Already brought back.' };
      } else if (p.group && entry) {
        const r = await undoGroupEntry(deps.api, db, entry, { now: () => now });
        out[at] = r.status === 'undone' ? { status: 'ok' } : { status: 'failed', note: r.error };
      } else {
        lone.push({ at, tabs: p.tabs, ...(entry ? { entry } : {}) });
      }
    }
    const back = await reopenAll(
      deps,
      lone.flatMap((l) => l.tabs),
      isPrivate
    );
    let from = 0;
    for (const { at, tabs, entry } of lone) {
      const mine = back.slice(from, from + tabs.length);
      from += tabs.length;
      out[at] = mine.find((o) => o.status === 'failed') ?? mine[0] ?? BAD;
      if (entry && out[at]?.status !== 'failed') await settleUndone(deps.api, db, entry, now);
    }
    return out.map((o) => o ?? BAD);
  };
  return {
    // Closing and saving are what the idle screen and a stash do, under the same lock.
    locks: [STASH_LOCK],
    undoTogether,
    undoPart: async (part, db, now, isPrivate) =>
      (await undoTogether([part], db, now, isPrivate))[0] ?? BAD,
    async redoPart(part, db, now, isPrivate): Promise<PartOutcome> {
      const p = shelved(part.payload);
      const [closed] = p?.tabs ?? [];
      if (!p || !closed) return BAD;
      if (p.group) {
        return { status: 'failed', note: 'Close the group again from Closing idle tabs.' };
      }
      if (isPrivate?.(p.url) || deps.isPrivate(p.url)) {
        return { status: 'skipped', note: 'Left alone: site is private.' };
      }
      const tab = await closable(deps, closed);
      if (!tab) return { status: 'skipped', note: 'Tab is not open.' };
      if (tab.active) return { status: 'skipped', note: 'Left open: it is the tab you are on.' };
      // Undo removed the bookmark, so the page is saved again first, like the first time.
      const mode = shelfMode(deps.api, db, () => now, 'tab');
      const outcome = await stashOne(
        deps.api,
        db,
        tab,
        tab.url || closed.url,
        () => now,
        () => getOrCreateSessionId(deps.api),
        () => loadFolderState(deps.api, db, ensureShelfFolder),
        {
          ...mode,
          guards: (now) => ({ ...mode.guards(now), allowLoading: true }),
          // The entry keeps its id, so both ways to undo still mean the same tab.
          onClosed: async ({ row, bookmarkId, tab: gone }) => {
            await db.shelfLog.put({
              id: part.id,
              sessionId: row.sessionId,
              url: row.url,
              title: row.title,
              bookmarkId,
              windowId: gone.windowId,
              index: gone.index,
              shelvedAt: now,
            });
          },
        }
      );
      if (outcome.kind === 'stashed') return { status: 'ok' };
      if (outcome.kind === 'alreadyClosed') return { status: 'skipped', note: 'Tab is not open.' };
      return { status: 'skipped', note: 'Tab could not be closed yet.' };
    },
  };
}

export interface ArchiveMergePayload {
  record: MergeUndo;
}

/** The same Undo as the archive's own button, which keeps what was changed since. */
export function createArchiveMergeAdapter(deps: HistoryAdapterDeps): HistoryAdapter {
  return {
    locks: [STASH_LOCK, DATA_LOCK],
    async undoPart(part, _db, _now, isPrivate): Promise<PartOutcome> {
      const record = isObj(part.payload) ? part.payload.record : undefined;
      if (!isObj(record) || !isObj(record.keeperBefore) || !isObj(record.merged)) {
        return { status: 'failed', note: 'Malformed archive merge entry.' };
      }
      const undo = record as unknown as MergeUndo;
      const urls = [undo.keeperBefore, ...undo.losers].map((p) => p.url);
      if (urls.some((u) => isPrivate?.(u) || deps.isPrivate(u))) {
        return { status: 'skipped', note: 'Left alone: site is private.' };
      }
      await undoMergeRecord(deps, undo.id, undo);
      return { status: 'ok' };
    },
    async redoPart(): Promise<PartOutcome> {
      return { status: 'failed', note: 'Merge the pages again in Settings.' };
    },
  };
}

export interface WorkspaceDeletePayload {
  workspace: Workspace;
}

export function createWorkspaceDeleteAdapter(): HistoryAdapter {
  return {
    async undoPart(part, db): Promise<PartOutcome> {
      if (!isObj(part.payload) || !isObj(part.payload.workspace)) {
        return { status: 'failed', note: 'Malformed workspace history entry.' };
      }
      const ws = part.payload.workspace as unknown as Workspace;
      const conflict = await db.workspaces.where('key').equals(fold(ws.name)).first();
      if (conflict && conflict.id !== ws.id) {
        return { status: 'skipped', note: `A workspace named "${ws.name}" already exists.` };
      }
      await db.workspaces.put(ws);
      return { status: 'ok' };
    },
    async redoPart(part, db): Promise<PartOutcome> {
      if (!isObj(part.payload) || !isObj(part.payload.workspace)) {
        return { status: 'failed', note: 'Malformed workspace history entry.' };
      }
      const ws = part.payload.workspace as unknown as Workspace;
      await db.workspaces.delete(ws.id);
      return { status: 'ok' };
    },
  };
}

export interface WorkspaceNotePayload {
  id: string;
  before?: string;
  after?: string;
}

/** The note you left yourself. One that was written since is not taken away. */
export function createWorkspaceNoteAdapter(deps: HistoryAdapterDeps): HistoryAdapter {
  const put = (
    part: HistoryPart,
    db: TaggedDb,
    from: 'before' | 'after',
    to: 'before' | 'after'
  ): Promise<PartOutcome> =>
    db.transaction('rw', db.workspaces, async (): Promise<PartOutcome> => {
      if (!isObj(part.payload) || typeof part.payload.id !== 'string') {
        return { status: 'failed', note: 'Malformed workspace note entry.' };
      }
      const p = part.payload as unknown as WorkspaceNotePayload;
      const row = await db.workspaces.get(p.id);
      if (!row) return { status: 'skipped', note: 'That workspace no longer exists.' };
      if ((row.note ?? '') !== (p[from] ?? '')) {
        return { status: 'skipped', note: 'Left alone: the note was changed since.' };
      }
      const { note: _, ...rest } = row;
      const note = p[to];
      await db.workspaces.put({ ...rest, ...(note ? { note } : {}), updatedAt: deps.now() });
      return { status: 'ok' };
    });
  return {
    undoPart: (part, db) => put(part, db, 'after', 'before'),
    redoPart: (part, db) => put(part, db, 'before', 'after'),
  };
}

export interface SiteRuleDeletePayload {
  rule: SiteRule;
  description: string;
  /** Rules for the same address that were there already. */
  others?: string[];
}

/** The rule of a step, or the one made in its place since: never one that was there already. */
const standIn = (rules: readonly SiteRule[], pattern: string, others: readonly string[] = []) =>
  rules.find((r) => r.pattern === pattern && !others.includes(r.id));

export function createSiteRuleDeleteAdapter(deps: HistoryAdapterDeps): HistoryAdapter {
  return {
    async undoPart(part): Promise<PartOutcome> {
      if (!isObj(part.payload) || !isObj(part.payload.rule)) {
        return { status: 'failed', note: 'Malformed site rule history entry.' };
      }
      const p = part.payload as unknown as SiteRuleDeletePayload;
      await deps.sites.ready();
      // The screen's own Undo, or the person, made one since: a second would be a duplicate.
      const now = standIn(deps.sites.rules(), p.rule.pattern, p.others);
      if (now) return sameRule(now, p.rule) ? { status: 'ok' } : RULE_CHANGED;
      const saved = await deps.sites.create(p.rule);
      if (saved && p.description) await deps.sites.setNote(saved.rule.id, p.description);
      return saved ? { status: 'ok' } : { status: 'failed', note: 'Could not restore site rule.' };
    },
    async redoPart(part): Promise<PartOutcome> {
      if (!isObj(part.payload) || !isObj(part.payload.rule)) {
        return { status: 'failed', note: 'Malformed site rule history entry.' };
      }
      const p = part.payload as unknown as SiteRuleDeletePayload;
      await deps.sites.ready();
      const target =
        deps.sites.rules().find((r) => r.id === p.rule.id) ??
        standIn(deps.sites.rules(), p.rule.pattern, p.others);
      if (!target) return { status: 'skipped', note: 'Site rule is already gone.' };
      if (!sameRule(target, p.rule)) return RULE_CHANGED;
      await deps.sites.remove(target.id);
      return { status: 'ok' };
    },
  };
}

export interface SitePrivatePayload {
  ruleId: string;
  /** The step made the rule: only then may Undo delete it. */
  created?: boolean;
  deleted?: boolean;
  beforeRule?: SiteRule;
  afterRule: SiteRule;
  description?: string;
  /** Rules for the same address that were there already. */
  others?: string[];
}

const settingsOf = ({ id: _i, createdAt: _c, updatedAt: _u, ...rest }: SiteRule) => rest;
const sameRule = (a: SiteRule, b: SiteRule) => same(settingsOf(a), settingsOf(b));
const RULE_CHANGED: PartOutcome = {
  status: 'skipped',
  note: 'Left alone: the rule was changed since.',
};

/** Never leaves a site less private than the step found it, and never loses a rule's settings. */
export function createSitePrivateAdapter(deps: HistoryAdapterDeps): HistoryAdapter {
  const read = async (raw: unknown) => {
    if (!isObj(raw) || typeof raw.ruleId !== 'string' || !isObj(raw.afterRule)) return undefined;
    const p = raw as unknown as SitePrivatePayload;
    await deps.sites.ready();
    const rules = deps.sites.rules();
    const now =
      rules.find((r) => r.id === p.ruleId) ?? standIn(rules, p.afterRule.pattern, p.others);
    return { p, now };
  };
  const done = (ok: unknown): PartOutcome =>
    ok ? { status: 'ok' } : { status: 'failed', note: 'The rule could not be changed.' };
  const make = async (rule: SiteRule, description?: string) => {
    const saved = await deps.sites.create(rule);
    if (saved && description) await deps.sites.setNote(saved.rule.id, description);
    return done(saved);
  };
  return {
    async undoPart(part): Promise<PartOutcome> {
      const found = await read(part.payload);
      if (!found) return { status: 'failed', note: 'Malformed private site rule entry.' };
      const { p, now } = found;
      if (p.beforeRule) {
        if (!now) return make(p.beforeRule, p.description);
        if (!sameRule(now, p.afterRule)) return RULE_CHANGED;
        return done(await deps.sites.update(now.id, p.beforeRule));
      }
      if (p.created !== true) {
        return { status: 'failed', note: 'What the rule said before was not kept.' };
      }
      if (!now) return { status: 'ok' };
      if (!sameRule(now, p.afterRule)) return RULE_CHANGED;
      return done(await deps.sites.remove(now.id));
    },
    async redoPart(part): Promise<PartOutcome> {
      const found = await read(part.payload);
      if (!found) return { status: 'failed', note: 'Malformed private site rule entry.' };
      const { p, now } = found;
      if (now && !(p.beforeRule && sameRule(now, p.beforeRule))) return RULE_CHANGED;
      if (p.deleted) return now ? done(await deps.sites.remove(now.id)) : { status: 'ok' };
      if (!now) return make(p.afterRule);
      return done(await deps.sites.update(now.id, p.afterRule));
    },
  };
}

/** A row as an import left it: only while it is still that may Undo delete it. */
interface Made {
  id: string;
  was: string;
}
const print = (row: object) => cyrb53(JSON.stringify(row));

/** What an import added. No page of a private site is in it, nor any other address or text. */
export interface ImportRunPayload {
  kind: 'export';
  pages: Array<{ key: string; updatedAt: number; retrievals: number }>;
  /** The added pages' places in Reading. */
  reading: ReadingRow[];
  tags: Made[];
  workspaces: Made[];
  groups: Made[];
  /** It also changed what was there already, which Undo cannot take back. */
  more: boolean;
}

export function importRunPayload(
  made: ImportMade,
  isPrivate: (url: string) => boolean,
  changedMore: boolean
): ImportRunPayload {
  const shown = made.pages.filter((p) => !isPrivate(p.url) && !isPrivate(p.key));
  const keys = new Set(shown.map((p) => p.key));
  const list = (rows: ReadonlyArray<{ id: string }>) =>
    rows.map((row) => ({ id: row.id, was: print(row) }));
  return {
    kind: 'export',
    pages: shown.map(({ key, updatedAt, retrievals }) => ({ key, updatedAt, retrievals })),
    reading: made.reading.filter((r) => keys.has(r.key)),
    tags: list(made.tags),
    workspaces: list(made.workspaces),
    groups: list(made.groups),
    more: changedMore || shown.length < made.pages.length,
  };
}

export function createImportRunAdapter(deps: HistoryAdapterDeps): HistoryAdapter {
  return {
    locks: [STASH_LOCK, DATA_LOCK],
    async undoPart(part, db): Promise<PartOutcome> {
      if (isObj(part.payload) && part.payload.kind === 'job') {
        const r = await undoImportLocked(deps, String(part.payload.job));
        // Skipped, not failed: it never can be, and must not stand in the way of older steps.
        return r.status === 'undone'
          ? { status: 'ok' }
          : {
              status: 'skipped',
              note: 'Too late, so what it added stays: another import was started since.',
            };
      }
      const p = part.payload as Partial<ImportRunPayload> | null;
      if (
        !isObj(p) ||
        ![p.pages, p.reading, p.tags, p.workspaces, p.groups].every((list) => Array.isArray(list))
      ) {
        return { status: 'failed', note: 'Malformed import history entry.' };
      }
      const { pages, reading, tags, workspaces, groups, more } = p as ImportRunPayload;
      let kept = 0;
      const tables = [
        db.pages,
        db.tags,
        db.workspaces,
        db.stashedGroups,
        db.reading,
        db.excerpts,
        db.summaries,
      ];
      await db.transaction('rw', tables, async () => {
        for (const { id, was } of groups) {
          const now = await db.stashedGroups.get(id);
          if (now && print(now) === was) await db.stashedGroups.delete(id);
          else if (now) kept += 1;
        }
        for (const { id, was } of workspaces) {
          const now = await db.workspaces.get(id);
          if (now && print(now) === was) await db.workspaces.delete(id);
          else if (now) kept += 1;
        }
        const grouped = new Set((await db.stashedGroups.toArray()).flatMap((g) => g.pageKeys));
        const queued = new Map(reading.map((r) => [r.key, r]));
        for (const was of pages) {
          const now = await db.pages.get(was.key);
          if (!now) continue;
          const row = await db.reading.get(was.key);
          const touched =
            now.updatedAt !== was.updatedAt ||
            now.retrievals !== was.retrievals ||
            grouped.has(was.key) ||
            (row !== undefined && !same(row, queued.get(was.key))) ||
            (await db.summaries.get(was.key)) !== undefined;
          if (touched) kept += 1;
          else {
            for (const table of [db.pages, db.reading, db.excerpts, db.summaries]) {
              await table.delete(was.key);
            }
          }
        }
        const ours = new Set(pages.map((page) => page.key));
        for (const { id, was } of tags) {
          const now = await db.tags.get(id);
          if (!now) continue;
          const on = (await db.pages.where('tagIds').equals(id).primaryKeys()) as string[];
          if (on.length === 0 && print(now) === was) await db.tags.delete(id);
          // A tag still on a page counted above is not news.
          else if (!on.some((key) => ours.has(key))) kept += 1;
        }
      });
      const notes = [
        kept > 0 ? `${kept} changed or used since, so kept.` : '',
        more
          ? 'What it added to pages you already had, to private sites, rules and settings stays.'
          : '',
      ].filter(Boolean);
      return notes.length > 0 ? { status: 'skipped', note: notes.join(' ') } : { status: 'ok' };
    },
    async redoPart(): Promise<PartOutcome> {
      return { status: 'failed', note: 'Re-run the import from Settings to import again.' };
    },
  };
}

export interface DevProfilePayload {
  before?: AuthProfile;
  after?: AuthProfile;
}

/** Later edits of the test user stay: an older step never puts its values over them. */
export function createDevProfileAdapter(): HistoryAdapter {
  const swap = async (
    raw: unknown,
    db: Parameters<HistoryAdapter['undoPart']>[1],
    dir: 'undo' | 'redo'
  ): Promise<PartOutcome> => {
    const { before, after } = (isObj(raw) ? raw : {}) as DevProfilePayload;
    const id = (after ?? before)?.id;
    if (id === undefined) return { status: 'failed', note: 'Malformed profile history entry.' };
    const [from, to] = dir === 'undo' ? [after, before] : [before, after];
    return db.transaction('rw', db.authProfiles, async (): Promise<PartOutcome> => {
      const now = await db.authProfiles.get(id);
      if (same(now, to)) return { status: 'ok' };
      if (!same(now, from)) return { status: 'skipped', note: 'Left alone: changed since.' };
      if (to) await db.authProfiles.put(to);
      else await db.authProfiles.delete(id);
      return { status: 'ok' };
    });
  };
  return {
    undoPart: (part, db) => swap(part.payload, db, 'undo'),
    redoPart: (part, db) => swap(part.payload, db, 'redo'),
  };
}

export function createSiteStorageAdapter(): HistoryAdapter {
  return {
    async undoPart(): Promise<PartOutcome> {
      return { status: 'skipped', note: 'Cleared browser storage cannot be restored.' };
    },
    async redoPart(): Promise<PartOutcome> {
      return { status: 'skipped', note: 'Clear site data again from Site settings.' };
    },
  };
}

// Re-export helpers used by tests/migration.
export { getOrCreateSessionId, openKeys, normalisedKey };

/** Undoing the start is stopping: every tab that was put away comes back (`tags-70ck`). */
export function createPresentingAdapter(deps: HistoryAdapterDeps): HistoryAdapter {
  return {
    locks: [PUT_AWAY_LOCK],
    async undoPart(): Promise<PartOutcome> {
      const state = await readPresentingState(deps.api);
      await writePresentingState(deps.api, { ...state, on: false, since: undefined });
      const { failed } = await bringBackLocked(deps);
      return failed
        ? { status: 'failed', note: 'Some tabs could not be opened yet.' }
        : { status: 'ok' };
    },
    async redoPart(): Promise<PartOutcome> {
      return { status: 'failed', note: 'Start presenting again with its own key.' };
    },
  };
}
