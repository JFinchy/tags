import type { ChromeApi, Tab } from '../../platform/chrome-api';
import type { TaggedDb } from '../db';
import { readSection } from '../settings';
import { isHttpUrl, normalisedKey, stripCredentials } from '../url-key';

/**
 * Opening times and opener page (UI-0 / tags-doek).
 *
 * Records at most the last `MAX_OPENINGS` (20) openings per page, plus the URL/key of the tab
 * that opened it (when known and non-private). Follows the "Count pages I find again"
 * (`search.retrievalCounter`) switch, and never records anything for private windows or private
 * sites (nor a private opener URL).
 */
export const MAX_OPENINGS = 20;
/** Rapid redirect chains or duplicate load commits within this window count as one opening. */
export const REDIRECT_DEDUPE_MS = 2_000;

export interface OpeningEntry {
  at: number;
  openerUrl?: string;
  openerKey?: string;
}

export interface OpeningRow {
  key: string;
  url: string;
  entries: OpeningEntry[];
}

export interface OpeningDeps {
  api: ChromeApi;
  db: TaggedDb;
  now: () => number;
  isPrivate: (url: string) => boolean;
}

export interface RecordOpeningInput {
  url: string;
  openerTabId?: number;
  incognito?: boolean;
  now?: number;
}

/** Records one opening of `url`. Returns `true` when a row was written. */
export async function recordOpening(
  deps: OpeningDeps,
  input: RecordOpeningInput
): Promise<boolean> {
  if (input.incognito) return false;
  if (!isHttpUrl(input.url)) return false;
  const search = await readSection(deps.api, 'search');
  if (!search.retrievalCounter) return false;
  const cleanUrl = stripCredentials(input.url);
  if (deps.isPrivate(cleanUrl)) return false;

  let openerUrl: string | undefined;
  let openerKey: string | undefined;
  if (input.openerTabId !== undefined) {
    // After a browser restart Chrome forgets openerTabId; lookup fails softly.
    const opener: Tab | undefined = await deps.api.tabs
      .get(input.openerTabId)
      .catch(() => undefined);
    if (opener && !opener.incognito && isHttpUrl(opener.url)) {
      const cleanOpener = stripCredentials(opener.url);
      if (!deps.isPrivate(cleanOpener)) {
        openerUrl = cleanOpener;
        openerKey = normalisedKey(cleanOpener);
      }
    }
  }

  const key = normalisedKey(cleanUrl);
  const at = input.now ?? deps.now();

  return deps.db.transaction('rw', deps.db.openings, async () => {
    const existing = await deps.db.openings.get(key);
    const prev = existing?.entries ?? [];
    const last = prev.at(-1);
    if (last && at >= last.at && at - last.at < REDIRECT_DEDUPE_MS) {
      return false;
    }
    const entry: OpeningEntry = {
      at,
      ...(openerUrl === undefined ? {} : { openerUrl, openerKey }),
    };
    const entries = [...prev, entry].slice(-MAX_OPENINGS);
    await deps.db.openings.put({ key, url: cleanUrl, entries });
    return true;
  });
}

export async function listOpenings(db: TaggedDb, key: string): Promise<OpeningEntry[]> {
  return (await db.openings.get(key))?.entries ?? [];
}

/**
 * Purges private site data from `openings`: drops rows whose page URL is private, and strips
 * private opener URLs/keys from remaining rows.
 */
export async function purgePrivateOpenings(
  db: TaggedDb,
  isPrivate: (url: string) => boolean
): Promise<number> {
  const all = await db.openings.toArray();
  const toDelete: string[] = [];
  const toUpdate: OpeningRow[] = [];
  for (const row of all) {
    if (isPrivate(row.url)) {
      toDelete.push(row.key);
      continue;
    }
    let changed = false;
    const entries = row.entries.map((e) => {
      if (e.openerUrl && isPrivate(e.openerUrl)) {
        changed = true;
        return { at: e.at };
      }
      return e;
    });
    if (changed) toUpdate.push({ ...row, entries });
  }
  if (toDelete.length > 0) await db.openings.bulkDelete(toDelete);
  if (toUpdate.length > 0) await db.openings.bulkPut(toUpdate);
  return toDelete.length + toUpdate.length;
}

/** Deletes a page's opening times whenever its row in `db.pages` is deleted. */
export function purgeOpeningsWithPages(db: TaggedDb): void {
  db.pages.hook('deleting', (key, _page, transaction) => {
    transaction.on('complete', () => {
      db.openings.delete(key as string).catch(() => undefined);
    });
  });
}

/**
 * Registers tab listeners synchronously at worker startup to record opening times and opener URLs
 * on committed http(s) URL changes. Deduplicates redirects within a tab via `REDIRECT_DEDUPE_MS`.
 */
export function registerOpenings(deps: {
  api: ChromeApi;
  db: TaggedDb;
  sites: { ready: () => Promise<void>; isPrivateUrl: (url: string) => boolean };
  now: () => number;
}): () => void {
  const tabState = new Map<number, { url: string; hasRecorded: boolean }>();
  const offUpdated = deps.api.tabs.onUpdated((tabId, changeInfo, tab) => {
    const isComplete = changeInfo.status === 'complete';
    const isSpaChange = tab.status === 'complete' && changeInfo.url !== undefined;
    if (!isComplete && !isSpaChange) return;
    const url = changeInfo.url ?? tab.url;
    if (!url || !isHttpUrl(url)) return;
    const prev = tabState.get(tabId);
    if (prev?.url === url) return;
    const openerTabId = prev?.hasRecorded ? undefined : tab.openerTabId;
    tabState.set(tabId, { url, hasRecorded: true });
    void deps.sites
      .ready()
      .then(() =>
        recordOpening(
          {
            api: deps.api,
            db: deps.db,
            now: deps.now,
            isPrivate: (u) => deps.sites.isPrivateUrl(u),
          },
          { url, openerTabId, incognito: tab.incognito }
        )
      )
      .catch(() => undefined);
  });
  const offRemoved = deps.api.tabs.onRemoved((tabId) => {
    tabState.delete(tabId);
  });
  return () => {
    offUpdated();
    offRemoved();
  };
}
