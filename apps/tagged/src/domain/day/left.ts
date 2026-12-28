import type { ClosedTab } from '../bulk/close';
import { TAG_COLORS, type TaggedDb } from '../db';
import { isHttpUrl, stripCredentials } from '../url-key';
import { MAX_DAY_NOTE } from './limits';

/**
 * What the last End of day left behind (`tags-lf75`): the note, and the tabs it saved and closed.
 * One row, replaced by the next End of day, gone once the person has answered in the morning. The
 * pages themselves are bookmarks: losing this row loses only the offer.
 */
export const DAY_LEFT_KEY = 'day.left';
const MAX_TABS = 2000;

export interface LeftTab extends ClosedTab {
  /** The tab the person was on. */
  current?: true;
}

export interface DayLeft {
  at: number;
  note: string;
  /** The browser session the windows and groups belong to. */
  sessionId?: string;
  tabs: LeftTab[];
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const whole = (v: unknown) => (Number.isSafeInteger(v) ? (v as number) : undefined);

function readTab(raw: unknown): LeftTab[] {
  if (!isObj(raw) || typeof raw.url !== 'string' || raw.url.length > 8192) return [];
  if (!isHttpUrl(raw.url)) return [];
  const url = stripCredentials(raw.url);
  const groupId = whole(raw.groupId);
  const g = isObj(raw.group) ? raw.group : undefined;
  const color = TAG_COLORS.find((c) => c === g?.color);
  return [
    {
      url,
      title: typeof raw.title === 'string' ? raw.title.slice(0, 2000) : url,
      windowId: whole(raw.windowId) ?? 0,
      index: Math.max(0, whole(raw.index) ?? 0),
      ...(groupId === undefined ? {} : { groupId }),
      ...(g && color
        ? {
            group: {
              title: typeof g.title === 'string' ? g.title.slice(0, 200) : '',
              color,
              collapsed: g.collapsed === true,
            },
          }
        : {}),
      ...(raw.current === true ? { current: true as const } : {}),
    },
  ];
}

/** A stored row or one from a file: only what is well formed. */
export function parseLeft(raw: unknown): DayLeft | undefined {
  if (!isObj(raw) || typeof raw.at !== 'number' || !Number.isFinite(raw.at) || raw.at < 0) return;
  const tabs = Array.isArray(raw.tabs) ? raw.tabs.slice(0, MAX_TABS).flatMap(readTab) : [];
  return {
    at: raw.at,
    note: typeof raw.note === 'string' ? raw.note.trim().slice(0, MAX_DAY_NOTE) : '',
    ...(typeof raw.sessionId === 'string' ? { sessionId: raw.sessionId } : {}),
    tabs,
  };
}

export async function readLeft(db: TaggedDb): Promise<DayLeft | undefined> {
  return parseLeft((await db.meta.get(DAY_LEFT_KEY))?.value);
}

export async function writeLeft(db: TaggedDb, left: DayLeft | undefined): Promise<void> {
  if (left) await db.meta.put({ key: DAY_LEFT_KEY, value: left });
  else await db.meta.delete(DAY_LEFT_KEY);
}

/** Puts `next` there, but only over what the caller thinks is there: never over a newer one. */
export async function swapLeft(
  db: TaggedDb,
  expected: number | undefined,
  next: DayLeft | undefined
): Promise<boolean> {
  return db.transaction('rw', db.meta, async () => {
    if ((await readLeft(db))?.at !== expected) return false;
    await writeLeft(db, next);
    return true;
  });
}

export async function purgePrivateLeft(
  db: TaggedDb,
  isPrivate: (url: string) => boolean
): Promise<void> {
  await db.transaction('rw', db.meta, async () => {
    const left = await readLeft(db);
    if (!left?.tabs.some((t) => isPrivate(t.url))) return;
    await writeLeft(db, { ...left, tabs: left.tabs.filter((t) => !isPrivate(t.url)) });
  });
}

/** For the export: without private pages, and without the session nobody else has. */
export async function exportLeft(
  db: TaggedDb,
  isPrivate: (url: string) => boolean
): Promise<Omit<DayLeft, 'sessionId'> | undefined> {
  const left = await readLeft(db);
  if (!left) return undefined;
  const { sessionId: _here, ...rest } = left;
  const tabs = rest.tabs.filter((t) => !isPrivate(t.url));
  return rest.note || tabs.length > 0 ? { ...rest, tabs } : undefined;
}
