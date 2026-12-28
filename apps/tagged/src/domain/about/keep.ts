import type { LockManager } from '../../platform/locks';
import type { TaggedDb } from '../db';
import type { ProjectPart } from '../history/adapters/project-adapters';
import { type NewHistoryInput, recordHistoryInTx } from '../history/store';
import { effectiveColors } from '../tags/match';
import { colorForName, normaliseTagName, tagKey } from '../tags/names';
import { type TagPageOptions, tagPage } from '../tags/tags';
import { WORKSPACE_LOCK } from '../workspaces/links';
import { findByName, InvalidWorkspaceError, saveWorkspace } from '../workspaces/store';
import { MAX_WORKSPACE_NAME, MAX_WORKSPACES, type Workspace } from '../workspaces/types';

/** The tag that holds a workspace together, from the name typed for it. Never a nested one. */
export const tagForName = (name: string): string =>
  normaliseTagName(
    name
      .split(',')
      .map((part) => part.trim())
      .find(Boolean)
      ?.replace(/^#+/, '')
      .replace(/[\s:/]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase() ?? ''
  );

export interface KeepDeps {
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  isPrivate: (url: string) => boolean;
  work: TagPageOptions['work'];
  place: NewHistoryInput['place'];
}

export type Kept = { why: string } | { workspace: Workspace; keys: string[]; step?: string };

/** Tags the pages and makes a workspace of that tag: all of it, with its Undo, or nothing. */
export async function keepTogether(
  deps: KeepDeps,
  rawName: string,
  pages: ReadonlyArray<{ url: string; title: string }>
): Promise<Kept> {
  const { db, now } = deps;
  const name = rawName.trim();
  const wanted = tagForName(name);
  if (!wanted) return { why: 'Give it a name first.' };
  if (name.length > MAX_WORKSPACE_NAME) return { why: 'That name is too long.' };
  const find = () => db.tags.where('key').equals(tagKey(wanted)).first();

  const make = () =>
    db.transaction('rw', db.workspaces, db.pages, db.tags, db.history, async (): Promise<Kept> => {
      if (await findByName(db, name)) {
        return { why: `“${name}” already exists. Pick another name.` };
      }
      if ((await db.workspaces.count()) >= MAX_WORKSPACES) {
        return { why: `You have ${MAX_WORKSPACES} workspaces, and there can be no more.` };
      }
      const old = await find();
      const parts: ProjectPart[] = [];
      const keys: string[] = [];
      for (const { url, title } of pages) {
        let had: readonly string[] | undefined;
        const page = await tagPage(db, { url }, [wanted], {
          now,
          work: deps.work,
          onExisting: (was) => {
            had = was.tagIds;
          },
        });
        // One saved before keeps the title it has.
        if (!had) await db.pages.update(page.key, { title });
        keys.push(page.key);
        const id = page.tagIds.find((t) => !had?.includes(t));
        if (id === undefined) continue;
        const { key: pageKey } = page;
        const tagName = old?.name ?? wanted;
        parts.push({ do: 'tag', action: 'add', pageKey, url: page.url, tagId: id, tagName });
      }
      const tag = await find();
      if (!tag) throw new InvalidWorkspaceError('no tag');
      if (!old) parts.unshift({ do: 'new-tag', tag });
      const color = effectiveColors(await db.tags.toArray())[tag.name] ?? colorForName(tag.name);
      const at = now();
      const made = await saveWorkspace(db, { name, color, include: [tag.name], exclude: [] }, at);
      const workspace: Workspace = { ...made, kinds: true };
      await db.workspaces.put(workspace);
      parts.push({ do: 'made', workspace });
      const step = await recordHistoryInTx(db, {
        kind: 'workspaces.change',
        label: `Made “${name}”`,
        place: deps.place,
        at,
        urls: pages.map((p) => p.url),
        isPrivate: deps.isPrivate,
        parts: parts.map((payload, i) => ({ id: `ws-${i}`, payload })),
      });
      return { workspace, keys, ...(step ? { step: step.id } : {}) };
    });

  try {
    return await deps.locks.request(WORKSPACE_LOCK, make);
  } catch (e) {
    if (e instanceof InvalidWorkspaceError || (e as Error)?.name === 'InvalidTagNameError') {
      return { why: 'That name cannot be used. Try another one.' };
    }
    throw e;
  }
}
