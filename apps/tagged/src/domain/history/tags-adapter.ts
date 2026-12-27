import type { TaggedDb } from '../db';
import type { HistoryAdapter, PartOutcome } from './store';
import type { HistoryPart } from './types';

export interface TagHistoryPayload {
  pageKey: string;
  url: string;
  tagId: string;
  tagName: string;
  /** `'add'` means the action added the tag; `'remove'` means it removed it. */
  action: 'add' | 'remove';
}

function asPayload(raw: unknown): TagHistoryPayload | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const p = raw as Partial<TagHistoryPayload>;
  if (
    typeof p.pageKey !== 'string' ||
    typeof p.url !== 'string' ||
    typeof p.tagId !== 'string' ||
    typeof p.tagName !== 'string' ||
    (p.action !== 'add' && p.action !== 'remove')
  ) {
    return undefined;
  }
  return p as TagHistoryPayload;
}

async function applyTagState(
  db: TaggedDb,
  payload: TagHistoryPayload,
  shouldHaveTag: boolean,
  now: number,
  isPrivate?: (url: string) => boolean
): Promise<PartOutcome> {
  if (isPrivate?.(payload.url)) {
    return { status: 'skipped', note: 'Left alone: site is private.' };
  }
  return db.transaction('rw', db.pages, db.tags, async () => {
    const page = await db.pages.get(payload.pageKey);
    if (!page) return { status: 'skipped', note: `Left alone: page was removed.` };
    if (isPrivate?.(page.url)) {
      return { status: 'skipped', note: 'Left alone: site is private.' };
    }
    if (shouldHaveTag) {
      const tag = await db.tags.get(payload.tagId);
      if (!tag) return { status: 'skipped', note: `Left alone: #${payload.tagName} was deleted.` };
      if (page.tagIds.includes(payload.tagId)) return { status: 'ok' };
      await db.pages.put({ ...page, tagIds: [...page.tagIds, payload.tagId], updatedAt: now });
      return { status: 'ok' };
    }
    if (!page.tagIds.includes(payload.tagId)) return { status: 'ok' };
    await db.pages.put({
      ...page,
      tagIds: page.tagIds.filter((id) => id !== payload.tagId),
      updatedAt: now,
    });
    return { status: 'ok' };
  });
}

/** First History adapter (tags-r9jv): reverses/reapplies tag add/remove per page. */
export const tagHistoryAdapter: HistoryAdapter = {
  async undoPart(
    part: HistoryPart,
    db: TaggedDb,
    now: number,
    isPrivate?: (url: string) => boolean
  ): Promise<PartOutcome> {
    const payload = asPayload(part.payload);
    if (!payload) return { status: 'failed', note: 'Malformed tag history entry.' };
    return applyTagState(db, payload, payload.action === 'remove', now, isPrivate);
  },
  async redoPart(
    part: HistoryPart,
    db: TaggedDb,
    now: number,
    isPrivate?: (url: string) => boolean
  ): Promise<PartOutcome> {
    const payload = asPayload(part.payload);
    if (!payload) return { status: 'failed', note: 'Malformed tag history entry.' };
    return applyTagState(db, payload, payload.action === 'add', now, isPrivate);
  },
};
