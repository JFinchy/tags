/**
 * The text excerpt taken as a page is stashed, while its tab is still open. Only while Meaning
 * search is on, never from a private site or an incognito tab. Without the all-sites option it is
 * only the tab a manual stash is closing (`activeTab`). Never delays or fails a stash.
 */
import Dexie from 'dexie';
import type { ChromeApi, Tab } from '../../platform/chrome-api';
import type { TaggedDb } from '../db';
import { isHttpUrl, normalisedKey } from '../url-key';
import { readMeaningSettings } from './settings';
import { bumpRevision, readGeneration } from './store';
import { cleanExcerpt, EXCERPT_MAX } from './text';

export const ALL_SITES = '<all_urls>';
const TIMEOUT_MS = 1500;
/** After a tab does not answer, the next ones in a bulk stash are not waited on as long. */
const HUNG_TIMEOUT_MS = 150;
const HUNG_FOR_MS = 30_000;

export interface CaptureDeps {
  api: ChromeApi;
  db: TaggedDb;
  isPrivate: (url: string) => boolean;
  now: () => number;
}

export type BeforeClose = (tab: Tab, url: string, reason: string) => Promise<void>;

/** Injected into the page: no closure, so Chrome can serialise it. */
function readPageText(max: number): { href: string; text: string } {
  // The address comes back with the text: the tab may have moved since it was listed.
  return { href: location.href, text: (document.body?.innerText ?? '').slice(0, max) };
}

/** Kept only for the very page being saved, and only if nothing changed while it was read. */
async function store(
  deps: CaptureDeps,
  url: string,
  href: string,
  text: string,
  generation: number
): Promise<void> {
  const key = normalisedKey(url);
  if (normalisedKey(href) !== key) return;
  await deps.db.transaction('rw', deps.db.meta, deps.db.excerpts, async () => {
    if ((await readGeneration(deps.db)) !== generation) return;
    if (!(await Dexie.waitFor(readMeaningSettings(deps.api))).enabled) return;
    if (deps.isPrivate(url) || deps.isPrivate(href)) return;
    await deps.db.excerpts.put({ key, text, capturedAt: deps.now() });
  });
  bumpRevision(deps.db);
}

export function createCapture(deps: CaptureDeps): BeforeClose {
  let hungAt = Number.NEGATIVE_INFINITY;
  return async (tab, url, reason) => {
    try {
      if (!isHttpUrl(url) || tab.incognito || tab.discarded || tab.status === 'unloaded') return;
      if (deps.isPrivate(url)) return;
      const settings = await readMeaningSettings(deps.api);
      if (!settings.enabled) return;
      const everyPage =
        settings.indexAll && (await deps.api.permissions.contains({ origins: [ALL_SITES] }));
      if (!everyPage && !(reason === 'stash' && tab.active)) return;
      const generation = await readGeneration(deps.db);
      const wait = deps.now() - hungAt < HUNG_FOR_MS ? HUNG_TIMEOUT_MS : TIMEOUT_MS;
      let timer: ReturnType<typeof setTimeout> | number | undefined;
      const result = await Promise.race([
        deps.api.scripting.executeScript({
          target: { tabId: tab.id },
          func: readPageText,
          args: [EXCERPT_MAX * 2],
        }),
        new Promise<undefined>((done) => {
          timer = setTimeout(done, wait);
        }),
      ]).finally(() => clearTimeout(timer));
      if (!result) hungAt = deps.now();
      const read = result?.[0]?.result;
      const text = cleanExcerpt(String(read?.text ?? ''));
      if (!read || !text) return;
      await store(deps, url, read.href, text, generation);
    } catch {
      // No access to this page (no grant, a browser page, a closed tab): stash without text.
    }
  };
}

const hooks = new WeakMap<TaggedDb, BeforeClose>();
export const setBeforeClose = (db: TaggedDb, hook: BeforeClose) => hooks.set(db, hook);
/** The one line every close pipeline calls, through `prepareStash`. */
export const beforeClose = async (
  db: TaggedDb,
  tab: Tab,
  url: string,
  reason: string
): Promise<void> => hooks.get(db)?.(tab, url, reason);
