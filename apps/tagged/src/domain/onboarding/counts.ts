import type { ChromeApi } from '../../platform/chrome-api';
import type { TaggedDb } from '../db';
import type { SiteLookup } from '../sites/registry';
import { isHttpUrl, normalisedKey } from '../url-key';
import { walkFolders } from './walk';

/** Setup step 1, "What you have". Numbers only, read only; private windows and sites are left out. */

export interface Counts {
  tabs: number;
  windows: number;
  /** Open tabs beyond the first with the same address. */
  duplicates: number;
  bookmarks: number;
  /** Folders the person made (Chrome's own top folders and Tagged's are not counted). */
  folders: number;
}

export async function countWhatYouHave(
  deps: {
    api: ChromeApi;
    db: TaggedDb;
    sites: Pick<SiteLookup, 'ready' | 'isPrivateUrl'>;
  },
  options: { ownOrigin?: string }
): Promise<Counts> {
  const { api, db, sites } = deps;
  await sites.ready();
  const secret = (url: string | undefined) => url !== undefined && sites.isPrivateUrl(url);

  const windows = new Set<number>();
  const seen = new Set<string>();
  let tabs = 0;
  let duplicates = 0;
  // Without `includePrivate`, incognito tabs are not in the answer.
  for (const tab of await api.tabs.query({})) {
    const url = tab.pendingUrl || tab.url;
    if (tab.incognito || secret(url) || secret(tab.url)) continue;
    if (options.ownOrigin && url?.startsWith(`${options.ownOrigin}/`)) continue;
    tabs += 1;
    windows.add(tab.windowId);
    if (!isHttpUrl(url)) continue;
    const key = normalisedKey(url);
    if (seen.has(key)) duplicates += 1;
    else seen.add(key);
  }

  let bookmarks = 0;
  let folders = 0;
  for (const folder of await walkFolders(api, db)) {
    const mine = folder.bookmarks.filter((b) => !secret(b.url));
    // Web pages only, as search counts them: not `javascript:` or `file:` bookmarks.
    bookmarks += mine.filter((b) => isHttpUrl(b.url)).length;
    // A folder holding nothing but private sites is not counted either.
    const onlyPrivate = folder.bookmarks.length > 0 && mine.length === 0;
    if (!folder.container && !onlyPrivate) folders += 1;
  }
  return { tabs, windows: windows.size, duplicates, bookmarks, folders };
}
