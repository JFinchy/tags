/**
 * Page lightening (§7.14): a fixed stylesheet and a fixed function on open web pages while low
 * power is on. Which tabs have them is written down BEFORE anything is injected, in
 * `storage.local`, so they are taken out again after a worker death or an extension reload.
 */

import type { ChromeApi, Tab } from '../../platform/chrome-api';
import { activeSplitIds, splitViewIdOf } from '../performance/memory-policy';
import type { SiteLookup } from '../sites/registry';
import { isHttpUrl } from '../url-key';
import { CALM_OFF_MESSAGE, LIGHTEN_CSS, type Lighten, lightenPage } from './inject';
import { recentlyActive } from './recent';

export const LIGHTENED_KEY = 'tagged.calm.lightened';
export const ALL_SITES = { origins: ['<all_urls>'] };
/** A frozen or stuck page must not hold everything else up. */
export const INJECT_TIMEOUT_MS = 2_000;

/** Tab id to whether its video is being paused too. */
type Lightened = Record<string, boolean>;

export interface PagesDeps {
  api: ChromeApi;
  now: () => number;
  sites: SiteLookup;
}

async function read(api: ChromeApi): Promise<Lightened> {
  const raw = (await api.storage.local.get(LIGHTENED_KEY))[LIGHTENED_KEY];
  return raw && typeof raw === 'object' ? { ...(raw as Lightened) } : {};
}

async function write(api: ChromeApi, map: Lightened): Promise<void> {
  if (Object.keys(map).length === 0) await api.storage.local.remove(LIGHTENED_KEY);
  else await api.storage.local.set({ [LIGHTENED_KEY]: map });
}

/** Whether it was done: a failure or a timeout is `false`, never a throw. */
const attempt = async (work: Promise<unknown>): Promise<boolean> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const done = await Promise.race([
    work.then(
      () => true,
      () => false
    ),
    new Promise<boolean>((give) => {
      timer = setTimeout(give, INJECT_TIMEOUT_MS, false);
    }),
  ]);
  clearTimeout(timer);
  return done;
};

const run = (api: ChromeApi, tabId: number, mode: Lighten) =>
  attempt(api.scripting.executeScript({ target: { tabId }, func: lightenPage, args: [mode] }));

const takeOut = async (api: ChromeApi, tabId: number): Promise<boolean> => {
  const undone = await run(api, tabId, 'off');
  const removed = await attempt(api.scripting.removeCSS({ target: { tabId }, css: LIGHTEN_CSS }));
  return undone && removed;
};

/** Without the grant only a message reaches the page; the sheet left in it is then inert. */
const askToUndo = (api: ChromeApi, tabId: number) =>
  attempt(api.tabs.sendMessage(tabId, { type: CALM_OFF_MESSAGE }));

/**
 * Takes everything out again. A page that could not be undone stays on the record, to be tried
 * again; a tab that is gone or discarded has nothing left in it.
 */
export async function restorePages(api: ChromeApi): Promise<void> {
  const map = await read(api);
  if (Object.keys(map).length === 0) return;
  const reach = await api.permissions.contains(ALL_SITES);
  const tabs = new Map((await api.tabs.query({})).map((t) => [t.id, t]));
  for (const key of Object.keys(map)) {
    const tab = tabs.get(Number(key));
    if (tab && !tab.discarded) {
      if (!(await (reach ? takeOut : askToUndo)(api, tab.id))) continue;
    }
    delete map[key];
  }
  await write(api, map);
}

const eligible = (deps: PagesDeps, tab: Tab) =>
  tab.incognito !== true &&
  !tab.discarded &&
  isHttpUrl(tab.url) &&
  !deps.sites.isPrivateUrl(tab.url);

/**
 * Brings every open page in line while low power is on. `fresh` tabs have just loaded, so whatever
 * they had is gone. Idempotent: a tab already done is left alone.
 */
export async function lightenPages(
  deps: PagesDeps,
  fresh: ReadonlySet<number> = new Set()
): Promise<void> {
  const { api } = deps;
  await deps.sites.ready();
  const map = await read(api);
  const tabs = await api.tabs.query({});
  const split = activeSplitIds(tabs);
  const recent = await recentlyActive(api, deps.now(), tabs);
  const open = new Set(tabs.map((t) => String(t.id)));
  for (const key of Object.keys(map)) if (!open.has(key)) delete map[key];
  for (const tab of tabs) {
    const key = String(tab.id);
    if (!eligible(deps, tab)) {
      const has = map[key] !== undefined && !tab.discarded && !fresh.has(tab.id);
      // A page that is no longer a web page has nothing of ours in it.
      if (has && isHttpUrl(tab.url) && !(await takeOut(api, tab.id))) continue;
      delete map[key];
      continue;
    }
    // Video only where nobody has looked for a while, and nothing is playing.
    const view = splitViewIdOf(tab);
    const media =
      !tab.active &&
      tab.audible !== true &&
      !recent.has(tab.id) &&
      !(view !== undefined && split.has(view)) &&
      deps.sites.resolve(tab.url ?? '').fields.memory !== 'keep-loaded';
    const has = fresh.has(tab.id) ? undefined : map[key];
    if (has === media) continue;
    map[key] = media || map[key] === true;
    await write(api, map);
    if (has === undefined) {
      // Exactly one copy, even if an earlier worker died between writing and inserting.
      await attempt(api.scripting.removeCSS({ target: { tabId: tab.id }, css: LIGHTEN_CSS }));
      await attempt(api.scripting.insertCSS({ target: { tabId: tab.id }, css: LIGHTEN_CSS }));
    }
    // A video that could not be given back stays on the record as paused, to be tried again.
    if ((await run(api, tab.id, media ? 'media' : 'css')) || media) map[key] = media;
  }
  await write(api, map);
}
