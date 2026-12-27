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

export const THEMES: Readonly<Record<ThemeId, ThemeMeta>> = {
  graphite: {
    id: 'graphite',
    label: 'Graphite',
    scheme: 'dark',
    b1: 'oklch(20.5% .006 265)',
    b2: 'oklch(23.5% .007 265)',
    b3: 'oklch(15% .006 265)',
    ink: 'oklch(95.500% .003 265)',
    go: 'oklch(95.500% .003 265)',
    goInk: 'oklch(20% .006 265)',
  },
  porcelain: {
    id: 'porcelain',
    label: 'Porcelain',
    scheme: 'light',
    b1: 'oklch(99.300% .0015 265)',
    b2: 'oklch(97% .003 265)',
    b3: 'oklch(94.200% .005 265)',
    ink: 'oklch(23% .012 265)',
    go: 'oklch(23% .012 265)',
    goInk: 'oklch(99% .001 265)',
  },
  forest: {
    id: 'forest',
    label: 'Forest',
    scheme: 'dark',
    b1: 'oklch(20.84% 0.008 17.911)',
    b2: 'oklch(18.522% 0.007 17.911)',
    b3: 'oklch(16.203% 0.007 17.911)',
    ink: 'oklch(83.768% 0.001 17.911)',
    go: 'oklch(68.628% 0.185 148.958)',
    goInk: 'oklch(0% 0 0)',
  },
  night: {
    id: 'night',
    label: 'Night',
    scheme: 'dark',
    b1: 'oklch(20.768% 0.039 265.754)',
    b2: 'oklch(19.314% 0.037 265.754)',
    b3: 'oklch(17.86% 0.034 265.754)',
    ink: 'oklch(84.153% 0.007 265.754)',
    go: 'oklch(75.351% 0.138 232.661)',
    goInk: 'oklch(15.07% 0.027 232.661)',
  },
  dracula: {
    id: 'dracula',
    label: 'Dracula',
    scheme: 'dark',
    b1: 'oklch(28.822% 0.022 277.508)',
    b2: 'oklch(26.805% 0.02 277.508)',
    b3: 'oklch(24.787% 0.019 277.508)',
    ink: 'oklch(97.747% 0.007 106.545)',
    go: 'oklch(75.461% 0.183 346.812)',
    goInk: 'oklch(15.092% 0.036 346.812)',
  },
  synthwave: {
    id: 'synthwave',
    label: 'Synthwave',
    scheme: 'dark',
    b1: 'oklch(15% 0.09 281.288)',
    b2: 'oklch(20% 0.09 281.288)',
    b3: 'oklch(25% 0.09 281.288)',
    ink: 'oklch(86% 0.075 274.713)',
    go: 'oklch(71% 0.202 349.761)',
    goInk: 'oklch(28% 0.109 3.907)',
  },
  coffee: {
    id: 'coffee',
    label: 'Coffee',
    scheme: 'dark',
    b1: 'oklch(24% 0.023 329.708)',
    b2: 'oklch(21% 0.021 329.708)',
    b3: 'oklch(16% 0.019 329.708)',
    ink: 'oklch(82% 0.07 79.129)',
    go: 'oklch(71.996% 0.123 62.756)',
    goInk: 'oklch(14.399% 0.024 62.756)',
  },
  sunset: {
    id: 'sunset',
    label: 'Sunset',
    scheme: 'dark',
    b1: 'oklch(22% 0.019 237.69)',
    b2: 'oklch(20% 0.019 237.69)',
    b3: 'oklch(18% 0.019 237.69)',
    ink: 'oklch(84% 0.035 245.096)',
    go: 'oklch(74.703% 0.158 39.947)',
    goInk: 'oklch(14.94% 0.031 39.947)',
  },
  paper: {
    id: 'paper',
    label: 'Paper',
    scheme: 'light',
    b1: 'oklch(99.2% .002 17.911)',
    b2: 'oklch(96.6% .004 17.911)',
    b3: 'oklch(92.4% .006 17.911)',
    ink: 'oklch(25% .01 17.911)',
    go: 'oklch(50% .16 148.958)',
    goInk: '#fff',
  },
  nord: {
    id: 'nord',
    label: 'Nord',
    scheme: 'light',
    b1: 'oklch(95.127% 0.007 260.731)',
    b2: 'oklch(93.299% 0.01 261.788)',
    b3: 'oklch(89.925% 0.016 262.749)',
    ink: 'oklch(32.437% 0.022 264.182)',
    go: 'oklch(59.435% 0.077 254.027)',
    goInk: 'oklch(11.887% 0.015 254.027)',
  },
  cupcake: {
    id: 'cupcake',
    label: 'Cupcake',
    scheme: 'light',
    b1: 'oklch(97.788% 0.004 56.375)',
    b2: 'oklch(93.982% 0.007 61.449)',
    b3: 'oklch(91.586% 0.006 53.44)',
    ink: 'oklch(23.574% 0.066 313.189)',
    go: 'oklch(85% 0.138 181.071)',
    goInk: 'oklch(43% 0.078 188.216)',
  },
  caramellatte: {
    id: 'caramellatte',
    label: 'Caramel latte',
    scheme: 'light',
    b1: 'oklch(98% 0.016 73.684)',
    b2: 'oklch(95% 0.038 75.164)',
    b3: 'oklch(90% 0.076 70.697)',
    ink: 'oklch(40% 0.123 38.172)',
    go: 'oklch(0% 0 0)',
    goInk: 'oklch(100% 0 0)',
  },
  lemonade: {
    id: 'lemonade',
    label: 'Lemonade',
    scheme: 'light',
    b1: 'oklch(98.71% 0.02 123.72)',
    b2: 'oklch(91.8% 0.018 123.72)',
    b3: 'oklch(84.89% 0.017 123.72)',
    ink: 'oklch(19.742% 0.004 123.72)',
    go: 'oklch(58.92% 0.199 134.6)',
    goInk: 'oklch(11.784% 0.039 134.6)',
  },
  valentine: {
    id: 'valentine',
    label: 'Valentine',
    scheme: 'light',
    b1: 'oklch(97% 0.014 343.198)',
    b2: 'oklch(94% 0.028 342.258)',
    b3: 'oklch(89% 0.061 343.231)',
    ink: 'oklch(40% 0.17 3.958)',
    go: 'oklch(55% 0.23 354.308)',
    goInk: 'oklch(100% 0 0)',
  },
};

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

function importThemeCss(id: ThemeId): Promise<unknown> {
  switch (id) {
    case 'graphite':
      return import('./graphite.css');
    case 'porcelain':
      return import('./porcelain.css');
    case 'forest':
      return import('./forest.css');
    case 'night':
      return import('./night.css');
    case 'dracula':
      return import('./dracula.css');
    case 'synthwave':
      return import('./synthwave.css');
    case 'coffee':
      return import('./coffee.css');
    case 'sunset':
      return import('./sunset.css');
    case 'paper':
      return import('./paper.css');
    case 'nord':
      return import('./nord.css');
    case 'cupcake':
      return import('./cupcake.css');
    case 'caramellatte':
      return import('./caramellatte.css');
    case 'lemonade':
      return import('./lemonade.css');
    case 'valentine':
      return import('./valentine.css');
  }
}

/** Loads a theme's CSS file lazily once and caches the promise. */
export function loadTheme(id: ThemeId): Promise<void> {
  let pending = loaded.get(id);
  if (!pending) {
    pending = importThemeCss(id);
    loaded.set(id, pending);
  }
  return pending.then(() => undefined);
}
