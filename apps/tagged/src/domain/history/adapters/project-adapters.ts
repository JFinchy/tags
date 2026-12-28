import type { Tag } from '../../db';
import { RUN_KEY, type Run, storedRun } from '../../project/run';
import { fold, isPersonalised } from '../../tags/names';
import { WORKSPACE_LOCK } from '../../workspaces/links';
import type { Workspace } from '../../workspaces/types';
import type { HistoryAdapter, PartOutcome } from '../store';
import { type TagHistoryPayload, tagHistoryAdapter } from '../tags-adapter';
import type { HistoryPart } from '../types';
import { createWorkspaceSwitchAdapter, type HistoryAdapterDeps } from './tabs-adapters';

/** One thing a step about a workspace did (`tags-7e00`). `do` says which adapter knows it. */
export type ProjectPart =
  | ({ do: 'tag' } & TagHistoryPayload)
  /** A tag that did not exist before. */
  | { do: 'new-tag'; tag: Tag }
  | { do: 'made'; workspace: Workspace }
  /** How a workspace is kept. `null`: it had none. */
  | { do: 'fields'; id: string; before: Fields; after: Fields }
  /** The steps that are going: started, stopped or finished. */
  | { do: 'run'; before: Run | null; after: Run | null }
  /** One step ticked or not, in the run that started `at`. */
  | { do: 'tick'; at: number; step: string; on: boolean; url?: string }
  /** A tab opened or moved, or the active workspace: as in `workspaces.switch`. */
  | { do: 'tab'; action: 'open' | 'move' | 'state'; [key: string]: unknown };

type Fields = { [K in 'kinds' | 'steps' | 'lastRun']?: Workspace[K] | null };

const GONE: PartOutcome = { status: 'skipped', note: 'That workspace is no longer there.' };

/** Undo of making a workspace, opening its pages, and changing how it is kept. */
/** All that a person can put on a workspace, to tell whether it is still as it was made. */
const written = (w: Workspace) =>
  JSON.stringify([
    w.name,
    w.color,
    w.emoji ?? '',
    w.note ?? '',
    w.kinds ?? false,
    w.steps ?? [],
    w.include,
    w.exclude,
  ]);

export function createWorkspaceChangeAdapter(deps: HistoryAdapterDeps): HistoryAdapter {
  const { db } = deps;
  const tabs = createWorkspaceSwitchAdapter(deps);

  const run = async (
    part: HistoryPart,
    back: boolean,
    now: number,
    isPrivate?: (url: string) => boolean
  ): Promise<PartOutcome> => {
    const p = part.payload as ProjectPart | null;
    switch (p?.do) {
      case 'tag':
        return tagHistoryAdapter[back ? 'undoPart' : 'redoPart'](part, db, now, isPrivate);
      case 'new-tag':
        return db.transaction('rw', db.tags, db.pages, db.workspaces, async () => {
          const { tag } = p;
          if (!back) {
            const same = await db.tags.where('key').equals(tag.key).first();
            if (!same) await db.tags.put(tag);
            return { status: 'ok' };
          }
          const kept = await db.tags.get(tag.id);
          // What was written about it since is worth keeping, also when nothing has the tag.
          if (!kept || isPersonalised(kept)) return { status: 'ok' };
          const used =
            (await db.pages.filter((page) => page.tagIds.includes(tag.id)).count()) +
            (await db.workspaces
              .filter((w) => [...w.include, ...w.exclude].some((t) => fold(t) === tag.key))
              .count());
          if (used === 0) await db.tags.delete(tag.id);
          return { status: 'ok' };
        });
      case 'made':
        return db.transaction('rw', db.workspaces, async () => {
          const { workspace } = p;
          if (back) {
            const now = await db.workspaces.get(workspace.id);
            if (!now) return GONE;
            // Not `updatedAt`: undoing a later change leaves that one as it is.
            if (written(now) !== written(workspace)) {
              return { status: 'skipped', note: `Kept “${now.name}”: it was changed since.` };
            }
            await db.workspaces.delete(workspace.id);
            return { status: 'ok' };
          }
          if (await db.workspaces.where('key').equals(workspace.key).first()) {
            return {
              status: 'skipped',
              note: `A workspace named "${workspace.name}" already exists.`,
            };
          }
          await db.workspaces.put(workspace);
          return { status: 'ok' };
        });
      case 'fields':
        return db.transaction('rw', db.workspaces, async () => {
          const [from, to] = back ? [p.after, p.before] : [p.before, p.after];
          const old = await db.workspaces.get(p.id);
          if (!old) return GONE;
          const row = { ...old };
          for (const field of ['kinds', 'steps', 'lastRun'] as const) {
            const value = to[field];
            if (value === undefined) continue;
            if (JSON.stringify(old[field] ?? null) !== JSON.stringify(from[field] ?? null)) {
              return { status: 'skipped', note: 'Left alone: it was changed again since.' };
            }
            if (value === null) delete row[field];
            else Object.assign(row, { [field]: value });
          }
          await db.workspaces.put(row);
          return { status: 'ok' };
        });
      case 'run':
        return db.transaction('rw', db.meta, async () => {
          const [from, to] = back ? [p.after, p.before] : [p.before, p.after];
          const going = await storedRun(db);
          if (going && going.at !== from?.at) {
            return { status: 'skipped', note: 'Left alone: other steps are going now.' };
          }
          if (to) await db.meta.put({ key: RUN_KEY, value: to });
          else await db.meta.delete(RUN_KEY);
          return { status: 'ok' };
        });
      case 'tick':
        return db.transaction('rw', db.meta, async () => {
          const going = await storedRun(db);
          if (going?.at !== p.at) {
            return { status: 'skipped', note: 'Those steps are not going any more.' };
          }
          const others = going.done.filter((id) => id !== p.step);
          const done = p.on === back ? others : [...others, p.step];
          await db.meta.put({ key: RUN_KEY, value: { ...going, done } });
          return { status: 'ok' };
        });
      case 'tab':
        if (!back && p.action === 'open')
          return { status: 'skipped', note: 'Pages are not opened again. Open them from Tagged.' };
        return tabs[back ? 'undoPart' : 'redoPart'](part, db, now, isPrivate);
      default:
        return { status: 'failed', note: 'Malformed workspace history entry.' };
    }
  };

  return {
    locks: [WORKSPACE_LOCK],
    undoPart: (part, _db, now, isPrivate) => run(part, true, now, isPrivate),
    redoPart: (part, _db, now, isPrivate) => run(part, false, now, isPrivate),
  };
}
