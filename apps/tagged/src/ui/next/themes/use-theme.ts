import { useEffect, useState } from 'react';
import { loadTheme, resolveThemeId, THEMES, type ThemeId, type ThemeScheme } from './catalog';

function readPrefersLight(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-color-scheme: light)').matches;
}

export interface ActiveNextTheme {
  themeId: ThemeId;
  scheme: ThemeScheme;
  ready: boolean;
}

/**
 * Resolves the active theme for `.tagged-next`, following the OS light/dark preference when no
 * explicit theme is stored and loading the theme's stylesheet lazily on demand.
 */
export function useNextTheme(storedTheme?: string): ActiveNextTheme {
  const [prefersLight, setPrefersLight] = useState<boolean>(readPrefersLight);
  const [loadedId, setLoadedId] = useState<ThemeId | undefined>(undefined);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = (event: MediaQueryListEvent) => setPrefersLight(event.matches);
    setPrefersLight(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  const themeId = resolveThemeId(storedTheme, prefersLight);
  const scheme = THEMES[themeId].scheme;

  useEffect(() => {
    let active = true;
    void loadTheme(themeId).then(() => {
      if (active) setLoadedId(themeId);
    });
    return () => {
      active = false;
    };
  }, [themeId]);

  return { themeId, scheme, ready: loadedId === themeId };
}
