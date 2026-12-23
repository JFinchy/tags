import { type RecogniseOptions, recogniseWorkObject, type WorkObject } from '@tag-manager/url';
import type { Tab } from '../../platform/chrome-api';
import { isHttpUrl } from '../url-key';

export const urlOf = (tab: Tab): string => tab.pendingUrl || tab.url || '';

/** Web tabs a developer action may look at: never private windows or private sites. */
export function usableTabs(tabs: readonly Tab[], isPrivate: (url: string) => boolean): Tab[] {
  return tabs.filter((t) => t.incognito !== true && isHttpUrl(urlOf(t)) && !isPrivate(urlOf(t)));
}

/** The current tab first, then the one before it, and so on. */
export function recentFirst(tabs: readonly Tab[], mru: readonly number[]): Tab[] {
  const at = new Map(mru.map((id, i) => [id, i]));
  const pos = (t: Tab) => at.get(t.id) ?? Number.POSITIVE_INFINITY;
  return [...tabs].sort((a, b) => pos(a) - pos(b) || (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
}

export const objectOf = (tab: Tab, options: RecogniseOptions): WorkObject | undefined =>
  recogniseWorkObject(urlOf(tab), tab.title, options);

/** GitHub repos among `tabs` (in order), then among `saved` URLs: the first is "the current repo". */
export function githubRepos(
  tabs: readonly Tab[],
  saved: readonly string[],
  options: RecogniseOptions
): Array<{ repo: string; origin: string }> {
  const out = new Map<string, { repo: string; origin: string }>();
  for (const url of [...tabs.map(urlOf), ...saved]) {
    const object = recogniseWorkObject(url, undefined, options);
    if (object?.provider !== 'github' || !object.repo) continue;
    const key = object.repo.toLowerCase();
    if (!out.has(key)) out.set(key, { repo: object.repo, origin: new URL(url).origin });
  }
  return [...out.values()];
}
