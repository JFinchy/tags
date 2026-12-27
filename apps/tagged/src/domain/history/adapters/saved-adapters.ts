import { STASH_LOCK } from '../../../platform/locks';
import { getOrCreateSessionId } from '../../../platform/session';
import { same } from '../../ai/tidy-undo';
import { syncTitlesForPages } from '../../bookmarks/title-sync';
import { type MergeUndo, undoMergeRecord } from '../../context/duplicates';
import { DATA_LOCK, type ImportMade } from '../../data/import';
import type { PageMeta, Tag, TagColor } from '../../db';
import type { AuthProfile } from '../../dev/profiles';
import type { ReadingRow } from '../../reading/types';
import type { ExcerptRow, SummaryRow } from '../../search/store';
import type { SiteRule } from '../../sites/types';
import { cyrb53 } from '../../snapshots/capture';
import { openKeys } from '../../snapshots/restore';
import { fold } from '../../tags/names';
import { normalisedKey } from '../../url-key';
import type { Workspace } from '../../workspaces/types';
import type { HistoryAdapter, PartOutcome } from '../store';
import { tagHistoryAdapter } from '../tags-adapter';
import { createBulkCloseAdapter, type HistoryAdapterDeps } from './tabs-adapters';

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

export interface TagsSubtreePayload {
  op: 'setColor';
  tagId: string;
  before: Tag;
  after: Tag;
}

/** Changes only the colour, and only while it is still the one the step left. */
export function createTagsSubtreeAdapter(): HistoryAdapter {
  const apply = async (
    raw: unknown,
    db: Parameters<HistoryAdapter['undoPart']>[1],
    dir: 'undo' | 'redo'
  ): Promise<PartOutcome> => {
    if (!isObj(raw) || raw.op !== 'setColor' || !isObj(raw.before) || !isObj(raw.after)) {
      return { status: 'failed', note: 'This tag change cannot be undone from History.' };
    }
    const p = raw as unknown as TagsSubtreePayload;
    const [from, to] = dir === 'undo' ? [p.after, p.before] : [p.before, p.after];
    return db.transaction('rw', db.tags, async (): Promise<PartOutcome> => {
      const now = await db.tags.get(p.tagId);
      if (!now) return { status: 'skipped', note: `Left alone: #${p.after.name} was deleted.` };
      if (!same(colorOf(now), colorOf(from))) {
        return { status: 'skipped', note: `Left alone: #${now.name} got another color since.` };
      }
      const { color: _c, colorSet: _s, inherits: _i, ...rest } = now;
      await db.tags.put({ ...rest, ...colorOf(to) } as Tag);
      return { status: 'ok' };
    });
  };
  return {
    undoPart: (part, db) => apply(part.payload, db, 'undo'),
    redoPart: (part, db) => apply(part.payload, db, 'redo'),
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
  const run = async (
    raw: unknown,
    db: Parameters<HistoryAdapter['undoPart']>[1],
    dir: 'undo' | 'redo',
    isPrivate?: (url: string) => boolean
  ): Promise<PartOutcome> => {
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
  return {
    undoPart: (part, db, _now, isPrivate) => run(part.payload, db, 'undo', isPrivate),
    redoPart: (part, db, _now, isPrivate) => run(part.payload, db, 'redo', isPrivate),
  };
}

export interface ShelfShelvePayload {
  entryId: string;
  url: string;
  title: string;
  windowId: number;
  index: number;
  sessionId?: string;
  groupTitle?: string;
  groupColor?: TagColor;
}

export function createShelfShelveAdapter(deps: HistoryAdapterDeps): HistoryAdapter {
  const bulk = createBulkCloseAdapter(deps);
  return {
    async undoPart(part, db, now, isPrivate): Promise<PartOutcome> {
      if (
        !isObj(part.payload) ||
        typeof part.payload.url !== 'string' ||
        typeof part.payload.entryId !== 'string'
      ) {
        return { status: 'failed', note: 'Malformed Shelf history entry.' };
      }
      const p = part.payload as unknown as ShelfShelvePayload;
      if (isPrivate?.(p.url) || deps.isPrivate(p.url)) {
        return { status: 'skipped', note: 'Left alone: site is private.' };
      }
      // Avoid STASH_LOCK inside HISTORY_LOCK (lock order: STASH -> DATA -> HISTORY).
      const outcome = await bulk.undoPart({ ...part, payload: p }, db, now, isPrivate);
      if (outcome.status === 'ok' || outcome.status === 'skipped') {
        const log = await db.shelfLog.get(p.entryId);
        if (log && log.undoneAt === undefined) {
          await db.shelfLog.update(p.entryId, { undoneAt: now });
        }
      }
      return outcome;
    },
    async redoPart(part, db, now, isPrivate): Promise<PartOutcome> {
      return bulk.redoPart(part, db, now, isPrivate);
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

export interface SiteRuleDeletePayload {
  rule: SiteRule;
  description: string;
}

export function createSiteRuleDeleteAdapter(deps: HistoryAdapterDeps): HistoryAdapter {
  return {
    async undoPart(part): Promise<PartOutcome> {
      if (!isObj(part.payload) || !isObj(part.payload.rule)) {
        return { status: 'failed', note: 'Malformed site rule history entry.' };
      }
      const p = part.payload as unknown as SiteRuleDeletePayload;
      await deps.sites.ready();
      // The screen's own Undo, or the person, made one since: a second would be a duplicate.
      const now = deps.sites.rules().find((r) => r.pattern === p.rule.pattern);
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
        deps.sites.rules().find((r) => r.pattern === p.rule.pattern);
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
      rules.find((r) => r.id === p.ruleId) ?? rules.find((r) => r.pattern === p.afterRule.pattern);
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

export function createImportRunAdapter(): HistoryAdapter {
  return {
    locks: [STASH_LOCK, DATA_LOCK],
    async undoPart(part, db): Promise<PartOutcome> {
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
      return { status: 'skipped', note: 'Re-run the import from Settings to import again.' };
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
