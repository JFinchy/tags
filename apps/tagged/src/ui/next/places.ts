import { type FullSpot, spotOf } from '../../background/full-spots';
import type { Place } from './next';
import type { ScreenId } from './settings/kit';
import type { SiteTab } from './site/SiteScreen';
import { buildTabsHash } from './tabs/helpers';

/**
 * Where an address of the full page leads (`tagged.html#…`), the old interface's included, so that
 * bookmarks, commands and notifications made for it still work. Only the full page's own entry
 * imports this: the dialog has no addresses, and a size limit.
 */

/** The settings screen a full-page address names (`#settings?spot=github`). */
const SPOT_SCREEN: Partial<Record<FullSpot, ScreenId>> = {
  ai: 'ai',
  backup: 'data',
  bookmarks: 'find',
  counts: 'find',
  developer: 'developer',
  export: 'data',
  extensions: 'power',
  github: 'github',
  habits: 'habits',
  import: 'data',
  learned: 'learned',
  'old-bookmarks': 'marks',
  'old-pages': 'old',
  reset: 'data',
  'saved-pages': 'health',
  setup: 'setup',
  'search-model': 'find',
  'tag-titles': 'tags',
  tidy: 'tidy',
};

/** Addresses that are about one website. */
const SITE_SPOTS: Partial<Record<FullSpot, SiteTab>> = {
  addresses: 'paths',
  'private-sites': 'rules',
  'stored-data': 'stored',
  'test-users': 'users',
};

const screen = (id: ScreenId): Place => ({ sub: { kind: 'settings', screen: id } });
const list = (filter: 'reading' | 'saved' | 'snoozed'): Place => ({
  hash: buildTabsHash({ filter, query: '', includeSaved: true }),
});

/** The old interface's views, by address. */
const OLD_VIEWS: Readonly<Record<string, Place>> = {
  '#merged': screen('merged'),
  '#performance': screen('power'),
  '#reading': list('reading'),
  '#settings': { sub: { kind: 'settings' } },
  '#setup': screen('setup'),
  '#shelf': screen('idle'),
  '#sites': { site: 'rules' },
  // "Earlier sessions" is a button above the saved pages.
  '#snapshots': list('saved'),
  '#snoozed': list('snoozed'),
  '#tags': { view: 'tags' },
  '#tidy': screen('tidy'),
  '#welcome': screen('setup'),
  '#workspaces': { view: 'spaces' },
};

/** `#day?step=…`: where End of day ends when it closed the tab under the dialog. */
function dayDone(query: string): Place {
  const said = new URLSearchParams(query);
  const copied = said.get('copied');
  const done = {
    step: said.get('step') ?? undefined,
    ...(copied === null ? {} : { copied: copied === 'yes' }),
  };
  return { sub: { kind: 'day', ...(done.step ? { done } : {}) } };
}

export function placeAt(hash: string): Place | undefined {
  const spot = spotOf(hash);
  if (spot) {
    const site = SITE_SPOTS[spot];
    if (site) return { site };
    const id = SPOT_SCREEN[spot];
    return id && screen(id);
  }
  const at = hash.indexOf('?');
  const name = at < 0 ? hash : hash.slice(0, at);
  if (name === '#day') return dayDone(hash.slice(name.length));
  if (name === '#search') {
    // The address bar's search that found nothing, as the Tabs screen writes it.
    const query = new URLSearchParams(hash.slice(name.length)).get('q') ?? '';
    return { hash: buildTabsHash({ filter: 'all', query, includeSaved: true }) };
  }
  return Object.hasOwn(OLD_VIEWS, name) ? OLD_VIEWS[name] : undefined;
}
