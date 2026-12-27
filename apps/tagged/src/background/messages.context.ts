import { beat, clearCrashOffer, crashOffer } from '../domain/context/crash';
import { checkLinks, type FetchLike, type LinkReport } from '../domain/context/dead-links';
import {
  findDuplicatePages,
  type HealthDeps,
  mergeDuplicates,
  readMergeUndos,
  undoMerge,
} from '../domain/context/duplicates';
import { readTagOffers, type TagOffer, writeTagOffers } from '../domain/context/group-watch';
import {
  answerOffer,
  deleteLearned,
  editLearned,
  type LearnedRow,
  listLearned,
  recordCorrection,
} from '../domain/context/learned';
import type { TaggedDb } from '../domain/db';
import { workCollapseOptions } from '../domain/settings';
import type { SiteLookup } from '../domain/sites/registry';
import { tagPage } from '../domain/tags';
import { nestedNote } from '../domain/tags/finish';
import { sameTag } from '../domain/tags/match';
import { isHttpUrl, normalisedKey } from '../domain/url-key';
import { relink } from '../domain/workspaces/links';
import type { ChromeApi } from '../platform/chrome-api';
import type { LockManager } from '../platform/locks';
import { recordTagged } from './closed-steps';
import { markHistoryUndoneById, recordHistorySafe } from './history-wire';
import { runSnapshotRestore } from './snapshots';

/** The runtime messages of M4-3b: offers that wait for a yes, learned rules and archive health. */
export interface ContextMessages {
  'offers.get': {
    args: Record<string, never>;
    result: {
      crash: { snapshotId: string; takenAt: number; tabs: number; total: number } | null;
      tags: TagOffer[];
      rules: LearnedRow[];
      /** Some tags already had a `/` when nesting arrived (M4-4). */
      nestedNote?: boolean;
    };
  };
  'crash.answer': { args: { restore: boolean }; result: { summary: string } };
  'offers.tag': { args: { tabId: number; tag?: string }; result: { summary: string } };
  'learned.list': { args: Record<string, never>; result: { rules: LearnedRow[] } };
  'learned.answer': { args: { id: string; yes: boolean }; result: { done: boolean } };
  'learned.edit': {
    args: { id: string; value: string; replacement?: string };
    result: { done: boolean };
  };
  'learned.delete': { args: { id: string }; result: { done: boolean } };
  /** A suggested tag the person removed (and perhaps replaced) before saving. */
  'learned.tagCorrection': {
    args: { url: string; removed: string; added?: string };
    result: { done: boolean };
  };
  'health.duplicates': {
    args: Record<string, never>;
    result: {
      groups: Array<Array<{ key: string; url: string; title: string }>>;
      undo?: { id: string };
    };
  };
  'health.merge': { args: { keys: string[] }; result: { summary: string } };
  'health.mergeUndo': { args: { id: string }; result: { summary: string } };
  'health.checkLinks': { args: { offset: number }; result: LinkReport };
  'health.cancelLinks': { args: Record<string, never>; result: { done: boolean } };
}

interface ContextDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  sites: Pick<SiteLookup, 'ready' | 'isPrivateUrl'>;
  isPrivate: (url: string) => boolean;
  fetch?: FetchLike;
  online?: () => boolean;
}

type Args = Record<string, unknown>;

export function createContextHandlers<Ctx>(wire: {
  bad: () => Error;
  requireFullTab: (ctx: Ctx | undefined) => void;
  /** These are for Tagged's own pages, never the popover inside a web page. */
  refusePopover: (ctx: Ctx | undefined) => void;
  /** The surface that asked sits in a private window, or `url` is only open in one. */
  fromPrivate: (deps: ContextDeps, ctx: Ctx | undefined, url: string) => Promise<boolean>;
}) {
  const fields = (raw: unknown, allowed: readonly string[]): Args => {
    if (
      raw === null ||
      typeof raw !== 'object' ||
      Array.isArray(raw) ||
      Object.keys(raw).some((k) => !allowed.includes(k))
    ) {
      throw wire.bad();
    }
    return raw as Args;
  };
  const text = (v: unknown, max = 200): string => {
    if (typeof v !== 'string' || v.length === 0 || v.length > max) throw wire.bad();
    return v;
  };
  const flag = (v: unknown): boolean => {
    if (typeof v !== 'boolean') throw wire.bad();
    return v;
  };
  const health = (deps: ContextDeps): HealthDeps => deps;
  const handler =
    <R>(
      guard: (ctx: Ctx | undefined) => void,
      allowed: readonly string[],
      run: (args: Args, deps: ContextDeps, ctx?: Ctx) => Promise<R>
    ) =>
    async (raw: unknown, deps: ContextDeps, ctx?: Ctx): Promise<R> => {
      guard(ctx);
      return run(fields(raw, allowed), deps, ctx);
    };
  const own = wire.refusePopover;
  const full = wire.requireFullTab;

  /** The link checks under way, so Cancel can stop them. */
  const checking = new Set<AbortController>();

  return {
    'offers.get': handler(own, [], async (_a, deps) => {
      // Keeps the tab count current even when no tab event has arrived since the worker woke.
      await beat(deps);
      return {
        crash: await crashOffer(deps),
        tags: (await readTagOffers(deps.api)).filter((o) => !deps.isPrivate(o.url)),
        rules: (await listLearned(deps.db)).filter((r) => r.status === 'offered'),
        nestedNote: await nestedNote(deps.db),
      };
    }),
    'crash.answer': handler(own, ['restore'], async (args, deps) => {
      const restore = flag(args.restore);
      const offer = restore ? await crashOffer(deps) : null;
      let summary = 'Dismissed';
      if (restore) {
        // Restores only what is not open now, so nothing Chrome brought back is doubled.
        summary = offer
          ? (await runSnapshotRestore(deps, { id: offer.snapshotId, confirmed: true })).summary
          : 'Those tabs are open already.';
        // The groups are back under new ids: find their workspaces and threads again.
        await relink(deps).catch((e) => console.error('[tagged] could not relink groups', e));
      }
      await clearCrashOffer(deps, !restore);
      return { summary };
    }),
    'offers.tag': handler(own, ['tabId', 'tag'], async (args, deps) => {
      const offers = await readTagOffers(deps.api);
      const offer = offers.find((o) => o.tabId === args.tabId);
      if (!offer) return { summary: 'That offer is gone.' };
      let summary = 'Not tagged';
      if (args.tag !== undefined) {
        const tag = text(args.tag);
        if (!offer.tags.some((t) => sameTag(t, tag)) || deps.isPrivate(offer.url)) {
          throw wire.bad();
        }
        const work = await workCollapseOptions(deps.api);
        let had: readonly string[] = [];
        const page = await tagPage(deps.db, { url: offer.url, title: offer.title }, [tag], {
          now: deps.now,
          work,
          onExisting: (was) => {
            had = was.tagIds;
          },
        });
        const now = await deps.db.tags.bulkGet(page.tagIds.filter((id) => !had.includes(id)));
        await recordTagged(
          deps,
          'dialog',
          page,
          now.flatMap((t) => (t ? [t] : []))
        );
        summary = `Tagged #${tag}`;
      }
      const left =
        args.tag === undefined ? [] : offer.tags.filter((t) => !sameTag(t, String(args.tag)));
      await writeTagOffers(
        deps.api,
        offers.flatMap((o) => (o !== offer ? [o] : left.length ? [{ ...o, tags: left }] : []))
      );
      return { summary };
    }),
    'learned.list': handler(full, [], async (_a, deps) => ({ rules: await listLearned(deps.db) })),
    'learned.answer': handler(own, ['id', 'yes'], async (args, deps) => ({
      done: await answerOffer(deps.db, text(args.id, 600), flag(args.yes), deps.now()),
    })),
    'learned.edit': handler(full, ['id', 'value', 'replacement'], async (args, deps) => ({
      done: await editLearned(
        deps.db,
        text(args.id, 600),
        {
          value: text(args.value),
          ...(args.replacement ? { replacement: text(args.replacement) } : {}),
        },
        deps.now()
      ),
    })),
    'learned.delete': handler(full, ['id'], async (args, deps) => {
      await deleteLearned(deps.db, text(args.id, 600));
      return { done: true };
    }),
    // The popover's tag editor reports these too.
    'learned.tagCorrection': handler(
      () => undefined,
      ['url', 'removed', 'added'],
      async (args, deps, ctx) => {
        const url = text(args.url, 8192);
        const removed = text(args.removed);
        const added = args.added === undefined ? undefined : text(args.added);
        await deps.sites.ready();
        if (!isHttpUrl(url) || deps.isPrivate(url) || (await wire.fromPrivate(deps, ctx, url))) {
          return { done: false };
        }
        await recordCorrection(
          deps.db,
          {
            kind: 'tag',
            url: normalisedKey(url),
            value: removed,
            ...(added ? { replacement: added } : {}),
          },
          deps.now()
        );
        return { done: true };
      }
    ),
    'health.duplicates': handler(full, [], async (_a, deps) => {
      const last = (await readMergeUndos(deps.db)).at(-1);
      return {
        groups: (await findDuplicatePages(deps)).map((g) =>
          g.map((p) => ({ key: p.key, url: p.url, title: p.title }))
        ),
        ...(last ? { undo: { id: last.id } } : {}),
      };
    }),
    'health.merge': handler(full, ['keys'], async (args, deps) => {
      const keys = args.keys;
      if (!Array.isArray(keys) || keys.length < 2 || keys.length > 50) throw wire.bad();
      const r = await mergeDuplicates(
        health(deps),
        keys.map((k) => text(k, 8192))
      );
      if (r.status === 'merged') {
        const mergeRecord = (await readMergeUndos(deps.db)).find((u) => u.id === r.undoId);
        if (mergeRecord) {
          await recordHistorySafe(deps.db, {
            id: r.undoId,
            kind: 'archive.merge',
            label: 'Merged duplicate pages',
            place: 'popup',
            at: deps.now(),
            urls: keys.map((k) => text(k, 8192)),
            isPrivate: deps.isPrivate,
            parts: [{ id: 'm-0', payload: { record: mergeRecord } }],
          });
        }
      }
      return { summary: r.summary };
    }),
    'health.mergeUndo': handler(full, ['id'], async (args, deps) => {
      const id = text(args.id);
      const { summary, undone } = await undoMerge(health(deps), id);
      if (undone) await markHistoryUndoneById(deps.db, deps.locks, id, deps.now());
      return { summary };
    }),
    'health.checkLinks': handler(full, ['offset'], async (args, deps) => {
      const offset = args.offset;
      if (!Number.isSafeInteger(offset) || (offset as number) < 0) throw wire.bad();
      // Registered before anything is awaited, so a Cancel right after the click is heard.
      const cancel = new AbortController();
      checking.add(cancel);
      try {
        return await checkLinks(
          {
            api: deps.api,
            db: deps.db,
            locks: deps.locks,
            now: deps.now,
            isPrivate: deps.isPrivate,
            fetch: deps.fetch ?? ((url, init) => fetch(url, init)),
            online: deps.online ?? (() => navigator.onLine !== false),
          },
          offset as number,
          cancel.signal
        );
      } finally {
        checking.delete(cancel);
      }
    }),
    'health.cancelLinks': handler(full, [], async () => {
      for (const c of checking) c.abort();
      return { done: true };
    }),
  };
}
