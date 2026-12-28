/**
 * The places in the full page that the dialog (or the popup) may send the person to, with one
 * press (`full.open`). A fixed list: the caller names one, never an address. The value is the
 * route that holds it in today's full page; the spot rides along (`#settings?spot=github`) so a
 * new screen can open at the exact place with `spotOf`.
 */
export const FULL_SPOTS = {
  addresses: 'settings',
  ai: 'settings',
  backup: 'settings',
  bookmarks: 'settings',
  counts: 'settings',
  developer: 'settings',
  export: 'settings',
  extensions: 'performance',
  github: 'settings',
  habits: 'settings',
  import: 'settings',
  learned: 'settings',
  news: '',
  'old-bookmarks': 'settings',
  'old-pages': 'settings',
  'private-sites': 'sites',
  reset: 'settings',
  'saved-pages': 'settings',
  'search-model': 'settings',
  setup: 'setup',
  'stored-data': 'settings',
  'tag-titles': 'settings',
  'test-users': 'settings',
  tidy: 'tidy',
} as const;

export type FullSpot = keyof typeof FULL_SPOTS;

export const isFullSpot = (value: unknown): value is FullSpot =>
  typeof value === 'string' && Object.hasOwn(FULL_SPOTS, value);

export const fullHash = (spot: FullSpot): string => `#${FULL_SPOTS[spot]}?spot=${spot}`;

const SPOT = /\?spot=([a-z-]+)$/;

/** The spot a full-page hash names, if it names a listed one. */
export function spotOf(hash: string): FullSpot | undefined {
  const spot = SPOT.exec(hash)?.[1];
  return isFullSpot(spot) ? spot : undefined;
}

/** The hash without its spot: the route. */
export const withoutSpot = (hash: string): string => hash.replace(SPOT, '');
