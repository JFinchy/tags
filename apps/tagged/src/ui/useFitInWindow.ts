import { type RefObject, useLayoutEffect } from 'react';

/** Where a menu opens: this far below the top of the palette, this far in from its right edge. */
const BELOW = 58;
const IN = 12;
const EDGE = 8;

/**
 * A menu is `position: fixed`, so the palette's `overflow: hidden` (its rounded corners) does not
 * cut it off and it may reach past the palette. This keeps it inside the window: it opens at its
 * usual place and moves up as far as it must. CSS caps its height, and what is left over scrolls.
 */
export function useFitInWindow(menu: HTMLElement | null, anchor: RefObject<Element | null>): void {
  useLayoutEffect(() => {
    const palette = anchor.current;
    if (!menu || !palette) return;
    const place = () => {
      const box = palette.getBoundingClientRect();
      const lowest = window.innerHeight - EDGE - menu.offsetHeight;
      menu.style.top = `${Math.max(EDGE, Math.min(box.top + BELOW, lowest))}px`;
      // Never past the left edge either, on a window hardly wider than the menu.
      const leftmost = window.innerWidth - EDGE - menu.offsetWidth;
      menu.style.right = `${Math.max(0, Math.min(leftmost, Math.max(EDGE, window.innerWidth - box.right + IN)))}px`;
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  });
}
