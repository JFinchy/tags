import type { ClosedTab } from '../domain/bulk/close';
import type { TaggedDb } from '../domain/db';
import { withCopiesLeft } from '../domain/history/adapters/tabs-adapters';
import { HISTORY_LOCK } from '../domain/history/store';
import { readingStep } from '../domain/reading/again';
import type { ShelvedTabs } from '../domain/shelf';
import { noteWorkspaceOpened } from '../domain/snooze/until';
import type { StashResult } from '../domain/stash';
import { isHttpUrl, normalisedKey } from '../domain/url-key';
import { openWorkspace } from '../domain/workspaces';
import type { OpenedPage } from '../domain/workspaces/open';
import type { ChromeApi } from '../platform/chrome-api';
import type { LockManager } from '../platform/locks';
import { getOrCreateSessionId } from '../platform/session';
import type { Place } from './access';
import { recordHistorySafe } from './history-wire';

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

interface StepDeps {
  api: ChromeApi;
  db: TaggedDb;
  now: () => number;
  isPrivate: (url: string) => boolean;
}

/** Only the tabs that closed. A private page is never one of them. */
async function stashParts(
  deps: StepDeps,
  before: readonly ClosedTab[],
  result: Pick<StashResult, 'stashed' | 'stashedPages'>
) {
  if (result.stashed === 0) return [];
  const remaining = [...(result.stashedPages ?? [])];
  const closed = before.flatMap((t) => {
    if (!t.url || !isHttpUrl(t.url) || deps.isPrivate(t.url)) return [];
    const key = normalisedKey(t.url);
    const at = remaining.findIndex((p) => p.key === key);
    if (at < 0) return [];
    const [page] = remaining.splice(at, 1);
    return [{ tab: t, key, bookmarkId: page?.reused ? undefined : page?.bookmarkId }];
  });
  if (closed.length === 0) return [];
  const sessionId = await getOrCreateSessionId(deps.api);
  const tabs = await withCopiesLeft(
    deps.api,
    closed.map((c) => c.tab)
  );
  return closed.map(({ key, bookmarkId }, i) => {
    const tab = tabs[i] as ClosedTab;
    return {
      id: `s-${i}`,
      payload: {
        ...tab,
        title: tab.title || tab.url,
        sessionId,
        key,
        ...(bookmarkId !== undefined ? { bookmarkId } : {}),
        createdPage: false,
      },
    };
  });
}

export async function recordStash(
  deps: StepDeps,
  place: Place | undefined,
  before: readonly ClosedTab[],
  result: Pick<StashResult, 'stashed' | 'stashedPages'>
): Promise<void> {
  const parts = await stashParts(deps, before, result);
  if (parts.length === 0) return;
  await recordHistorySafe(deps.db, {
    kind: 'stash.save',
    label: `Saved and closed ${count(result.stashed, 'tab')}`,
    place: place ?? 'dialog',
    at: deps.now(),
    urls: parts.map((p) => p.payload.url),
    isPrivate: deps.isPrivate,
    parts,
  });
}

/** An add to Reading (and the tabs it closed), or tags put on an article. Call it once sealed. */
export async function recordReading(
  deps: StepDeps,
  place: Place | undefined,
  id: string | undefined,
  closed?: { before: readonly ClosedTab[]; result: Pick<StashResult, 'stashed' | 'stashedPages'> }
): Promise<void> {
  const step = id === undefined ? undefined : await readingStep(deps.db, id).catch(() => undefined);
  if (!step) {
    // Everything was in Reading already: only tabs closed.
    if (closed) await recordStash(deps, place, closed.before, closed.result);
    return;
  }
  const tabs = closed ? await stashParts(deps, closed.before, closed.result) : [];
  const articles = count(step.undo.rows.length, 'article');
  await recordHistorySafe(deps.db, {
    id: step.undo.id,
    kind: 'reading.change',
    label:
      step.undo.kind === 'tag'
        ? 'Tagged an article'
        : `Added ${articles} to Reading${tabs.length > 0 ? ` and closed ${count(tabs.length, 'tab')}` : ''}`,
    place: place ?? 'dialog',
    at: deps.now(),
    urls: [...step.after.pages.map((p) => p.url), ...tabs.map((t) => t.payload.url)],
    isPrivate: deps.isPrivate,
    parts: [
      { id: step.undo.id, payload: step },
      ...tabs.map((t) => ({ ...t, payload: { ...t.payload, closed: true } })),
    ],
  });
}

/** Tags put on one page that it did not have. */
export async function recordTagged(
  deps: StepDeps,
  place: Place | undefined,
  page: { key: string; url: string },
  added: ReadonlyArray<{ id: string; name: string }>
): Promise<void> {
  if (added.length === 0) return;
  await recordHistorySafe(deps.db, {
    kind: 'tags.change',
    label: `Tagged with ${added.map((t) => `#${t.name}`).join(' ')}`,
    place: place ?? 'dialog',
    at: deps.now(),
    urls: [page.url],
    isPrivate: deps.isPrivate,
    parts: added.map((t, i) => ({
      id: `tg-${i}`,
      payload: {
        pageKey: page.key,
        url: page.url,
        tagId: t.id,
        tagName: t.name,
        action: 'add' as const,
      },
    })),
  });
}

/**
 * The tabs close one at a time, so each index is short of the tabs before it that had gone.
 * Counted back, they are where the tabs were when the step began.
 */
export function atTheStart(closed: readonly ShelvedTabs[]): ShelvedTabs[] {
  const gone = new Map<number, number[]>();
  return closed.map((unit) => {
    const tabs = unit.tabs.map((t) => {
      let index = t.index;
      for (const g of [...(gone.get(t.windowId) ?? [])].sort((a, b) => a - b)) {
        if (g <= index) index += 1;
      }
      return { ...t, index };
    });
    for (const t of tabs) gone.set(t.windowId, [...(gone.get(t.windowId) ?? []), t.index]);
    return { ...unit, tabs };
  });
}

/** Runs something that closes idle tabs, and records what it closed as one step. */
export async function recordShelved<T>(
  deps: StepDeps,
  place: Place | undefined,
  what: 'idle tab' | 'tab',
  work: (onShelved: (closed: ShelvedTabs) => void) => Promise<T>
): Promise<T> {
  const closed: ShelvedTabs[] = [];
  try {
    return await work((c) => closed.push(c));
  } finally {
    if (closed.length > 0) await writeShelved(deps, place, what, closed).catch(() => undefined);
  }
}

async function writeShelved(
  deps: StepDeps,
  place: Place | undefined,
  what: string,
  closed: readonly ShelvedTabs[]
): Promise<void> {
  const sessionId = await getOrCreateSessionId(deps.api);
  // A group that went as one has no live id any more: each gets its own, which no real one has.
  const units = atTheStart(closed).map((u, i) =>
    u.group ? { ...u, tabs: u.tabs.map((t) => ({ ...t, groupId: -2 - i })) } : u
  );
  const left = await withCopiesLeft(
    deps.api,
    units.flatMap((u) => u.tabs)
  );
  let at = 0;
  await recordHistorySafe(deps.db, {
    kind: 'shelf.shelve',
    label: `Saved and closed ${count(left.length, what)}`,
    place: place ?? 'page',
    at: deps.now(),
    urls: left.map((t) => t.url),
    isPrivate: deps.isPrivate,
    parts: units.map((unit) => {
      const tabs = left.slice(at, at + unit.tabs.length).map((t) => ({ ...t, sessionId }));
      at += unit.tabs.length;
      return {
        // The id the idle screen's own Undo uses.
        id: unit.id,
        payload: {
          title: unit.title || tabs[0]?.title || tabs[0]?.url,
          url: tabs[0]?.url,
          tabs,
          ...(unit.group ? { group: true } : {}),
        },
      };
    }),
  });
}

/** An Undo of a screen's own took one part back: History must not do it again. */
export async function markPartUndone(
  deps: { db: TaggedDb; locks: LockManager; now: () => number },
  id: string
): Promise<void> {
  try {
    await deps.locks.request(HISTORY_LOCK, async () => {
      const row = await deps.db.history
        .filter((r) => r.parts.some((p) => p.id === id && !p.undone))
        .first();
      if (!row) return;
      const parts = row.parts.map((p) => (p.id === id ? { ...p, undone: true } : p));
      const all = parts.every((p) => p.undone);
      await deps.db.history.update(row.id, {
        parts,
        status: all ? 'undone' : 'partial',
        ...(all ? { undoneAt: deps.now() } : {}),
      });
    });
  } catch {
    // Best effort: the screen's own record already says it is undone.
  }
}

/** Opens a workspace, and records the tabs it made: Undo closes those that still show their page. */
export async function openRecorded(
  given: Parameters<typeof openWorkspace>[0],
  place: Place | undefined,
  ...[id, options, thread]: Parameters<typeof openWorkspace> extends [unknown, ...infer R]
    ? R
    : never
): ReturnType<typeof openWorkspace> {
  const deps = { ...given, isPrivate: (url: string) => given.sites.isPrivateUrl(url) };
  let opened: OpenedPage[] = [];
  const result = await openWorkspace(
    deps,
    id,
    {
      ...options,
      onOpened: (tabs) => {
        opened = tabs.filter((t) => !deps.isPrivate(t.url));
      },
    },
    thread
  );
  if (!thread && ['opened', 'partial', 'jumped'].includes(result.status)) {
    await noteWorkspaceOpened(deps.api, id, deps.now());
  }
  if (opened.length > 0) {
    const name =
      thread?.workspace.name ?? (await deps.db.workspaces.get(id).catch(() => undefined))?.name;
    const sessionId = await getOrCreateSessionId(deps.api);
    await recordHistorySafe(deps.db, {
      kind: 'layouts.change',
      label: `Opened ${count(opened.length, 'tab')}${name ? ` for @${name}` : ''}`,
      place: place ?? 'dialog',
      at: deps.now(),
      urls: opened.map((t) => t.url),
      isPrivate: deps.isPrivate,
      parts: opened.map(({ tabId, url, title }, i) => ({
        id: `op-${i}`,
        payload: { sessionId, kind: 'opened', title, url, opened: { tabId, url } },
      })),
    });
  }
  return result;
}
