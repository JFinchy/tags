import { TAG_COLORS, type TagColor, type TaggedDb } from '../db';
import { fold, naturalCompare, normaliseTagName, tagKey } from '../tags/names';
import {
  MAX_WORKSPACE_NAME,
  MAX_WORKSPACE_TAGS,
  MAX_WORKSPACES,
  type Workspace,
  type WorkspaceInput,
} from './types';

export class InvalidWorkspaceError extends Error {}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function tagList(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length > MAX_WORKSPACE_TAGS) {
    throw new InvalidWorkspaceError('bad tag list');
  }
  const out = new Map<string, string>();
  for (const item of raw) {
    if (typeof item !== 'string' || item.length > 200) throw new InvalidWorkspaceError('bad tag');
    const name = normaliseTagName(item);
    if (name) out.set(tagKey(name), name);
  }
  return [...out.values()];
}

export function validateWorkspaceInput(raw: unknown): WorkspaceInput {
  if (!isRecord(raw)) throw new InvalidWorkspaceError('not an object');
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name || name.length > MAX_WORKSPACE_NAME) throw new InvalidWorkspaceError('bad name');
  if (!(TAG_COLORS as readonly unknown[]).includes(raw.color)) {
    throw new InvalidWorkspaceError('bad colour');
  }
  return {
    name,
    color: raw.color as TagColor,
    include: tagList(raw.include),
    exclude: tagList(raw.exclude),
  };
}

export const listWorkspaces = async (db: TaggedDb): Promise<Workspace[]> =>
  (await db.workspaces.toArray()).sort((a, b) => naturalCompare(a.key, b.key));

export const findByName = (db: TaggedDb, name: string): Promise<Workspace | undefined> =>
  db.workspaces.where('key').equals(fold(name.trim())).first();

/** Creates, or updates the workspace `id`. Refuses (never overwrites) a name another one uses. */
export function saveWorkspace(
  db: TaggedDb,
  input: WorkspaceInput,
  now: number,
  id?: string
): Promise<Workspace> {
  const clean = validateWorkspaceInput(input);
  return db.transaction('rw', db.workspaces, async () => {
    const old = id === undefined ? undefined : await db.workspaces.get(id);
    if (id !== undefined && !old) throw new InvalidWorkspaceError('no such workspace');
    const same = await findByName(db, clean.name);
    if (same && same.id !== id) throw new InvalidWorkspaceError('that name is taken');
    if (!old && (await db.workspaces.count()) >= MAX_WORKSPACES) {
      throw new InvalidWorkspaceError('too many workspaces');
    }
    const row: Workspace = {
      ...clean,
      id: old?.id ?? globalThis.crypto.randomUUID(),
      key: fold(clean.name),
      createdAt: old?.createdAt ?? now,
      updatedAt: now,
    };
    await db.workspaces.put(row);
    return row;
  });
}

/** Rewrites a renamed or merged tag in every workspace. Call inside a transaction on `workspaces`. */
export async function renameWorkspaceTag(
  db: TaggedDb,
  fromKey: string,
  to: string,
  now: number
): Promise<void> {
  const swap = (list: string[]) => [
    ...new Map(
      list.map((n) => (tagKey(n) === fromKey ? to : n)).map((n) => [tagKey(n), n])
    ).values(),
  ];
  for (const w of await db.workspaces.toArray()) {
    if (![...w.include, ...w.exclude].some((n) => tagKey(n) === fromKey)) continue;
    await db.workspaces.put({
      ...w,
      include: swap(w.include),
      exclude: swap(w.exclude),
      updatedAt: now,
    });
  }
}
