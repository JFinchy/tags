import { DATA_LOCK } from '../domain/data/import';
import { TAG_COLORS, type TagColor, type TaggedDb } from '../domain/db';
import type { SiteRegistry } from '../domain/sites/registry';
import {
  dismissNestedNote,
  type FinishDeps,
  finishTagChange,
  pastLimit,
  ruleTags,
} from '../domain/tags/finish';
import {
  ancestorNames,
  effectiveColors,
  sameTag,
  type TreeNode,
  tagCovers,
  tagTree,
} from '../domain/tags/match';
import { fold, naturalCompare } from '../domain/tags/names';
import { siteOf } from '../domain/tags/site';
import {
  applyChange,
  moveTarget,
  planLearned,
  planRules,
  planTags,
  readPending,
  readUndoRecord,
  type TagChange,
  TagMoveError,
  undoChange,
} from '../domain/tags/subtree';
import { newTag } from '../domain/tags/tags';
import { emojiOf, MAX_ABOUT, textOf } from '../domain/text-fields';
import { isHttpUrl, normalisedKey } from '../domain/url-key';
import type { ChromeApi } from '../platform/chrome-api';
import type { Place } from './access';
import { markHistoryUndoneById, recordHistorySafe } from './history-wire';

export interface TagRow {
  name: string;
  depth: number;
  /** Public pages carrying the tag or anything under it, each counted once. */
  count: number;
  hasChildren: boolean;
  /** False for a parent that only exists through its children. */
  isTag: boolean;
  color?: TagColor;
  colorSet: boolean;
  /** No colour of its own: it follows a parent. */
  inherits: boolean;
  emoji?: string;
  about?: string;
}

export interface TagSuggestionItem {
  key: string;
  url: string;
  title: string;
  site: string;
  tag: string;
  reason: string;
}

export interface TagPreview {
  tags: number;
  pages: number;
  merges: number;
  workspaces: number;
  /** The workspaces whose include or exclude list covers one of these tags. */
  affected: Array<{ name: string; includes: boolean; excludes: boolean }>;
  rules: number;
  learned: number;
}

/** The runtime messages of the Tags view (M4-4). */
export interface TagMessages {
  'tags.tree': {
    args: Record<string, never>;
    result: { rows: TagRow[]; undo?: string; finishing?: true };
  };
  'tags.preview': { args: TagChange; result: { preview?: TagPreview; error?: string } };
  'tags.apply': { args: TagChange; result: { summary: string; done: boolean; to?: string } };
  'tags.undo': { args: Record<string, never>; result: { summary: string } };
  'tags.setColor': { args: { name: string; color: TagColor | null }; result: { done: boolean } };
  'tags.saveMeta': {
    args: {
      name: string;
      about?: string | null;
      emoji?: string | null;
      color?: TagColor | null;
    };
    result: { summary: string; done: boolean; name: string };
  };
  'tags.suggestions': {
    args: Record<string, never>;
    result: { items: TagSuggestionItem[] };
  };
  'tags.refuseSuggestion': {
    args: { key: string; url: string };
    result: { done: boolean };
  };
  'tags.dismissNote': { args: Record<string, never>; result: { done: boolean } };
}

type TagDeps = FinishDeps & {
  sites: SiteRegistry;
  api: ChromeApi;
  db: TaggedDb;
  now: () => number;
  isPrivate: (url: string) => boolean;
};

export const FINISHING = 'Finishing the last change…';

/** A site rule still waiting to be written: the next change must not be planned over it. */
const unfinished = async (deps: TagDeps) => ((await readPending(deps.db))?.rules.length ?? 0) > 0;

async function affectedWorkspaces(
  db: TaggedDb,
  moved: ReadonlyArray<{ before: { name: string } }>
) {
  const uses = (list: readonly string[]) =>
    list.some((term) => moved.some((m) => tagCovers(term, m.before.name)));
  return (await db.workspaces.toArray())
    .map((w) => ({ name: w.name, includes: uses(w.include), excludes: uses(w.exclude) }))
    .filter((w) => w.includes || w.excludes)
    .sort((a, b) => naturalCompare(a.name, b.name));
}

/** Public pages per tree node key: a page counts once however many tags under the node it has. */
async function countPages(deps: TagDeps): Promise<Map<string, number>> {
  const tags = await deps.db.tags.toArray();
  const keysOf = new Map(tags.map((t) => [t.id, [...ancestorNames(t.key), t.key]]));
  const counts = new Map<string, number>();
  await deps.db.pages.each((page) => {
    if (page.tagIds.length === 0 || deps.isPrivate(page.url)) return;
    const seen = new Set<string>();
    for (const id of page.tagIds) for (const key of keysOf.get(id) ?? []) seen.add(key);
    for (const key of seen) counts.set(key, (counts.get(key) ?? 0) + 1);
  });
  return counts;
}

export function createTagHandlers<Ctx extends { place?: Place }>(guards: {
  bad: () => Error;
  requireFullTab: (ctx: Ctx | undefined) => void;
  refusePopover: (ctx: Ctx | undefined) => void;
}) {
  const { bad, requireFullTab, refusePopover } = guards;
  const object = (raw: unknown, allowed: readonly string[]): Record<string, unknown> => {
    if (
      typeof raw !== 'object' ||
      raw === null ||
      Array.isArray(raw) ||
      Object.keys(raw).some((k) => !allowed.includes(k))
    ) {
      throw bad();
    }
    return raw as Record<string, unknown>;
  };
  const name = (v: unknown): string => {
    if (typeof v !== 'string' || v.length === 0 || v.length > 200) throw bad();
    return v;
  };
  const changeOf = (raw: unknown): TagChange => {
    const args = object(raw, ['op', 'name', 'to', 'scope']);
    if (args.op === 'rename') return { op: 'rename', name: name(args.name), to: name(args.to) };
    if (args.op === 'delete' && (args.scope === 'only' || args.scope === 'all')) {
      return { op: 'delete', name: name(args.name), scope: args.scope };
    }
    throw bad();
  };

  return {
    async 'tags.tree'(raw: unknown, deps: TagDeps, ctx?: Ctx) {
      requireFullTab(ctx);
      object(raw, []);
      await deps.sites.ready();
      const [tags, counts, undo] = await Promise.all([
        deps.db.tags.toArray(),
        countPages(deps),
        readUndoRecord(deps.db),
      ]);
      const colors = effectiveColors(tags);
      const rows: TagRow[] = [];
      const walk = (node: TreeNode<(typeof tags)[number]>) => {
        rows.push({
          name: node.name,
          depth: node.depth,
          count: counts.get(node.key) ?? 0,
          hasChildren: node.children.length > 0,
          isTag: node.item !== undefined,
          ...(node.item ? { color: colors[node.item.name] } : {}),
          colorSet: node.item?.colorSet === true,
          inherits: node.item?.inherits === true && node.item.colorSet !== true,
          ...(node.item?.emoji ? { emoji: node.item.emoji } : {}),
          ...(node.item?.about ? { about: node.item.about } : {}),
        });
        node.children.forEach(walk);
      };
      tagTree(tags).forEach(walk);
      return {
        rows,
        ...(undo ? { undo: undo.summary } : {}),
        ...((await unfinished(deps)) ? { finishing: true as const } : {}),
      };
    },

    async 'tags.preview'(raw: unknown, deps: TagDeps, ctx?: Ctx) {
      requireFullTab(ctx);
      let change = changeOf(raw);
      await deps.sites.ready();
      const tags = await deps.db.tags.toArray();
      try {
        if (change.op === 'rename') {
          change = { ...change, to: moveTarget(tags, change.name, change.to) };
        }
      } catch (e) {
        if (e instanceof TagMoveError) return { error: e.message };
        throw e;
      }
      const error = await pastLimit(deps, change);
      if (error) return { error };
      const plan = planTags(tags, change);
      const ids = plan.moved.map((m) => m.before.id);
      const moving = new Set(ids);
      const keys = (
        await deps.db.pages.filter((p) => p.tagIds.some((id) => moving.has(id))).toArray()
      ).map((p) => p.key);
      const affected = await affectedWorkspaces(deps.db, plan.moved);
      const preview: TagPreview = {
        tags: plan.moved.length,
        pages: keys.filter((k) => !deps.isPrivate(k)).length,
        merges: plan.merges,
        workspaces: affected.length,
        affected,
        rules: planRules(ruleTags(deps.sites), change, plan.moved).length,
        learned: planLearned(await deps.db.learned.toArray(), change, plan.moved).length,
      };
      return { preview };
    },

    async 'tags.apply'(raw: unknown, deps: TagDeps, ctx?: Ctx) {
      requireFullTab(ctx);
      const change = changeOf(raw);
      await deps.sites.ready();
      return deps.locks.request(DATA_LOCK, async () => {
        try {
          // An interrupted change is finished first, so its edits are not lost under this one.
          await finishTagChange(deps);
          if (await unfinished(deps)) return { summary: FINISHING, done: false };
          const checked =
            change.op === 'rename'
              ? {
                  ...change,
                  to: moveTarget(await deps.db.tags.toArray(), change.name, change.to),
                }
              : change;
          const past = await pastLimit(deps, checked);
          if (past) return { summary: past, done: false };
          const done = await applyChange(deps.db, change, deps.now(), {
            rules: ruleTags(deps.sites),
            isPrivate: deps.isPrivate,
          });
          if (!done) return { summary: 'That tag is gone.', done: false };
          if (done.unchanged) return { summary: 'Nothing to change.', done: false };
          await finishTagChange(deps);
          const record = await readUndoRecord(deps.db);
          if (record?.id) {
            await recordHistorySafe(deps.db, {
              id: record.id,
              kind: 'tags.subtree',
              label: record.summary,
              place: ctx?.place ?? 'page',
              at: record.at,
              parts: [{ id: 'ta-0', payload: { op: 'apply', record } }],
            });
          }
          const summary = record?.summary ?? 'Done';
          const rest = (await unfinished(deps)) ? `. ${FINISHING}` : '';
          return {
            summary: `${summary}${rest}`,
            done: true,
            ...(checked.op === 'rename' ? { to: checked.to } : {}),
          };
        } catch (e) {
          if (e instanceof TagMoveError) return { summary: e.message, done: false };
          throw e;
        }
      });
    },

    async 'tags.undo'(raw: unknown, deps: TagDeps, ctx?: Ctx) {
      requireFullTab(ctx);
      object(raw, []);
      await deps.sites.ready();
      return deps.locks.request(DATA_LOCK, async () => {
        // If the last change cannot be finished, undoing it drops what was never written.
        await finishTagChange(deps);
        const record = await undoChange(deps.db, deps.now(), ruleTags(deps.sites));
        if (!record) return { summary: 'Nothing to undo.' };
        if (record.id) await markHistoryUndoneById(deps.db, deps.locks, record.id, deps.now());
        await finishTagChange(deps);
        const rest = (await unfinished(deps)) ? `. ${FINISHING}` : '';
        return { summary: `Undone: ${record.summary}${rest}` };
      });
    },

    async 'tags.setColor'(raw: unknown, deps: TagDeps, ctx?: Ctx) {
      requireFullTab(ctx);
      const args = object(raw, ['name', 'color']);
      const wanted = name(args.name);
      const color = args.color;
      if (color !== null && !(TAG_COLORS as readonly unknown[]).includes(color)) throw bad();
      return deps.locks.request(DATA_LOCK, async () => {
        const tag = await deps.db.tags.where('key').equals(fold(wanted)).first();
        if (!tag || !sameTag(tag.name, wanted)) return { done: false };
        const { colorSet: _was, ...rest } = tag;
        const next =
          color === null
            ? { ...rest, inherits: true }
            : { ...rest, color: color as TagColor, colorSet: true };
        await deps.db.tags.put(next);
        await recordHistorySafe(deps.db, {
          kind: 'tags.subtree',
          label: `Changed color of #${tag.name}`,
          place: ctx?.place ?? 'page',
          at: deps.now(),
          parts: [
            { id: 'tc-0', payload: { op: 'setColor', tagId: tag.id, before: tag, after: next } },
          ],
        });
        return { done: true };
      });
    },

    async 'tags.saveMeta'(raw: unknown, deps: TagDeps, ctx?: Ctx) {
      requireFullTab(ctx);
      const args = object(raw, ['name', 'about', 'emoji', 'color']);
      const wanted = name(args.name).trim();
      if (!wanted) throw bad();
      if (
        args.color !== undefined &&
        args.color !== null &&
        !(TAG_COLORS as readonly unknown[]).includes(args.color)
      ) {
        throw bad();
      }
      if (
        args.about !== undefined &&
        args.about !== null &&
        (typeof args.about !== 'string' || args.about.length > MAX_ABOUT)
      ) {
        throw bad();
      }
      if (args.emoji !== undefined && args.emoji !== null && args.emoji !== '') {
        if (!emojiOf(args.emoji)) throw bad();
      }
      const now = deps.now();
      return deps.locks.request(DATA_LOCK, async () => {
        const before = await deps.db.tags.where('key').equals(fold(wanted)).first();
        const tag = before ?? newTag(wanted, now);
        const { colorSet: _cs, about: _ab, emoji: _em, inherits: _inh, ...base } = tag;
        const nextAbout =
          args.about === undefined
            ? tag.about
            : args.about === null
              ? undefined
              : textOf(args.about, MAX_ABOUT);
        const nextEmoji =
          args.emoji === undefined
            ? tag.emoji
            : args.emoji === null || args.emoji === ''
              ? undefined
              : emojiOf(args.emoji);
        const nextColor =
          args.color === undefined
            ? tag.color
            : args.color === null
              ? tag.color
              : (args.color as TagColor);
        const nextColorSet =
          args.color === undefined ? tag.colorSet : args.color === null ? undefined : true;
        const nextInherits =
          args.color === undefined ? tag.inherits : args.color === null ? true : undefined;
        const next = {
          ...base,
          color: nextColor,
          ...(nextColorSet ? { colorSet: true } : {}),
          ...(nextInherits ? { inherits: true } : {}),
          ...(nextAbout !== undefined ? { about: nextAbout } : {}),
          ...(nextEmoji !== undefined ? { emoji: nextEmoji } : {}),
        };
        await deps.db.tags.put(next);
        if (before) {
          await recordHistorySafe(deps.db, {
            kind: 'tags.subtree',
            label: `Updated #${next.name}`,
            place: ctx?.place ?? 'page',
            at: now,
            parts: [
              { id: 'tm-0', payload: { op: 'saveMeta', tagId: tag.id, before, after: next } },
            ],
          });
        }
        return {
          summary: before ? `Saved #${next.name}.` : `Created #${next.name}.`,
          done: true,
          name: next.name,
        };
      });
    },

    async 'tags.suggestions'(raw: unknown, deps: TagDeps, ctx?: Ctx) {
      requireFullTab(ctx);
      object(raw, []);
      await deps.sites.ready();
      const [tabs, pages, tags, refusals] = await Promise.all([
        deps.api.tabs.query({}).catch(() => []),
        deps.db.pages.toArray(),
        deps.db.tags.toArray(),
        deps.db.refusals.toArray(),
      ]);
      const refused = new Set(refusals.map((r) => r.key));
      const tagById = new Map(tags.map((t) => [t.id, t]));
      const pageByKey = new Map(pages.map((p) => [p.key, p]));
      const siteTagCounts = new Map<string, Map<string, number>>();
      for (const p of pages) {
        if (p.tagIds.length === 0 || deps.isPrivate(p.url)) continue;
        const host = siteOf(p.url);
        if (!host) continue;
        const counts = siteTagCounts.get(host) ?? new Map<string, number>();
        for (const id of p.tagIds) {
          const t = tagById.get(id);
          if (t) counts.set(t.name, (counts.get(t.name) ?? 0) + 1);
        }
        siteTagCounts.set(host, counts);
      }

      const items: TagSuggestionItem[] = [];
      const seenKeys = new Set<string>();
      for (const t of tabs) {
        if (t.pinned || t.incognito) continue;
        const url = t.url || t.pendingUrl || '';
        if (!isHttpUrl(url) || deps.isPrivate(url)) continue;
        let key: string;
        try {
          key = normalisedKey(url);
        } catch {
          continue;
        }
        if (seenKeys.has(key) || refused.has(key)) continue;
        const existing = pageByKey.get(key);
        if (existing && existing.tagIds.length > 0) continue;

        const host = siteOf(url) ?? '';
        // 1. Site rule default tags (via real site-rule matcher).
        const resolved = deps.sites.resolve(url);
        const ruleTag = resolved.fields.defaultTags[0];
        if (ruleTag) {
          seenKeys.add(key);
          items.push({
            key,
            url,
            title: t.title || url,
            site: host,
            tag: ruleTag,
            reason: `Site rule for ${host}`,
          });
          continue;
        }
        // 2. Most common tag used on other public pages from the same site.
        const counts = siteTagCounts.get(host);
        if (counts && counts.size > 0) {
          const best = [...counts.entries()].sort(
            (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
          )[0];
          if (best) {
            seenKeys.add(key);
            items.push({
              key,
              url,
              title: t.title || url,
              site: host,
              tag: best[0],
              reason: `${best[1]} other ${host} ${best[1] === 1 ? 'page uses' : 'pages use'} #${best[0]}`,
            });
          }
        }
      }
      return { items };
    },

    async 'tags.refuseSuggestion'(raw: unknown, deps: TagDeps, ctx?: Ctx) {
      requireFullTab(ctx);
      const args = object(raw, ['key', 'url']);
      if (typeof args.key !== 'string' || typeof args.url !== 'string') throw bad();
      if (!isHttpUrl(args.url) || deps.isPrivate(args.url)) return { done: false };
      let key: string;
      try {
        key = normalisedKey(args.url);
      } catch {
        throw bad();
      }
      if (args.key !== key) throw bad();
      await deps.db.refusals.put({ key, at: deps.now() });
      return { done: true };
    },

    async 'tags.dismissNote'(raw: unknown, deps: TagDeps, ctx?: Ctx) {
      refusePopover(ctx);
      object(raw, []);
      await dismissNestedNote(deps.db);
      return { done: true };
    },
  };
}
