/**
 * The full tab follows the system colour scheme (the mockup's "Theme: System" default): the
 * `tagged-light` theme when the OS prefers light, else the dark `tagged` theme the HTML ships with.
 * Returns a function that stops following. (An explicit Dark/Light choice is a later setting.)
 */
export function followSystemTheme(
  root: HTMLElement = document.documentElement,
  media: Pick<
    MediaQueryList,
    'matches' | 'addEventListener' | 'removeEventListener'
  > = window.matchMedia('(prefers-color-scheme: light)')
): () => void {
  const apply = () => {
    root.dataset.theme = media.matches ? 'tagged-light' : 'tagged';
  };
  apply();
  media.addEventListener('change', apply);
  return () => media.removeEventListener('change', apply);
}
