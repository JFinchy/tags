/**
 * Catalog and lazy loader for all 14 themes of the new interface (`tags-d0t7`).
 * Values mirror `const THEMES` in `docs/reset/mockups/2026-12-ui-v2.html` verbatim.
 */
export type ThemeScheme = 'dark' | 'light';

export interface ThemeMeta {
  id: ThemeId;
  label: string;
  scheme: ThemeScheme;
  b1: string;
  b2: string;
  b3: string;
  ink: string;
  go: string;
  goInk: string;
}

export const THEME_IDS = [
  'graphite',
  'porcelain',
  'forest',
  'night',
  'dracula',
  'synthwave',
  'coffee',
  'sunset',
  'paper',
  'nord',
  'cupcake',
  'caramellatte',
  'lemonade',
  'valentine',
] as const;

export type ThemeId = (typeof THEME_IDS)[number];

export const DEFAULT_DARK_THEME: ThemeId = 'graphite';
export const DEFAULT_LIGHT_THEME: ThemeId = 'porcelain';

/**
 * Label, scheme, then `b1`, `b2`, `b3`, `ink`, `go` and `goInk`; a color that starts with a digit
 * is inside `oklch()`. Short, because the dialog over websites has a size limit.
 */
const VALUES: Record<ThemeId, string> = {
  graphite:
    'Graphite|dark|20.5% .006 265|23.5% .007 265|15% .006 265|95.500% .003 265|95.500% .003 265|20% .006 265',
  porcelain:
    'Porcelain|light|99.300% .0015 265|97% .003 265|94.200% .005 265|23% .012 265|23% .012 265|99% .001 265',
  forest:
    'Forest|dark|20.84% 0.008 17.911|18.522% 0.007 17.911|16.203% 0.007 17.911|83.768% 0.001 17.911|68.628% 0.185 148.958|0% 0 0',
  night:
    'Night|dark|20.768% 0.039 265.754|19.314% 0.037 265.754|17.86% 0.034 265.754|84.153% 0.007 265.754|75.351% 0.138 232.661|15.07% 0.027 232.661',
  dracula:
    'Dracula|dark|28.822% 0.022 277.508|26.805% 0.02 277.508|24.787% 0.019 277.508|97.747% 0.007 106.545|75.461% 0.183 346.812|15.092% 0.036 346.812',
  synthwave:
    'Synthwave|dark|15% 0.09 281.288|20% 0.09 281.288|25% 0.09 281.288|86% 0.075 274.713|71% 0.202 349.761|28% 0.109 3.907',
  coffee:
    'Coffee|dark|24% 0.023 329.708|21% 0.021 329.708|16% 0.019 329.708|82% 0.07 79.129|71.996% 0.123 62.756|14.399% 0.024 62.756',
  sunset:
    'Sunset|dark|22% 0.019 237.69|20% 0.019 237.69|18% 0.019 237.69|84% 0.035 245.096|74.703% 0.158 39.947|14.94% 0.031 39.947',
  paper:
    'Paper|light|99.2% .002 17.911|96.6% .004 17.911|92.4% .006 17.911|25% .01 17.911|50% .16 148.958|#fff',
  nord: 'Nord|light|95.127% 0.007 260.731|93.299% 0.01 261.788|89.925% 0.016 262.749|32.437% 0.022 264.182|59.435% 0.077 254.027|11.887% 0.015 254.027',
  cupcake:
    'Cupcake|light|97.788% 0.004 56.375|93.982% 0.007 61.449|91.586% 0.006 53.44|23.574% 0.066 313.189|85% 0.138 181.071|43% 0.078 188.216',
  caramellatte:
    'Caramel latte|light|98% 0.016 73.684|95% 0.038 75.164|90% 0.076 70.697|40% 0.123 38.172|0% 0 0|100% 0 0',
  lemonade:
    'Lemonade|light|98.71% 0.02 123.72|91.8% 0.018 123.72|84.89% 0.017 123.72|19.742% 0.004 123.72|58.92% 0.199 134.6|11.784% 0.039 134.6',
  valentine:
    'Valentine|light|97% 0.014 343.198|94% 0.028 342.258|89% 0.061 343.231|40% 0.17 3.958|55% 0.23 354.308|100% 0 0',
};

function themeOf(id: ThemeId): ThemeMeta {
  const [label, scheme, ...colors] = VALUES[id].split('|');
  const [b1, b2, b3, ink, go, goInk] = colors.map((c) => (/^\d/.test(c) ? `oklch(${c})` : c));
  return { id, label, scheme, b1, b2, b3, ink, go, goInk } as ThemeMeta;
}

export const THEMES = Object.fromEntries(THEME_IDS.map((id) => [id, themeOf(id)])) as Readonly<
  Record<ThemeId, ThemeMeta>
>;

export function isThemeId(id: unknown): id is ThemeId {
  return typeof id === 'string' && Object.hasOwn(THEMES, id);
}

/** Resolves a stored/requested theme id, falling back to OS preference when missing or unknown. */
export function resolveThemeId(stored: string | undefined, prefersLight: boolean): ThemeId {
  if (isThemeId(stored)) return stored;
  if (stored === 'light') return DEFAULT_LIGHT_THEME;
  if (stored === 'dark') return DEFAULT_DARK_THEME;
  return prefersLight ? DEFAULT_LIGHT_THEME : DEFAULT_DARK_THEME;
}

const loaded = new Map<ThemeId, Promise<unknown>>();

const CSS: Record<ThemeId, () => Promise<unknown>> = {
  graphite: () => import('./graphite.css'),
  porcelain: () => import('./porcelain.css'),
  forest: () => import('./forest.css'),
  night: () => import('./night.css'),
  dracula: () => import('./dracula.css'),
  synthwave: () => import('./synthwave.css'),
  coffee: () => import('./coffee.css'),
  sunset: () => import('./sunset.css'),
  paper: () => import('./paper.css'),
  nord: () => import('./nord.css'),
  cupcake: () => import('./cupcake.css'),
  caramellatte: () => import('./caramellatte.css'),
  lemonade: () => import('./lemonade.css'),
  valentine: () => import('./valentine.css'),
};

/** Loads a theme's CSS file lazily once and caches the promise. */
export function loadTheme(id: ThemeId): Promise<void> {
  let pending = loaded.get(id);
  if (!pending) {
    pending = CSS[id]();
    loaded.set(id, pending);
  }
  return pending.then(() => undefined);
}
