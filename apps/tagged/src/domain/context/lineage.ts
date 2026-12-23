import type { Tab } from '../../platform/chrome-api';

/**
 * Tab lineage (§7.13): which tab opened which, from the live `openerTabId` only (nothing is
 * stored). Private and incognito tabs are not part of any lineage: they neither name an opener nor
 * are listed as one's child, and a chain does not pass through them.
 */
type LineageTab = Pick<Tab, 'id' | 'openerTabId' | 'incognito' | 'url' | 'pendingUrl'>;

const visible = (t: LineageTab, isPrivate: (url: string) => boolean): boolean =>
  t.incognito !== true && !isPrivate(t.url || t.pendingUrl || '');

/** Every tab `rootId` opened, and the ones those opened, in the order given. Never the root. */
export function descendantsOf<T extends LineageTab>(
  tabs: readonly T[],
  rootId: number,
  isPrivate: (url: string) => boolean
): T[] {
  const root = tabs.find((t) => t.id === rootId);
  if (!root || !visible(root, isPrivate)) return [];
  const allowed = tabs.filter((t) => visible(t, isPrivate));
  const found = new Set([rootId]);
  // Repeats until nothing is added: a child can sit before its parent in the strip.
  for (let grew = true; grew; ) {
    grew = false;
    for (const t of allowed) {
      if (!found.has(t.id) && t.openerTabId !== undefined && found.has(t.openerTabId)) {
        found.add(t.id);
        grew = true;
      }
    }
  }
  return allowed.filter((t) => t.id !== rootId && found.has(t.id));
}

/** The title of the tab that opened `tab`, if it is still open and both may be shown. */
export function openedFrom(
  tab: LineageTab,
  byId: ReadonlyMap<number, LineageTab & Pick<Tab, 'title'>>,
  isPrivate: (url: string) => boolean
): string | undefined {
  if (tab.openerTabId === undefined || tab.openerTabId === tab.id) return undefined;
  const opener = byId.get(tab.openerTabId);
  if (!opener || !visible(tab, isPrivate) || !visible(opener, isPrivate)) return undefined;
  const url = opener.url || opener.pendingUrl || '';
  if (!/^https?:/i.test(url)) return undefined;
  return opener.title?.trim() || url;
}
