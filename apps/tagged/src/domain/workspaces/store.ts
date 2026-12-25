import { TAG_COLORS, type TagColor, type TaggedDb } from '../db';
import { fold, naturalCompare, normaliseTagName, tagKey } from '../tags/names';
import { emojiOf, MAX_WORKSPACE_NOTE } from '../text-fields';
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

function extras(raw: Record<string, unknown>): Pick<WorkspaceInput, 'emoji' | 'note'> {
  const out: Pick<WorkspaceInput, 'emoji' | 'note'> = {};
  if (raw.emoji !== undefined) {
    if (raw.emoji !== '' && emojiOf(raw.emoji) === undefined) {
      throw new InvalidWorkspaceError('bad emoji');
    }
    out.emoji = raw.emoji as string;
  }
  if (raw.note !== undefined) {
    if (typeof raw.note !== 'string' || raw.note.length > MAX_WORKSPACE_NOTE) {
      throw new InvalidWorkspaceError('bad note');
    }
    out.note = raw.note.trim() === '' ? '' : raw.note;
  }
  return out;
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
    ...extras(raw),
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
      ...old,
      ...clean,
      id: old?.id ?? globalThis.crypto.randomUUID(),
      key: fold(clean.name),
      createdAt: old?.createdAt ?? now,
      updatedAt: now,
    };
    if (!row.emoji) delete row.emoji;
    if (!row.note) delete row.note;
    await db.workspaces.put(row);
    return row;
  });
}
